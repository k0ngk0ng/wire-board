import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes,baseUnit}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {applyStun}from "../shared/status.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/hero-kits/",base);
await mkdir(output,{recursive:true});
const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("validation/hero-kits/candidate/combat.json",base)));
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const report={passed:false,cases:[],maxOperationBytes:0,scope:"Real DotaMatch commands with source-built original map data; extra buff used only for isolated composition boundaries"};
await writeFile(new URL("runtime.json",output),JSON.stringify(report));
function send(match,actor,type,fields={}){
 const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
 report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
 assert(match.apply(decodeOperation(bytes)));match.advance();
}
function fixture(key="skeletonKing"){
 const match=new DotaMatch(grid,data,"duel");
 send(match,0,"pick",{arg:heroes.indexOf(key)});send(match,1,"pick",{arg:key==="sniper"?0:1});
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 const hero=match.hero(0),target=match.hero(1);
 Object.assign(hero,worldPoint(0,0),{level:16,points:20,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"}});
 Object.assign(target,worldPoint(100,0),{idleAggro:false,order:{type:"hold"}});
 match.updateVitals(hero);match.updateVitals(target);match.vision.update(match,true);
 return {match,hero,target};
}
function peer(match){const restored=new DotaMatch(grid,data,"duel");restored.restore(match.checkpoint());return restored;}
try{
 assert.deepEqual(heroes.slice(0,3),["sven","sniper","skeletonKing"]);
 const absent=structuredClone(data);delete absent.heroes.skeletonKing;
 const old=new DotaMatch(grid,absent,"duel");
 assert.equal(old.apply({actor:0,type:"pick",arg:2,sequence:1,frame:1}),false);assert.equal(old.sequences[0],0);
 assert.equal(old.apply({actor:0,type:"pick",arg:112,sequence:1,frame:1}),false);
 report.cases.push("stable-existing-protocol-indices-and-missing-kit-admission");
 for(const key of ["sven","sniper"]){
  const {match,hero}=fixture(key),slot=key==="sven"?0:3;hero.skills[slot]=1;
  assert.equal(match.canCast(hero,slot,undefined),false);assert.equal(match.canCast(hero,slot,null),false);
  match.hero(1).invulnerable=true;assert.equal(match.canCast(hero,slot,match.hero(1)),false);
 }
 report.cases.push("empty-unit-target-is-rejected-for-migrated-kits");
 for(const key of heroes){
  if(!data.heroes[key])continue;
  const match=new DotaMatch(grid,data,"duel");assert(match.pick(0,heroes.indexOf(key)));
  const hero=match.hero(0),definition=data.heroes[key];
  for(let level=1;level<=25;level++){
   hero.level=level;
   const stats=match.stats(hero);
   for(const attribute of ["STR","AGI","INT"]){
    const gain=definition.attributeGainHundredths?.[attribute]??definition.attributeGainTenths[attribute]*10;
    assert.equal(stats[attribute],definition.attributesLevel1[attribute]+Math.floor(gain*(level-1)/100));
   }
   assert.equal(stats.mana,((definition.baseMana??0)+stats.INT*definition.manaPerIntelligence)*100);
  }
 }
 report.cases.push("all-source-attribute-hundredths-at-every-level-and-base-mana");
 {
  const {match,hero}=fixture();
  send(match,0,"learn",{arg:1});
  assert.equal(hero.skills[1],1);assert.equal(hero.skillState.skeletonKing.aura.next,match.frame+4);
  const at=hero.skillState.skeletonKing.aura.next,points=hero.points;
  hero.points=0;send(match,0,"learn",{arg:1});assert.equal(hero.skillState.skeletonKing.aura.next,at);hero.points=points;
  const mana=hero.mana;send(match,0,"cast",{arg:1});assert.equal(hero.mana,mana);
  hero.skills[0]=1;const order=structuredClone(hero.order);send(match,0,"groundCast",{arg:0,x:100,y:0});assert.deepEqual(hero.order,order);
  report.cases.push("successful-learn-frame-passive-and-target-mode-rejection");
 }
 {
  const {match,hero,target}=fixture();const before=target.hp;target.invulnerable=true;
  assert.equal(match.canAttack(hero,target,true),false);
  for(const type of ["physical","magic","pure","cleave"])assert.equal(match.damage(hero,target,10000,type),0);
  assert.equal(target.hp,before);target.invulnerable=false;assert(match.canAttack(hero,target,true));
  target.invulnerable=true;assert.equal(applyStun(match,target,2000),false);assert.equal(target.stunUntil,0);
  report.cases.push("all-damage-paths-respect-native-invulnerability");
 }
 {
  const {match,hero,target}=fixture();hero.skills[3]=1;hero.mana=16000;
  const original=match.stats(target),definition=data.heroes.sniper;
  const creepDefinition=data.creeps.scourge.melee,creep=baseUnit(match.nextId++,"creep",1,creepDefinition.id,[100,0],1000);
  Object.assign(creep,{role:"melee",lane:"middle",order:{type:"hold"},idleAggro:false,nextAttack:100000});match.units.set(creep.id,creep);
  match.damage(target,hero,hero.hp*2,"pure");
  const slowed=match.stats(target),creepStats=match.stats(creep);
  const armor=slowed.armor100,creepArmor=creepStats.armor100;
  target.skillState.armorBonuses=[{source:hero.id,ability:"fixture",stackGroup:"armor",armorHundredths:300,until:match.frame+1},{source:999,ability:"fixture",stackGroup:"armor",armorHundredths:500,until:match.frame+1}];
  creep.skillState.armorBonuses=[{source:hero.id,ability:"fixture",stackGroup:"armor",armorHundredths:300,until:match.frame+1}];
  assert.equal(match.stats(target).armor100,armor+500);assert.equal(match.stats(creep).armor100,creepArmor+300);
  target.skillState.armorBonuses=[];creep.skillState.armorBonuses=[];
  target.skillState.attackBonuses=[{source:hero.id,ability:"fixture",stackGroup:"damage",damageHundredths:1400,until:match.frame+1},{source:999,ability:"fixture",stackGroup:"damage",damageHundredths:2200,until:match.frame+1}];
  assert.equal(match.stats(target).min,slowed.min+22);assert.equal(match.stats(target).max,slowed.max+22);
  target.skillState.attackBonuses=[];
  assert.equal(slowed.speed,Math.max(100,Math.floor(original.speed*2500/10000)));
  const percent=Math.max(2000,10000+original.AGI*100-7500);
  assert.equal(slowed.interval,Math.max(2,Math.ceil(Math.round(definition.baseAttackTimeMs*10000/percent)/50)));
  assert.equal(creepStats.interval,Math.ceil(Math.round(creepDefinition.attackTimeMs*10000/2500)/50));
  target.skillState.slows.push({...target.skillState.slows[0],source:999});
  assert.deepEqual(match.stats(target),slowed);
  target.skillState.slows.push({source:999,ability:"fixture",buff:"different",stackGroup:"different",until:match.frame+1,moveBasisPoints:2000,attackBasisPoints:500});
  assert.equal(match.stats(target).speed,Math.max(100,Math.floor(Math.floor(original.speed*2500/10000)*8000/10000)));
  const changed=peer(match);changed.hero(1).skillState.slows[0].until++;
  assert.notEqual(match.checksum(),changed.checksum());
  const restored=peer(match);assert.equal(match.checksum(),restored.checksum());
  for(let n=0;n<102;n++){match.advance();restored.advance();assert.equal(match.checksum(),restored.checksum());}
  assert.equal(match.stats(target).speed,original.speed);
  report.cases.push("death-triggered-native-75-percent-slow-for-heroes-and-creeps","strongest-native-buff-and-multiplicative-independent-movement-slow","slow-expiration-and-checkpoint-replay");
 }
 {
  const {match,hero,target}=fixture();
  const definition=data.creeps.sentinel.melee,creep=baseUnit(match.nextId++,"creep",0,definition.id,[0,0],definition.hp);
  Object.assign(creep,{role:"melee",lane:"middle"});match.units.set(creep.id,creep);
  const before=[hero.gold,hero.xp,hero.lastHits,hero.denies,target.gold,target.xp];
  assert.equal(match.killNoReward(hero,creep,"fixture"),true);assert.equal(creep.hp,0);
  assert.deepEqual([hero.gold,hero.xp,hero.lastHits,hero.denies,target.gold,target.xp],before);
  assert(match.events.some(event=>event.kind==="death"&&event.target===creep.id&&event.noRewards&&event.reason==="fixture"));
  assert.equal(match.killNoReward(hero,creep,"fixture"),false);
  report.cases.push("strongest-native-armor-buff-for-heroes-and-creeps","explicit-no-reward-kill-without-double-death");
 }
 {
  const {match,hero,target}=fixture();hero.skills[0]=1;
  const cast=match.canCast(hero,0,target);assert(cast);
  send(match,0,"cast",{arg:0,target:target.id});
  for(let n=0;n<30&&!match.effects.length;n++)match.advance();
  const shot=match.effects.find(effect=>effect.kind==="spell");assert(shot);
  const restored=peer(match);assert.equal(match.checksum(),restored.checksum());
  for(const field of ["speed","stepMs","rank","begin"]){const changed=peer(match);changed.effects[0][field]++;assert.notEqual(match.checksum(),changed.checksum(),field);}
  const changed=peer(match);changed.effects[0].homing=!changed.effects[0].homing;assert.notEqual(match.checksum(),changed.checksum());
  for(let n=0;n<110;n++){match.advance();restored.advance();assert.equal(match.checksum(),restored.checksum());}
  report.cases.push("homing-policy-and-skill-state-checksum-sensitivity-and-replay");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{
 await writeFile(new URL("runtime.json",output),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
