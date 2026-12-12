import assert from "node:assert/strict";
import {writeFile}from "node:fs/promises";
import {cast,fixture,metrics,input,out,replay,send,advanceTo}from "./clinkz_hooks.mjs";
import {isInvisible}from "../shared/detection.mjs";
import {speedModifiers}from "../shared/skill-modifiers.mjs";

const report={passed:false,nativeRuntimeObserved:false,cases:[],...input};
try{
 for(let n=1;n<=4;n++){
  const {match,hero}=fixture([n,0,0,0]),old=match.stats(hero),mana=hero.mana;
  const event=cast(match,hero,0);
  assert.equal(mana-hero.mana,9000);assert.equal(hero.cooldowns[0]-event.frame,[900,800,700,600][n-1]);
  assert.equal(speedModifiers(hero,match.frame).attack,13000);assert(match.stats(hero).windup<old.windup);
  assert(hero.skillState.buffs.includes("B00S"));replay(match,[80,120,160,200][n-1]);assert(!hero.skillState.buffs.includes("B00S"));
 }
 report.cases.push("Strafe all ranks, actual windup, original weapon effect and exact expiry");
 for(let n=1;n<=4;n++){
  const {match,hero,target}=fixture([0,n,0,0]),mana=hero.mana;
  assert.equal(hero.skillState.nativeAbilityLevels?.AHfa,n);
  const event=cast(match,hero,1,target),shot=match.effects.find(v=>v.kind==="attack"&&v.source===hero.id);
  assert.equal(event.ability,"AHfa");assert.equal(event.nativeRank,n);assert.equal(mana-hero.mana,1000);
  assert.equal(shot.projectile.speed,1500);assert.equal(shot.clinkzArrow.bonusDamage,[30,40,50,60][n-1]);assert.equal(match.rank(hero,1).castRange,600);
  assert(!match.canCast(hero,1,hero));replay(match,9);assert(target.hp<target.maxHp);
 }
 report.cases.push("four manual AHfa ranks, single payment, missile and physical hit through attack system");
 {
  const {match,hero,target}=fixture([0,1,0,0]);
  cast(match,hero,1,target);
  const shot=match.effects.find(effect=>effect.source===hero.id&&effect.clinkzArrow);
  assert.equal(shot.clinkzArrow.bonusDamage,30);
  send(match,"learn",{arg:1});
  match.advance();
  assert.equal(hero.skillState.nativeAbilityLevels.AHfa,2);
  assert.equal(shot.clinkzArrow.bonusDamage,30);
  assert.equal(shot.clinkzArrow.rank,1);
  replay(match,9);
  assert(target.hp<target.maxHp);
 }
 report.cases.push("arrow in flight preserves launch rank while AHfa advances and replays");
 {
  const {match,hero,target}=fixture([0,2,0,0]);send(match,"autocastOn",{arg:1});match.advance();send(match,"attack",{target:target.id});
  const released=()=>match.effects.find(v=>v.source===hero.id&&v.clinkzArrow);advanceTo(match,released);
  const shot=released();assert.equal(shot.clinkzArrow.bonusDamage,40);
  target.disjointGeneration=(target.disjointGeneration??0)+1;const hp=target.hp;send(match,"stop");replay(match,8);assert.equal(target.hp,hp);
  send(match,"autocastOff",{arg:1});match.advance();
  assert.equal(hero.skillState.clinkz.autocast,false);
  hero.mana=999;assert(!match.canCast(hero,1,target));
 }
 report.cases.push("ordinary autocast attack, disjoint, off order and insufficient mana");
 for(let n=1;n<=4;n++){
  const {match,hero}=fixture([0,0,n,0]);cast(match,hero,2);
  assert.equal(speedModifiers(hero,match.frame).move,n*1100);replay(match,11);assert(!isInvisible(match,hero));
  replay(match,1);assert(isInvisible(match,hero));assert(!match.visibleTo(1,hero));
  send(match,"learn",{arg:1});match.advance();assert(!isInvisible(match,hero));
  assert(hero.skillState.buffs.includes("AHfa"));
 }
 report.cases.push("Wind Walk 600ms fade, movement speed, fog and real first-learn BOwk removal");
 {
  const {match,hero,target}=fixture([0,1,1,0]);cast(match,hero,2);replay(match,12);send(match,"learn",{arg:1});match.advance();
  assert(isInvisible(match,hero));send(match,"attack",{target:target.id});advanceTo(match,()=>!isInvisible(match,hero));
 }
 report.cases.push("subsequent arrow upgrade retains Wind Walk and attacking reveals");
 {
  const {match,hero}=fixture([0,0,1,0]);
  cast(match,hero,2);
  replay(match,12);
  hero.nativeAbilities=["AHfa"];
  send(match,"learn",{arg:1});
  match.advance();
  assert(isInvisible(match,hero));
  assert.deepEqual(hero.nativeAbilities,["AHfa"]);
  assert.equal(hero.skillState.nativeAbilityLevels.AHfa,1);
  replay(match,3);
 }
 report.cases.push("H24 preserves Wind Walk on an already installed native ability");
 for(let n=1;n<=3;n++){
  const {match,hero,target,creep}=fixture([0,0,0,n]),old=match.stats(hero);
  assert(!match.canCast(hero,3,target));creep.hp=20000;creep.maxHp=50000;
  cast(match,hero,3,creep);assert.equal(creep.hp,0);
  assert.equal(hero.maxHp-old.hp,[10000,13000,16000][n-1]);
  assert.equal(match.stats(hero).min-old.min,[10,13,16][n-1]);
  replay(match,699);assert(hero.skillState.buffs.includes("B0D5"));
  hero.hp=20000;replay(match,1);assert.equal(hero.maxHp,old.hp);assert.equal(hero.hp,20000);
 }
 report.cases.push("Death Pact on allied creep, three ranks, current life, native damage/life object bits and 35s cleanup");
 {
  const {match,hero,creep,target}=fixture([1,0,1,1]),base=hero.maxHp;
  cast(match,hero,3,creep);cast(match,hero,0);cast(match,hero,2);replay(match,12);
  match.damage(target,hero,hero.hp*4,"pure");
  assert.equal(hero.hp,0);assert.equal(hero.maxHp,base);assert(!isInvisible(match,hero));assert(!hero.skillState.buffs.includes("B00S"));replay(match,2);
 }
 report.cases.push("death immediately clears all timed effects and both bit banks");
 assert(metrics.maxOperationBytes<=20);
 report.passed=true;
}finally{
 Object.assign(report,metrics);
 await writeFile(new URL(report.isolatedRegistration?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
