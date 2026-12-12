import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {computerOrder}from "../shared/opponent.mjs";
import {isSilenced}from "../shared/silence.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/bloodseeker/",base);
await mkdir(output,{recursive:true});
const input=process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base);
const formal=input.href===new URL("assets/combat.json",base).href;
const receipt=new URL(formal?"match.json":"match-isolated.json",output);
const report={passed:false,formal,ruleVersion,scope:"Actual classic6.83d Bloodseeker commands, all ranks, original scripted effects and deterministic checkpoints",cases:[],ranks:[],maxOperationBytes:0,replayedFrames:0,nativeRuntimeObserved:false,selectableReady:false};
await writeFile(receipt,JSON.stringify(report));
try{
 assert(heroes.includes("bloodseeker"),"Bloodseeker must be registered before real pick");
 const {bloodseekerKit:kit}=await import("../shared/hero-kits/bloodseeker.mjs");
 const raw=await readFile(input),data=JSON.parse(raw),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 report.combatSha256=createHash("sha256").update(raw).digest("hex");
 report.gridSha256=createHash("sha256").update(grid).digest("hex");
 report.heroCount=Object.keys(data.heroes).length;
 assert.equal(data.heroes.bloodseeker?.id,"Hvsh");
 assert.deepEqual(data.heroes.bloodseeker.abilities,["A311","A2X9","A0I8","A0LH"]);
 if(formal)assert.deepEqual(Object.keys(data.heroes),heroes);
 function fixture(skills=[1,1,1,1]){const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"bloodseeker"],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}for(const value of match.units.values())if(value.kind!=="hero")value.hp=0;const origin=[-960,832],hero=match.hero(0),target=match.hero(1);assert(match.nav.walkable(...origin));for(const [value,point,learned]of [[hero,origin,skills],[target,[origin[0]+200,origin[1]],[0,0,0,0]]]){Object.assign(value,worldPoint(...point),{level:16,skills:[...learned],points:0,idleAggro:false,order:{type:"hold"},gold:0});match.updateVitals(value);value.hp=value.maxHp=2000000;value.mana=value.maxMana=1000000;}if(skills[2]){hero.skills[2]=1;kit.onLearn(match,hero,2);hero.skills[2]=skills[2];}match.unitBodies.invalidate();match.vision.update(match,true);return {match,hero,target,origin};}
 function send(match,type,fields={}){const actor=fields.actor??0,bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function cast(match,hero,slot,target=0,point=null){const previous=match.eventId;send(match,point?"groundCast":"cast",{actor:hero.actor??hero.team,arg:slot,target:target?.id??target,...(point?{x:point[0],y:point[1]}:{})});for(let n=0;n<100;n++){match.advance();const event=match.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);hero.idleAggro=false;return event.frame;}}assert.fail("Accepted Bloodseeker ability must reach its source effect");}
 function replay(match,count,events=[]){
  const peer=new DotaMatch(grid,data,match.mode);
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(match.checksum(),peer.checksum());
  let previous=match.eventId;
  for(let n=0;n<count;n++){
   match.advance();
   peer.advance();
   assert.equal(match.checksum(),peer.checksum());
   const recent=match.events.filter(value=>value.n>previous);
   assert.deepEqual(peer.events.filter(value=>value.n>previous),recent);
   events.push(...recent);
   previous=match.eventId;
   report.replayedFrames++;
  }
  return peer;
 }
 for(const slot of [0,1,2,3]){const {match,hero}=fixture([0,0,0,0]);hero.points=10;for(const [index,level]of (slot===3?[6,11,16]:[1,3,5,7]).entries()){hero.level=level-1;assert(!match.command({actor:0,type:"learn",arg:slot}));hero.level=level;send(match,"learn",{arg:slot});replay(match,1);assert.equal(hero.skills[slot],index+1);}assert(!match.command({actor:0,type:"learn",arg:slot}));}
 report.cases.push("all-four-original-learning-slots-and-adjacent-level-gates-including-first-passive-registration");
 for(let rank=1;rank<=4;rank++){const {match,hero,target}=fixture([rank,0,0,0]),mana=hero.mana,at=cast(match,hero,0,hero);assert.equal(hero.mana,mana);assert.equal(hero.cooldowns[0],at+ticks([12000,10000,8000,6000][rank-1]));const hp=target.hp;match.damage(hero,target,10000,"magic");assert.equal(hp-target.hp,7500+Math.floor(7500*(2000+500*rank)/10000));assert(kit.visuals(match,hero).some(value=>value.attachment==="hand,right"));replay(match,(8+rank)*20);assert.equal(hero.skillState.bloodseeker.rages.length,0);report.ranks.push({bloodrageRank:rank,castFrame:at});}
 report.cases.push("four-real-bloodrage-self-casts-original-cost-profile-cooldowns-settled-event-extras-original-hand-art-expiration-and-checkpoint");
 for(let rank=1;rank<=4;rank++){const {match,hero,target,origin}=fixture([0,rank,0,0]),mana=hero.mana,at=cast(match,hero,1,0,[origin[0]+200,origin[1]]);assert.equal(mana-hero.mana,10000);assert.equal(hero.cooldowns[1],at+ticks([29000,26000,23000,20000][rank-1]));assert.equal(target.hp,target.maxHp);replay(match,59);assert.equal(target.hp,target.maxHp);replay(match,1);const event=match.events.find(value=>value.kind==="bloodRiteResolve");assert(event&&event.rank===rank);assert.equal(event.hits.find(value=>value.target===target.id).amount,Math.floor([12000,16000,20000,24000][rank-1]*75/100));assert(isSilenced(match,target));replay(match,(rank+2)*20);assert(!isSilenced(match,target));report.ranks.push({bloodRiteRank:rank,castFrame:at});}
 report.cases.push("four-real-point-rite-commands100mana-source-cooldowns-three-second-delay-damage-native-silence-expiration-and-checkpoint");
 {const {match,hero,target}=fixture([0,0,4,0]);target.hp=target.maxHp/4;replay(match,5);assert.equal(hero.skillState.bloodseeker.thirst.stacks,6);assert.equal(hero.skillState.nativeIntegers[814],6);assert(hero.skillState.bloodseeker.thirst.tracked.includes(target.id));assert(match.reveals.some(value=>value.ability==="A0I8"&&value.radius===100));const before=hero.x;send(match,"move",{x:Math.round(hero.x/256)+300,y:Math.round(hero.y/256)});replay(match,10);assert(hero.x>before);const checksum=match.checksum();kit.visuals(match,hero);assert.equal(match.checksum(),checksum);}
 report.cases.push("real-passive-quarter-second-missing-health-stack6-original-damage-and100fog-viewer-movement-operations-and-checkpoint");
 for(let rank=1;rank<=3;rank++){const {match,hero,target}=fixture([0,0,0,rank]),mana=hero.mana,at=cast(match,hero,3,target);assert.equal(mana-hero.mana,[150,200,250][rank-1]*100);assert.equal(hero.cooldowns[3],at+1200);assert(hasUnitAbility(match,target,"A0IH"));assert.equal(target.hp,target.maxHp);target.x+=100*256;const events=[];replay(match,5,events);assert.equal(events.find(value=>value.kind==="ruptureSample").lifeLossHundredths,rank*2000);assert(!events.some(value=>value.kind==="damage"));replay(match,244);assert(hasUnitAbility(match,target,"A0IH"));replay(match,1);assert(!hasUnitAbility(match,target,"A0IH"));report.ranks.push({ruptureRank:rank,castFrame:at});}
 report.cases.push("three-real-rupture-casts-costs-60second-cooldown-no-initial-no-projectile-direct-life-loss-and12500ms50thsample-expiration");
 for(const slot of [0,1,3]){const skills=[0,0,0,0];skills[slot]=1;const {match,hero,target}=fixture(skills);match.vision.update(match,true);const operation=computerOrder(match,0);assert.equal(operation.arg,slot);assert.equal(operation.type,slot===1?"groundCast":"cast");assert(match.command(operation));match.advance(20);assert(match.events.some(value=>value.kind==="cast"&&value.skill===slot));match.clearOrder(hero);hero.cooldowns[slot]=0;target.invisible=true;match.vision.update(match,true);assert(!["cast","groundCast"].includes(computerOrder(match,0)?.type));}
 report.cases.push("all-three-active-computer-orders-share-human-resource-and-visible-target-admission");assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(receipt,JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
