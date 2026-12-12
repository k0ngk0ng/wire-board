import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";
import {computerOrder}from "../shared/opponent.mjs";
import {applyStun,applyRoot,isRooted}from "../shared/status.mjs";
import {applySilence,isSilenced}from "../shared/silence.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/abaddon/",base);await mkdir(output,{recursive:true});
const report={passed:false,scope:"Registered actual DotaMatch Abaddon ten-seat learning commands, costs, LIFE phase, shield and checkpoint replay",cases:[],ranks:[],maxOperationBytes:0,nativeRuntimeObserved:false,selectableReady:false};await writeFile(new URL("match.json",output),JSON.stringify(report));
try{
 assert(heroes.includes("abaddon"),"Root must register prepared Abaddon before actual candidate acceptance");const {abaddonKit:kit}=await import("../shared/hero-kits/abaddon.mjs"),data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("validation/abaddon/candidate/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function fixture(skills=[1,1,1,1]){const match=new DotaMatch(grid,data,"duel",{playerTeams:[0,0,0,0,0,1,1,1,1,1]}),roster=["sven","sniper","axe","abaddon","lion","lina","lich","luna","zeus","warlock"];for(const [actor,key]of roster.entries()){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}for(const value of match.units.values())if(value.kind!=="hero")value.hp=0;const hero=match.hero(3),target=match.hero(7),ally=match.hero(4);for(const value of match.players){Object.assign(value,worldPoint(-960+(value.actor===3?0:value.actor===7?200:value.actor===4?100:4000),832),{level:16,points:0,skills:[0,0,0,0],order:{type:"hold"},idleAggro:false});match.updateVitals(value);value.hp=value.maxHp=1000000;value.mana=value.maxMana=1000000;}hero.skills=[...skills];match.unitBodies.invalidate();match.vision.update(match,true);return {match,hero,target,ally};}
 function send(match,actor,type,fields={}){const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function replay(match,count){const peer=new DotaMatch(grid,data,match.mode,{playerCount:10,playerTeams:[...match.playerTeams]});peer.restore(match.checkpoint());for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}return peer;}
 function cast(match,hero,slot,target=0){const previous=match.eventId;send(match,hero.actor,"cast",{arg:slot,target:target?.id??target});for(let n=0;n<100;n++){match.advance();const event=match.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);return event.frame;}}assert.fail("Accepted Abaddon ability must reach effect");}
 for(let slot=0;slot<4;slot++){const {match,hero}=fixture([0,0,0,0]);hero.points=10;for(const [index,level]of (slot===3?[6,11,16]:[1,3,5,7]).entries()){hero.level=level-1;assert(!match.command({actor:3,type:"learn",arg:slot}));hero.level=level;send(match,3,"learn",{arg:slot});replay(match,1);assert.equal(hero.skills[slot],index+1);}}
 report.cases.push("ten-seat-actor3-faction0-learning-four-slots-equal-adjacent-original-rank-requirements");
 for(let rank=1;rank<=4;rank++){const {match,hero,target}=fixture([rank,0,0,0]),mana=hero.mana,before=target.hp,at=cast(match,hero,0,target);assert.equal(mana-hero.mana,[50,60,70,80][rank-1]*100);assert.equal(hero.cooldowns[0],at+100);assert.equal(before-target.hp,Math.floor([10000,15000,20000,25000][rank-1]*75/100));replay(match,2);assert(match.events.some(value=>value.kind==="abaddonCoilSelf"));report.ranks.push({coilRank:rank,castFrame:at});}
 for(let rank=1;rank<=4;rank++){const {match,hero,target,ally}=fixture([0,rank,0,0]),mana=hero.mana,at=cast(match,hero,1,ally);assert.equal(mana-hero.mana,[100,105,110,115][rank-1]*100);assert.equal(hero.cooldowns[1],at+ticks([12000,10000,8000,6000][rank-1]));const capacity=[11000,14000,17000,20000][rank-1];match.damage(target,ally,capacity,"pure");assert.equal(ally.skillState.abaddonShield.remaining,0);replay(match,1);match.damage(target,ally,1,"pure");assert(!ally.skillState.abaddonShield);report.ranks.push({shieldRank:rank,castFrame:at});}
 report.cases.push("four-real-coil-and-shield-ranks-original-costs-cooldowns-self-timer-native-life-settlement-and-strict-capacity-boundary");
 {
  const {match,hero,target,ally}=fixture([0,1,0,0]);
  assert(applyStun(match,ally,5000,"BPSE"));
  assert(applyRoot(match,ally,5000,"B017",{source:target.id}));
  assert(applySilence(match,ally,5000,"BNsi",{source:target.id}));
  ally.skillState.buffs.push("B065");
  cast(match,hero,1,ally);
  assert(ally.stunUntil<=match.frame);
  assert(!isRooted(match,ally)&&!isSilenced(match,ally));
  assert(hasUnitAbility(match,ally,"B065"));
  replay(match,5);
 }
 {
  const {match,hero,target}=fixture([0,0,0,0]);hero.points=1;send(match,3,"learn",{arg:3});replay(match,1);
  hero.hp=40000;assert(applyStun(match,hero,5000,"BPSE"));match.damage(target,hero,1,"pure");
  assert(!hero.skillState.nativeIntegers?.[4250]);assert(hero.stunUntil>match.frame);
  match.damage(target,hero,1,"pure");assert.equal(hero.skillState.nativeIntegers[4250],1);
  assert.equal(hero.hp,39998);assert(hero.stunUntil<=match.frame);assert.equal(hero.cooldowns[3],match.frame+1200);
  match.damage(target,hero,100,"pure");assert.equal(hero.hp,40098);replay(match,5);
 }
 report.cases.push("shield-negative-cleanse-and-first-real-ultimate-learn-400hp-boundary-automatic-stun-release-and-synchronous-LIFE");
 for(const scepter of [false,true])for(let rank=1;rank<=3;rank++){const {match,hero,target,ally}=fixture([0,0,0,rank]);if(scepter){hero.inventory[0]=match.itemRules.newEntry(data.abilities.A0NS.scepter.itemIds[0],0);match.syncInventory(hero);}const at=cast(match,hero,3);hero.hp=50000;match.damage(target,hero,10000,"pure");assert.equal(hero.hp,60000);ally.hp=50000;match.damage(target,ally,10000,"pure");assert.equal(ally.hp,scepter?43500:40000);const before=match.checksum();kit.visuals(match,hero);assert.equal(match.checksum(),before);replay(match,20);assert.equal(hero.skillState.nativeIntegers[4250],1);report.ranks.push({borrowedRank:rank,scepter,castFrame:at});}
 report.cases.push("six-real-borrowed-base-upgrade-ranks-double-qgi-and-scepter-allied-share-with-deterministic-active-checkpoints");
 {const {match,hero,target,ally}=fixture([0,0,4,0]);send(match,3,"attack",{target:target.id});replay(match,20);assert(hasUnitAbility(match,hero,"B065"));assert(hasUnitAbility(match,target,"B066"));send(match,4,"attack",{target:target.id});replay(match,20);assert(hasUnitAbility(match,ally,"B065"));assert.equal(target.skillState.nativeIntegers[203],4);}
 for(const [skills,slot]of [[[1,0,0,0],0],[[0,1,0,0],1],[[0,0,0,1],3]]){const {match,hero}=fixture(skills);hero.hp=Math.floor(hero.maxHp/2);const order=computerOrder(match,3);assert.equal(order.arg,slot);assert.equal(order.actor,3);send(match,3,order.type,{arg:order.arg,target:order.target});replay(match,15);assert(match.events.some(value=>value.kind==="cast"&&value.source===hero.id&&value.skill===slot));}
 report.cases.push("real-attack-start-then-on-hit-frostmourne-handoff-and-all-three-human-admitted-ai-casts");assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
