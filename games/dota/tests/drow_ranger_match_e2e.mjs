import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {computerOrder}from "../shared/opponent.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/drow-ranger/",base);await mkdir(output,{recursive:true});
const report={passed:false,scope:"Actual classic Drow Ranger encoded manual/autocast attacks, Gust, aura, agility and checkpoints",cases:[],ranks:[],maxOperationBytes:0,nativeRuntimeObserved:false,selectableReady:false};
try{
 assert(heroes.includes("drowRanger"),"Register the complete original Drow Ranger kit before actual-match cases");
 const {drowRangerKit:kit}=await import("../shared/hero-kits/drow-ranger.mjs");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("validation/drow-ranger/candidate/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function fixture(skills=[1,1,1,1]){
  const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"drowRanger"],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(0),target=match.hero(1),origin=[-960,832];Object.assign(hero,worldPoint(...origin),{level:16,skills:[...skills],points:0,idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(origin[0]+500,origin[1]),{level:16,skills:[0,0,0,0],points:0,idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);
  for(const slot of [2,3])if(skills[slot]){hero.skills[slot]=1;kit.onLearn(match,hero,slot);hero.skills[slot]=skills[slot];}match.vision.update(match,true);return {match,hero,target,origin};
 }
 function send(match,type,fields={}){const actor=fields.actor??0,bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));return bytes.byteLength;}
 function restore(match){const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());return peer;}
 function replay(match,count){const peer=restore(match);for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}return peer;}
 function cast(match,hero,slot,fields={}){const previous=match.eventId;send(match,slot===1?"groundCast":"cast",{arg:slot,...fields});for(let n=0;n<100;n++){match.advance();const event=match.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);hero.idleAggro=false;return event.frame;}}assert.fail("Accepted Drow Ranger spell must reach effect");}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0]),mana=hero.mana,hp=target.hp;send(match,"cast",{arg:0,target:target.id});let release;
  for(let n=0;n<60&&!release;n++){match.advance();release=match.effects.find(value=>value.kind==="attack"&&value.source===hero.id);}
  assert(release);assert.equal(mana-hero.mana,1200);assert.equal(release.drowFrost.rank,rank);assert.equal(release.projectile.speed,1500);assert.equal(release.projectile.arcBasisPoints,1500);assert.equal(target.hp,hp);const peer=restore(match);
  while(match.effects.some(value=>value.source===hero.id)){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}
  match.clearOrder(hero);assert(target.hp<hp);assert(target.skillState.slows.some(value=>value.buff==="BHca"&&value.moveBasisPoints===rank*1500&&value.until===match.frame+30));assert(match.events.some(value=>value.kind==="cast"&&value.skill===0&&value.attackAbility));replay(match,30);report.ranks.push({frostRank:rank,releaseFrame:release.begin,impactFrame:release.at});
 }
 report.cases.push("four-rank-real-manual-ahca-physical-attack-windup12mana-original1500projectile-slow-on-impact-and-replay");
 {
  const {match,hero,target}=fixture([1,0,0,0]);hero.order={type:"attack",target:target.id};const mana=hero.mana,frame=match.frame;assert.equal(send(match,"autocastOn",{arg:0}),12);match.advance();assert.equal(hero.mana,mana);assert.deepEqual(kit.autocastState(match,hero,0),{enabled:true});assert.equal(hero.order.type,"attack");assert(hero.windup);const peer=replay(match,30);assert(target.skillState.slows.length);assert.equal(send(match,"autocastOff",{arg:0}),12);match.advance();assert.deepEqual(kit.autocastState(match,hero,0),{enabled:false});assert.equal(hero.order.type,"attack");assert(match.frame>frame);peer.advance();replay(match,30);
  report.cases.push("encoded12byte-autocast-toggle-keeps-normal-attack-order-mana-free-and-automatic-real-arrow-checkpoint");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,origin}=fixture([0,rank,0,0]);target.x=hero.x+300*256;target.skills[0]=1;target.charges=3;assert(match.canCast(target,0));const hp=target.hp,mana=hero.mana,at=cast(match,hero,1,{x:origin[0]+900,y:origin[1]});assert.equal(mana-hero.mana,9000);assert.equal(hero.cooldowns[1],at+260);assert.equal(target.hp,hp);replay(match,1);assert(target.skillState.silences.some(value=>value.buff==="B07V"));assert.equal(match.canCast(target,0),false);assert(match.canAttack(target,hero,true));assert.equal(target.stunUntil,0);const x=target.x;replay(match,30);assert(target.x>x);assert.equal(target.hp,hp);assert.equal(hero.skillState.drowRanger.waves.length,0);assert.equal(hero.skillState.drowRanger.pushes.length,0);replay(match,ticks((rank+2)*1000));assert(match.canCast(target,0));report.ranks.push({gustRank:rank,castFrame:at});
 }
 report.cases.push("four-rank-real-point-gust-wave-silence-not-stun-no-damage20ms-push-original-cost-cooldown-and-replay");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,origin}=fixture([0,0,rank,0]);const ranged=match.spawnSummoned(hero,data.creeps.sentinel.ranged,[origin[0]+4000,origin[1]],{controllable:false}),melee=match.spawnSummoned(hero,data.creeps.sentinel.melee,[origin[0]+4000,origin[1]+64],{controllable:false}),enemy=match.spawnSummoned(target,data.creeps.scourge.ranged,[origin[0]+4000,origin[1]+128],{controllable:false});for(const unit of [ranged,melee,enemy])unit.idleAggro=false;
  const rangedBase=match.stats(ranged).min,meleeBase=match.stats(melee).min,enemyBase=match.stats(enemy).min;replay(match,2);const passive=match.stats(hero).min,amount=hero.skillState.drowRanger.aura.damage;assert(amount>0);assert.equal(match.stats(ranged).min,rangedBase);const mana=hero.mana,at=cast(match,hero,2);assert.equal(hero.mana,mana);assert.equal(hero.cooldowns[2],at+2400);assert.equal(match.stats(hero).min,passive);assert(hero.skillState.drowRanger.aura.active);assert.equal(match.stats(ranged).min,rangedBase+amount);assert.equal(match.stats(melee).min,meleeBase);assert.equal(match.stats(enemy).min,enemyBase);replay(match,603);assert.equal(hero.skillState.drowRanger.aura.active,false);assert.equal(match.stats(ranged).min,rangedBase);report.ranks.push({auraRank:rank,damage:amount,castFrame:at});
 }
 report.cases.push("four-rank-real-trueshot-native-ranged-creeps-global-active-only-flat-two-damage-quantization-zero-mana120second-cooldown30second-expiry-and-replay");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture([0,0,0,rank]);target.x=hero.x+425*256+1;replay(match,2);const bonus=[40,60,80][rank-1],far=match.stats(hero);assert.equal(hero.skillState.drowRanger.marksmanship.appliedRank,rank);target.x--;target.invisible=true;replay(match,2);const near=match.stats(hero);assert.equal(near.AGI,far.AGI-bonus);assert.equal(near.min,far.min-bonus);assert.equal(near.max,far.max-bonus);assert.equal(near.armor100,far.armor100-bonus*data.heroes.drowRanger.armorPerAgilityHundredths);assert(near.interval>far.interval&&near.windup>far.windup);assert.equal(hero.skillState.drowRanger.marksmanship.appliedRank,0);target.x++;replay(match,2);assert.deepEqual(match.stats(hero),far);report.ranks.push({marksmanshipRank:rank,bonus});
 }
 report.cases.push("three-rank-real-marksmanship-425exact-plus-adjacent-fixed256-poll-agility-damage-armor-ias-and-checkpoint");
 for(const [skills,slot,distance]of [[[0,1,0,0],1,300],[[0,0,1,0],2,600]]){
  const {match,hero,target}=fixture(skills);target.x=hero.x+distance*256;match.vision.update(match,true);const order=computerOrder(match,0);assert.equal(order.type,slot===1?"groundCast":"cast");assert.equal(order.arg,slot);assert(match.command(order));match.advance(20);assert(match.events.some(value=>value.kind==="cast"&&value.skill===slot));target.invisible=true;match.clearOrder(hero);hero.cooldowns[slot]=0;match.vision.update(match,true);assert(!["cast","groundCast"].includes(computerOrder(match,0)?.type));
 }
 report.cases.push("actual-active-gust-and-trueshot-ai-human-legal-commands-visibility-and-costs");
 {
  const {match,hero,target}=fixture([1,0,0,0]),enable=computerOrder(match,0);assert.equal(enable.type,"autocastOn");assert.equal(enable.arg,0);send(match,enable.type,{arg:enable.arg});match.advance();assert.equal(kit.autocastState(match,hero,0).enabled,true);const attack=computerOrder(match,0);assert.equal(attack.type,"attack");assert.equal(attack.target,target.id);send(match,attack.type,{target:attack.target});replay(match,30);assert(match.events.some(value=>value.kind==="drowFrostRelease"&&value.manual===false));assert(target.skillState.slows.some(value=>value.ability==="A026"));report.cases.push("actual-computer-enables-native-autocast-then-uses-normal-physical-attack-and-real-slow");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
