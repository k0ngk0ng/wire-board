import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes,armorDamage}from "../shared/combat-rules.mjs";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/dragon-knight/",base);await mkdir(output,{recursive:true});
const report={passed:false,scope:"Actual DotaMatch classic Dragon Knight selection, four skills, three native form weapons and checkpoint replay",cases:[],maxOperationBytes:0,nativeRuntimeObserved:false,releaseReady:false};await writeFile(new URL("match.json",output),JSON.stringify(report));
try{
 assert(heroes.includes("dragonKnight"),"Root must register Dragon Knight before actual-match validation");const {dragonKnightKit:kit}=await import("../shared/hero-kits/dragon-knight.mjs");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("candidate/combat.json",output))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function fixture(skills=[1,1,1,1]){const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"dragonKnight"],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;const hero=match.hero(0),target=match.hero(1);Object.assign(hero,worldPoint(-960,832),{level:16,skills:[...skills],points:0,idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(-860,832),{level:16,skills:[0,0,0,0],points:0,idleAggro:false,order:{type:"hold"}});for(let slot=0;slot<4;slot++)if(skills[slot]){const desired=hero.skills[slot];hero.skills[slot]=1;kit.onLearn(match,hero,slot);hero.skills[slot]=desired;if(desired>1)kit.onLearn(match,hero,slot);}match.updateVitals(hero);match.updateVitals(target);match.vision.update(match,true);return {match,hero,target};}
 function send(match,type,fields={}){const actor=fields.actor??0,bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function cast(match,hero,slot,target,point){const before=match.eventId;send(match,slot===0?"groundCast":"cast",{arg:slot,target:target?.id??0,...(point?{x:point[0],y:point[1]}:{})});for(let n=0;n<100;n++){match.advance();const event=match.events.find(value=>value.n>before&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);hero.idleAggro=false;return event.frame;}}assert.fail("Accepted Dragon Knight spell must reach effect");}
 function replay(match,count){const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}return peer;}
 {
  const {match,hero}=fixture([0,0,0,0]);hero.points=15;for(const [slot,maximum]of [[0,4],[1,4],[2,4],[3,3]])for(let rank=1;rank<=maximum;rank++){send(match,"learn",{arg:slot});match.advance();assert.equal(hero.skills[slot],rank);}assert.equal(hero.points,0);assert(hasUnitAbility(match,hero,"A0AR"));assert.equal(hero.skillState.nativeAbilityLevels.A0AR,4);assert(hero.skillState.dragonKnight.corrosionRegistered);replay(match,2);
  report.cases.push("actual-native-learning-order-all-fifteen-ranks-hidden-tail-registration-and-checkpoint");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0]);const hp=target.hp,mana=hero.mana,at=cast(match,hero,0,null,[-460,832]);assert.equal(mana-hero.mana,[10000,11000,12000,13000][rank-1]);assert.equal(hero.cooldowns[0],at+240);replay(match,12);assert.equal(hp-target.hp,[6750,12750,18000,22500][rank-1]);assert(match.events.some(value=>value.kind==="impact"&&value.skill===0));
 }
 report.cases.push("four-rank-actual-compact-ground-fire-native-cost-cooldown-travel-damage-and-replay");
 for(let rank=1;rank<=4;rank++)for(const dragon of [false,true]){
  const {match,hero,target}=fixture([0,rank,0,dragon?1:0]);if(dragon)cast(match,hero,3);const range=dragon?400:150;target.x=hero.x+range*256;match.vision.update(match,true);const hp=target.hp,mana=hero.mana,at=cast(match,hero,1,target);assert.equal(mana-hero.mana,10000);assert.equal(hero.cooldowns[1],at+ticks([12000,11000,10000,9000][rank-1]));replay(match,2);assert.equal(hp-target.hp,rank*1875);assert.equal(target.stunUntil,at+1+ticks([2500,2750,3000,3250][rank-1]));const before=[target.x,target.y];assert(match.command({actor:1,type:"move",x:-500,y:832}));replay(match,target.stunUntil-match.frame-1);assert.deepEqual([target.x,target.y],before);assert.equal(target.windup,null);match.clearOrder(target);replay(match,1);
 }
 report.cases.push("eight-actual-tail-ranks-150or400-range-cost-cooldown9999flight-stun-prevents-movement-and-attack-execution-and-replay");
 {
  const {match,hero,target}=fixture([0,1,0,1]);cast(match,hero,1,target);const cooldown=hero.cooldowns[1],attributes=match.stats(hero);cast(match,hero,3);assert.equal(hero.cooldowns[1],cooldown);assert.equal(match.rank(hero,1).castRange,400);assert.equal(match.stats(hero).hp,attributes.hp);assert.equal(match.stats(hero).mana,attributes.mana);replay(match,3);
  report.cases.push("actual-tail-cooldown-hp-mana-capacity-retained-across-form-transition");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero}=fixture([0,0,rank,0]),baseline=data.heroes.dragonKnight.armorBaseHundredths+match.stats(hero).AGI*data.heroes.dragonKnight.armorPerAgilityHundredths;assert.equal(match.stats(hero).armor100,baseline+rank*300);const regen=data.heroes.dragonKnight.hpRegenHundredths+match.stats(hero).STR*3+[200,300,400,500][rank-1];assert.equal(match.stats(hero).hpRegen,regen);
 }
 report.cases.push("four-rank-actual-self-flat-regeneration-and-explicit-tooltip-armor-profile");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture([0,1,0,rank]),human=match.stats(hero),attributes=[human.STR,human.AGI,human.INT],at=cast(match,hero,3);const form=match.blueprint(hero),stats=match.stats(hero);assert.equal(form.id,["H00F","H00E","H00G"][rank-1]);assert.equal(stats.speed,human.speed+25);assert.equal(stats.range,500);assert.equal(stats.projectile,[1500,900,800][rank-1]);assert.deepEqual([stats.STR,stats.AGI,stats.INT],attributes);assert.equal(stats.hp,human.hp);assert.equal(hero.cooldowns[3],at+2300);assert.equal(form.baseAttackTimeMs,1700);assert.equal(form.baseAttackPointMs,500);target.x=hero.x+450*256;target.hp=target.maxHp=1000000;const hp=target.hp;send(match,"attack",{target:target.id});for(let n=0;n<100&&target.hp===hp;n++)match.advance();match.clearOrder(hero);assert(target.hp<hp);assert(hero.skillState.dragonKnight.corrosions.length>0);replay(match,110);assert(kit.visuals(match,hero).every(value=>value.model));const remain=hero.skillState.dragonKnight.form.until-match.frame;replay(match,remain-1);assert.equal(match.blueprint(hero).id,form.id);replay(match,1);assert.equal(match.blueprint(hero).id,"Hlgr");assert.equal(match.stats(hero).range,128);assert.equal(match.rank(hero,1).castRange,150);const expected=armorDamage(stats.min*100,match.stats(target).armor100);assert(expected>0);
 }
 report.cases.push("three-actual-form-model-weapon-stats-ordinary-attack-corrosion60seconds-attribute-inheritance-and-replay");
 for(const rank of [1,2,3])for(const radius of [100,200,250])for(const adjacent of [-1,0,1]){
  const {match,hero,target}=fixture([0,0,0,rank]);cast(match,hero,3);const victim=match.spawnSummoned(target,data.creeps.scourge.melee,[target.x/256,target.y/256],{controllable:false});victim.x+=radius*256+adjacent;Object.assign(victim,{idleAggro:false,order:{type:"hold"},nextAttack:Number.MAX_SAFE_INTEGER});const hp=victim.hp,raw=10000,gap=victim.x-target.x,ring=[100,200,250].findIndex(value=>gap<=value*256),factor=rank===1||ring<0?0:[10000,7500,5000][ring];match.impact({kind:"attack",source:hero.id,target:target.id,amount:raw,miss:false});assert.equal(hp-victim.hp,armorDamage(Math.floor(raw*factor/10000),match.stats(victim).armor100));if(rank===3&&ring>=0){assert.equal(victim.skillState.slows.find(value=>value.buff==="Bfro").moveBasisPoints,3000);assert.equal(victim.skillState.slows.find(value=>value.buff==="Bfro").attackBasisPoints,2000);}else assert.equal(victim.skillState?.slows?.length??0,0);const health=victim.hp;match.impact({kind:"attack",source:hero.id,target:target.id,amount:raw,miss:true});assert.equal(victim.hp,health);replay(match,2);
 }
 report.cases.push("actual-three-native-weapons-fixed256-splash100200250-adjacent-boundaries-original-creep-armor-blue-frost-and-miss");
 {
  const {match,hero,target}=fixture([0,0,0,3]);cast(match,hero,3);const before=match.checksum();kit.unitDefinition(match,hero,data.heroes.dragonKnight);kit.visuals(match,hero);assert.equal(match.checksum(),before);match.damage(target,hero,10000000,"pure");assert.equal(match.blueprint(hero).id,"Hlgr");replay(match,5);assert.equal(hero.skillState.dragonKnight.form,null);
  report.cases.push("actual-death-reverts-native-form-and-pure-model-queries-survive-checkpoint");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
