import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes,baseUnit}from "../shared/combat-rules.mjs";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/axe/",base);
await mkdir(output,{recursive:true});
const report={passed:false,scope:"Actual Axe command, taunt, attacked event, damage, death and checkpoint pipeline on original terrain",cases:[],ranks:[],maxOperationBytes:0,nativeRuntimeObserved:false,selectableReady:false};
await writeFile(new URL("match.json",output),JSON.stringify(report));
try{
 const {axeKit:kit}=await import("../shared/hero-kits/axe.mjs");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("validation/hero-kits/candidate/combat.json",base)));
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 assert(heroes.includes("axe")&&data.heroes.axe,"Prepare the complete Axe source candidate and registry before actual match cases");
 function fixture(skills=[1,1,1,1],enemy="sniper"){
  const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"axe"],[1,enemy]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}
  for(const value of match.units.values())if(value.kind!=="hero")value.hp=0;
  const hero=match.hero(0),target=match.hero(1),origin=[-960,832];assert(match.nav.walkable(...origin)&&match.nav.walkable(origin[0]+200,origin[1]));
  Object.assign(hero,worldPoint(...origin),{level:16,skills:[...skills],points:20,idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(origin[0]+200,origin[1]),{level:16,skills:[0,0,0,0],points:20,idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);
  if(skills[1]){hero.skills[1]=1;kit.onLearn(match,hero,1);hero.skills[1]=skills[1];}if(skills[2])kit.onLearn(match,hero,2);
  match.vision.update(match,true);return {match,hero,target,origin};
 }
 function send(match,actor,type,fields={}){const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function cast(match,hero,slot,target){const before=match.events.at(-1)?.n??0;send(match,0,"cast",{arg:slot,target:target?.id??0});for(let n=0;n<100;n++){match.advance();const event=match.events.find(value=>value.n>before&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);hero.idleAggro=false;return event.frame;}}assert.fail("The accepted Axe spell must reach its actual effect frame");}
 function restore(match){const restored=new DotaMatch(grid,data,"duel");restored.restore(match.checkpoint());return restored;}
 function creep(match,team,x,y){const value=baseUnit(match.nextId++,"creep",team,data.creeps[team===0?"sentinel":"scourge"].melee.id,[x,y],100000);Object.assign(value,{role:"melee",lane:"middle",order:{type:"hold"},nextPath:100000,nextAttack:100000,idleAggro:false});match.units.set(value.id,value);return value;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,origin}=fixture([rank,0,0,0]);target.sleepUntil=1000;const mana=hero.mana,armor=match.stats(hero).armor100,at=cast(match,hero,0);assert.equal(mana-hero.mana,[8000,9000,10000,11000][rank-1]);assert.equal(hero.cooldowns[0],at+ticks([16000,14000,12000,10000][rank-1]));assert.equal(match.stats(hero).armor100,armor+4000);assert.equal(target.sleepUntil,0);assert.equal(target.stunUntil,0);assert.equal(target.order.type,"attack");assert.equal(target.order.target,hero.id);
  const windup=structuredClone(target.windup);if(windup){match.advance(4);assert(!target.windup||target.windup.at===windup.at);}
  const late=creep(match,1,origin[0]+20,origin[1]);assert(!late.skillState?.taunts?.length);
  const replay=restore(match);for(let n=0;n<ticks([2000,2400,2800,3200][rank-1])+1;n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}
  assert.equal(target.skillState.taunts.length,0);assert.equal(match.stats(hero).armor100,armor);assert.equal(target.order.target,hero.id);assert(hero.hp<hero.maxHp);report.ranks.push({callRank:rank,castFrame:at});
 }
 report.cases.push("four-rank-human-call-cost-cooldown40armor-real-unstunned-attack-and-exact-timer-checkpoint");
 {
  const {match,hero,target}=fixture([1,0,0,0]);cast(match,hero,0);Object.assign(hero,worldPoint(-64,832));const start=target.x;
  for(const type of ["move","stop","hold","cast","use"]){send(match,1,type,{arg:0,x:-1600,y:832,target:hero.id});match.advance();assert.equal(target.order?.type,"attack");assert.equal(target.order?.target,hero.id);}
  send(match,1,"learn",{arg:0});match.advance();assert.equal(target.skills[0],1);match.advance(12);assert(target.x>start);
  hero.hp=0;hero.respawn=100000;match.advance(4);assert.equal(target.skillState.taunts.length,0);
  report.cases.push("real-taunted-player-order-admission-learning-allowed-chase-and-next200ms-caster-death");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0]),speed=match.stats(hero).speed,at=cast(match,hero,1,target);assert.equal(target.skillState.slows[0].moveBasisPoints,1200);match.advance(2);assert(match.stats(hero).speed>speed);const replay=restore(match);for(let n=0;n<200;n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}assert.equal(hero.skillState.axe.hungers.length,0);assert.equal(target.skillState.slows.length,0);assert.equal(match.stats(hero).speed,speed);assert(target.hp<target.maxHp);report.ranks.push({hungerRank:rank,castFrame:at});
 }
 report.cases.push("four-rank-real-hunger-slow-ten-timers-positive-speed-and-checkpoint-expiration");
 for(const reason of ["kill","deny","null"]){
  const {match,hero,target,origin}=fixture([0,1,0,0]);cast(match,hero,1,target);const victim=creep(match,reason==="deny"?target.team:hero.team,origin[0]+250,origin[1]);victim.hp=100;
  if(reason==="null")match.killNoReward(target,victim,"axe-null-killer-fixture");else match.damage(target,victim,100000,"pure");assert.equal(hero.skillState.axe.hungers.length,reason==="null"?1:0);if(reason!=="null")assert.equal(target.skillState.slows.length,0);
 }
 report.cases.push("actual-death-broadcast-last-hit-deny-and-null-killunit-do-not-conflate-killer-and-visual-source");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0]);match.seed=11;const hp=target.hp;send(match,1,"attack",{target:hero.id});match.advance();assert(target.windup?.type==="attack");assert(target.hp<hp);assert(hero.animationOverride?.sequence==="spin");assert.equal(hero.skillState.axe.helixUntil,match.frame+ticks([450,400,350,300][rank-1]));const replay=restore(match);for(let n=0;n<30;n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}report.ranks.push({helixRank:rank});
 }
 report.cases.push("four-rank-real-attacked-windup-before-impact-physical-helix-spin-cooldown-and-replay");
 for(let rank=1;rank<=3;rank++)for(const scepter of [false,true]){
  const {match,hero,target}=fixture([0,0,0,rank]);if(scepter){hero.inventory[0]=match.itemRules.newEntry("I0AY",0);match.syncInventory(hero);match.updateVitals(hero);}Object.assign(target,worldPoint(hero.x/256+100,hero.y/256));target.hp=match.rank(hero,3).threshold*100;const mana=hero.mana,at=cast(match,hero,3,target);assert.equal(target.hp,0);assert.equal(target.deaths,1);assert.equal(hero.cooldowns[3],at);assert.equal(mana-hero.mana,[6000,12000,18000][rank-1]);assert(hero.skillState.speedBonuses.some(value=>value.buff==="B0FV"&&value.moveBasisPoints===4000&&value.attackBasisPoints===4000));assert(match.events.some(value=>value.kind==="skillSound"&&value.key==="axeCulling"&&!value.global));const replay=restore(match);for(let n=0;n<ticks(scepter?10000:6000);n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}assert(!hero.skillState.speedBonuses.some(value=>value.buff==="B0FV"));report.ranks.push({cullingRank:rank,scepter,castFrame:at});
 }
 report.cases.push("three-rank-normal-scepter-real-inclusive-threshold-death-reset-original-sound-and-haste-expiry");
 {
  const {match,hero,target,origin}=fixture([0,0,0,1]),victim=creep(match,1,origin[0]+100,origin[1]);victim.hp=25000;const at=cast(match,hero,3,victim);assert.equal(victim.hp,0);assert.equal(hero.cooldowns[3],at+1500);assert(hero.skillState.speedBonuses.some(value=>value.buff==="B0FV"));assert.equal(target.hp,target.maxHp);
  report.cases.push("real-creep-threshold-execute-keeps-cooldown-and-grants-source-ally-haste");
 }
 for(const resurrection of ["aegis","skeletonKing"]){
  const {match,hero,target}=fixture([0,0,0,1],resurrection==="skeletonKing"?"skeletonKing":"sniper");Object.assign(target,worldPoint(hero.x/256+100,hero.y/256));target.skills=[0,0,0,resurrection==="skeletonKing"?1:0];match.updateVitals(target);if(resurrection==="aegis"){const item=Object.values(data.itemCatalog).find(value=>value.active?.type==="aegis");target.inventory[0]=match.itemRules.newEntry(item.id,0);match.syncInventory(target);}target.hp=25000;cast(match,hero,3,target);assert.equal(target.hp,0);assert.equal(target.deaths,0);assert(target.respawn>match.frame);assert.equal(hero.cooldowns[3],match.frame);assert(hero.skillState.speedBonuses.some(value=>value.buff==="B0FV"));const replay=restore(match);for(let n=0;n<120;n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}
 }
 report.cases.push("actual-culling-hero-threshold-reset-and-haste-retain-aegis-and-reincarnation-pipeline");
 {
  const {match,hero,target}=fixture([0,1,0,1]);Object.assign(target,worldPoint(hero.x/256+100,hero.y/256));target.buffs=["B0BI"];target.hp=25000;const mana=hero.mana,at=cast(match,hero,3,target);assert.equal(target.hp,25000);assert.equal(mana-hero.mana,6000);assert.equal(hero.cooldowns[3],at+1500);assert(match.events.some(value=>value.kind==="spellBlock"));target.buffs=["B014"];assert.equal(match.canCast(hero,1,target),false);hero.cooldowns[3]=0;assert.equal(match.canCast(hero,3,target),true);const before=match.checksum();kit.visuals(match,hero);assert.equal(match.checksum(),before);
  report.cases.push("real-nni-blocked-culling-spends-cost-cooldown-and-rki-does-not-replace-ultimate-gate");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
