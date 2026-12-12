import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";
import {createHash}from "node:crypto";
import {pathToFileURL}from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/chaos-knight/",base);
await mkdir(out,{recursive:true});
const isolated=process.env.DOTA_CHAOS_KNIGHT_ISOLATED==="1";
const report={passed:false,isolated,scope:"Chaos Knight actual compact commands, paired damage RNG, original illusions and replay",nativeRuntimeObserved:false,releaseReady:false,cases:[],maxOperationBytes:0,replayedFrames:0};
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const result=next(url,context);
   if(url!==registry)return result;
   const source=Buffer.from(result.source).toString();
   if(/\bchaosKnight:\s*chaosKnightKit\b/.test(source))return result;
   assert(source.includes("export const heroKeys="));
   return {...result,source:'import {chaosKnightKit}from "./chaos-knight.mjs";\n'+source.replace("export const heroKeys=","kits.chaosKnight=chaosKnightKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {isPaused}=await import("../shared/status.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 assert(heroes.includes("chaosKnight"),"Register original U00A before Chaos Knight actual Match acceptance");
 const {chaosKnightKit:kit}=await import("../shared/hero-kits/chaos-knight.mjs");
 const original=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base));
 const data=JSON.parse(original),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 if(isolated&&!data.heroes.chaosKnight){
  const profile=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.chaosKnight=profile.hero;
  Object.assign(data.abilities,profile.abilities);
  Object.assign(data.summonedUnits,profile.summonedUnits);
  Object.assign(data.explicitSounds,profile.explicitSounds);
 }
 assert.equal(data.heroes.chaosKnight.id,"U00A");
 Object.assign(report,{ruleVersion,roster:Object.keys(data.heroes).length,baseCombatSha256:createHash("sha256").update(original).digest("hex")});
 function send(match,actor,type,fields={}){
  const input=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,input.byteLength);
  assert(match.apply(decodeOperation(input)),type);
 }
 function replay(match,count){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:match.playerTeams});
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));assert.equal(match.checksum(),peer.checksum());
  for(let i=0;i<count;i++){match.advance();peer.advance();report.replayedFrames++;assert.equal(match.checksum(),peer.checksum(),"frame "+match.frame);}
 }
 function fixture(skills=[0,0,0,0],seed=1){
  const match=new DotaMatch(grid,data,"duel",{playerTeams:[0,0,1]});
  for(const [actor,key]of ["sven","chaosKnight","sniper"].entries()){send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();}
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(1),target=match.hero(2),ally=match.hero(0);
  for(const [unit,x]of [[hero,-960],[target,-660],[ally,-1480]]){
   Object.assign(unit,worldPoint(x,832),{level:16,points:0,idleAggro:false,order:{type:"hold"},gold:0});
   match.updateVitals(unit);unit.hp=unit.maxHp=1000000;unit.mana=unit.maxMana=1000000;
  }
  hero.skills=[...skills];match.seed=seed;match.unitBodies.invalidate();match.vision.update(match,true);
  return {match,hero,target,ally};
 }
 function cast(match,hero,arg,target=null){
  const previous=match.eventId;
  send(match,hero.actor,"cast",{arg,target:target?.id??0});
  for(let i=0;i<32;i++){
   match.advance();
   const event=match.events.find(entry=>entry.n>previous&&entry.kind==="cast"&&entry.source===hero.id&&entry.skill===arg);
   if(event)return event.frame;
  }
  assert.fail("cast "+arg);
 }
 const images=(match,hero)=>[...match.units.values()].filter(unit=>unit.illusion&&unit.ownerHeroId===hero.id&&unit.hp>0);
 for(const slot of [0,1,2,3]){
  const {match,hero}=fixture();hero.points=4;
  for(const [index,level]of (slot===3?[6,11,16]:[1,3,5,7]).entries()){
   hero.level=level-1;assert(!match.command({actor:1,type:"learn",arg:slot}));
   hero.level=level;send(match,1,"learn",{arg:slot});replay(match,1);assert.equal(hero.skills[slot],index+1);
  }
 }
 report.cases.push("15 actual learned ranks with adjacent levels");
 for(const slot of [0,1]){
  const {match,hero,ally,target}=fixture([1,1,0,0]);
  for(const unit of [hero,ally,...match.structures])assert(!match.canCast(hero,slot,unit));
  for(const field of ["hidden","invulnerable","magicImmune","mechanical","ward"]){
   target[field]=true;assert(!match.canCast(hero,slot,target),field);delete target[field];
  }
  target.nativeAbilities=["Aloc"];assert(!match.canCast(hero,slot,target));target.nativeAbilities=[];
  assert(match.canCast(hero,slot,target));
 }
 report.cases.push("Original target classes, allegiance, visibility, invulnerability, locust and spell immunity");
 for(let rank=1;rank<=4;rank++){
  const bands=data.abilities.A055.levels[rank-1].bands,seen=new Set();
  for(let seed=1;seed<=18&&seen.size<bands.length;seed++){
   const {match,hero,target}=fixture([rank,0,0,0],seed),mana=hero.mana,hp=target.hp;
   const at=cast(match,hero,0,target),bolt=match.effects.find(entry=>entry.skill===0);
   match.clearOrder(hero);hero.idleAggro=false;
   assert.equal(hero.cooldowns[0],at+200);assert.equal(hero.mana,mana-14000);
   assert.equal(bolt.projectile.model,"war3mapimported\\chaosbolt.mdx");assert.equal(bolt.speed,1000);
   const proxy=match.units.get(bolt.proxy);
   assert.equal(proxy.key,"e00E");assert(proxy.hidden&&proxy.invulnerable&&!proxy.controllable);
   assert.equal(proxy.skillState.nativeAbilityLevels.A04U,bolt.stunSeconds);
   assert.equal(proxy.skillState.chaosOrder.order,"thunderbolt");
   assert.equal(bolt.deadline,at+200);
   assert.equal(target.hp,hp);assert.equal(target.stunUntil,0);
   const band=bands.find(([duration])=>duration===bolt.stunSeconds);
   assert(band&&bolt.amount>=band[1]*100&&bolt.amount<=band[2]*100);
   seen.add(bolt.stunSeconds);
   replay(match,5);assert.equal(target.hp,hp);assert.equal(target.stunUntil,0);
   replay(match,1);
   const hit=match.events.find(entry=>entry.kind==="chaosBoltImpact");assert(hit);
   const burst=match.events.find(entry=>entry.kind==="impact"&&entry.source===hero.id);
   assert.equal(burst?.frame,hit.frame);assert.equal(burst?.skill,0);assert.equal(burst?.target,target.id);
   assert.equal(target.stunUntil,hit.frame+bolt.stunSeconds*20);
   assert.equal(hp-target.hp,Math.floor(bolt.amount*75/100));
   const tags=match.events.filter(entry=>entry.kind==="chaosBoltText");
   assert.deepEqual(tags.map(entry=>entry.text),[String(bolt.stunSeconds),"+"+Math.floor(bolt.amount/100)]);
   assert.deepEqual(tags.map(entry=>entry.floatingText.height),[64,10]);
   replay(match,target.stunUntil-match.frame-1);assert(target.stunUntil>match.frame);
   replay(match,1);assert(target.stunUntil<=match.frame);
  }
  assert.equal(seen.size,bands.length);
 }
 report.cases.push("All 12 GM4 inverse random bands, real projectile arrival, GL4 tags, damage and stun expiry");
 for(const gate of ["disjoint","block","immune","dead","expired"]){
  const {match,hero,target}=fixture([4,0,0,0]);
  if(gate==="block")target.skillState.buffs=["B0BI"];
  cast(match,hero,0,target);match.clearOrder(hero);hero.idleAggro=false;
  if(gate==="disjoint")match.disjoint(target);
  if(gate==="immune")target.magicImmune=true;
  if(gate==="dead"){target.hp=0;target.respawn=10000;}
  if(gate==="expired"){
   const bolt=match.effects.find(entry=>entry.skill===0);
   Object.assign(target,worldPoint(7400,7200));
   assert((target.x-bolt.x)**2+(target.y-bolt.y)**2>(bolt.speed*256*10)**2);
   replay(match,bolt.deadline-match.frame);
   Object.assign(target,{x:bolt.x,y:bolt.y});
  }
  replay(match,12);assert(!match.events.some(entry=>entry.kind==="chaosBoltImpact"),gate);
 }
 report.cases.push("Bolt invalidation and blocked arrival");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0],rank),mana=hero.mana,x=hero.x,baseMin=match.stats(hero).min;
  const at=cast(match,hero,1,target);
  assert.equal(hero.mana,mana-5000);assert.equal(hero.cooldowns[1],at+[480,360,240,120][rank-1]);
  assert(hero.x>=x+90*256&&hero.x<=x+240*256);assert.equal(hero.x-target.x,25*256);assert.equal(hero.y,target.y);
  assert.equal(hero.order?.type,"attack");assert.equal(hero.order.target,target.id);
  assert.equal(match.stats(hero).min,baseMin+[60,80,100,120][rank-1]);assert.equal(target.skillState.nativeIntegers[4405],1);
  const bits=data.abilities.A0RW.bits.filter(entry=>hero.nativeAbilities.includes(entry.id));
  assert.equal(bits.reduce((sum,entry)=>sum+entry.bonus,0),[60,80,100,120][rank-1]);
  const sounds=match.events.filter(entry=>entry.kind==="skillSound"&&entry.key==="chaosKnightRift");
  assert.deepEqual(sounds.map(entry=>[entry.frame,entry.source,entry.pitchMilli]),[[at-2,hero.id,1600],[at,target.id,1600]]);
  assert.equal(match.corpses.filter(entry=>entry.model===data.summonedUnits.h06J.model).length,3);
  const visual=kit.visuals(match,hero).find(entry=>entry.model===data.abilities.A0RW.special.model);
  assert.equal(visual?.begin,at);assert.equal(visual?.kind,"ground");
  replay(match,20);assert.equal(target.skillState.nativeIntegers[4405],2);
  assert.equal(match.stats(hero).min,baseMin+[60,80,100,120][rank-1]);
  replay(match,4);assert.equal(match.stats(hero).min,baseMin);assert(!bits.some(entry=>hero.nativeAbilities.includes(entry.id)));
 }
 {
  const {match,hero,target}=fixture([0,4,0,0]);hero.nativeAbilities=["AInv"];
  Object.assign(target,worldPoint(-960,1100));match.vision.update(match,true);
  cast(match,hero,1,target);
  assert.equal(hero.facing,-1571);assert.equal(target.facing,1571);assert.equal(hero.y-target.y,25*256);
  match.damage(target,hero,hero.maxHp,"pure");
  assert.deepEqual(hero.nativeAbilities,["AInv"]);assert(!hero.skillState.attackBonuses.some(entry=>entry.ability==="A0RW"));
 }
 {
  const {match,hero,target}=fixture([0,4,0,0]);const x=hero.x;
  const roshan=match.spawnSummoned(target,data.roshan.unit,[-700,832]);roshan.idleAggro=false;
  const before=roshan.x;
  cast(match,hero,1,roshan);assert.equal(roshan.x,before);assert.notEqual(hero.x,x);
  assert(!hero.skillState.attackBonuses?.some(entry=>entry.ability==="A0RW"));
 }
 {
  const {match,hero,target}=fixture([0,1,0,0]);const old=[hero.x,hero.y];
  send(match,1,"cast",{arg:1,target:target.id});match.advance();
  send(match,1,"hold");replay(match,7);assert.deepEqual([hero.x,hero.y],old);
  assert(match.events.some(entry=>entry.kind==="skillSound"&&entry.source===hero.id&&entry.key==="chaosKnightRift"));
  assert(!match.events.some(entry=>entry.kind==="cast"&&entry.source===hero.id));
 }
 report.cases.push("Four GR4 rifts, GS4 timed bonus, SCI marker, two CC cues and interrupted cast callback");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0]);Object.assign(target,worldPoint(-850,832));
  let critical=false,normal=false;
  for(let i=0;i<72&&(!critical||!normal);i++){
   const hit=match.launchAttack(hero,target);
   if(!hit.critical){normal=true;continue;}
   const event=match.events.findLast(entry=>entry.kind==="critical"&&entry.source===hero.id);
   assert.equal(hit.critical,[15000,20000,25000,30000][rank-1]);assert.equal(hit.amount,Math.floor(event.baseAmount*hit.critical/10000));critical=true;
  }
  assert(critical&&normal);assert(hero.skillState.nativeCriticalPrd?.A03N);
 }
 report.cases.push("A03N real ordinary attacks, shared PRD state and all multipliers");
 for(const rank of [1,2,3])for(const seed of [1,2]){
  const {match,hero,target}=fixture([0,0,4,rank],seed),mana=hero.mana;
  const at=cast(match,hero,3);
  assert.equal(hero.mana,mana-[12500,20000,27500][rank-1]);assert.equal(hero.cooldowns[3],at+2800);
  assert(hero.hidden&&hero.invulnerable&&isPaused(match,hero));assert.equal(hero.skillState.nativeIntegers[4422],1);
  assert.equal(hero.disjointGeneration,1);assert(kit.visuals(match,hero).some(entry=>entry.model===data.abilities.A03O.caster.model));
  replay(match,4);assert.equal(hero.skillState.nativeIntegers[4422],2);
  replay(match,5);assert.equal(images(match,hero).length,0);
  replay(match,1);assert.equal(images(match,hero).length,rank);assert(!hero.hidden&&!hero.invulnerable&&!isPaused(match,hero));
  const missile=kit.visuals(match,hero).find(entry=>entry.model===data.abilities.A03O.missile.model);
  assert.equal(missile?.kind,"projectile");assert.equal(missile?.begin,at+10);
  assert.deepEqual([missile.x,missile.y],[hero.x,hero.y]);
  const first=images(match,hero)[0];
  assert.equal(missile.until-missile.begin,Math.ceil(Math.hypot(first.x-hero.x,first.y-hero.y)/(50*256)));
  replay(match,3);
  const copies=images(match,hero),extra=seed===1?1:0;
  assert.equal(copies.length,rank+extra);
  assert.equal(copies.filter(unit=>unit.skillState.buffs.includes("B012")).length,rank);
  assert.equal(copies.filter(unit=>unit.skillState.buffs.includes("B0H8")).length,extra);
  assert.equal(kit.visuals(match,hero).filter(entry=>entry.model===data.abilities.A03N.weapon.model).length,1+rank+extra);
  for(const unit of copies){
   assert(unit.controllable&&unit.illusion);assert.equal(unit.ownerActor,1);assert.equal(unit.playerColor,hero.playerColor);
   assert.equal(match.blueprint(unit).model,data.heroes.chaosKnight.model);
   assert.equal(unit.expires,unit.bornAt+840);
   assert.equal(unit.hp,hero.hp);assert.equal(unit.maxHp,hero.maxHp);assert.equal(unit.maxMana,hero.maxMana);
   assert.equal(match.stats(unit).min,match.stats(hero).min);assert.equal(match.stats(unit).max,match.stats(hero).max);
   assert.equal(match.damage(target,unit,1000,"pure"),2000);
   assert.equal(match.damage(target,unit,1000,"magic"),1500);
  }
  const image=copies[0],before=image.x;
  send(match,1,"move",{x:-1700,y:832});
  assert(!match.command({actor:0,type:"unitMove",unit:image.id,x:-600,y:832}));
  send(match,1,"unitMove",{unit:image.id,x:-600,y:832});replay(match,3);assert.notEqual(image.x,before);
  Object.assign(target,{x:image.x+64*256,y:image.y});
  send(match,1,"unitAttack",{unit:image.id,target:target.id});replay(match,20);
  assert(image.skillState.nativeCriticalPrd?.A03N,"owned attack roll must use image PRD");
  assert(!hero.skillState.nativeCriticalPrd?.A03N);
  const ordinary=match.spawnSummoned(hero,data.creeps.sentinel.melee,[-800,832],{controllable:true});
  ordinary.idleAggro=false;
  assert.equal(match.damage(target,ordinary,1000,"pure"),1000);
  Object.assign(ordinary,{x:target.x-64*256,y:target.y});
  assert(match.launchAttack(ordinary,target));assert(!ordinary.skillState?.nativeCriticalPrd);
  if(rank===1&&seed===1){
   for(const unit of [hero,...copies]){match.clearOrder(unit);unit.idleAggro=false;}
   replay(match,image.expires-match.frame-1);assert(image.hp>0);replay(match,1);assert.equal(image.hp,0);
   assert(kit.visuals(match,hero).some(entry=>entry.model===data.abilities.A03O.death.model));
   replay(match,3);assert.equal(images(match,hero).length,0);
  }
 }
 report.cases.push("AOmi three ranks and both H14 outcomes, 500/650 ms deadlines, real ownership, separate PRD, damage and expiry");
 {
  const {match,hero,target}=fixture([0,4,3,3],2);
  cast(match,hero,3);replay(match,14);
  const [inside,boundary,outside]=images(match,hero);
  Object.assign(target,{x:hero.x+300*256,y:hero.y});
  for(const [index,image]of [inside,boundary,outside].entries()){
   match.clearOrder(image);image.idleAggro=false;image.x=hero.x+1400*256+index-1;image.y=hero.y;
  }
  match.vision.update(match,true);
  cast(match,hero,1,target);
  for(const image of [inside,boundary]){
   assert.equal(image.x,target.x);assert.equal(image.y,target.y);assert.equal(image.order?.target,target.id);
  }
  assert.notEqual(outside.x,target.x);
  const checksum=match.checksum();kit.visuals(match,hero);assert.equal(checksum,match.checksum());
 }
 report.cases.push("GT4 image movement at original radius and neighboring fixed256 coordinates");
 for(const slot of [0,1,3]){
  const skills=[0,0,0,0];skills[slot]=1;
  const {match,hero}=fixture(skills);const op=computerOrder(match,1);
  assert.equal(op?.actor,1);assert.equal(op?.type,"cast");assert.equal(op?.arg,slot);
  send(match,1,"cast",{arg:slot,target:op.target??0});replay(match,10);assert(match.events.some(event=>event.kind==="cast"&&event.source===hero.id&&event.skill===slot));
 }
 report.cases.push("AI issues all three available spells with original seat and current visibility");
 if(process.env.DOTA_CHAOS_KNIGHT_DUEL==="1"){
  const match=new DotaMatch(grid,data,"duel"),counts={},commands=[],snapshots=[];
  let peer=null,last=0,until=0;
  function step(op){
   const bytes=encodeOperation({...op,sequence:match.sequences[op.actor]+1,frame:match.frame+1});
   report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
   commands.push(Buffer.from(bytes));assert(match.apply(decodeOperation(bytes)));
   if(peer)assert(peer.apply(decodeOperation(bytes)));
  }
  for(const [actor,key]of ["chaosKnight","sven"].entries()){
   step({actor,type:"pick",arg:heroes.indexOf(key)});match.advance();
  }
  while(match.phase!=="ended"&&match.frame<108000){
   if(match.frame%10===0)for(const actor of [0,1]){
    const op=computerOrder(match,actor);
    if(op)step(op);
   }
   match.advance();
   if(peer){
    peer.advance();report.replayedFrames++;assert.equal(peer.checksum(),match.checksum());
    if(match.frame>=until)peer=null;
   }
   for(const event of match.events)if(event.n>last){
    last=event.n;
    if(!event.kind.startsWith("chaos")&&!(event.kind==="critical"&&event.skill===2))continue;
    counts[event.kind]=(counts[event.kind]??0)+1;
    if(!peer&&!snapshots.some(entry=>entry.kind===event.kind)&&snapshots.length<5){
     peer=new DotaMatch(grid,data,"duel");peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
     assert.equal(peer.checksum(),match.checksum());until=match.frame+120;
     snapshots.push({frame:match.frame,kind:event.kind,checksum:match.checksum()});
    }
   }
  }
  report.duel={accelerated:true,frames:match.frame,waves:match.wave,skills:match.hero(0).skills,counts,winner:match.winner,operations:commands.length,checksum:match.checksum(),snapshots};
  await writeFile(new URL(isolated?"isolated-operations.bin":"operations.bin",out),Buffer.concat(commands));
  assert.equal(match.phase,"ended");assert(match.structures.some(unit=>unit.role==="ancient"&&unit.hp===0&&unit.team!==match.winner));
  assert(counts.chaosBoltImpact>0&&counts.chaosRift>0&&counts.chaosImage>0&&counts.critical>0);
  assert(match.hero(0).skills.every(rank=>rank>0));
  peer=null;step({actor:0,type:"restart"});match.advance();
  assert.equal(match.phase,"picking");assert.equal(match.scriptUnitReferences.length,0);
  assert(match.structures.every(unit=>unit.hp===unit.maxHp));report.duel.restarted=true;
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{
 await writeFile(new URL(isolated?"isolated-match.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
