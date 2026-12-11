import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {computerOrder}from "../shared/opponent.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/viper/",base);await mkdir(output,{recursive:true});
const report={passed:false,ruleVersion,scope:"Actual DotaMatch classic Viper command, ordinary/manual/automatic orb attacks, life capture, damage retaliation and real Scepter pipeline",cases:[],ranks:[],maxOperationBytes:0,nativeRuntimeObserved:false,selectableReady:false};await writeFile(new URL("match.json",output),JSON.stringify(report));
try{
 assert(heroes.includes("viper"),"Register the complete original Viper kit before actual-match cases");const {viperKit:kit}=await import("../shared/hero-kits/viper.mjs");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("validation/viper/candidate/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function fixture(skills=[1,1,1,1],enemy="sniper"){
  const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"viper"],[1,enemy]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}for(const value of match.units.values())if(value.kind!=="hero")value.hp=0;
  const hero=match.hero(0),target=match.hero(1),origin=[-960,832];Object.assign(hero,worldPoint(...origin),{level:16,skills:[...skills],points:0,idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(origin[0]+150,origin[1]),{level:16,skills:[0,0,0,0],points:0,idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);if(skills[2]){const rank=hero.skills[2];hero.skills[2]=1;kit.onLearn(match,hero,2);hero.skills[2]=rank;}match.vision.update(match,true);return {match,hero,target,origin};
 }
 function send(match,type,fields={}){const actor=fields.actor??0,bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));return bytes;}
 function cast(match,hero,slot,target){const previous=match.eventId;send(match,"cast",{actor:hero.actor??hero.team,arg:slot,target:target.id});for(let n=0;n<80;n++){match.advance();const event=match.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);hero.idleAggro=false;return event.frame;}}assert.fail("Accepted Viper spell must reach effect");}
 function restore(match){const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());return peer;}
 function replay(match,count){const peer=restore(match);for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}return peer;}
 function until(match,predicate,count=80){for(let n=0;n<count&&!predicate();n++)match.advance();assert(predicate());}
 {
  const {match,hero,target}=fixture([0,0,0,0]);assert.equal(match.stats(hero).projectile,1200);send(match,"attack",{target:target.id});until(match,()=>match.effects.some(v=>v.kind==="attack"&&v.source===hero.id));match.clearOrder(hero);assert(match.effects.some(v=>v.kind==="attack"&&v.source===hero.id&&!v.viperPoison));replay(match,12);assert(!target.skillState.buffs?.includes("B06D"));report.cases.push("ordinary-orbvenom1200-native-attack-remains-unpoisoned");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0]),mana=hero.mana,frame=cast(match,hero,0,target),shot=match.effects.find(v=>v.kind==="attack"&&v.source===hero.id);assert(shot?.viperPoison.manual);assert.equal(shot.viperPoison.rank,rank);assert.equal(shot.projectile.speed,1500);assert.equal(shot.projectile.model,data.abilities.A09V.projectile.model);assert.equal(mana-hero.mana,2000);assert.equal(hero.cooldowns[0],frame);hero.skills[0]=4;until(match,()=>target.skillState.buffs?.includes("B06D"));assert.equal(target.skillState.slows.find(v=>v.buff==="B06D").moveBasisPoints,rank*1000);replay(match,45);const ticksSeen=match.events.filter(v=>v.kind==="viperPoisonTick"&&v.source===hero.id);assert.equal(ticksSeen.length,2);assert(ticksSeen.every(v=>v.rank===rank&&v.amount===[1000,1600,2200,2800][rank-1]));assert(!target.skillState.buffs.includes("B06D"));report.ranks.push({poisonRank:rank,castFrame:frame});
 }
 report.cases.push("four-rank-real-manual-single-physical-attack-captured-poison-original1500flight-two-ticks-and-replay");
 {
  const {match,hero,target}=fixture([1,0,0,0]),mana=hero.mana,enabled=send(match,"autocastOn",{arg:0});assert.equal(enabled.byteLength,12);match.advance();assert.deepEqual(kit.autocastState(match,hero,0),{enabled:true});assert.equal(hero.mana,mana);send(match,"attack",{target:target.id});until(match,()=>match.effects.some(v=>v.viperPoison));match.clearOrder(hero);assert.equal(mana-hero.mana,2000);replay(match,50);assert(match.events.some(v=>v.kind==="viperPoisonTick"));const beforeOff=hero.mana,regenerates=(match.frame+1-match.started)%20===0,expectedOff=Math.min(hero.maxMana,beforeOff+(regenerates?match.stats(hero).manaRegen:0));send(match,"autocastOff",{arg:0});match.advance();assert.deepEqual(kit.autocastState(match,hero,0),{enabled:false});assert.equal(hero.mana,expectedOff);replay(match,5);report.cases.push("actual12byte-autocast-switch-no-cost-no-spell-effect-auto-mana-on-ordinary-attack-release-and-checkpoint");
 }
 {
  const {match,hero,target}=fixture([0,1,0,0]);target.hp=Math.floor(target.maxHp*80/100);send(match,"attack",{target:target.id});until(match,()=>hero.windup?.type==="attack");assert.equal(hero.skillState.viper.toxinDamage,5);target.hp=target.maxHp;const before=match.stats(hero).min;until(match,()=>match.effects.some(v=>v.kind==="attack"));match.clearOrder(hero);const shot=match.effects.find(v=>v.kind==="attack"),captured=shot.amount;assert(captured>=500);replay(match,10);assert.equal(hero.skillState.viper.toxinDamage,0);assert.equal(match.stats(hero).min,before-5);report.cases.push("actual-h45-attacked-80percent-equality-captures-before-physical-release-and350ms-bits-expire");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0]),hp=hero.hp;match.damage(target,hero,10000,"magic");assert.equal(hp-hero.hp,Math.floor(7500*[9000,8500,8000,7500][rank-1]/10000));assert.equal(target.skillState.slows.find(v=>v.buff==="B0EA").moveBasisPoints,[1000,1500,2000,2500][rank-1]);replay(match,100);const damage=match.events.filter(v=>v.kind==="viperSkinTick"&&v.source===hero.id);assert.equal(damage.length,4);assert(damage.every(v=>v.rank===rank));assert(!target.skillState.buffs.includes("B0EA"));report.ranks.push({skinRank:rank});
 }
 report.cases.push("four-rank-real-damage-observer-aidd-resistance-captured-skin-cadence-strict-expiry-and-replay");
 for(let rank=1;rank<=3;rank++)for(const scepter of [false,true]){
  const {match,hero,target}=fixture([0,0,0,rank]);if(scepter){hero.inventory[0]=match.itemRules.newEntry(data.abilities.A080.scepter.nativeItem.id,0);match.syncInventory(hero);match.updateVitals(hero);}const mana=hero.mana,at=cast(match,hero,3,target);assert.equal(mana-hero.mana,(scepter?125:[125,175,250][rank-1])*100);assert.equal(hero.cooldowns[3],at+ticks(scepter?12000:[80000,50000,30000][rank-1]));assert.equal(match.rank(hero,3).castRange,scepter?900:500);assert(match.effects.some(v=>v.kind==="spell"&&v.skill===3&&v.viperRank.rank===rank));hero.skills[3]=1;if(scepter){hero.inventory[0]=null;match.syncInventory(hero);}until(match,()=>target.skillState.buffs?.includes("B001"));const initialSlow=[4000,6000,8000][rank-1];for(let n=1;n<=5;n++){replay(match,19);assert.equal(target.skillState.slows.find(v=>v.buff==="B001").moveBasisPoints,Math.floor(initialSlow*(5100-1000*(n-1))/5100));replay(match,1);const activeSlow=target.skillState.slows.find(v=>v.buff==="B001"),expectedSlow=Math.floor(initialSlow*(5100-1000*n)/5100);assert.equal(activeSlow.moveBasisPoints,expectedSlow);assert.equal(activeSlow.attackBasisPoints,expectedSlow);}replay(match,25);const damage=match.events.filter(v=>v.kind==="viperStrikeTick"&&v.source===hero.id);assert.equal(damage.length,5);assert(damage.every(v=>v.rank===rank&&v.amount===[6000,10000,14500][rank-1]));assert(!target.skillState.buffs.includes("B001"));report.ranks.push({strikeRank:rank,scepter,castFrame:at});
 }
 report.cases.push("all-six-real-normal-and-original-scepter-strike-cost-cooldown-range-flight-rank-capture-five-ticks-and-native-stepped-slow");
 {
  const {match,hero,target}=fixture([0,0,0,1]);target.magicImmune=true;cast(match,hero,3,target);until(match,()=>target.skillState.buffs?.includes("B001"));assert.equal(target.skillState.slows.find(v=>v.buff==="B001").moveBasisPoints,4000);const hp=target.hp;replay(match,110);assert.equal(target.hp,hp);assert(!target.skillState.buffs.includes("B001"));report.cases.push("actual-aesh-ultimate-immunity-slow-magic-damage-zero-profile");
 }
 {
  const {match,hero,target}=fixture([0,0,0,1]);target.buffs=["B0BI"];const hp=target.hp;cast(match,hero,3,target);replay(match,120);assert.equal(target.hp,hp);assert(match.events.some(v=>v.kind==="spellBlock"));assert(!target.skillState.buffs?.includes("B001"));report.cases.push("actual-launch-spellblock-spends-cost-preserves-no-dot");
 }
 {
  const {match,hero,target}=fixture([1,0,0,1]);assert.equal(computerOrder(match,hero.actor??0).arg,3);target.invisible=true;match.vision.update(match,true);assert(!["cast","groundCast"].includes(computerOrder(match,hero.actor??0)?.type));const before=match.checksum();kit.visuals(match,hero);kit.autocastState(match,hero,0);match.stats(hero);assert.equal(match.checksum(),before);report.cases.push("real-computer-legal-actor-target-and-pure-visible-information-queries");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
