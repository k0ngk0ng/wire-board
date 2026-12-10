import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes,baseUnit}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/luna/",base);
await mkdir(output,{recursive:true});
const report={passed:false,scope:"Actual DotaMatch commands, physical secondary flights, stat/sight/time APIs and checkpoints; native profiles uncalibrated",cases:[],ranks:[],maxOperationBytes:0,nativeRuntimeObserved:false};
await writeFile(new URL("match.json",output),JSON.stringify(report));
try{
 const {lunaKit:kit}=await import("../shared/hero-kits/luna.mjs");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("validation/hero-kits/candidate/combat.json",base)));
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 assert(heroes.includes("luna")&&data.heroes.luna,"Prepare Luna candidate before enabling the match scenarios");
 function fixture(skills=[1,1,1,1]){
  const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"luna"],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(0),target=match.hero(1);let origin;
  for(let y=704;y<=1280&&!origin;y+=64)for(let x=-1600;x<=-800;x+=64)if(match.nav.walkable(x,y)&&match.nav.walkable(x+350,y)&&match.nav.walkable(x+900,y)&&match.vision.height(x*256,y*256)===match.vision.height((x+350)*256,y*256)){origin=[x,y];break;}
  assert(origin);Object.assign(hero,worldPoint(...origin),{level:16,skills:[...skills],points:20,idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(origin[0]+350,origin[1]),{level:16,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);
  for(const slot of [1,2])if(hero.skills[slot])kit.onLearn(match,hero,slot);match.vision.update(match,true);return {match,hero,target,origin};
 }
 function send(match,type,fields={}){const bytes=encodeOperation({actor:0,type,sequence:match.sequences[0]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function cast(match,hero,slot,target){send(match,"cast",{arg:slot,target:target?.id??0});for(let i=0;i<100;i++){match.advance();const event=match.events.find(value=>value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);hero.idleAggro=false;return event.frame;}}assert.fail("An accepted original Luna skill must finish its native cast point");}
 function creep(match,team,x,y){const value=baseUnit(match.nextId++,"creep",team,data.creeps[team===0?"sentinel":"scourge"].melee.id,[x,y],100000);Object.assign(value,{role:"melee",lane:"middle",order:{type:"hold"},nextPath:100000,nextAttack:100000,idleAggro:false});match.units.set(value.id,value);return value;}
 function restore(match){const restored=new DotaMatch(grid,data,"duel");restored.restore(match.checkpoint());return restored;}
 function pulseCount(rank){const profile=data.abilities.A054.evaluationCounterProfile;return rank.beams-profile.initial-(profile.incrementBeforeCondition?1:0)+(profile.incrementOnExplicitEvaluation?0:1);}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0]),hp=target.hp,mana=hero.mana;target.windup={type:"attack",target:hero.id,at:1000};
  const at=cast(match,hero,0,target);assert.equal(hp-target.hp,rank*5625);assert.equal(mana-hero.mana,[9000,10000,11000,12000][rank-1]);assert.equal(target.stunUntil,at+12);assert.equal(target.windup,null);assert.equal(hero.cooldowns[0],at+120);
  const replay=restore(match);match.advance(12);replay.advance(12);assert.equal(match.checksum(),replay.checksum());report.ranks.push({beamRank:rank,castFrame:at,stunUntil:at+12});
 }
 report.cases.push("four-rank-human-command-beam-original-damage-mana600ms-stun-and-replay");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,origin}=fixture([0,rank,0,0]);target.hp=target.maxHp=10000000;
  const targets=[target];for(let i=0;i<6;i++)targets.push(creep(match,1,origin[0]+340-i,origin[1]+i*3));match.vision.update(match,true);for(const value of targets)assert(match.visibleTo(hero.team,value));
  match.launchAttack(hero,target);assert.equal(match.effects.length,1);const initial=match.effects[0].amount,seen=new Map();let replay;
  for(let i=0;i<100;i++){
   for(const hit of match.effects)if(hit.source===hero.id&&hit.kind==="attack"){const index=hit.secondary?hit.bounce.index:0;seen.set(index,{amount:hit.amount,secondary:hit.secondary??false});}
   match.advance();if(replay){replay.advance();assert.equal(match.checksum(),replay.checksum());}else if(match.effects.some(value=>value.secondary)){replay=restore(match);}
  }
  const records=[...seen.entries()].sort((a,b)=>a[0]-b[0]).map(value=>value[1]),total=data.abilities.A041.levels[rank-1].totalTargets;assert.equal(records.length,total);let raw=initial;for(let i=0;i<records.length;i++){assert.equal(records[i].amount,raw);assert.equal(records[i].secondary,i>0);raw=Math.floor(raw*6500/10000);}assert.equal(hero.skillState.luna.glaives.length,0);report.ranks.push({glaiveRank:rank,totalTargets:records.length,initialRaw:initial});
 }
 report.cases.push("four-rank-original-primary-and-secondary-physical-flights-loss-checkpoint-and-no-primary-recursion");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,origin}=fixture([0,0,rank,1]),ally=structuredClone(target);Object.assign(ally,{id:match.nextId++,key:"sven",team:0,skillState:{},idleAggro:false,...worldPoint(origin[0]+900,origin[1])});match.units.set(ally.id,ally);match.updateVitals(ally);const before=match.stats(ally).min;match.advance();assert.equal(match.stats(ally).min-before,[14,22,30,38][rank-1]);
  const at=cast(match,hero,3);assert(match.isNight());assert.equal(match.sight(hero),1800);assert.equal(match.sight(ally),data.heroes.sven.sight.night);assert.equal(kit.timeOfDay(match,hero).until,at+200);
  const checkpoint=match.checksum();kit.visuals(match,hero);assert.equal(match.checksum(),checkpoint);
 }
 report.cases.push("four-rank-common-flat-ally-hero-damage-and-self-only-night-sight-override");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target,origin}=fixture([4,0,0,rank]),second=creep(match,1,origin[0]+340,origin[1]);target.hp=target.maxHp=10000000;match.vision.update(match,true);assert(match.visibleTo(hero.team,second));
  const at=cast(match,hero,3);assert.equal(target.stunUntil,0);assert.equal(second.stunUntil,0);const replay=restore(match);for(let i=0;i<200;i++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}
  assert.equal(match.events.filter(value=>value.kind==="eclipsePulse").length,pulseCount(data.abilities.A054.levels[rank-1]));assert(!match.isNight());assert.equal(hero.skillState.luna.eclipses.length,0);report.ranks.push({eclipseRank:rank,castFrame:at,pulses:pulseCount(data.abilities.A054.levels[rank-1])});
 }
 report.cases.push("three-rank-eclipse-configurable-count-600ms-pulses-no-stun-forced-night-and-checkpoint");
 {
  const {match,hero,target}=fixture([4,0,0,3]);hero.inventory[0]=match.itemRules.newEntry("I0AY",0);match.syncInventory(hero);match.updateVitals(hero);target.hp=target.maxHp=10000000;
  const immutable=JSON.stringify(data.abilities.A054.levels[2]),rank=match.rank(hero,3);assert.equal(rank.beams,14);assert.equal(JSON.stringify(data.abilities.A054.levels[2]),immutable);cast(match,hero,3);hero.inventory[0]=null;match.syncInventory(hero);match.advance(200);assert.equal(match.events.filter(value=>value.kind==="eclipsePulse"&&value.target===target.id).length,pulseCount(rank));
  report.cases.push("real-scepter-inventory-effective-eclipse-rank-and-captured-limit-after-drop");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
