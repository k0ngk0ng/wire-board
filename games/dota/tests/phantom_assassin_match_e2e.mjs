import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes,armorDamage}from "../shared/combat-rules.mjs";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {computerOrder}from "../shared/opponent.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/phantom-assassin/",base);await mkdir(output,{recursive:true});
const report={passed:false,scope:"Actual classic Phantom Assassin command, source-scripted projectile, Strike, Blur/evasion, native-static attack PRD and checkpoints",cases:[],ranks:[],maxOperationBytes:0,nativeRuntimeObserved:false,selectableReady:false};await writeFile(new URL("match.json",output),JSON.stringify(report));
try{
 assert(heroes.includes("phantomAssassin"),"Register the complete original Phantom Assassin kit before actual-match cases");const {phantomAssassinKit:kit}=await import("../shared/hero-kits/phantom-assassin.mjs");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("validation/phantom-assassin/candidate/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function fixture(skills=[1,1,1,1]){
  const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"phantomAssassin"],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(0),target=match.hero(1),origin=[-960,832];Object.assign(hero,worldPoint(...origin),{level:16,skills:[...skills],points:0,idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(origin[0]+100,origin[1]),{level:16,skills:[0,0,0,0],points:0,idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);if(skills[2]){hero.skills[2]=1;kit.onLearn(match,hero,2);hero.skills[2]=skills[2];}match.vision.update(match,true);return {match,hero,target,origin};
 }
 function send(match,type,fields={}){const actor=fields.actor??0,bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function cast(match,hero,slot,target){const previous=match.eventId;send(match,"cast",{arg:slot,target:target.id});for(let n=0;n<100;n++){match.advance();const event=match.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){if(slot!==1)match.clearOrder(hero);hero.idleAggro=false;return event.frame;}}assert.fail("Accepted Phantom Assassin spell must reach effect");}
 function restore(match){const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());return peer;}
 function replay(match,count){const peer=restore(match);for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}return peer;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0]);target.x=hero.x+500*256;const hp=target.hp,mana=hero.mana,at=cast(match,hero,0,target);assert.equal(mana-hero.mana,[3000,2500,2000,1500][rank-1]);assert.equal(hero.cooldowns[0],at+120);assert.equal(target.hp,hp);assert(match.reveals.some(value=>value.ability==="A0YM"&&value.radius===600&&value.fly));const peer=replay(match,7);assert.equal(target.hp,hp);match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());assert.equal(hp-target.hp,[3000,5000,7000,9000][rank-1]);assert(target.skillState.slows.some(value=>value.buff==="B092"&&value.until===match.frame+rank*20&&value.moveBasisPoints===5000&&value.attackBasisPoints===0));assert(match.events.some(value=>value.kind==="death"&&value.reason==="pa-dagger-proxy"&&value.source===0));replay(match,85);report.ranks.push({daggerRank:rank,castFrame:at});
 }
 report.cases.push("four-rank-real-dagger-captured-rank-pure-half-hero-damage30ms-flight-vision-slow-null-killer-and-replay");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0]),baseline=match.stats(hero).interval,mana=hero.mana;target.x=hero.x+800*256;target.hp=target.maxHp=1000000;const at=cast(match,hero,1,target);assert.equal(mana-hero.mana,5000);assert.equal(hero.cooldowns[1],at+ticks([14000,11000,8000,5000][rank-1]));assert.equal(hero.x,target.x);assert.equal(hero.y,target.y);assert.equal(hero.order.type,"attack");assert.equal(hero.order.target,target.id);assert.equal(hero.disjointGeneration,0);assert(match.stats(hero).interval<baseline);const peer=restore(match);for(let n=0;n<100&&hero.skillState.phantomAssassin.strikes.length;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}assert.equal(hero.skillState.phantomAssassin.strikes.length,0);assert.equal(match.stats(hero).interval,baseline);assert(match.events.some(value=>value.kind==="phantomStrikeEnd"&&value.reason==="four-attacks"));report.ranks.push({strikeRank:rank,castFrame:at});
 }
 report.cases.push("four-rank-real-exact-enemy-strike130ias-force-attack-four-starts-original-cooldowns-and-replay");
 {
  const {match,hero,target}=fixture([0,1,0,0]),ally=structuredClone(target);Object.assign(ally,{id:match.nextId++,team:hero.team,x:hero.x+700*256});match.units.set(ally.id,ally);const baseline=match.stats(hero).interval;cast(match,hero,1,ally);assert.equal(hero.x,ally.x);assert.equal(hero.y,ally.y);assert.equal(match.stats(hero).interval,baseline);assert.notEqual(hero.order?.type,"attack");assert.equal(hero.skillState.phantomAssassin.strikes.length,0);replay(match,10);report.cases.push("real-friendly-strike-remains-legal-without-enemy-ias-or-attack-order");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0]);target.x=hero.x+4000*256;match.advance(15);assert.equal(kit.presentation(match,hero).opacityByte,255);const peer=replay(match,1);assert.equal(kit.presentation(match,hero).opacityByte,63);assert.equal(kit.presentation(match,hero).minimapHiddenForEnemies,true);assert.equal(match.isInvisible(hero),false);assert.equal(hero.skillState.nativeIntegers[4302],1);target.invisible=true;target.x=hero.x+100*256;peer.hero(1).invisible=true;peer.hero(1).x=target.x;for(let n=0;n<16;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}assert.equal(kit.presentation(match,hero).opacityByte,255);assert.equal(kit.presentation(match,hero).minimapHiddenForEnemies,false);assert.equal(hero.skillState.nativeIntegers[4302],2);report.ranks.push({blurRank:rank});
 }
 report.cases.push("four-rank-real-blur-eight-poll-hysteresis-native-marker-minimap-only-and-hidden-hero-proximity-replay");
 {
  const {match,hero}=fixture([0,0,1,0]);hero.inventory[0]=match.itemRules.newEntry("I0J6",0);match.syncInventory(hero);assert.equal(kit.evasionBasisPoints(match,hero),3500);hero.skills[2]=2;kit.onLearn(match,hero,2);assert.equal(kit.evasionBasisPoints(match,hero),3500);hero.inventory[0]=null;match.syncInventory(hero);match.advance();assert.equal(kit.evasionBasisPoints(match,hero),3000);replay(match,10);report.cases.push("real-relevant-item-sync-float32-gt1-35percent-old-aggregate-leveling-and-zero-timer-drop");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0]);hero.hp=hero.maxHp=1000000;send(match,"attack",{actor:1,target:hero.id});let found=false;for(let n=0;n<500&&!found;n++){const hp=hero.hp,previous=match.eventId;match.advance();const miss=match.events.find(value=>value.n>previous&&value.kind==="miss"&&value.target===hero.id&&value.reason==="evasion");if(miss){const regenerated=(match.frame-match.started)%20===0?match.stats(hero).hpRegen:0;assert.equal(hero.hp,Math.min(hero.maxHp,hp+regenerated));found=true;}}assert(found);match.clearOrder(target);replay(match,8);
 }
 report.cases.push("four-rank-actual-ranged-attacks-native-evasion-profile-miss-no-health-loss-and-checkpoint");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture([0,0,0,rank]);target.hp=target.maxHp=1000000;hero.skillState.phantomAssassin.coupFailures=31;const hp=target.hp,previous=match.eventId;send(match,"attack",{target:target.id});for(let n=0;n<30&&!match.events.some(value=>value.n>previous&&value.kind==="critical");n++)match.advance();match.clearOrder(hero);const critical=match.events.find(value=>value.n>previous&&value.kind==="critical");assert(critical);assert.equal(critical.multiplierBasisPoints,[23000,34000,45000][rank-1]);assert.equal(critical.amount,Math.floor(critical.baseAmount*critical.multiplierBasisPoints/10000));assert.equal(hp-target.hp,armorDamage(critical.amount,match.stats(target).armor100));assert.equal(hero.skillState.phantomAssassin.coupFailures,0);replay(match,8);report.ranks.push({coupRank:rank});
 }
 report.cases.push("three-rank-real-native-aocr-table-multipliers-native-static-prd-guaranteed-boundary-reset-and-physical-armor");
 {
  const {match,hero,target}=fixture([1,0,0,0]);target.buffs=["B0BI"];const mana=hero.mana;cast(match,hero,0,target);assert.equal(mana-hero.mana,3000);assert.equal(hero.skillState.phantomAssassin.daggers.length,0);target.buffs=["B014"];hero.cooldowns[0]=0;assert(!match.canCast(hero,0,target));report.cases.push("actual-nni-blocks-dagger-launch-with-accepted-cost-and-immune-direct-admission");
 }
 for(const [skills,slot,distance]of [[[1,0,0,0],0,100],[[0,1,0,0],1,800]]){const {match,hero,target}=fixture(skills);target.x=hero.x+distance*256;match.vision.update(match,true);const order=computerOrder(match,0);assert.equal(order.type,"cast");assert.equal(order.arg,slot);assert(match.command(order));match.advance(20);assert(match.events.some(value=>value.kind==="cast"&&value.skill===slot));target.invisible=true;match.clearOrder(hero);hero.cooldowns[slot]=0;match.vision.update(match,true);assert.notEqual(computerOrder(match,0)?.type,"cast");const before=match.checksum();kit.presentation(match,hero);kit.visuals(match,hero);assert.equal(match.checksum(),before);}
 report.cases.push("both-active-ai-human-targets-costs-visibility-and-pure-presentation");assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
