import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";

const local=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/pit-lord/",local);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated");
const report={passed:false,scope:"Encoded DotaMatch orders, all ranks, timers, owner attribution and JSON replay",registration:isolated?"private-process":"repository",nativeRuntimeObserved:false,releaseReady:false,cases:[],ranks:[],maxOperationBytes:0,replayedFrames:0};
try{
 if(isolated){
  await mkdir(new URL("isolated/",out),{recursive:true});
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const result=next(url,context);
   if(url!==registry)return result;
   let source=Buffer.from(result.source).toString();
   if(url===registry&&!/\bpitLord:\s*pitLordKit\b/.test(source)){
    assert(source.includes("export const heroKeys="));
    source='import {pitLordKit}from "./pit-lord.mjs";\n'+source.replace("export const heroKeys=","kits.pitLord=pitLordKit;\nexport const heroKeys=");
   }
   return {...result,source};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {heroKit}=await import("../shared/hero-kits/registry.mjs");
 const {worldPoint,ticks}=await import("../shared/simulation-units.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {isRooted,isAttackDisabled}=await import("../shared/status.mjs");
 assert(heroes.includes("pitLord"),"Pit Lord must be registered in the actual match");
 const body=await readFile(new URL("assets/combat.json",local)),data=JSON.parse(body);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",local)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,local)));
 if(isolated){
  const kit=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.pitLord=kit.hero;Object.assign(data.abilities,kit.abilities);Object.assign(data.summonedUnits,kit.summonedUnits);
  data.heroKits.pitLord={appearance:kit.appearance,resources:kit.resources};
 }
 Object.assign(report,{ruleVersion,combatSha256:createHash("sha256").update(body).digest("hex"),heroCount:Object.keys(data.heroes).length});
 assert.equal(data.heroes.pitLord.id,"N00R");
 const {abilityAvailable}=await import("../shared/ability-commands.mjs");
 const kit=heroKit("pitLord"),origin=[-880,960];
 function send(match,actor,type,fields={}){
  const bytes=encodeOperation({type,actor,...fields,sequence:match.sequences[actor]+1,frame:match.frame+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)),JSON.stringify({actor,type,fields}));
 }
 function replay(match,count){
  const peer=new DotaMatch(grid,data,match.mode,{playerTeams:match.playerTeams});
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let i=0;i<count;i++){
   match.advance();peer.advance();assert.equal(peer.checksum(),match.checksum());report.replayedFrames++;
  }
 }
 function fixture(slot,rank=1){
  const match=new DotaMatch(grid,data,"duel");
  for(const [actor,key]of ["pitLord","sniper"].entries()){send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();}
  const hero=match.hero(0),target=match.hero(1);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const unit of [hero,target]){
   Object.assign(unit,worldPoint(origin[0]+(unit===target?200:0),origin[1]),{points:0,level:16,gold:0,idleAggro:false,order:{type:"hold"},nextAttack:10000});
   match.updateVitals(unit);unit.mana=unit.maxMana;unit.hp=unit.maxHp=300000;
  }
  match.unitBodies.invalidate();match.vision.update(match,true);
  hero.points=rank;
  for(let i=0;i<rank;i++){send(match,0,"learn",{arg:slot});match.advance();assert.equal(hero.skills[slot],i+1);}
  return {match,hero,target};
 }
 function cast(match,hero,slot,target=null,point=null){
  const start=match.eventId,before=hero.mana,rank=match.rank(hero,slot);
  send(match,hero.actor,point?"groundCast":"cast",{arg:slot,target:target?.id??0,...(point?{x:point[0],y:point[1]}:{})});
  for(let i=0;i<60;i++){
   match.advance();
   const event=match.events.find(e=>e.n>start&&e.kind==="cast"&&e.source===hero.id&&e.skill===slot);
   if(!event)continue;
   hero.idleAggro=false;
   if(hero.key==="pitLord"&&match.frame-match.started<20){
    assert.equal(before-hero.mana,rank.mana*100);
    assert.equal(hero.cooldowns[slot],event.frame+ticks(rank.cooldownMs));
   }
   return event;
  }
  assert.fail("Cast never released "+hero.key+" slot "+slot);
 }
 function tower(match,offset=2500){
  const building=match.structures.find(u=>u.team===0&&u.role==="tower"&&!u.hp);
  Object.assign(building,worldPoint(origin[0]+offset,origin[1]),{idleAggro:false,hp:building.maxHp,invulnerable:true,order:{type:"hold"},nextAttack:10000});
  match.vision.update(match,true);
  return building;
 }
 function events(match,kind){return match.events.filter(e=>e.kind===kind);}
 function summon(match,owner,offset,props={}){
  const unit=match.spawnSummoned(owner,data.creeps.scourge.melee,[origin[0]+offset,origin[1]],{controllable:true});
  return Object.assign(unit,{idleAggro:false,nextAttack:10000,...props});
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(0,rank),before=match.frame;
  const event=cast(match,hero,0,null,origin);
  assert.equal(event.frame-before,13);
  assert.equal(kit.audioLoops(match,hero)[0].key,"pitLordLoop");
  send(match,0,"stop");match.advance();hero.idleAggro=false;
  replay(match,18);assert.equal(target.hp,target.maxHp);
  replay(match,1);
  const first=events(match,"pitLordWaveHit")[0],raw=[2500,4000,5500,7000][rank-1];
  assert.equal(first.frame,event.frame+20);assert.equal(first.target,target.id);assert.equal(first.raw,raw);assert.equal(first.amount,Math.floor(raw*75/100));
  assert(hasUnitAbility(match,target,"BNrd"));
  assert(kit.visuals(match,hero).some(v=>v.target===target.id&&v.model===data.abilities.A01I.burn.model));
  assert(kit.visuals(match,hero).filter(v=>v.model===data.abilities.A01I.effect.model).length>=7);
  replay(match,100);
  const hits=events(match,"pitLordWaveHit");
  assert.equal(hits.length,6);assert(hits.every((e,i)=>e.frame===event.frame+20*(1+i)&&e.raw===raw));
  assert.equal(kit.audioLoops(match,hero).length,0);
  replay(match,40);
  const burns=events(match,"pitLordBurn");
  assert.equal(burns.length,7);assert(burns.every(e=>e.raw===500*rank&&e.amount===375*rank));
  assert(!hasUnitAbility(match,target,"BNrd"));assert(!kit.visuals(match,hero).some(v=>v.target===target.id));
  report.ranks.push({rank,slot:0,castFrame:event.frame});
 }
 {
  const {match,hero,target}=fixture(0);
  const edge=summon(match,target,400),outside=summon(match,target,400),friendly=summon(match,hero,160),immune=summon(match,target,160,{magicImmune:true}),machine=summon(match,target,160,{mechanical:true}),ward=summon(match,target,160,{ward:true});
  outside.x++;
  const structure=tower(match,100);structure.team=1;structure.invulnerable=false;
  cast(match,hero,0,null,origin);
  match.killNoReward(target,hero,"firestorm-caster");replay(match,20);
  assert.deepEqual(events(match,"pitLordWaveHit").map(e=>e.target).sort((a,b)=>a-b),[target.id,edge.id].sort((a,b)=>a-b));
  for(const unit of [outside,friendly,immune,machine,ward,structure])assert.equal(unit.hp,unit.maxHp);
  target.x=hero.x+500*256;replay(match,40);
  assert.equal(events(match,"pitLordBurn").filter(e=>e.target===target.id).length,2);
  assert(!hasUnitAbility(match,target,"BNrd"));
 }
 report.cases.push("IL5-A262-six-waves-seven-shards-400-radius-burn-refresh-filter-and-independent-proxy");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(1,rank);
  const event=cast(match,hero,1,null,origin),pit=data.abilities.A0RA;
  const markers=kit.visuals(match,hero).filter(v=>v.model===pit.effect.model);
  assert.equal(markers.length,16);
  for(const point of markers)assert(Math.abs(Math.hypot(point.x-hero.x,point.y-hero.y)-300*256)<=1);
  replay(match,1);assert(!isRooted(match,target));replay(match,1);
  assert(isRooted(match,target));assert(!isAttackDisabled(match,target));
  assert(kit.visuals(match,hero).some(v=>v.target===target.id&&v.model===pit.roots[0].model));
  const hit=events(match,"pitLordPitHit")[0];
  assert.equal(hit.amount,7500);assert.equal(hit.proxyOwnerActor,1);assert.equal(hit.rank,rank);
  const x=target.x;send(match,1,"move",{x:origin[0]+500,y:origin[1]});
  replay(match,ticks(500+rank*500)-1);assert.equal(target.x,x);assert(isRooted(match,target));
  replay(match,1);assert(!isRooted(match,target));assert(target.x>x);
  match.clearOrder(target);target.idleAggro=false;target.x=hero.x+100*256;
  replay(match,10);assert.equal(events(match,"pitLordPitHit").length,1);
  report.ranks.push({rank,slot:1,castFrame:event.frame});
 }
 {
  const {match,hero,target}=fixture(1);
  const late=summon(match,target,300),immune=summon(match,target,250,{magicImmune:true}),forbidden=summon(match,target,210,{nativeBuffs:["A04R"]});
  late.x++;target.x=hero.x+301*256;
  const event=cast(match,hero,1,null,origin);
  replay(match,2);assert(isRooted(match,immune));assert.equal(immune.hp,immune.maxHp);assert(!isRooted(match,forbidden));
  replay(match,139);assert.equal(match.frame-event.frame,141);assert(!isRooted(match,late));
  late.x--;hero.skills[1]=4;
  replay(match,1);assert(isRooted(match,late));assert.equal(events(match,"pitLordPitHit").at(-1).rank,4);
  assert.equal(hero.skillState.pitLord.pits.length,0);
  target.x=hero.x+100*256;replay(match,3);assert(!isRooted(match,target));
 }
 report.cases.push("I35-I25-IO5-markers-CA1-current-rank-ensnare-attack-vs-walk-eval71-and-no-reentry");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(2,rank);
  assert(!match.canCast(hero,2));assert(!match.command({actor:0,type:"cast",arg:2}));
  assert(hasUnitAbility(match,target,"B01L"));
  const reduced=match.stats(target).min,base=match.stats(hero).min;
  target.x=hero.x+900*256+1;replay(match,1);
  const normal=match.stats(target).min;
  assert.equal(reduced,Math.floor(normal*(100-[18,26,34,42][rank-1])/100));
  assert(!hasUnitAbility(match,target,"B01L"));target.x--;replay(match,1);
  assert(hasUnitAbility(match,target,"B01L"));
  const creep=summon(match,target,925);match.killNoReward(hero,creep,"aura-creep");
  const current=hero.skillState.pitLord.aura,expires=match.frame+ticks(25000+5000*rank);
  assert.equal(current.bonuses[0].until,expires);
  assert.equal(match.stats(hero).min,base);
  const quarter=current.next-match.frame;
  assert(quarter>=1&&quarter<=5);
  replay(match,quarter-1);assert.equal(match.stats(hero).min,base);
  replay(match,1);assert.equal(match.stats(hero).min,base+5);
  replay(match,5-quarter);
  target.x=hero.x+925*256;match.killNoReward(hero,target,"aura-hero");
  replay(match,5);assert.equal(match.stats(hero).min,base+35);
  assert.equal(hero.skillState.nativeIntegers[783],35);
  for(const id of ["A17F","A17G","A17E"])assert(hasUnitAbility(match,hero,id));
  assert(kit.visuals(match,hero).some(v=>v.model===data.abilities.AIcd.caster.model&&v.target===hero.id));
  match.advance(expires-match.frame-1);replay(match,1);assert.equal(hero.skillState.nativeIntegers[783],30);
  replay(match,3);assert.equal(match.stats(hero).min,base+30);
  replay(match,6);assert.equal(match.stats(hero).min,base);
  report.ranks.push({rank,slot:2,deathExpiry:expires});
 }
 {
  const {match,hero,target}=fixture(2);
  const base=match.stats(hero).min;
  const outside=summon(match,target,925);outside.x++;
  const ignored=[outside,summon(match,hero,100),summon(match,target,120,{illusion:true}),summon(match,target,140,{nativeAbilities:["A04R"]})];
  for(const id of ["n0F5","H00J","N0MM"]){const unit=summon(match,target,100);unit.definition.id=id;ignored.push(unit);}
  for(const unit of ignored)match.killNoReward(hero,unit,"aura-excluded");
  replay(match,5);assert.equal(match.stats(hero).min,base);
  for(let i=0;i<103;i++)match.killNoReward(hero,summon(match,target,200),"aura-many");
  replay(match,5);assert.equal(match.stats(hero).min,base+3);
  match.killNoReward(target,hero,"aura-owner");replay(match,5);
  assert.equal(match.stats(hero).min,base);assert(!hasUnitAbility(match,target,"B01L"));
 }
 report.cases.push("AIcd-B01L-900-OZ5-925-filters-quarter-second-G21-nine-bits-independent-expiry-and-owner-death");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture(3,rank),destination=tower(match),end=ticks(6000-1000*rank);
  assert(!match.canCast(hero,3,target));assert(!match.canCast(hero,3,hero));
  assert(match.canCast(hero,3,destination));assert(!abilityAvailable(match,hero,5));
  const event=cast(match,hero,3,destination);
  assert(!abilityAvailable(match,hero,3)&&abilityAvailable(match,hero,5));
  assert(!hero.skillState.channel);
  assert(kit.visuals(match,hero).some(v=>v.model===data.abilities.A0R0.effect.model&&v.attachment==="overhead"));
  replay(match,18);assert(!kit.visuals(match,hero).some(v=>v.model===data.summonedUnits.h098.model));
  replay(match,1);assert(kit.visuals(match,hero).some(v=>v.model===data.summonedUnits.h098.model));
  destination.x-=100*256;
  replay(match,end-20);assert.equal(hero.x,origin[0]*256);
  const prior=target.x;replay(match,1);
  assert.equal(match.frame,event.frame+end);assert.equal(hero.x,destination.x);assert.equal(hero.y,destination.y);assert.equal(target.x,prior);
  assert.equal(hero.skillState.nativeIntegers[4406],1);
  assert(abilityAvailable(match,hero,3)&&!abilityAvailable(match,hero,5));
  const pan=events(match,"cameraPan").at(-1);
  assert.equal(pan.audienceActor,0);assert.equal(pan.x,destination.x/256);assert.equal(pan.y,destination.y/256);
  assert.equal(kit.visuals(match,hero).filter(v=>v.model===data.abilities.A0R0.portal.model).length,2);
  assert.equal(kit.visuals(match,hero).filter(v=>v.model===data.abilities.A0R0.arrival.model).length,2);
  replay(match,20);assert.equal(hero.skillState.nativeIntegers[4406],2);
  report.ranks.push({rank,slot:3,castFrame:event.frame,arrivalFrame:event.frame+end});
 }
 for(const reason of ["cancel","caster","target","additional","moving"]){
  const {match,hero,target}=fixture(3),far=tower(match,2500),near=tower(match,1100);
  const event=cast(match,hero,3,null,[origin[0]+1020,origin[1]]);
  assert.equal(hero.skillState.pitLord.rift.target,near.id);
  const old=hero.x,cooldown=hero.cooldowns[3];
  if(reason==="cancel"){
   send(match,0,"abilityOrder",{arg:5});replay(match,1);
   assert.equal(hero.cooldowns[5],match.frame+20);assert(!abilityAvailable(match,hero,5));
  }
  if(reason==="caster")match.damage(target,hero,hero.hp*2,"pure");
  if(reason==="target")match.killNoReward(target,near,"rift-target");
  if(reason==="additional"){
   hero.skills[1]=1;cast(match,hero,1,null,origin);
   assert(!kit.visuals(match,hero).some(v=>v.model===data.abilities.A0R0.effect.model));
   assert(abilityAvailable(match,hero,5));
  }
  if(reason==="moving"){send(match,0,"move",{x:origin[0]+100,y:origin[1]});replay(match,4);assert(hero.x>old);}
  replay(match,event.frame+100-match.frame);
  assert.equal(hero.cooldowns[3],cooldown);
  assert(!hero.skillState.pitLord.rift);assert(!abilityAvailable(match,hero,5));
  if(["moving","additional"].includes(reason))assert.equal(hero.x,near.x);
  else assert.equal(hero.x,old,reason);
  assert.notEqual(hero.x,far.x);
  if(["caster","target"].includes(reason)){
   const failure=events(match,"interfaceError").at(-1);assert.equal(failure.audienceActor,0);
   assert.equal(failure.text,data.abilities.A0R0.errors[reason].text);
  }
 }
 {
  const {match,hero}=fixture(3),mana=hero.mana;
  send(match,0,"groundCast",{arg:3,x:6100,y:6000});replay(match,2);
  assert.equal(hero.mana,mana);assert.equal(events(match,"interfaceError").at(-1).text,"No nearby target found");
  const edge=tower(match,4000);edge.x++;
  send(match,0,"groundCast",{arg:3,x:origin[0],y:origin[1]});replay(match,1);
  assert.equal(events(match,"interfaceError").length,2);edge.x--;
  send(match,0,"groundCast",{arg:3,x:origin[0],y:origin[1]});replay(match,1);
  assert(hero.windup);edge.hp=0;replay(match,12);assert(!hero.skillState?.pitLord?.rift);
  assert.equal(events(match,"interfaceError").length,3);
 }
 report.cases.push("IE5-IC5-IB5-C92-rift-radius-delay-availability-A2MB-I75-overhead-spell-and-death-gates");
 {
  const playerTeams=[0,0,0,0,0,1,1,1,1,1],match=new DotaMatch(grid,data,"duel",{playerTeams});
  for(const [actor,key]of ["sven","lich","axe","zeus","pitLord","sniper","ursa","lina","lion","bane"].entries()){
   send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();
  }
  const hero=match.hero(4);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const [index,unit]of match.players.entries()){
   const delta=[475,476,150,-150,0,200,2500,3000,3500,4000][index];
   Object.assign(unit,worldPoint(origin[0]+delta,origin[1]),{points:1,level:16,idleAggro:false,order:{type:"hold"},nextAttack:10000});
   match.updateVitals(unit);unit.mana=unit.maxMana;
  }
  match.hero(1).x=hero.x+475*256+1;match.hero(2).nativeBuffs=["A04R"];match.hero(3).ancient=true;
  match.unitBodies.invalidate();match.vision.update(match,true);
  const destination=tower(match),owned=summon(match,hero,150);
  send(match,4,"learn",{arg:3});match.advance();assert(!match.canCast(hero,3,owned));
  cast(match,hero,3,destination);replay(match,100);
  assert.deepEqual(events(match,"cameraPan").map(e=>e.audienceActor).sort(),[0,4]);
  for(const actor of [0,4])assert.equal(match.hero(actor).x,destination.x);
  for(const actor of [1,2,3,5])assert.notEqual(match.hero(actor).x,destination.x);
  assert.notEqual(owned.x,destination.x);
 }
 report.cases.push("actor-four-ten-seats-CU1-allied-hero-475-radius-and-individual-camera");
 for(const slot of [0,1,3]){
  const {match,hero,target}=fixture(slot);
  if(slot===3){tower(match,1700);hero.hp=Math.floor(hero.maxHp/3);}
  const operation=computerOrder(match,0);assert.equal(operation.arg,slot);assert(match.command(operation));
  match.advance(16);assert(events(match,"cast").some(e=>e.skill===slot));
  target.invisible=true;match.vision.update(match,true);
  assert(!["cast","groundCast"].includes(computerOrder(match,0)?.type));
 }
 assert.equal(report.ranks.length,15);assert(report.maxOperationBytes<=20);
 report.cases.push("ordinary-AI-casts-firestorm-pit-and-low-health-rift");
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"isolated/match.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
