import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";
import {createHash}from "node:crypto";
import {pathToFileURL}from "node:url";

const root=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/lifestealer/",root),isolated=process.env.DOTA_LIFESTEALER_ISOLATED==="1";
await mkdir(out,{recursive:true});
const report={passed:false,isolated,scope:"DotaMatch compact commands, all learned ranks, allegiance and paused-order controls, checkpoint replay",nativeRuntimeObserved:false,releaseReady:false,caseNames:[],maxOperationBytes:0,replayFrames:0};
const path=new URL(isolated?"isolated-match.json":"match.json",out);
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const result=next(url,context);
   if(url!==registry)return result;
   const source=Buffer.from(result.source).toString();
   if(/\blifestealer:\s*lifestealerKit\b/.test(source))return result;
   assert(source.includes("export const heroKeys="));
   return {...result,source:'import {lifestealerKit}from "./lifestealer.mjs";\n'+source.replace("export const heroKeys=","kits.lifestealer=lifestealerKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {worldPoint,ticks}=await import("../shared/simulation-units.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {isMagicImmune,hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {applyPause,removePause,isPaused}=await import("../shared/status.mjs");
 const {abilityAvailable}=await import("../shared/ability-commands.mjs");
 const {queuedOrders}=await import("../shared/order-queue.mjs");
 const {canIssueAbilityOrder}=await import("../shared/ability-orders.mjs");
 const {speedModifiers,slowModifiers}=await import("../shared/skill-modifiers.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 assert(heroes.includes("lifestealer"),"Register U00C before actual Lifestealer match acceptance");
 const {lifestealerKit:kit}=await import("../shared/hero-kits/lifestealer.mjs");
 const combat=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",root));
 const data=JSON.parse(combat),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",root)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,root)));
 if(isolated&&!data.heroes.lifestealer){
  const profile=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.lifestealer=profile.hero;
  Object.assign(data.abilities,profile.abilities);
  Object.assign(data.summonedUnits,profile.summonedUnits);
 }
 assert.equal(data.heroes.lifestealer.id,"U00C");
 Object.assign(report,{ruleVersion,roster:Object.keys(data.heroes).length,baseCombatSha256:createHash("sha256").update(combat).digest("hex")});
 function send(match,actor,type,fields={}){
  const bytes=encodeOperation({type,actor,frame:match.frame+1,sequence:match.sequences[actor]+1,...fields});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)),type+" "+JSON.stringify(fields));
 }
 function replay(match,count){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:match.playerTeams});
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  for(let i=0;i<count;i++){
   match.advance();peer.advance();report.replayFrames++;
   assert.equal(peer.checksum(),match.checksum(),"checkpoint frame "+match.frame);
  }
 }
 function fixture(skills=[0,0,0,0],withHost=false){
  const match=new DotaMatch(grid,data,"duel",{playerTeams:[0,0,1]});
  for(const [actor,key]of ["sven","lifestealer","sniper"].entries()){
   send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();
  }
  const hero=match.hero(1),ally=match.hero(0),target=match.hero(2);
  const host=withHost?[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team===1&&unit.role==="melee"):null;
  for(const unit of match.units.values())if(unit.kind!=="hero"&&unit!==host)unit.hp=0;
  for(const [unit,x]of [[hero,-960],[ally,-850],[target,-865]]){
   Object.assign(unit,worldPoint(x,832),{order:{type:"hold"},level:16,points:0,idleAggro:false,gold:0});
   match.updateVitals(unit);unit.hp=unit.maxHp=1000000;unit.mana=unit.maxMana=1000000;
  }
  if(host){
   Object.assign(host,worldPoint(-925,832),{nextPath:Number.MAX_SAFE_INTEGER,order:{type:"hold"},idleAggro:false,target:0,windup:null,route:[],cursor:0,level:1});
  }
  match.unitBodies.invalidate();match.vision.update(match,true);
  hero.skills=[...skills];
  return {match,hero,ally,target,host};
 }
 function cast(match,hero,slot,target=null){
  const before=match.eventId;
  send(match,hero.actor,"cast",{arg:slot,target:target?.id??0});
  for(let i=0;i<30;i++){
   match.advance();
   const cast=match.events.find(entry=>entry.n>before&&entry.kind==="cast"&&entry.source===hero.id&&entry.skill===slot);
   if(cast)return cast.frame;
  }
  assert.fail("No cast effect for slot "+slot);
 }
 for(const slot of [0,1,2,3]){
  const {match,hero}=fixture();
  hero.points=4;
  for(const [index,level]of (slot===3?[6,11,16]:[1,3,5,7]).entries()){
   hero.level=level-1;
   assert(!match.command({type:"learn",actor:1,arg:slot}));
   hero.level=level;
   send(match,1,"learn",{arg:slot});replay(match,1);
   assert.equal(hero.skills[slot],index+1);
  }
 }
 report.caseNames.push("All 15 learned ranks and adjacent level restrictions");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0]),mana=hero.mana,at=cast(match,hero,0);
  assert.equal(mana-hero.mana,7500);assert.equal(hero.cooldowns[0],at+380);
  assert.equal(speedModifiers(hero,at).attack,[3000,4500,6000,8000][rank-1]);
  assert(isMagicImmune(match,hero));assert.equal(match.damage(target,hero,2000,"magic"),0);
  assert.deepEqual(match.blueprint(hero).vertexColor,[0,0,0]);
  const before=match.checksum();
  assert.deepEqual(kit.visuals(match,hero).filter(value=>value.skill===0).map(value=>value.attachment).sort(),["left hand","right hand"]);
  assert.equal(match.checksum(),before);
  replay(match,(rank+2)*20-1);assert(isMagicImmune(match,hero));replay(match,1);
  assert(!isMagicImmune(match,hero));assert.equal(speedModifiers(hero,match.frame).attack,0);
  assert.deepEqual(match.blueprint(hero).vertexColor,[100,100,100]);
 }
 report.caseNames.push("Four Rage ranks, real cost, immunity, attack speed, tint and two hand assets");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.points=4;
  for(let n=0;n<rank;n++){send(match,1,"learn",{arg:1});match.advance();}
  hero.hp=500000;target.hp=100000;
  send(match,1,"attack",{target:target.id});match.advance();
  assert.equal(hero.skillState.nativeIntegers[4274],1);
  replay(match,12);
  const proc=match.events.find(value=>value.kind==="lifestealerFeast");
  assert(proc);assert.equal(proc.rawHundredths,(3+rank)*1000);
  assert.equal(hero.hp,500000+proc.rawHundredths);
  assert(target.hp<100000);assert.equal(hero.skillState.nativeIntegers[4274],2);
 }
 report.caseNames.push("Attack listener and pre-settlement Feast for all ranks and a nested physical hit");
 {
  const {match,hero,target,ally}=fixture();hero.points=1;send(match,1,"learn",{arg:1});match.advance();
  hero.hp=500000;send(match,1,"attack",{target:target.id});match.advance();send(match,1,"stop");match.advance();
  match.damage(ally,target,2000,"pure");assert.equal(hero.hp,500000);
  match.damage(hero,target,1000,"pure");assert.equal(hero.hp,500000+Math.floor(998000*4/100));
  assert.equal(match.events.filter(value=>value.kind==="lifestealerFeast").length,1);
 }
 report.caseNames.push("Canceled windup observes only the recorded attacker's damage during PW4");
 for(const condition of ["marker","doom","Roshan","structure","illusion","allied","expired"]){
  const {match,hero,target}=fixture();hero.points=1;if(condition==="illusion")hero.illusion=true;
  send(match,1,"learn",{arg:1});match.advance();hero.hp=500000;
  if(condition==="marker")target.skillState.buffs=["A04R"];
  if(condition==="doom")hero.skillState.buffs=["BNdo"];
  if(condition==="allied")target.team=hero.team;
  const victim=condition==="structure"?match.structures.find(value=>value.team!==hero.team):condition==="Roshan"?[...match.units.values()].find(value=>value.kind==="roshan"):target;
  if(!victim&&condition==="Roshan"){
   const definition=match.data.roshan.unit;
   const substitute=match.spawnSummoned(target,definition,[-850,832],{controllable:false});
   kit.onAttackStart(match,hero,substitute);assert.equal(hero.skillState.lifestealer.watches.length,0);continue;
  }
  victim.hp=victim.maxHp;victim.invulnerable=false;
  kit.onAttackStart(match,hero,victim);
  if(condition==="expired"){
   replay(match,7);assert.equal(hero.skillState.nativeIntegers[4274],1);
   replay(match,1);assert.equal(hero.skillState.nativeIntegers[4274],2);
   replay(match,12);assert.equal(hero.skillState.lifestealer.watches.length,0);
  }
  const before=hero.hp;
  match.damage(hero,victim,100,"pure");
  assert.equal(hero.hp,before,condition);assert(!match.events.some(value=>value.kind==="lifestealerFeast"));
 }
 report.caseNames.push("Feast marker, doom, Roshan, structure, illusion, allied and exact duration gates");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture([0,0,rank,0]);const mana=hero.mana,at=cast(match,hero,2,target);
  assert.equal(hero.cooldowns[2],at+ticks([24000,20000,16000,12000][rank-1]));assert.equal(mana-hero.mana,11000);
  assert.equal(hero.order?.type,"attack");assert.equal(hero.order.target,target.id);
  match.clearOrder(hero);hero.idleAggro=false;ally.hp=100000;
  const rate=10+rank*5;
  for(const raw of [199,200,201,299999,300000,300001]){
   const before=ally.hp;
   match.damage(ally,target,raw,"pure");
   assert.equal(ally.hp-before,raw>200&&raw<300000?Math.floor(raw*rate/100):0);
  }
  for(const [frame,expected]of [[1,7000],[20,7000],[40,6000],[60,5000],[80,3000],[100,1000],[159,1000],[160,0]]){
   replay(match,at+frame-match.frame);
   assert.equal(slowModifiers(target,match.frame).movement[0]??0,expected);
  }
  const before=ally.hp;match.damage(ally,target,2000,"pure");assert.equal(ally.hp,before);
 }
 report.caseNames.push("Open Wounds every rank, strict RSI edges, attack order and original PO4 progression");
 {
  const {match,hero,target,ally}=fixture([0,0,1,0]);
  target.magicImmune=true;assert(!match.canCast(hero,2,target));target.magicImmune=false;
  assert(!match.canCast(hero,2,ally));
  target.skillState.buffs=["B0BI"];cast(match,hero,2,target);replay(match,1);
  assert(!hasUnitAbility(match,target,"B08R"));assert(match.events.some(e=>e.kind==="spellBlock"&&e.target===target.id));
 }
 {
  const {match,hero,target,ally}=fixture([0,0,4,0]);
  cast(match,hero,2,target);match.clearOrder(hero);
  ally.hp=300000;
  const proxy=match.spawnSummoned(ally,data.summonedUnits.e00E,[-800,832],{controllable:false});
  match.damage(proxy,target,10000,"magic");assert.equal(ally.hp,302250);
  const structure=match.structures.find(value=>value.team===hero.team);
  structure.hp=100;match.damage(structure,target,10000,"magic");assert.equal(structure.hp,100);
  assert.equal(match.events.filter(event=>event.kind==="lifestealerWoundHeal").length,1);
 }
 report.caseNames.push("NNI block, target immunity, A04R redirect, structure gate and magic-damage healing");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target,host}=fixture([1,0,1,rank],true);
  const mana=hero.mana;
  assert(!match.canCast(hero,3,hero)&&!match.canCast(hero,3,target));
  assert(!canIssueAbilityOrder(match,hero,5));
  const at=cast(match,hero,3,host);
  assert.equal(hero.cooldowns[3],at+2000);assert.equal(hero.mana,mana-5000);
  assert(hero.hidden&&hero.invulnerable&&hero.pathingDisabled&&isPaused(match,hero));
  assert(!match.visibleTo(0,hero)&&!match.visibleTo(1,hero));
  assert.equal(match.damage(target,hero,10000,"pure"),0);
  assert.equal(host.team,hero.team);assert.equal(host.ownerActor,hero.actor);
  assert(!abilityAvailable(match,hero,3)&&abilityAvailable(match,hero,5));
  assert(!match.command({actor:1,type:"cast",arg:0}));assert(!match.command({actor:1,type:"use",arg:0}));
  assert(!match.command({actor:0,type:"abilityOrder",arg:5}));
  assert(!match.command({actor:2,type:"unitMove",unit:host.id,x:-500,y:832}));
  const original=host.x;
  send(match,1,"move",{x:-480,y:832});replay(match,5);
  assert(host.x!==original);assert.equal(host.order?.type,"move");
  send(match,1,"hold");replay(match,1);assert.equal(host.order?.type,"hold");
  send(match,1,"attack",{target:target.id});replay(match,1);assert.equal(host.order?.target,target.id);
  applyPause(match,hero,{token:"external"});assert(!canIssueAbilityOrder(match,hero,5));removePause(match,hero,"external");
  const offer=computerOrder(match,1);assert.equal(offer?.type,"abilityOrder");assert.equal(offer.arg,5);
  hero.hp=500000;const life=host.hp;
  send(match,1,"abilityOrder",{arg:5});replay(match,1);
  assert(!hero.hidden&&!hero.invulnerable&&!hero.pathingDisabled&&!isPaused(match,hero));
  assert.equal(hero.hp,500000+life);assert.equal(host.hp,0);
  assert.equal(hero.cooldowns[3],at+2000);assert.equal(hero.skillState.nativeIntegers[4310],2);
  assert(!canIssueAbilityOrder(match,hero,5));assert(abilityAvailable(match,hero,3));
  assert([...match.units.values()].some(value=>value.key==="h0DF"&&value.ownerActor===1));
  replay(match,40);
  const hit=match.events.find(event=>event.kind==="lifestealerInfestHit"&&event.target===target.id);
  assert.equal(hit?.rawHundredths,[15000,27500,40000][rank-1]);
  assert(!match.scriptUnitReferences.some(entry=>entry.token.startsWith("lifestealer:infest:")));
 }
 report.caseNames.push("Three Infest ranks, compact host movement and attack, Consume, pause ownership, AI and h0DF hits");
 {
  const {match,hero,target,ally}=fixture([0,0,0,1]);
  const old=ally.order;
  cast(match,hero,3,ally);
  assert.equal(ally.actor,0);assert.equal(ally.team,0);
  assert(!match.command({actor:1,type:"move",x:-480,y:832}));assert.deepEqual(ally.order,old);
  send(match,0,"move",{x:-480,y:832});replay(match,3);
  const previous=[ally.x,ally.y];replay(match,1);
  assert.equal(ally.order?.type,"move");assert.deepEqual([hero.x,hero.y],previous);
  hero.hp=500000;const life=ally.hp;send(match,1,"abilityOrder",{arg:5});replay(match,1);
  assert.equal(hero.hp,500000);assert.equal(ally.hp,life);assert(ally.hp>0);
  assert(!hero.hidden&&!isPaused(match,hero)&&match.visibleTo(0,hero));
  assert(target.hp>0);
 }
 report.caseNames.push("Allied hero keeps its original seat and control and exits alive without giving LIFE");
 {
  const {match,hero,target,host}=fixture([0,0,0,2],true);
  cast(match,hero,3,host);hero.hp=500000;
  match.damage(target,host,host.hp,"pure");
  assert(!hero.hidden&&!isPaused(match,hero));assert.equal(hero.hp,500000);
  assert.equal(match.events.filter(entry=>entry.kind==="lifestealerExit").length,1);
  replay(match,40);
 }
 report.caseNames.push("Host death releases the original unit once without a free heal");
 for(const delta of [-1,0,1]){
  const {match,hero,target,host}=fixture([0,0,0,3],true);
  cast(match,hero,3,host);target.x=host.x+725*256+delta;target.y=host.y;
  send(match,1,"abilityOrder",{arg:5});replay(match,1);
  const missiles=hero.skillState.lifestealer.missiles;
  assert.equal(missiles.length,delta<=0?1:0);
  if(missiles.length){
   target.skillState.nativeIntegers={4422:1};
   replay(match,26);
   const hit=match.events.find(value=>value.kind==="lifestealerInfestHit"&&value.target===target.id);assert.equal(hit?.amount,30000);
  }
 }
 {
  const {match,hero,target,ally,host}=fixture([1,0,0,1],true);
  for(const field of ["mechanical","hidden","ancient","illusion"]){
   host[field]=true;assert(!match.canCast(hero,3,host),field);delete host[field];
  }
  applyPause(match,ally,{token:"unrelated"});assert.equal(computerOrder(match,0),null);assert(!match.command({actor:0,type:"move",x:0,y:0}));removePause(match,ally,"unrelated");
  cast(match,hero,0);
  assert(isMagicImmune(match,hero));cast(match,hero,3,host);assert(isMagicImmune(match,hero));
  assert(kit.visuals(match,hero).filter(effect=>effect.skill===3).every(effect=>effect.audienceTeams?.[0]===hero.team&&effect.observers));
  send(match,1,"abilityOrder",{arg:5});replay(match,1);assert(isMagicImmune(match,hero));replay(match,60);assert(!isMagicImmune(match,hero));
  assert.equal(target.team,1);
 }
 {
  const {match,hero,ally}=fixture([0,0,0,1]);
  cast(match,hero,3,ally);ally.team=1;hero.hp=300000;replay(match,4);
  assert(!hero.hidden&&!isPaused(match,hero));
  assert.equal(hero.hp,300000);assert(ally.hp>0);
  assert(match.events.some(entry=>entry.kind==="lifestealerExit"&&entry.reason==="enemy"));
 }
 report.caseNames.push("Infest exact 725 fixed256 bounds, no disjoint, negative gates, paused AI, Rage retention and hostile conversion");
 {
  const {match,hero,host}=fixture([0,0,0,1],true);
  cast(match,hero,3,host);
  send(match,1,"move",{x:-1060,y:832});replay(match,1);
  send(match,1,"move",{x:-1010,y:832,queue:true});send(match,1,"hold",{queue:true});replay(match,1);
  assert.deepEqual(queuedOrders(host).map(entry=>entry.type),["move","hold"]);assert.deepEqual(queuedOrders(hero),[]);
  assert(!match.command({type:"cast",arg:0,actor:1,queue:true}));
  replay(match,40);
  assert.equal(host.order?.type,"hold");assert.deepEqual(queuedOrders(host),[]);
  send(match,1,"move",{x:-1100,y:832});send(match,1,"abilityOrder",{arg:5,queue:true});replay(match,1);
  assert.equal(queuedOrders(host)[0]?.type,"abilityOrder");assert(hero.hidden);
  replay(match,32);assert(!hero.hidden);assert.equal(host.hp,0);
  assert.deepEqual(queuedOrders(hero),[]);assert.deepEqual(queuedOrders(host),[]);
  assert.equal(match.events.filter(entry=>entry.kind==="lifestealerExit").length,1);
 }
 {
  const {match,hero,ally}=fixture([0,0,0,1]);
  cast(match,hero,3,ally);send(match,0,"move",{x:-500,y:832});send(match,0,"hold",{queue:true});replay(match,1);
  assert(!match.command({type:"move",actor:1,x:-800,y:832,queue:true}));
  assert.deepEqual(queuedOrders(ally).map(entry=>entry.type),["hold"]);
  applyPause(match,hero,{token:"separate"});send(match,1,"abilityOrder",{arg:5,queue:true});replay(match,2);
  assert(hero.hidden);removePause(match,hero,"separate");replay(match,1);
  assert(!hero.hidden);assert.equal(ally.actor,0);assert.deepEqual(queuedOrders(ally).map(entry=>entry.type),["hold"]);
 }
 {
  const {match,hero,target,host}=fixture([0,0,0,1],true);
  cast(match,hero,3,host);
  send(match,1,"move",{x:-1400,y:832});send(match,1,"move",{x:-1700,y:832,queue:true});replay(match,1);
  assert.equal(queuedOrders(host).length,1);match.damage(target,host,host.hp,"pure");replay(match,1);
  assert(!hero.hidden);assert.deepEqual(queuedOrders(hero),[]);assert.deepEqual(queuedOrders(host),[]);
 }
 report.caseNames.push("Shift host movement and queued Consume, preserving independent allied queue and release on death");
 if(process.env.DOTA_LIFESTEALER_DUEL==="1"){
  const match=new DotaMatch(grid,data,"duel"),count={},commands=[],snapshots=[];
  const step=op=>{
   const bytes=encodeOperation({...op,sequence:match.sequences[op.actor]+1,frame:match.frame+1});
   commands.push(Buffer.from(bytes));assert(bytes.byteLength<=20);
   assert(match.apply(decodeOperation(bytes)));
   if(peer)assert(peer.apply(decodeOperation(bytes)));
  };
  let peer=null,last=0,until=0;
  for(const [actor,key]of ["lifestealer","sven"].entries()){
   step({actor,type:"pick",arg:heroes.indexOf(key)});match.advance();
  }
  while(match.phase!=="ended"&&match.frame<108000){
   if(match.frame%10===0)for(const actor of [0,1]){
    const op=computerOrder(match,actor);
    if(op)step(op);
   }
   match.advance();
   if(peer){
    peer.advance();assert.equal(peer.checksum(),match.checksum());
    if(match.frame>=until)peer=null;
   }
   for(const event of match.events)if(event.n>last){
    last=event.n;
    if(!event.kind.startsWith("lifestealer"))continue;
    count[event.kind]=(count[event.kind]??0)+1;
    if(!peer&&!snapshots.some(entry=>entry.kind===event.kind)&&snapshots.length<5){
     peer=new DotaMatch(grid,data,"duel");peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
     assert.equal(peer.checksum(),match.checksum());until=match.frame+120;
     snapshots.push({frame:match.frame,kind:event.kind,checksum:match.checksum()});
    }
   }
  }
  assert.equal(match.phase,"ended");assert(match.structures.some(unit=>unit.role==="ancient"&&unit.hp===0&&unit.team!==match.winner));
  assert(count.lifestealerRage>0&&count.lifestealerFeast>0&&count.lifestealerSlow>0);
  assert(match.hero(0).skills.every(level=>level>0));
  report.duel={accelerated:true,frames:match.frame,waves:match.wave,skills:match.hero(0).skills,counts:count,winner:match.winner,operations:commands.length,checksum:match.checksum(),snapshots};
  await writeFile(new URL(isolated?"isolated-operations.bin":"operations.bin",out),Buffer.concat(commands));
  peer=null;step({actor:0,type:"restart"});match.advance();
  assert.equal(match.phase,"picking");assert.equal(match.scriptUnitReferences.length,0);
  assert(match.structures.every(unit=>unit.hp===unit.maxHp));
  report.duel.restarted=true;
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{
 await writeFile(path,JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
