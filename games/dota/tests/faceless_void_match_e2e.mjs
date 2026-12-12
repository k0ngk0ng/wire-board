import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {isPaused}from "../shared/status.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/faceless-void/",base);await mkdir(out,{recursive:true});
const report={passed:false,scope:"Actual registered DotaMatch Faceless Void commands, original scripts and checkpoint replay; no kit injection",nativeRuntimeObserved:false,releaseReady:false,selectableReady:false,ruleVersion,cases:[],maxOperationBytes:0,replayed:0};await writeFile(new URL("match.json",out),JSON.stringify(report));
try{
 assert(heroes.includes("facelessVoid"),"Root must register original Faceless Void and all native contracts before actual-match validation");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("validation/faceless-void/candidate/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 for(const key of ["damagedAction","nativeBash","movementSubstep"])assert.equal(data.abilities.A0J1.facelessVoidNativeContracts?.[key]?.runtimeIntegrated??false,true,"Root must bind the original shared native contract: "+key);
 const match=new DotaMatch(grid,data,"duel");
 for(const [actor,key]of [[0,"facelessVoid"],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 const hero=match.hero(0),target=match.hero(1);Object.assign(hero,worldPoint(-960,832),{level:16,skills:[4,4,4,3],points:0,idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(-860,832),{level:16,skills:[0,0,0,0],points:0,idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);match.vision.update(match,true);
 assert(match.apply({actor:0,type:"groundCast",arg:0,x:-260,y:832,sequence:2,frame:match.frame+1}));
 for(let count=0;count<40&&!match.events.some(value=>value.kind==="facelessVoidWalkEnd");count++)match.advance();
 assert(match.events.some(value=>value.kind==="facelessVoidWalkEnd"));
 const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());for(let count=0;count<100;count++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}
 report.cases.push("actual-registered-original-TimeWalk-command-and-deterministic-checkpoint-replay");
 function send(game,type,fields={}){
  const actor=fields.actor??0;
  const bytes=encodeOperation({actor,type,...fields,sequence:game.sequences[actor]+1,frame:game.frame+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(game.apply(decodeOperation(bytes)),type);
 }
 function fixture(){
  const game=new DotaMatch(grid,data,"duel");
  for(const [actor,key]of [[0,"facelessVoid"],[1,"sniper"]]){
   send(game,"pick",{arg:heroes.indexOf(key),actor});game.advance();
  }
  for(const unit of game.units.values())if(unit.kind!=="hero")unit.hp=0;
  const caster=game.hero(0),enemy=game.hero(1);
  for(const unit of [caster,enemy]){
   Object.assign(unit,worldPoint(unit===caster?0:100,0),{level:16,points:16,idleAggro:false,order:{type:"hold"}});
   game.updateVitals(unit);
  }
  enemy.hp=enemy.maxHp=1000000;
  game.unitBodies.invalidate();game.vision.update(game,true);
  return {game,caster,enemy};
 }
 function learn(game,slot,rank){
  for(let value=1;value<=rank;value++){
   send(game,"learn",{arg:slot});game.advance();assert.equal(game.hero(0).skills[slot],value);
  }
 }
 function replay(game,count){
  const copy=new DotaMatch(grid,data,"duel");copy.restore(JSON.parse(JSON.stringify(game.checkpoint())));
  for(let index=0;index<count;index++){
   game.advance();copy.advance();assert.equal(game.checksum(),copy.checksum());report.replayed++;
  }
 }
 function ground(game,slot,x){
  const caster=game.hero(0),mana=caster.mana,previous=game.eventId;
  send(game,"groundCast",{arg:slot,x,y:0});
  for(let index=0;index<20;index++){
   game.advance();
   const event=game.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===caster.id&&value.skill===slot);
   if(event)return {event,cost:mana-caster.mana,cooldown:caster.cooldowns[slot]-game.frame};
  }
  assert.fail("Original compact spell order did not reach effect");
 }
 for(let rank=1;rank<=4;rank++){
  const {game,caster,enemy}=fixture();
  learn(game,0,rank);
  const {cost,cooldown}=ground(game,0,700);
  assert.equal(cost,9000);assert.equal(cooldown,[380,340,300,260][rank-1]);
  assert(caster.invulnerable&&isPaused(game,caster));
  replay(game,1);
  assert.equal(caster.x,130*256);
  assert.equal(enemy.skillState.slows.find(entry=>entry.buff==="B05Q").moveBasisPoints,1000+rank*1000);
  replay(game,5);
  assert.equal(caster.x,700*256);
  assert(!caster.invulnerable&&!isPaused(game,caster));
  replay(game,62);
  assert(!enemy.skillState.buffs.includes("B05Q"));
  report.cases.push("Time-Walk-ground-cost-cooldown-pause-25ms-slow-and-replay-rank-"+rank);
 }
 for(let rank=1;rank<=4;rank++){
  const {game,caster,enemy}=fixture();learn(game,1,rank);
  caster.hp=caster.maxHp-20000;
  let observed=0;
  for(let count=0;count<96;count++){
   const before=caster.hp,previous=game.eventId;
   game.damage(enemy,caster,100,"pure");
   const write=game.events.find(event=>event.n>previous&&event.kind==="facelessVoidBacktrackLifeWrite");
   if(write){
    assert(write.roll>=1&&write.roll<=5+5*rank);assert.equal(write.rank,rank);assert.equal(caster.hp,before);observed++;
   }else assert.equal(caster.hp,before-100);
  }
  assert(observed>0&&observed<96);
  replay(game,4);
  report.cases.push("Backtrack-live-skill-rank-and-pre-damage-action-"+rank);
 }
 for(const upgraded of [false,true])for(let rank=1;rank<=3;rank++){
  const {game,caster,enemy}=fixture();learn(game,3,rank);
  if(upgraded){caster.inventory[0]={id:"I016",charges:0,acquiredAtMs:0};game.syncInventory(caster);}
  const {event,cost,cooldown}=ground(game,3,0);
  assert.equal(cost,[15000,22500,30000][rank-1]);
  assert.equal(cooldown,upgraded?1200:[2600,2300,2000][rank-1]);
  if(upgraded)assert.equal(event.ability,"A1D7");
  const zone=caster.skillState.facelessVoid.spheres[0],proxy=game.units.get(zone.proxy);
  assert.equal(proxy.key,"u00L");assert.equal(proxy.ownerHeroId,caster.id);
  assert(!isPaused(game,enemy));replay(game,1);assert(!isPaused(game,enemy));
  replay(game,1);assert(isPaused(game,enemy));assert.equal(game.stats(enemy).timeScaleMilli,0);
  const count=(upgraded?[41,51,61]:[41,46,51])[rank-1];
  replay(game,count*2-3);assert(isPaused(game,enemy));
  replay(game,1);assert(!isPaused(game,enemy));assert.equal(game.stats(enemy).timeScaleMilli,1000);
  assert(!game.units.has(proxy.id));
  assert.equal(game.events.find(value=>value.kind==="facelessVoidSphereEnd").count,count);
  report.cases.push("Chronosphere-100ms-owner-pause-release-and-replay-"+(upgraded?"scepter":"normal")+"-"+rank);
 }
 for(const [seed,overlap] of [[1374141630,true],[687160581,false]]){
  const {game,caster,enemy}=fixture();learn(game,2,4);learn(game,3,3);
  caster.inventory[0]={id:"I016",charges:0,acquiredAtMs:0};game.syncInventory(caster);
  ground(game,3,0);replay(game,2);
  game.seed=seed;
  send(game,"attack",{target:enemy.id});
  replay(game,120);
  const hit=game.events.find(event=>event.kind==="bashImpact"&&event.ability==="A081");
  const supplement=game.events.filter(event=>event.kind==="facelessVoidTimeLockSupplement");
  assert(hit);assert.equal(hit.amount,5250);assert.equal(supplement.length,1);
  assert.equal(supplement[0].rawHundredths,7000);assert.equal(supplement[0].amount,5250);
  assert(hit.n<supplement[0].n&&supplement[0].frame<=hit.frame+2);
  assert(!isPaused(game,enemy));assert.equal(enemy.skillState.buffs.includes("B0C2"),overlap);
  assert.equal(game.stats(enemy).timeScaleMilli,overlap?0:1000);
  send(game,"stop");replay(game,12);
  assert.equal(game.stats(enemy).timeScaleMilli,1000);assert(!enemy.skillState.buffs.includes("B0C2"));
  report.cases.push("Time-Lock-actual-attack-scepter-sphere-single-supplement-and-ordered-unfreeze-"+(overlap?"late":"early"));
 }
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
