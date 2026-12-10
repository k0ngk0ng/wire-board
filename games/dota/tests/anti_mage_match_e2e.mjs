import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes,armorDamage}from "../shared/combat-rules.mjs";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {computerOrder}from "../shared/opponent.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/anti-mage/",base);await mkdir(output,{recursive:true});
const report={passed:false,scope:"Actual classic Anti-Mage command, Feedback, Blink/disjoint, incoming resistance, Mana Void and checkpoint pipeline",cases:[],ranks:[],maxOperationBytes:0,nativeRuntimeObserved:false,selectableReady:false};await writeFile(new URL("match.json",output),JSON.stringify(report));
try{
 assert(heroes.includes("antiMage"),"Register the complete original Anti-Mage kit before actual-match cases");const {antiMageKit:kit}=await import("../shared/hero-kits/anti-mage.mjs");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("validation/anti-mage/candidate/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function fixture(skills=[1,1,1,1],enemy="sniper"){
  const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"antiMage"],[1,enemy]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(0),target=match.hero(1),origin=[-960,832];Object.assign(hero,worldPoint(...origin),{level:16,skills:[...skills],points:0,idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(origin[0]+100,origin[1]),{level:16,skills:enemy==="sven"?[1,0,0,0]:[0,0,0,0],points:0,idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);match.vision.update(match,true);return {match,hero,target,origin};
 }
 function send(match,type,fields={}){const actor=fields.actor??0,bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function cast(match,hero,slot,target,point){const previous=match.eventId;send(match,point?"groundCast":"cast",{actor:hero.team,arg:slot,target:target?.id??0,...(point?{x:point[0],y:point[1]}:{})});for(let n=0;n<100;n++){match.advance();const event=match.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);hero.idleAggro=false;return event.frame;}}assert.fail("Accepted Anti-Mage spell must reach effect");}
 function restore(match){const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());return peer;}
 function replay(match,count){const peer=restore(match);for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}return peer;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0]);assert.equal(match.stats(hero).projectile,0);const previous=match.eventId,mana=target.mana;send(match,"attack",{target:target.id});for(let n=0;n<30&&!match.events.some(value=>value.n>previous&&value.kind==="manaBreak");n++)match.advance();match.clearOrder(hero);const event=match.events.find(value=>value.n>previous&&value.kind==="manaBreak");assert(event);assert.equal(event.burned,[2800,4000,5200,6400][rank-1]);assert.equal(mana-target.mana,event.burned);assert.equal(event.amount,Math.floor(event.burned*6000/10000));assert.equal(event.damage,armorDamage(event.amount,match.stats(target).armor100));replay(match,8);report.ranks.push({manaBreakRank:rank});
 }
 report.cases.push("four-rank-real-melee-feedback-burn-cap60percent-physical-armor-and-replay");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,origin}=fixture([0,rank,0,0]),mana=hero.mana,at=cast(match,hero,1,null,[origin[0]+2000,origin[1]]);assert.equal(mana-hero.mana,6000);assert.equal(hero.cooldowns[1],at+ticks([12000,9000,7000,5000][rank-1]));assert.equal(hero.x,(origin[0]+[1000,1075,1150,1150][rank-1])*256);assert.equal(hero.y,origin[1]*256);assert.equal(hero.disjointGeneration,1);assert.deepEqual(hero.skillState.nativeVertexColor,[255,255,255,0]);const sight=match.reveals.find(value=>value.source===hero.id&&value.ability==="AEbl");assert.equal(sight.radius,1200);assert.equal(sight.x,origin[0]*256);replay(match,25);assert.deepEqual(hero.skillState.nativeVertexColor,[255,255,255,255]);assert(!match.reveals.some(value=>value.source===hero.id&&value.ability==="AEbl"));assert(kit.visuals(match,hero).every(value=>value.phase!=="blinkShadow"));replay(match,80);assert.equal(hero.skillState.antiMage.shadows.length,0);report.ranks.push({blinkRank:rank,castFrame:at});
 }
 report.cases.push("four-rank-real-point-blink-cost-range-cooldown-native-shadow-alpha-remove-and-checkpoint");
 {
  const {match,hero,origin}=fixture([0,1,0,0]);cast(match,hero,1,null,[origin[0]+1,origin[1]]);assert.equal(hero.x,(origin[0]+200)*256);assert.equal(hero.y,origin[1]*256);replay(match,8);report.cases.push("native-blink200-minimum-range-with-integer-adjacent-point");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0],"sven"),hp=hero.hp;cast(match,target,0,hero);for(let n=0;n<30&&hero.hp===hp;n++)match.advance();assert.equal(hp-hero.hp,Math.floor(7500*[7400,6600,5800,5000][rank-1]/10000));replay(match,8);report.ranks.push({shieldRank:rank});
 }
 report.cases.push("four-rank-actual-stormbolt-base-hero-plus-classic-passive-spell-shield-resistance");
 {
  const {match,hero,target}=fixture([0,0,1,0]),item=Object.values(data.itemCatalog).find(value=>value.passives?.some(passive=>passive.type==="magicResistance"));assert(item);hero.inventory[0]=match.itemRules.newEntry(item.id,0);match.syncInventory(hero);match.updateVitals(hero);const passive=item.passives.find(value=>value.type==="magicResistance"),hp=hero.hp;match.damage(target,hero,10000,"magic");assert.equal(hp-hero.hp,Math.floor(Math.floor(7500*passive.damageTakenBasisPoints/10000)*7400/10000));const physical=hero.hp;match.damage(target,hero,10000,"physical");assert.equal(physical-hero.hp,armorDamage(10000,match.stats(hero).armor100));const pure=hero.hp;match.damage(target,hero,1000,"pure");assert.equal(pure-hero.hp,1000);replay(match,8);
  report.cases.push("original-item-aidd-plus-shield-multiplication-and-unchanged-physical-pure-damage");
 }
 {
  const {match,hero,target,origin}=fixture([0,4,0,0],"sven");target.x=hero.x+500*256;const hp=hero.hp;cast(match,target,0,hero);assert(match.effects.length||target.skillState?.sven);cast(match,hero,1,null,[origin[0]-1150,origin[1]]);replay(match,30);assert.equal(hero.hp,hp);assert(hero.stunUntil<=match.frame);assert.equal(hero.disjointGeneration,1);assert(match.events.some(value=>value.kind==="disjoint"&&value.target===hero.id));report.cases.push("actual-blink-disjoints-original-dodgeable-stormbolt-and-replays-generation");
 }
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture([0,0,0,rank]);target.mana=target.maxMana-50000;const hp=target.hp,mana=hero.mana,at=cast(match,hero,3,target);assert.equal(mana-hero.mana,[12500,20000,27500][rank-1]);assert.equal(hero.cooldowns[3],at+1400);assert.equal(hp-target.hp,[22500,31875,41250][rank-1]);assert.equal(target.stunUntil,at+5);assert(match.events.some(value=>value.kind==="skillSound"&&value.key==="antiMageManaVoid"));replay(match,12);report.ranks.push({voidRank:rank,castFrame:at});
 }
 report.cases.push("three-rank-real-instant-captured-mana-void-p6i1-original-cost-cooldown250ms-dd1-stun-and-replay");
 {
  const {match,hero,target}=fixture([0,0,0,1]);target.buffs=["B0BI"];const hp=target.hp,mana=hero.mana;cast(match,hero,3,target);assert.equal(mana-hero.mana,12500);assert.equal(target.hp,hp);assert(!target.stunUntil);assert(match.events.some(value=>value.kind==="spellBlock"));
  report.cases.push("actual-nni-accepted-mana-void-spends-cost-without-qn2-damage-or-stun");
 }
 for(const [skills,slot]of [[[0,1,0,0],1],[[0,0,0,1],3]]){
  const {match,hero,target}=fixture(skills);target.mana=0;if(slot===1)target.x=hero.x+800*256;match.vision.update(match,true);const order=computerOrder(match,0);assert.equal(order.arg,slot);assert.equal(order.type,slot===1?"groundCast":"cast");assert(match.command(order));match.advance(20);assert(match.events.some(value=>value.kind==="cast"&&value.skill===slot));target.invisible=true;match.clearOrder(hero);hero.cooldowns[slot]=0;match.vision.update(match,true);assert(!["cast","groundCast"].includes(computerOrder(match,0)?.type));const before=match.checksum();kit.visuals(match,hero);assert.equal(match.checksum(),before);
 }
 report.cases.push("both-active-ai-slots-use-human-target-modes-costs-visibility-and-pure-visual-queries");assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
