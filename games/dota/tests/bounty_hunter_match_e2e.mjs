import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,armorDamage}from "../shared/combat-rules.mjs";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {computerOrder}from "../shared/opponent.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL(process.env.DOTA_HERO_EXPECT==="1"?"validation/nearby-rewards/hero-expect/bounty-hunter/":"validation/bounty-hunter/",base);
await mkdir(output,{recursive:true});
const report={passed:false,ruleVersion,scope:"Actual Bounty Hunter command, attacks, source-profiled bounce timers, fade, Track economy, AI and checkpoint pipeline",cases:[],ranks:[],maxOperationBytes:0,nativeRuntimeObserved:false,selectableReady:false};
await writeFile(new URL("match.json",output),JSON.stringify(report));
try{
 assert(heroes.includes("bountyHunter"),"Register the complete Bounty Hunter kit before actual-match cases");
 const {bountyHunterKit:kit}=await import("../shared/hero-kits/bounty-hunter.mjs");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base)));
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 assert(data.heroes.bountyHunter,"Build the authenticated Bounty Hunter source candidate");
 function fixture(skills=[1,1,1,1],mode="duel"){
  const match=new DotaMatch(grid,data,mode);for(const [actor,key]of [[0,"bountyHunter"],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}
  for(const value of match.units.values())if(value.kind!=="hero")value.hp=0;
  const hero=match.hero(0),target=match.hero(1),origin=[-960,832];Object.assign(hero,worldPoint(...origin),{level:16,skills:[...skills],points:0,idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(origin[0]+100,origin[1]),{level:16,skills:[0,0,0,0],points:0,idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);if(skills[1]){hero.skills[1]=1;kit.onLearn(match,hero,1);hero.skills[1]=skills[1];}match.vision.update(match,true);return {match,hero,target,origin};
 }
 function send(match,type,fields={}){const bytes=encodeOperation({actor:0,type,sequence:match.sequences[0]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function cast(match,hero,slot,target){const previous=match.eventId;send(match,"cast",{arg:slot,target:target?.id??0});for(let n=0;n<100;n++){match.advance();const event=match.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event){match.clearOrder(hero);hero.idleAggro=false;return event.frame;}}assert.fail("The accepted Bounty Hunter spell must reach effect");}
 function restore(match){const replay=new DotaMatch(grid,data,"duel");replay.restore(match.checkpoint());return replay;}
 function replayFrames(match,count){const replay=restore(match);for(let n=0;n<count;n++){match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());}return replay;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0]);Object.assign(target,{x:hero.x+500*256});const hp=target.hp,mana=hero.mana,at=cast(match,hero,0,target);assert.equal(mana-hero.mana,[9000,11500,13500,15500][rank-1]);assert.equal(hero.cooldowns[0],at+200);assert.equal(target.hp,hp);const replay=replayFrames(match,9);assert.equal(target.hp,hp);match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());assert.equal(target.stunUntil,match.frame+ticks(10));assert.equal(hp-target.hp,[100,200,250,325][rank-1]*75);match.advance();replay.advance();assert.equal(match.checksum(),replay.checksum());assert.equal(target.stunUntil,match.frame);assert(match.events.some(value=>value.kind==="impact"&&value.skill===0));report.ranks.push({shurikenRank:rank,castFrame:at});
 }
 report.cases.push("four-rank-real-shuriken-cost-cooldown-native-flight-ministun-and-replay");
 {
  const {match,hero,target}=fixture([1,0,0,1]),bounce=structuredClone(target);Object.assign(bounce,{id:match.nextId++,x:hero.x+500*256,hp:1000000,maxHp:1000000});match.units.set(bounce.id,bounce);cast(match,hero,3,bounce);bounce.x=hero.x+1000*256;const hp=bounce.hp;cast(match,hero,0,target);replayFrames(match,30);assert.equal(hp-bounce.hp,7500);assert(match.events.some(value=>value.kind==="shurikenBounce"&&value.target===bounce.id));assert(match.events.some(value=>value.kind==="impact"&&value.target===bounce.id));
  report.cases.push("actual-track-target900-bounce-native-proxy-damage-and-midchain-checkpoint");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0]);assert.equal(match.stats(hero).projectile,0,"Native normal-weapon Bounty Hunter attacks are melee despite declared MissileSpeed1200");target.hp=target.maxHp=1000000;const current=hero.skillState.bountyHunter;match.advance(ticks([12000,10000,8000,6000][rank-1]));assert.equal(current.jinada.ready,false);replayFrames(match,10);assert.equal(current.jinada.ready,true);const previous=match.eventId;send(match,"attack",{target:target.id});for(let n=0;n<30&&current.jinada.ready;n++)match.advance();assert(match.events.some(value=>value.n>previous&&value.kind==="critical"&&value.multiplierBasisPoints===[15000,17500,20000,22500][rank-1]));match.clearOrder(hero);assert.equal(current.jinada.ready,false);assert(target.skillState.slows.some(value=>value.buff==="B0CA"));const slowed=match.stats(target);target.skillState.slows=[];assert(slowed.speed<match.stats(target).speed);assert(slowed.interval>match.stats(target).interval);report.ranks.push({jinadaRank:rank});
 }
 report.cases.push("four-rank-real500ms-strict-readiness-critical-physical-hit-and-both-maim-speeds");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0]),mana=hero.mana,at=cast(match,hero,2);assert.equal(mana-hero.mana,5000);assert.equal(hero.cooldowns[2],at+300);assert.equal(match.isInvisible(hero),false);const fade=ticks([1000,750,500,250][rank-1]);replayFrames(match,fade-1);assert.equal(match.isInvisible(hero),false);replayFrames(match,1);assert.equal(match.isInvisible(hero),true);const hp=target.hp,previous=match.eventId;send(match,"attack",{target:target.id});for(let n=0;n<30&&!match.events.some(value=>value.n>previous&&value.kind==="windWalkBackstab");n++)match.advance();match.clearOrder(hero);const bonus=match.events.find(value=>value.n>previous&&value.kind==="windWalkBackstab");assert(bonus);assert.equal(bonus.amount,30*rank*100);assert.equal(match.isInvisible(hero),false);assert(hp-target.hp>armorDamage(30*rank*100,match.stats(target).armor100));replayFrames(match,12);report.ranks.push({windWalkRank:rank,castFrame:at});
 }
 report.cases.push("four-rank-real-fade-owned-invisibility-attack-break-physical-backstab-and-checkpoint");
 {
  const {match,hero,target}=fixture([0,0,4,1]);
  cast(match,hero,3,target);cast(match,hero,2);match.advance(5);
  target.hp=armorDamage(match.stats(hero).max*100,match.stats(target).armor100)+1;
  const gold=hero.gold,xp=hero.xp,frame=match.frame,previous=match.eventId;
  send(match,"attack",{target:target.id});
  for(let n=0;n<30&&target.hp>0;n++)match.advance();
  match.clearOrder(hero);
  assert.equal(target.hp,0);assert.equal(target.deaths,1);assert.equal(hero.kills,1);
  assert.equal(match.events.filter(value=>value.n>previous&&value.kind==="death"&&value.target===target.id).length,1);
  const awards=match.events.filter(value=>value.n>previous&&value.kind==="bountyGold");
  const period=ticks(data.rules.passiveGold.periodMs),passive=(Math.floor((match.frame-match.started)/period)-Math.floor((frame-match.started)/period))*data.rules.passiveGold.normal;
  const nearby=40+7*16,main=200+9*16;
  report.kill={frame:match.frame,passive,gold:hero.gold-gold,reliable:hero.skillState.buyback?.reliableGold,xp:hero.xp-xp,awards:awards.map(e=>[e.reason??"track",e.gold??e.amount,e.target])};
  assert.equal(target.level,16);
  assert.deepEqual(awards.filter(e=>e.skill===3).map(e=>[e.amount,e.target]),[[200,hero.id]]);
  assert.deepEqual(awards.filter(e=>e.skill!==3).map(e=>[e.reason,e.gold,e.target]),[["nearby",nearby,hero.id],["heroKill",main,target.id],["firstBlood",150,hero.id]]);
  assert.equal(report.kill.gold,main+nearby+200+150+passive);
  assert.equal(report.kill.reliable,main+nearby+150);
  assert.equal(report.kill.xp,1400+20*16);
  replayFrames(match,12);
  report.cases.push("actual-nested-wind-walk-kill-one-death-one-normal-bounty-one-track-bounty-and-replay");
 }
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture([0,0,0,rank]),mana=hero.mana,baseSpeed=match.stats(hero).speed,at=cast(match,hero,3,target);assert.equal(mana-hero.mana,5000);assert.equal(hero.cooldowns[3],at+80);match.advance(2);assert(match.stats(hero).speed>baseSpeed);target.invisible=true;Object.assign(target,{x:hero.x+5000*256});match.advance(2);match.vision.update(match,true);assert(match.visibleTo(hero.team,target));const gold=hero.gold;match.killNoReward(null,target,"track-reward-probe");assert.equal(hero.gold-gold,[200,275,350][rank-1]);assert.equal(match.stats(hero).speed,baseSpeed);replayFrames(match,25);assert(match.events.some(value=>value.kind==="death"&&value.reason==="bounty-track-proxy"&&value.source===0));report.ranks.push({trackRank:rank,castFrame:at});
 }
 report.cases.push("three-rank-real-track-direct-sight-invisibility-aura-owner-payout-null-killer-proxy-and-replay");
 {
  const {match,hero,target}=fixture([0,0,0,1]);target.buffs=["B014"];const mana=hero.mana,at=cast(match,hero,3,target);assert.equal(mana-hero.mana,5000);assert.equal(hero.cooldowns[3],at+80);assert(target.skillState.buffs.includes("B00L"));target.invisible=true;target.x=hero.x+5000*256;match.advance(2);match.vision.update(match,true);assert(match.visibleTo(hero.team,target));replayFrames(match,12);
  report.cases.push("actual-classic-track-b014-immune-hero-admission-original-cost-cooldown-and-following-sight");
 }
 {
  const {match,hero,target}=fixture([1,0,0,1]);target.buffs=["B0BI"];const hp=target.hp;cast(match,hero,0,target);replayFrames(match,15);assert.equal(target.hp,hp);assert.equal(hero.skillState.bountyHunter.chains.length,0);target.buffs=[];hero.cooldowns[3]=0;cast(match,hero,3,target);target.skillState.buffs=target.skillState.buffs.filter(value=>value!=="B00L");match.advance(24);const gold=hero.gold;match.killNoReward(null,target,"purged-track-reward-probe");assert.equal(hero.gold-gold,200);
  report.cases.push("real-nni-block-no-bounce-and-purged-native-track-retains-script-bounty");
 }
 for(const [skills,slot]of [[[1,0,0,0],0],[[0,0,1,0],2],[[0,0,0,1],3]]){
  const {match,hero,target}=fixture(skills);const order=computerOrder(match,0);assert.equal(order.arg,slot);assert.equal(order.type,"cast");assert(match.command(order));match.advance(20);assert(match.events.some(value=>value.kind==="cast"&&value.skill===slot));target.invisible=true;match.clearOrder(hero);hero.cooldowns[slot]=0;match.vision.update(match,true);if(slot!==3)assert(!["cast","groundCast"].includes(computerOrder(match,0)?.type));const before=match.checksum();kit.visuals(match,hero);assert.equal(match.checksum(),before);
 }
 report.cases.push("real-ai-all-active-slots-human-target-modes-visibility-and-pure-visual-queries");
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
