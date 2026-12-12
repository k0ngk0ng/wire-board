import assert from "node:assert/strict";
import {mkdir,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {loadCandidate,parseCandidate} from "./bristleback_clinkz_candidate.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/bristleback/",base);
await mkdir(out,{recursive:true});
const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
const options=parseCandidate();
const {isolated}=options;
if(isolated)registerHooks({load(url,context,nextLoad){
 const loaded=nextLoad(url,context);
 if(url!==registry)return loaded;
 const source=String(loaded.source);
 if(/\bbristleback\s*:\s*bristlebackKit\b/.test(source))return loaded;
 assert(source.includes("export const heroKeys="));
 return {...loaded,source:source.replace("export const heroKeys=",'import {bristlebackKit} from "./bristleback.mjs";\nkits.bristleback=bristlebackKit;\nexport const heroKeys=')};
}});
const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
const {heroVisuals,heroKit}=await import("../shared/hero-kits/registry.mjs");
const {heroes,worldPoint}=await import("../shared/combat-rules.mjs");
const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
const registered=!isolated&&heroes.includes("bristleback");
const report={passed:false,nativeRuntimeObserved:false,registeredInSource:registered,ruleVersion,replayedFrames:0,maxOperationBytes:0,cases:[]};
try{
 const {data,grid,input}=await loadCandidate(options,["bristleback"],heroes);
 report.inputs=input;
 assert.equal(heroKit("bristleback"),(await import("../shared/hero-kits/bristleback.mjs")).bristlebackKit);
 report.replayChecks=[];
 function send(match,actor,type,fields={}){
  const bytes=encodeOperation({...fields,actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));match.advance();
 }
 function fixture(){
  const match=new DotaMatch(grid,data,"duel");for(const [actor,key] of ["bristleback","sniper"].entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(0),target=match.hero(1);
  for(const [unit,x] of [[hero,-960],[target,-860]]){
   Object.assign(unit,worldPoint(x,832),{level:16,points:20,idleAggro:false,order:{type:"hold"}});match.updateVitals(unit);unit.mana=unit.maxMana;unit.hp=unit.maxHp;
  }
  match.vision.update(match,true);return {match,hero,target};
 }
 function learn(match,hero,slot,count=1){for(let i=0;i<count;i++){const old=hero.skills[slot];send(match,hero.actor,"learn",{arg:slot});assert.equal(hero.skills[slot],old+1);}}
 function cast(match,hero,slot,target=0){
  const old=match.eventId;send(match,hero.actor,"cast",{arg:slot,target});
  for(let i=0;i<60;i++){if(match.events.some(event=>event.n>old&&event.kind==="cast"&&event.source===hero.id&&event.skill===slot))return;match.advance();}assert.fail("actual cast failed");
 }
 function replay(match,count){
  const other=new DotaMatch(grid,data,"duel");other.restore(JSON.parse(JSON.stringify(match.checkpoint())));assert.equal(other.checksum(),match.checksum());
  const start=match.frame;for(let i=0;i<count;i++){match.advance();other.advance();assert.equal(other.checksum(),match.checksum());report.replayedFrames++;}
  report.replayChecks.push({start,end:match.frame,checksum:match.checksum()});
 }
 {
  const {match,hero,target}=fixture();const x=hero.x;send(match,0,"move",{x:-1030,y:832});for(let i=0;i<30&&hero.x===x;i++)match.advance();assert.notEqual(hero.x,x);send(match,0,"stop");hero.idleAggro=false;
  send(match,0,"attack",{target:target.id});for(let i=0;i<80&&!match.events.some(e=>e.kind==="strike"&&e.source===hero.id);i++)match.advance();
  assert(match.events.some(e=>e.kind==="strike"&&e.source===hero.id));assert(target.hp<target.maxHp);replay(match,5);
  report.cases.push("original-H008-pick-packed-move-stop-ordinary-melee-attack-and-JSON-replay");
 }
 {
  const {match,hero,target}=fixture();learn(match,hero,0,4);learn(match,hero,1,4);learn(match,hero,3);
  assert(!match.canCast(hero,0,hero));assert(!match.canCast(hero,2));assert(!match.canCast(hero,3));
  target.skillState.buffs=[data.abilities.A0FW.blockIndicators[0]];cast(match,hero,0,target.id);assert(!target.skillState.bristlebackGoo);assert.equal(hero.skillState.bristleback.warTimers.length,1);target.skillState.buffs=[];
  for(let index=0;index<5;index++){
   while(hero.cooldowns[0]>match.frame)match.advance();cast(match,hero,0,target.id);
   replay(match,6);assert.equal(target.skillState.bristlebackGoo.rank,13+Math.min(index,3));
  }
  assert.equal(hero.skillState.bristleback.warTimers.length,6);
  assert.equal(hero.skillState.attackBonuses.find(entry=>entry.ability==="G21").damageHundredths,10000);
  assert.equal(target.skillState.slows.find(entry=>entry.buff==="B02U").moveBasisPoints,6800);
  assert.equal(target.skillState.armorBonuses.find(entry=>entry.buff==="B02U").armorHundredths,-800);
  assert.equal(target.skillState.bristlebackGoo.sourcePlayer,1);replay(match,285);
  assert.equal(hero.skillState.bristleback.warTimers.length,0);assert(!target.skillState.buffs.includes("B02U"));
  report.cases.push("Goo-spell-block-original-target-owned-e02E-projectile-13-to16-refresh-capped-rank-and-independent-overcap-Warpath-timers");
 }
 {
  const {match,hero,target}=fixture();learn(match,hero,1,4);learn(match,hero,3);cast(match,hero,1);
  const spells=()=>match.events.filter(e=>e.kind==="bristlebackQuill"&&e.target===target.id);
  assert.equal(spells().at(-1).rawHundredths,8000);assert.notEqual(spells().at(-1).source,hero.id);
  assert.equal(match.units.get(spells().at(-1).source).key,"e00E");assert(match.units.get(spells().at(-1).source).hidden);
  while(hero.cooldowns[1]>match.frame)match.advance();cast(match,hero,1);assert.equal(spells().at(-1).rawHundredths,10800);
  replay(match,281);assert.equal(hero.skillState.bristleback.quills.length,0);
  report.cases.push("actual-A0GP-e00E-source-AF2-entry-reused-28-stack-and-independent-14second-expiry");
 }
 {
  const {match,hero,target}=fixture();learn(match,hero,1);learn(match,hero,2,2);learn(match,hero,3);hero.hp=hero.maxHp-70000;hero.facing=Math.round(Math.PI*1000);
  const mana=hero.mana,cd=hero.cooldowns[1],initial=hero.hp;
  match.damage(target,hero,25000,"pure");assert.equal(hero.hp,initial-19000);assert(!match.events.some(e=>e.kind==="bristlebackAutoQuill"));
  match.damage(target,hero,10000,"pure");assert(match.events.some(e=>e.kind==="bristlebackAutoQuill"));
  assert.equal(hero.skillState.bristleback.rearAccumulationBits,0);assert.equal(hero.mana,mana);assert.equal(hero.cooldowns[1],cd);
  assert.equal(hero.skillState.bristleback.warTimers.length,0);assert(match.events.some(e=>e.kind==="bristlebackQuill"&&e.target===target.id));replay(match,30);
  report.cases.push("two-real-pre-life-damage-events-registered-on-learn-rear-recovery-strict-trigger-proxy-free-spray-and-checkpoint");
 }
 {
  const {match,hero,target}=fixture();learn(match,hero,1);learn(match,hero,2,4);hero.hp=hero.maxHp-20000;hero.facing=Math.round(Math.PI*1000);
  const words=new DataView(new ArrayBuffer(4));words.setFloat32(0,190);hero.skillState.bristleback.rearAccumulationBits=words.getUint32(0);
  match.damage(target,hero,10000,"pure");words.setFloat32(0,250);assert.equal(hero.skillState.bristleback.rearAccumulationBits,words.getUint32(0));
  assert(!match.events.some(e=>e.kind==="bristlebackAutoQuill"));
  send(match,1,"attack",{target:hero.id});for(let i=0;i<80&&!match.events.some(e=>e.kind==="bristlebackAutoQuill");i++)match.advance();
  assert(match.events.some(e=>e.kind==="bristlebackAutoQuill"));replay(match,20);
  report.cases.push("strict-250-equality-held-before-natural-ranged-weapon-backswing-crosses-threshold-and-casts");
 }
 {
  const {match,hero,target}=fixture();learn(match,hero,1,4);target.hp=target.maxHp=1000000;
  for(const distance of [651,650]){
   Object.assign(target,worldPoint(-960+distance,832));const previous=match.eventId;
   cast(match,hero,1);assert.equal(match.events.some(e=>e.n>previous&&e.kind==="bristlebackQuill"&&e.target===target.id),distance===650);
   while(hero.cooldowns[1]>match.frame)match.advance();
  }
  target.magicImmune=true;cast(match,hero,1);assert(match.events.some(e=>e.kind==="bristlebackQuill"&&e.target===target.id&&e.rawHundredths===10800));
  assert(heroVisuals(match).some(e=>e.model===data.abilities.A0GP.effect.model));
  target.magicImmune=false;while(hero.cooldowns[1]>match.frame)match.advance();
  Object.assign(target,worldPoint(-260,832));const eventBefore=match.eventId;cast(match,hero,1);
  assert(heroVisuals(match).some(e=>e.model===data.abilities.A0GP.missile.model&&e.kind==="projectile"));
  assert(!match.events.some(e=>e.kind==="bristlebackQuill"&&e.n>eventBefore));
  replay(match,20);assert(!heroVisuals(match).some(e=>e.model===data.abilities.A0GP.missile.model));
  report.cases.push("script-spray-inclusive-radius650-651-exclusion-and-magic-immune-physical-stacks");
 }
 {
  const {match,hero,target}=fixture();learn(match,hero,2,4);hero.facing=Math.round(Math.PI*1000);target.hp=target.maxHp=1000000;
  for(const rawHundredths of [0,2800]){
   match.damage(target,hero,42000,"pure");const auto=match.events.filter(e=>e.kind==="bristlebackAutoQuill").at(-1);
   assert.equal(auto.requestedRank,0);assert.equal(auto.nativeRank,1);const carrier=match.units.get(auto.source);assert.equal(carrier.mana,carrier.maxMana-3500);
   const hit=match.events.filter(e=>e.kind==="bristlebackQuill"&&e.target===target.id).at(-1);assert.equal(hit.rawHundredths,rawHundredths);assert.notEqual(hit.source,auto.source);
  }
  replay(match,8);report.cases.push("original-zero-request-clamped-to-rank1-on-proxy-zero-hero-base-then-28-stack-without-learning-spray");
 }
 {
  const {match,hero,target}=fixture();learn(match,hero,1,4);learn(match,hero,2,4);hero.facing=Math.round(Math.PI*1000);target.hp=target.maxHp=1000000;hero.hp=hero.maxHp=1000000;
  for(let index=0;index<14;index++)match.damage(target,hero,42000,"pure");
  const hits=match.events.filter(e=>e.kind==="bristlebackQuill"&&e.target===target.id);
  assert(hits.some(hit=>hit.rawHundredths===38800));assert.equal(hits.at(-1).rawHundredths,40000);
  assert.equal(hero.skillState.bristleback.quills.length,14);replay(match,280);assert.equal(hero.skillState.bristleback.quills.length,0);
  report.cases.push("fourteen-independent-rear-triggered-sprays-reaching-clamped-400-damage-and-simultaneous-group-expiry");
 }
 {
  const {match,hero,target}=fixture();learn(match,hero,0);learn(match,hero,3);
  const pet=match.spawnSummoned(target,data.creeps.scourge.melee,[-800,832],{controllable:false});
  pet.idleAggro=false;match.vision.update(match,true);cast(match,hero,0,target.id);replay(match,5);
  const owned=()=>[...match.units.values()].filter(unit=>unit.key==="e02E"&&unit.hp>0);
  assert.equal(owned().length,1);const first=owned()[0];assert.equal(first.ownerActor,target.actor);
  while(hero.cooldowns[0]>match.frame)match.advance();cast(match,hero,0,pet.id);replay(match,8);
  assert.equal(first.hp,0);assert.equal(owned().length,1);const second=owned()[0];assert.notEqual(second.id,first.id);
  const lease=pet.skillState.bristlebackGoo;assert.equal(lease.until-lease.begin,200);assert.equal(target.skillState.bristlebackGoo.rank,1);
  while(hero.cooldowns[0]>match.frame)match.advance();cast(match,hero,0,target.id);replay(match,8);
  assert.equal(owned()[0].id,second.id);assert.equal(target.skillState.bristlebackGoo.rank,2);
  const deadline=hero.skillState.bristleback.warTimers[0];learn(match,hero,3);
  assert.equal(hero.skillState.attackBonuses.find(entry=>entry.ability==="G21").damageHundredths,6000);
  replay(match,deadline-match.frame);assert.equal(hero.skillState.attackBonuses.find(entry=>entry.ability==="G21").damageHundredths,5000);
  assert.equal(hero.skillState.speedBonuses.find(entry=>entry.buff==="B04M").moveBasisPoints,800);
  report.cases.push("OL3-owner-enumeration-replaces-target-player-proxy-on-second-unit-then-reuses-it-for-old-mark-plus-10second-creep-duration-and-live-ultimate-rank-on-expiry");
 }
 {
  const {match,hero,target}=fixture();learn(match,hero,2);learn(match,hero,0);learn(match,hero,3);
  const structure={...data.creeps.scourge.melee,unitTypes:["structure"],targetTypes:["ground","structure"]};
  const attacker=match.spawnSummoned(target,structure,[-860,832],{controllable:false});attacker.idleAggro=false;
  hero.hp=20000;hero.facing=Math.round(Math.PI*1000);match.damage(attacker,hero,10000,"pure");assert.equal(hero.hp,10000);assert.equal(hero.skillState.bristleback.rearAccumulationBits,0);
  cast(match,hero,0,target.id);while(hero.cooldowns[0]>match.frame)match.advance();cast(match,hero,0,target.id);
  const current=hero.skillState.bristleback,deadline=current.warTimers[0];
  const first=match.units.get(current.warProxy);match.units.delete(first.id);
  const another=match.spawnSummoned(hero,data.summonedUnits.e00X,[0,0],{controllable:false});
  replay(match,deadline-match.frame);assert(!match.units.has(another.id));assert.equal(current.warCount,2);
  assert.equal(hero.skillState.attackBonuses.find(entry=>entry.ability==="G21").damageHundredths,2000);
  report.cases.push("native-structure-class-exclusion-and-O43-missing-proxy-discards-replacement-e00X-without-saving-decrement");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}catch(error){report.failure=error.message;throw error;}
finally{await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
