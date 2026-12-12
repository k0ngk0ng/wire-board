import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,armorDamage}from "../shared/combat-rules.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";
import {isPaused}from "../shared/status.mjs";
import {detectedTo}from "../shared/detection.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/native-bash-runtime/",base);
await mkdir(out,{recursive:true});
const report={passed:false,ruleVersion,scope:"Registered Match melee Bash, Chronosphere and Backtrack. Simulation timing, RNG and damage adapters only.",nativeRuntimeObserved:false,releaseReady:false,maxOperationBytes:0,cases:[]};
try{
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base)));
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function send(match,type,fields={}){
  const actor=fields.actor??0;
  const bytes=encodeOperation({actor,type,...fields,sequence:match.sequences[actor]+1,frame:match.frame+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)),type);
 }
 function fixture(key){
  assert(heroes.includes(key)&&data.heroes[key],"Missing actual registration for "+key);
  const match=new DotaMatch(grid,data,"duel");
  for(const [actor,name]of [[0,key],[1,"sniper"]]){
   send(match,"pick",{actor,arg:heroes.indexOf(name)});
   match.advance();
  }
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const source=match.hero(0),target=match.hero(1);
  for(const unit of [source,target]){
   Object.assign(unit,worldPoint(unit===source?-960:-860,832),{level:16,points:16,idleAggro:false,order:{type:"hold"}});
   match.updateVitals(unit);
  }
  target.maxHp=target.hp=2000000;
  match.vision.update(match,true);
  return {match,source,target};
 }
 function learn(match,slot,rank){
  for(let n=0;n<rank;n++){
   send(match,"learn",{arg:slot});
   match.advance();
   assert.equal(match.hero(0).skills[slot],n+1);
  }
 }
 function replay(match,frames){
  const peer=new DotaMatch(grid,data,"duel");
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  for(let n=0;n<frames;n++){
   match.advance();
   peer.advance();
   assert.equal(peer.checksum(),match.checksum());
  }
 }
 function until(match,predicate,maximum=60){
  for(let n=0;n<maximum&&!predicate();n++)match.advance();
  assert(predicate(),"Expected effect did not occur within "+maximum+" frames");
 }
 for(const [key,id,buff]of [["slardar","A0JJ","B0GG"],["facelessVoid","A081","B0C2"]]){
  for(let rank=1;rank<=4;rank++){
   const {match,source,target}=fixture(key);
   learn(match,2,rank);
   assert.equal(source.skillState.nativeBashPrd[id].counter,1);
   send(match,"attack",{target:target.id});
   const proc=()=>match.events.find(value=>value.kind==="bashImpact"&&value.ability===id);
   until(match,proc,3000);
   assert.equal(proc().rank,rank);
   assert.equal(proc().stunBuff,buff);
   assert.equal(proc().rawDamageBits,data.abilities[id].levels[rank-1].nativeDamageBits);
   assert.equal(proc().damageTypeId,17);
   assert.equal(proc().attackTypeIndex,0);
   assert.equal(target.stunUntil,match.frame+20);
   assert(hasUnitAbility(match,target,buff));
   assert.equal(source.skillState.nativeBashPrd[id].counter,1);
   const supplement=match.events.find(value=>value.kind==="slardarBashBonus");
   if(key==="slardar"){
    assert.equal(supplement.rawHundredths,4000+rank*2000);
    assert.equal(supplement.amount,armorDamage(supplement.rawHundredths,match.stats(target).armor100));
    assert.equal(supplement.nativeEventDamageBits,proc().nativeEventDamageBits);
    assert(supplement.nativeEventDamageBits>0&&supplement.nativeEventDamageBits<0x3c23d70a);
    assert(supplement.n<proc().n);
   }else{
    assert.equal(supplement,undefined);
    assert.equal(proc().amount,(3000+rank*1000)*75/100);
   }
   send(match,"stop");
   replay(match,20);
   assert(!hasUnitAbility(match,target,buff));
   report.cases.push(key+"-rank-"+rank+"-admitted-melee-stun-packet-and-replay");
  }
  const {match,source,target}=fixture(key);
  learn(match,2,4);
  const kit=heroKit(source.key);
  for(const result of [{secondary:true},{weapon:{weaponType:"missile"}}]){
   const hit={kind:"attack",source:source.id,target:target.id,miss:false,weapon:{weaponType:"normal"},...result};
   kit.onAttackRoll(match,source,target,hit);
   kit.onBeforeAttackDamage(match,source,target,hit);
   assert.equal(source.skillState.nativeBashPrd[id].counter,1);
   assert.equal(target.stunUntil,0);
  }
  const hit={kind:"attack",source:source.id,target:target.id,miss:false,weapon:{weaponType:"normal"}};
  kit.onAttackRoll(match,source,target,hit);
  const seed=match.seed;
  kit.onAttackRoll(match,source,target,hit);
  assert.equal(match.seed,seed);
  hit.miss=true;
  kit.onBeforeAttackDamage(match,source,target,hit);
  assert.equal(target.stunUntil,0);
  report.cases.push(key+"-secondary-ranged-miss-and-repeat-capture");
 }
 {
  const {match,source,target}=fixture("facelessVoid");
  learn(match,1,4);
  source.hp=source.maxHp-30000;
  const initial=source.hp;
  let procs=0;
  for(let i=0;i<32;i++){
   const before=source.hp;
   match.damage(target,source,100,"pure");
   if(source.hp===before)procs++;
   else assert.equal(source.hp,before-100);
  }
  assert(procs>0&&procs<32);
  assert.equal(source.hp,initial-(32-procs)*100);
  assert.equal(match.events.filter(value=>value.kind==="facelessVoidBacktrackLifeWrite").length,procs);
  const seed=match.seed;
  source.skillState.buffs=["BNdo"];
  match.damage(target,source,100,"pure");
  assert.equal(match.seed,seed);
  replay(match,8);
  report.cases.push("Backtrack-pre-subtraction-two-bound-random-real-life-write-Doom-and-replay");
 }
 {
  const {match,source,target}=fixture("facelessVoid");
  learn(match,0,2);
  send(match,"cast",{arg:0,target:target.id});
  until(match,()=>match.events.some(value=>value.kind==="facelessVoidWalkEnd"));
  assert.equal(source.x,target.x);
  assert(!source.invulnerable&&!isPaused(match,source));
  assert(target.skillState.slows.some(value=>value.buff==="B05Q"));
  report.cases.push("Time-Walk-legal-unit-target-and-original-slow");
 }
 {
  const {match,source,target}=fixture("facelessVoid");
  Object.assign(source,worldPoint(0,0));
  Object.assign(target,worldPoint(100,0));
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  learn(match,3,1);
  send(match,"groundCast",{arg:3,x:0,y:0});
  until(match,()=>isPaused(match,target));
  const zone=source.skillState.facelessVoid.spheres[0],proxy=match.units.get(zone.proxy);
  assert.equal(proxy.key,"u00L");
  assert.equal(match.sight(proxy),425);
  target.invisible=true;
  assert(detectedTo(match,source.team,target));
  const before=source.x;
  send(match,"move",{x:-192,y:0});
  match.advance();
  assert.equal(before-source.x,50*256,"Chronosphere movement should include H61 follower steps");
  assert.equal(source.order.type,"move");
  replay(match,3);
  assert.equal(source.x,-192*256,"Chronosphere must not overshoot the target waypoint and bounce");
  replay(match,100);
  assert(!match.units.has(proxy.id)&&!isPaused(match,target));
  assert(!detectedTo(match,source.team,target));
  report.cases.push("Chronosphere-true-sight-pause-follower-movement-and-proxy-removal");
 }
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{
 await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
