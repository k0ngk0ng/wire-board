import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {createHash}from "node:crypto";

const base=new URL("../../../.local/dota/",import.meta.url),isolated=process.env.DOTA_JAKIRO_ISOLATED==="1",out=new URL(isolated?"validation/jakiro/isolated/":"validation/jakiro/",base);await mkdir(out,{recursive:true});const report={passed:false,scope:isolated?"Private-process Jakiro registration over an existing complete candidate; actual DotaMatch commands and checkpoints; not published or root-registered":"Actual registered classic6.83d Jakiro four-slot commands, attack marker event path and deterministic checkpoints",registration:isolated?"private-process-only":"repository",published:false,cases:[],ranks:[],maxOperationBytes:0,nativeRuntimeObserved:false,selectableReady:false};await writeFile(new URL("match.json",out),JSON.stringify(report));
try{
 if(isolated)await import("./jakiro_isolated.mjs");
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {ticks,worldPoint}=await import("../shared/simulation-units.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 assert(heroes.includes("jakiro"),"Jakiro must be registered before actual-match acceptance");
 const bytes=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL(isolated?"validation/jakiro/isolated/combat.json":"assets/combat.json",base));
 const data=JSON.parse(bytes),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 Object.assign(report,{combatSha256:createHash("sha256").update(bytes).digest("hex"),heroCount:Object.keys(data.heroes).length,ruleVersion,mapSha256:data.source.mapSha256,replayFrames:0});
 assert.equal(report.mapSha256,"326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495");
 assert.equal(data.heroes.jakiro.id,"E00P");
 function fixture(skills=[1,1,1,1]){const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"jakiro"],[1,"sniper"]]){send(match,"pick",{actor,arg:heroes.indexOf(key)});match.advance();}for(const value of match.units.values())if(value.kind!=="hero")value.hp=0;const hero=match.hero(0),target=match.hero(1),origin=[-960,832];Object.assign(hero,worldPoint(...origin),{level:16,skills:[...skills],points:0,idleAggro:false,order:{type:"hold"},gold:0});Object.assign(target,worldPoint(origin[0]+200,origin[1]),{level:16,skills:[0,0,0,0],points:0,idleAggro:false,order:{type:"hold"},gold:0});match.updateVitals(hero);match.updateVitals(target);hero.hp=hero.maxHp=2000000;hero.mana=hero.maxMana;target.hp=target.maxHp=2000000;match.unitBodies.invalidate();match.vision.update(match,true);return {match,hero,target,origin};}
 function send(match,type,fields={}){const actor=fields.actor??0,bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function replay(match,count){const peer=new DotaMatch(grid,data,match.mode);peer.restore(match.checkpoint());for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());report.replayFrames++;}}
 function cast(match,hero,slot,target=null,point=null){const previous=match.eventId;send(match,point?"groundCast":"cast",{arg:slot,target:target?.id??0,...(point?{x:point[0],y:point[1]}:{})});for(let n=0;n<100;n++){match.advance();const event=match.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);return event;}}assert.fail("Accepted original Jakiro operation must reach its effect");}
 for(const slot of [0,1,2,3]){const {match,hero}=fixture([0,0,0,0]);hero.points=10;for(const [index,level]of (slot===3?[6,11,16]:[1,3,5,7]).entries()){hero.level=level-1;assert(!match.command({actor:0,type:"learn",arg:slot}));hero.level=level;send(match,"learn",{arg:slot});replay(match,1);assert.equal(hero.skills[slot],index+1);}}
 report.cases.push("four-original-learning-slots-with-A2VO-not-A2UM-six-level-requirement");
 {
  const {match,hero,target,origin}=fixture([1,0,0,0]);
  assert(match.canCast(hero,0,target));
  assert(!match.canCast(hero,0,hero));
  target.invisible=true;match.vision.update(match,true);assert(!match.canCast(hero,0,target));
  target.invisible=false;match.vision.update(match,true);
  send(match,"cast",{arg:0,target:target.id});match.advance();
  assert.equal(hero.windup?.target,target.id);
  Object.assign(target,worldPoint(origin[0],origin[1]+200));match.unitBodies.invalidate();match.vision.update(match,true);
  replay(match,hero.windup.at-match.frame);
  const current=hero.skillState.jakiro;
  assert.deepEqual(current.breaths.map(wave=>wave.basis),[{x:0,y:1000000},{x:0,y:1000000}]);
  assert(match.events.some(event=>event.kind==="cast"&&event.source===hero.id&&event.target===target.id));
  Object.assign(target,worldPoint(origin[0]+200,origin[1]));match.unitBodies.invalidate();match.vision.update(match,true);
  replay(match,6);
  const fire=current.breaths.find(wave=>wave.phase==="fire");
  assert(fire.launched);assert.deepEqual(fire.basis,{x:0,y:1000000});assert.equal(fire.y,hero.y+50*256);
 }
 report.cases.push("VF3-unit-target-current-location-at-release-and-independent-delayed-fire-origin");
 for(let rank=1;rank<=4;rank++)for(const slot of [0,1,2]){const skills=[0,0,0,0];skills[slot]=rank;const {match,hero,target,origin}=fixture(skills),mana=hero.mana,event=cast(match,hero,slot,slot===2?target:null,slot===2?null:[origin[0]+Math.min(1000,match.rank(hero,slot).castRange),origin[1]]);assert.equal(mana-hero.mana,slot===0?[13500,14000,15500,17000][rank-1]:slot===1?9000:0);assert.equal(hero.cooldowns[slot],event.frame+ticks(slot===0?10000:slot===1?[12000,11000,10000,9000][rank-1]:[20000,15000,10000,4000][rank-1]));replay(match,140);assert(match.events.some(value=>value.kind===(slot===0?"jakiroBreathBurnTick":slot===1?"jakiroIcePathHit":"jakiroLiquidTick")));if(slot===2){const lifecycle=match.events.filter(value=>value.kind==="spellEndCast"&&value.source===hero.id&&value.ability==="A2UM");assert.equal(lifecycle.length,1);assert.equal(lifecycle[0].nativeRank,rank);assert.equal(lifecycle[0].slot,2);assert.equal(lifecycle[0].target,target.id);assert.equal(lifecycle[0].attackAbility,true);assert(!match.events.some(value=>value.kind==="jakiroLiquidPostDamageProfile"));assert(!hero.skillState.jakiro.liquidBurns.length);}report.ranks.push({slot,rank,castFrame:event.frame});}
 report.cases.push("twelve-real-dual-ice-liquid-ranks-costs-cooldowns-original-timers-and-A2UM-lifecycle-through-native-marker-damage-watch");
 for(const upgraded of [false,true])for(let rank=1;rank<=3;rank++){const {match,hero,target,origin}=fixture([0,0,0,rank]);if(upgraded){hero.inventory[0]=match.itemRules.newEntry(data.abilities.A0O5.scepter.itemIds[0],0);match.syncInventory(hero);}const mana=hero.mana,event=cast(match,hero,3,null,[origin[0]+1000,origin[1]]);assert.equal(mana-hero.mana,[22000,33000,44000][rank-1]);assert.equal(hero.cooldowns[3],event.frame+1200);replay(match,12);assert.equal(match.events.filter(value=>value.kind==="jakiroMacropyreFlame").length,upgraded?11:6);replay(match,upgraded?300:160);assert(target.hp<target.maxHp);assert(!hero.skillState.jakiro.flames.length);report.ranks.push({slot:3,rank,upgraded,castFrame:event.frame});}
 report.cases.push("six-real-Macropyre-base-Scepter-ranks-source-orders-original-AHfs-art-damage-and-checkpoint-cleanup");
 for(const slot of [0,1,2,3]){const skills=[0,0,0,0];skills[slot]=1;const {match,hero,target}=fixture(skills);const operation=computerOrder(match,0);assert.equal(operation.arg,slot);assert(match.command(operation));match.advance(20);assert(match.events.some(value=>value.kind==="cast"&&value.source===hero.id&&value.skill===slot));target.invisible=true;match.vision.update(match,true);assert(!["cast","groundCast"].includes(computerOrder(match,0)?.type));}
 report.cases.push("all-four-real-AI-operations-use-human-command-admission-and-visible-information");assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
