import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/necrolyte/",base);await mkdir(out,{recursive:true});
const report={passed:false,ruleVersion,scope:"Actual registered Necrolyte original commands, native aura/kill/dead-state ports, legal operations and checkpoint replay",nativeRuntimeObserved:false,releaseReady:false,selectableReady:false,cases:[],maxOperationBytes:0};
try{
 assert(heroes.includes("necrolyte"),"Root must register original Necrolyte and provide the required native aura/death-state ports before actual-match validation");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("candidate/combat.json",out))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function fixture(skills,keepAlliedCreep=false){const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"necrolyte"],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}const creep=keepAlliedCreep?[...match.units.values()].find(value=>value.kind==="creep"&&value.team===0):null;for(const unit of match.units.values())if(unit.kind!=="hero"&&unit!==creep)unit.hp=0;const hero=match.hero(0),target=match.hero(1);Object.assign(hero,worldPoint(-960,832),{level:16,skills:[...skills],points:0,idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(-860,832),{level:16,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);target.hp=target.maxHp=2000000;if(creep)Object.assign(creep,worldPoint(-880,832),{idleAggro:true,order:null,nextAttack:0});match.vision.update(match,true);return {match,hero,target,creep};}
 function send(match,type,fields={}){const actor=fields.actor??0,bytes=encodeOperation({actor,type,...fields,sequence:match.sequences[actor]+1,frame:match.frame+1});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function cast(match,hero,slot,target=0){const previous=match.eventId;send(match,"cast",{arg:slot,target});for(let n=0;n<100;n++){match.advance();const event=match.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);hero.idleAggro=false;return event.frame;}}assert.fail("Necrolyte original command must reach effect");}
 function replay(match,count){const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}}
 for(let rank=1;rank<=4;rank++){const {match,hero,target}=fixture([rank,0,0,0]);hero.hp-=30000;const hp=hero.hp,mana=hero.mana,at=cast(match,hero,0);assert(hero.hp>=hp+[7000,9000,11000,13000][rank-1]);assert.equal(mana-hero.mana,[12500,14500,16500,18500][rank-1]);assert.equal(hero.cooldowns[0],at+[160,140,120,100][rank-1]);assert.equal(hero.skillState.necrolyte.pulses.length,1);replay(match,12);assert(target.hp<target.maxHp);assert(match.events.some(value=>value.kind==="necrolytePulseHit"&&value.rawDamageHundredths===[7500,12500,20000,27500][rank-1]));}report.cases.push("four-rank-real-Pulse-cost-cooldown-self-heal-original-h00W-flight-hit-and-replay");
 for(const scepter of [false,true])for(let rank=1;rank<=3;rank++){const {match,hero,target}=fixture([0,0,0,rank]);if(scepter){hero.inventory[0]=match.itemRules.newEntry(data.abilities.A067.scepter.nativeInventoryItemId,0);match.syncInventory(hero);match.updateVitals(hero);}target.hp=target.maxHp-200000;cast(match,hero,3,target.id);assert(target.stunUntil>match.frame);replay(match,30);assert(match.events.some(value=>value.kind==="necrolyteScytheDamage"&&value.multiplierBasisPoints===[4000,6000,9000,12000][rank-1+(scepter?1:0)]));}report.cases.push("six-real-Scythe-variants-original-I016-conversion-stun-delayed-live-LIFE-damage-and-replay");
 {const {match,hero,target}=fixture([0,0,0,0]);hero.points=1;send(match,"learn",{arg:1});replay(match,40);assert(target.skillState.buffs?.includes("B084"),"Shared native AUau provider must admit the original aura marker");assert(target.hp<target.maxHp);}report.cases.push("actual-first-real-learn-native-B084-provider-and-half-second-direct-LIFE-drain");
 for(const scepter of [false,true]){
  const {match,hero,target,creep}=fixture([0,0,1,1],true);assert(creep);
  if(scepter){hero.inventory[0]=match.itemRules.newEntry(data.abilities.A067.scepter.nativeInventoryItemId,0);match.syncInventory(hero);match.updateVitals(hero);}
  hero.hp-=30000;target.level=1;cast(match,hero,3,target.id);target.hp=100;replay(match,100);
  assert(hero.skillState.buffs?.includes("B02R"),"Original AHab self marker must exist");
  assert(match.events.some(value=>value.kind==="necrolyteSadistTick"));
  const death=match.events.find(value=>value.kind==="death"&&value.target===target.id);assert(death);assert.equal(death.source,creep.id);
  assert.equal(death.creditHero,hero.id,"Shared pre-reward Scythe death terms must override the actual creep killer");
  assert.equal(hero.kills,1);
  assert.equal(target.respawn,death.frame+600+data.rules.heroRespawn.secondsAtLevel[0]*20);
  assert.equal(Boolean(target.skillState.buybackBlockedForDeath),scepter);
  match.damage(creep,hero,hero.hp,"pure");assert.equal(hero.hp,0);assert(hero.deathNotified);
  assert.equal(hero.skillState.necrolyteDeadLife.lifeHundredths,1000);
  assert(!match.events.some(value=>value.kind==="necrolyteSadistDeadStateWriteRequired"));
  replay(match,2);
 }
 report.cases.push("actual-B02R-Sadist-and-shared-Scythe-pre-reward-credit-respawn-buyback-dead-LIFE-contract");
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
