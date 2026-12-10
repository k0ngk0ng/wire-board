import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes,baseUnit}from "../shared/combat-rules.mjs";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {computerOrder}from "../shared/opponent.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/vengeful-spirit/",base);
await mkdir(output,{recursive:true});
const report={passed:false,scope:"Actual Vengeful Spirit command, projectile, source wave, signed aura, death, transport and checkpoint pipeline",cases:[],ranks:[],maxOperationBytes:0,nativeRuntimeObserved:false,selectableReady:false};
await writeFile(new URL("match.json",output),JSON.stringify(report));
try{
 const {vengefulSpiritKit:kit}=await import("../shared/hero-kits/vengeful-spirit.mjs");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("validation/hero-kits/candidate/combat.json",base)));
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 assert(heroes.includes("vengefulSpirit")&&data.heroes.vengefulSpirit,"Prepare the complete Vengeful Spirit source candidate before actual-match cases");
 function fixture(skills=[1,1,1,1],enemy="sniper"){
  const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"vengefulSpirit"],[1,enemy]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}
  for(const value of match.units.values())if(value.kind!=="hero")value.hp=0;
  const hero=match.hero(0),target=match.hero(1),origin=[-960,832];assert(match.nav.walkable(...origin)&&match.nav.walkable(origin[0]+200,origin[1]));
  Object.assign(hero,worldPoint(...origin),{level:16,skills:[...skills],points:20,idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(origin[0]+200,origin[1]),{level:16,skills:[0,0,0,0],points:20,idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);
  if(skills[2]){hero.skills[2]=1;kit.onLearn(match,hero,2);hero.skills[2]=skills[2];}match.vision.update(match,true);return {match,hero,target,origin};
 }
 function send(match,actor,type,fields={}){const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function cast(match,hero,slot,target,point){const previous=match.eventId;send(match,0,point?"groundCast":"cast",{arg:slot,target:target?.id??0,...(point?{x:point[0],y:point[1]}:{})});for(let n=0;n<100;n++){match.advance();const event=match.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);hero.idleAggro=false;return event.frame;}}assert.fail("The actual accepted Vengeful Spirit spell must reach effect");}
 function restore(match){const restored=new DotaMatch(grid,data,"duel");restored.restore(match.checkpoint());return restored;}
 function creep(match,team,x,y){const value=baseUnit(match.nextId++,"creep",team,data.creeps[team===0?"sentinel":"scourge"].melee.id,[x,y],100000);Object.assign(value,{role:"melee",lane:"middle",order:{type:"hold"},nextPath:100000,nextAttack:100000,idleAggro:false});match.units.set(value.id,value);return value;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0]),mana=hero.mana,hp=target.hp;send(match,0,"cast",{arg:0,target:target.id});match.advance();assert(kit.visuals(match,hero).some(value=>value.attachment==="weapon"&&value.model===data.abilities.A02A.casterEffect.model));assert.equal(hero.mana,mana);assert.equal(target.hp,hp);
  for(let n=0;n<30&&!match.effects.some(value=>value.kind==="spell");n++)match.advance();const at=match.frame;assert.equal(mana-hero.mana,[11000,12000,13000,14000][rank-1]);assert.equal(hero.cooldowns[0],at+ticks([13000,12000,11000,10000][rank-1]));assert.equal(target.hp,hp);const replay=restore(match);for(let n=0;n<8;n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}assert.equal(hp-target.hp,[100,175,250,325][rank-1]*75);assert(target.stunUntil>match.frame);report.ranks.push({missileRank:rank,castFrame:at});
 }
 report.cases.push("four-rank-real-cast-start-weapon-art-before-cost-homing-projectile-stun-cooldown-and-replay");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,origin}=fixture([0,rank,0,0]);Object.assign(target,worldPoint(origin[0]+325,origin[1]));const hp=target.hp,mana=hero.mana,edge=creep(match,1,origin[0]+300,origin[1]),outside=creep(match,1,origin[0]+301,origin[1]);
  const at=cast(match,hero,1,null,[origin[0]+1700,origin[1]]);assert.equal(mana-hero.mana,4000);assert.equal(hero.cooldowns[1],at+400);match.advance(2);assert.equal(hp-target.hp,[30,50,70,90][rank-1]*100);assert.equal(target.skillState.armorBonuses,undefined);assert.equal(edge.skillState.armorBonuses[0].armorHundredths,-[300,400,500,600][rank-1]);assert.equal(outside.skillState?.armorBonuses,undefined);const replay=restore(match);for(let n=0;n<20;n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}assert.equal(hero.skillState.vengefulSpirit.waves.length,0);assert.equal(match.events.filter(value=>value.kind==="death"&&value.reason==="venge-wave-death-vision").length,5);assert.equal(match.reveals.filter(value=>value.ability==="A17O").length,5);report.ranks.push({waveRank:rank,castFrame:at});
 }
 report.cases.push("four-rank-human-point-wave-real-pure325-native300armor-five-null-killer-proxies-vision-and-replay");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,0,0]);target.team=0;const before=match.stats(hero),definition=data.heroes.vengefulSpirit,base=definition.attackDice.base+before.AGI+definition.attackDice.count;hero.skills[2]=1;kit.onLearn(match,hero,2);hero.skills[2]=rank;match.advance(2);assert.equal(match.stats(hero).min,Math.floor(base*(10000+[1200,2000,2800,3600][rank-1])/10000));assert(target.skillState.attackPercentBonuses.some(value=>value.damageBasisPoints===[1200,2000,2800,3600][rank-1]));
 }
 report.cases.push("four-rank-real-base-dice-primary-stat-aura-and-friendly-percent-modifier");
 {
  const {match,hero,target}=fixture([0,0,1,0]);const minimum=match.stats(target).min;match.damage(target,hero,hero.hp*2,"pure");assert.equal(hero.hp,0);hero.respawn=100000;match.advance(2);assert(match.stats(target).min<minimum);assert(target.skillState.vengeDeathAuras.length);const replay=restore(match);hero.hp=hero.maxHp;replay.hero(0).hp=hero.hp;for(let n=0;n<20;n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}assert.equal(target.skillState.vengeDeathAuras.length,0);assert.equal(hero.skillState.vengefulSpirit.deathMonitors.length,1);
  report.cases.push("real-venge-death-negative-killer-aura-and-persistent-one-second-resurrection-cleanup-replay");
 }
 for(let rank=1;rank<=3;rank++)for(const scepter of [false,true]){
  const {match,hero,target}=fixture([0,0,0,rank]);if(scepter){hero.inventory[0]=match.itemRules.newEntry("I0AY",0);match.syncInventory(hero);match.updateVitals(hero);}const from=[hero.x,hero.y],to=[target.x,target.y],mana=hero.mana;const at=cast(match,hero,3,target);assert.deepEqual([hero.x,hero.y],from);assert.deepEqual([target.x,target.y],to);assert.equal(mana-hero.mana,[10000,15000,20000][rank-1]);assert.equal(hero.cooldowns[3],at+ticks(scepter?10000:45000));assert(kit.visuals(match,hero).some(value=>value.kind==="lightning"&&value.type==="SPLK"));const replay=restore(match);match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());assert.deepEqual([hero.x,hero.y],to);assert.deepEqual([target.x,target.y],from);assert.equal(target.skillState.nativeIntegers[4407],1);report.ranks.push({swapRank:rank,scepter,castFrame:at});
 }
 report.cases.push("three-rank-normal-scepter-real-delayed-captured-swap-cost-cooldown-splk-and-4407-replay");
 {
  const {match,hero,target,origin}=fixture([0,0,0,1]),victim=creep(match,1,origin[0]+100,origin[1]);assert.equal(match.canCast(hero,3,victim),false);hero.inventory[0]=match.itemRules.newEntry("I0AY",0);match.syncInventory(hero);match.updateVitals(hero);assert(match.canCast(hero,3,victim));cast(match,hero,3,victim);match.advance();assert.equal(hero.x,(origin[0]+100)*256);assert.equal(target.hp,target.maxHp);
  report.cases.push("actual-scepter-replacement-admits-creep-swap-without-invented-death-illusion");
 }
 {
  const {match,hero,target}=fixture([0,0,0,1]);target.buffs=["B0BI"];const hp=target.hp,point=[hero.x,hero.y],mana=hero.mana;cast(match,hero,3,target);match.advance();assert.deepEqual([hero.x,hero.y],point);assert.equal(target.hp,hp);assert.equal(mana-hero.mana,10000);assert(match.events.some(value=>value.kind==="spellBlock"));target.team=0;hero.cooldowns[3]=0;assert(match.canCast(hero,3,target));cast(match,hero,3,target);match.advance();assert.notDeepEqual([hero.x,hero.y],point);
  report.cases.push("actual-enemy-nni-cost-gate-and-friendly-spell-shield-swap-bypass");
 }
 {
  const {match,hero,target}=fixture([0,0,0,1]);let blocked;
  for(let dy=-160;dy<=160&&!blocked;dy+=32)for(let dx=-160;dx<=160;dx+=32){const x=hero.x/256+dx,y=hero.y/256+dy;if(!match.nav.walkable(x,y)){blocked=[x,y];break;}}
  assert(blocked);Object.assign(hero,worldPoint(...blocked));target.team=hero.team;match.vision.update(match,true);assert(match.canCast(hero,3,target));const mana=hero.mana,cooldown=hero.cooldowns[3],previous=match.eventId;send(match,0,"cast",{arg:3,target:target.id});match.advance(12);assert.equal(hero.mana,mana);assert.equal(hero.cooldowns[3],cooldown);assert(!match.events.some(value=>value.n>previous&&value.kind==="cast"&&value.skill===3));assert(match.events.some(value=>value.kind==="skillSound"&&value.key==="vengeSwapError"));
  report.cases.push("actual-unwalkable-spell-start-cancel-preserves-mana-cooldown-and-original-local-error");
 }
 for(const [skills,slot]of [[[1,0,0,0],0],[[0,1,0,0],1],[[0,0,0,1],3]]){
  const {match,hero,target}=fixture(skills);hero.points=0;const order=computerOrder(match,0);assert.equal(order.arg,slot);assert.equal(order.type,slot===1?"groundCast":"cast");assert(match.command(order));match.advance(20);assert(match.events.some(value=>value.kind==="cast"&&value.source===hero.id&&value.skill===slot));target.invisible=true;match.clearOrder(hero);hero.cooldowns[slot]=0;match.vision.update(match,true);assert(!["cast","groundCast"].includes(computerOrder(match,0)?.type));const before=match.checksum();kit.visuals(match,hero);assert.equal(match.checksum(),before);
 }
 report.cases.push("real-computer-orders-share-human-admission-for-all-active-slots-and-ignore-hidden-targets");
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
