import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {computerOrder}from "../shared/opponent.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/lina/",base);
await mkdir(output,{recursive:true});
const report={passed:false,scope:"Actual Lina source-profiled native spells, accepted effect/Soul, normal versus Scepter Laguna, AI and checkpoint pipeline",cases:[],ranks:[],maxOperationBytes:0,nativeRuntimeObserved:false,selectableReady:false};
await writeFile(new URL("match.json",output),JSON.stringify(report));
try{
 const {linaKit:kit}=await import("../shared/hero-kits/lina.mjs");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("validation/hero-kits/candidate/combat.json",base)));
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 assert(heroes.includes("lina")&&data.heroes.lina,"Prepare the complete Lina source candidate before actual-match cases");
 function fixture(skills=[1,1,1,1]){
  const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"lina"],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}
  for(const value of match.units.values())if(value.kind!=="hero")value.hp=0;
  const hero=match.hero(0),target=match.hero(1),origin=[-960,832];Object.assign(hero,worldPoint(...origin),{level:16,skills:[...skills],points:20,idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(origin[0]+200,origin[1]),{level:16,skills:[0,0,0,0],points:20,idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);if(skills[2]){hero.skills[2]=1;kit.onLearn(match,hero,2);hero.skills[2]=skills[2];}match.vision.update(match,true);return {match,hero,target,origin};
 }
 function send(match,type,fields={}){const bytes=encodeOperation({actor:0,type,sequence:match.sequences[0]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function cast(match,hero,slot,target,point){const previous=match.eventId;send(match,point?"groundCast":"cast",{arg:slot,target:target?.id??0,...(point?{x:point[0],y:point[1]}:{})});for(let n=0;n<100;n++){match.advance();const event=match.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);hero.idleAggro=false;return event.frame;}}assert.fail("The accepted Lina spell must reach effect");}
 function restore(match){const restored=new DotaMatch(grid,data,"duel");restored.restore(match.checkpoint());return restored;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,origin}=fixture([rank,0,0,0]);Object.assign(target,worldPoint(origin[0]+600,origin[1]));const hp=target.hp,mana=hero.mana,at=cast(match,hero,0,null,[origin[0]+800,origin[1]]);assert.equal(mana-hero.mana,[10000,11500,13000,14500][rank-1]);assert.equal(hero.cooldowns[0],at+170);assert.equal(target.hp,hp);const replay=restore(match);let settled=false;for(let n=0;n<30;n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());if(!settled&&target.hp<hp){assert.equal(hp-target.hp,[110,180,250,320][rank-1]*75);settled=true;}}assert(settled);assert(!hero.skillState.lina.waves.some(value=>!value.complete));report.ranks.push({dragonRank:rank,castFrame:at});
 }
 report.cases.push("four-rank-real-point-dragon-cost-cooldown-declared-native-geometry-flight-and-checkpoint");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0]),hp=target.hp,mana=hero.mana,at=cast(match,hero,1,null,[target.x/256,target.y/256]);assert.equal(mana-hero.mana,[10000,11000,12000,13000][rank-1]);assert.equal(hero.cooldowns[1],at+140);match.advance(9);assert.equal(target.hp,hp);const replay=restore(match);match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());assert.equal(hp-target.hp,[120,160,200,240][rank-1]*75);assert.equal(target.stunUntil,at+10+ticks([1600,1900,2200,2500][rank-1]));for(let n=0;n<40;n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}assert(match.events.some(value=>value.kind==="death"&&value.reason==="lina-lsa-timed-life"));report.ranks.push({arrayRank:rank,castFrame:at});
 }
 report.cases.push("four-rank-real-lsa500ms-stun-two-second-proxy-death-and-checkpoint");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([1,1,rank,1]),baseline=match.stats(hero);for(const slot of [0,1,3]){cast(match,hero,slot,slot===3?target:null,slot===3?null:[target.x/256,target.y/256]);assert.equal(hero.skillState.lina.soulBuffs[0].stack,slot===0?1:slot===1?2:3);}assert.equal(hero.skillState.speedBonuses.find(value=>value.ability.startsWith("A")).attackBasisPoints,[12000,16500,21000,25500][rank-1]);assert(match.stats(hero).speed>baseline.speed);assert(match.stats(hero).interval<baseline.interval);const replay=restore(match);for(let n=0;n<201;n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}assert.equal(hero.skillState.lina.soulBuffs.length,0);assert.equal(match.stats(hero).speed,baseline.speed);report.ranks.push({soulRank:rank});
 }
 report.cases.push("four-rank-real-three-active-effect-soul-stages-movement-attack-speed-and-expiration-replay");
 for(let rank=1;rank<=3;rank++)for(const scepter of [false,true]){
  const {match,hero,target}=fixture([0,0,0,rank]);target.hp=target.maxHp=1000000;if(scepter){hero.inventory[0]=match.itemRules.newEntry("I0AY",0);match.syncInventory(hero);match.updateVitals(hero);}const hp=target.hp,mana=hero.mana,at=cast(match,hero,3,target);assert.equal(mana-hero.mana,(scepter?[28000,42000,64000]:[28000,42000,68000])[rank-1]);assert.equal(hero.cooldowns[3],at+ticks([70000,60000,50000][rank-1]));assert.equal(hp-target.hp,scepter?[45000,67500,95000][rank-1]:0);const replay=restore(match);for(let n=0;n<4;n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}assert.equal(hp-target.hp,[450,675,950][rank-1]*(scepter?100:75));assert(kit.visuals(match,hero).some(value=>value.kind==="lightning"&&value.type==="CLPB"));report.ranks.push({lagunaRank:rank,scepter,castFrame:at});
 }
 report.cases.push("three-rank-normal-flight-vs-instant-pure-scepter-original-costs-cooldowns-clpb-and-replay");
 {
  const {match,hero,target}=fixture([0,0,1,1]);target.buffs=["B014"];assert(match.canCast(hero,3,target));const mana=hero.mana;send(match,"cast",{arg:3,target:target.id});match.advance(12);assert.equal(hero.mana,mana);assert.equal(hero.cooldowns[3],0);assert.equal(hero.skillState.lina.soulBuffs.length,0);assert(match.events.some(value=>value.kind==="interfaceError"&&value.lifetimeMs===2000&&value.audienceActor===0));hero.inventory[0]=match.itemRules.newEntry("I0AY",0);match.syncInventory(hero);match.updateVitals(hero);const hp=target.hp;cast(match,hero,3,target);assert.equal(hp-target.hp,45000);assert.equal(hero.skillState.lina.soulBuffs[0].stack,1);
  report.cases.push("real-normal-rki-cast-start-zero-cost-cancel-owner-interface-error-and-scepter-immunity-pierce");
 }
 {
  const {match,hero,target}=fixture([0,0,1,1]);target.buffs=["B0BI"];const hp=target.hp;cast(match,hero,3,target);match.advance(8);assert.equal(target.hp,hp);assert.equal(hero.skillState.lina.soulBuffs[0].stack,1);assert(match.events.some(value=>value.kind==="spellBlock"));
  report.cases.push("real-nni-accepted-laguna-block-still-triggers-original-four-id-fiery-soul");
 }
 for(const [skills,slot]of [[[1,0,0,0],0],[[0,1,0,0],1],[[0,0,0,1],3]]){
  const {match,hero,target}=fixture(skills);hero.points=0;const order=computerOrder(match,0);assert.equal(order.arg,slot);assert.equal(order.type,slot===3?"cast":"groundCast");assert(match.command(order));match.advance(20);assert(match.events.some(value=>value.kind==="cast"&&value.skill===slot));target.invisible=true;match.clearOrder(hero);hero.cooldowns[slot]=0;match.vision.update(match,true);assert(!["cast","groundCast"].includes(computerOrder(match,0)?.type));const before=match.checksum();kit.visuals(match,hero);assert.equal(match.checksum(),before);
 }
 report.cases.push("real-computer-orders-share-human-spell-target-modes-and-ignore-hidden-targets");
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
