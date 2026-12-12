import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {worldPoint}from "../shared/simulation-units.mjs";

const base=new URL("../../../.local/dota/validation/luna/",import.meta.url);
await mkdir(base,{recursive:true});
const report={passed:false,scope:"Luna callbacks and public physical-flight helper; native counter/bounce profiles remain explicitly uncalibrated",cases:[]};
await writeFile(new URL("hooks.json",base),JSON.stringify(report));
try{
 const {lunaKit:kit}=await import("../shared/hero-kits/luna.mjs");
 const prepared=JSON.parse(await readFile(new URL("data.json",base))),data={...prepared,heroes:{luna:prepared.heroSpec}};
 function pulseCount(rank){const profile=data.abilities.A054.evaluationCounterProfile;return rank.beams-profile.initial-(profile.incrementBeforeCondition?1:0)+(profile.incrementOnExplicitEvaluation?0:1);}
 function unit(id,team,kind="hero",x=100){return {id,key:id===1?"luna":"fixture",team,kind,...worldPoint(x,0),hp:20000000,maxHp:20000000,mana:100000,maxMana:100000,skills:id===1?[1,1,1,1]:[0,0,0,0],cooldowns:[0,0,0,0],skillState:{},inventory:[],stunUntil:0,definition:{id:id===1?"E005":"fixture",targetTypes:["ground"],unitTypes:[],sight:{day:1800,night:800},weaponVisual:{impactZ:60},armorHundredths:0}};}
 function fixture(snapshot){
  const hero=unit(1,0,"hero",0),target=unit(2,1),match={data,frame:100,seed:1,rngCalls:0,primaryProcs:0,players:[hero,target],units:new Map([[1,hero],[2,target]]),events:[],effects:[]};
  Object.assign(match,{
   stats(value){return {projectile:value.key==="luna"?data.abilities.A041.speed:0};},
   blueprint(value){return value.definition;},visibleTo(team,value){return !value.hidden;},emit(kind,fields){this.events.push({kind,...fields,frame:this.frame});},clearOrder(value){value.windup=null;value.order=null;},
   rank(value,slot){const rank=data.abilities[data.heroes[value.key].abilities[slot]].levels[value.skills[slot]-1];return kit.modifyRank?.(this,value,slot,rank)??rank;},
   canCast(value,slot,target){return value.hp>0&&value.skills[slot]>0&&kit.target(slot)!=="passive"&&value.stunUntil<=this.frame&&value.cooldowns[slot]<=this.frame&&value.mana>=this.rank(value,slot).mana*100&&kit.canCast(this,value,slot,target);},
   canAttack(source,target){return Boolean(target&&target.hp>0&&target.id!==source.id&&target.team!==source.team&&!target.invulnerable);},
   random(min,max){this.rngCalls++;this.seed=(Math.imul(this.seed,1664525)+1013904223)>>>0;return min+this.seed%(max-min+1);},
   damage(source,target,raw,type){if(target.hp<=0||target.invulnerable)return 0;const amount=type==="magic"&&target.kind==="hero"?Math.floor(raw*75/100):raw;target.hp=Math.max(0,target.hp-amount);this.emit("damage",{source:source.id,target:target.id,amount,type});kit.onDamage?.(this,source,target,amount,type);return amount;},
   impact(hit){const source=this.units.get(hit.source),target=this.units.get(hit.target),damage=hit.miss?0:this.damage(source,target,hit.amount,"physical");kit.onAttackImpact(this,source,target,hit,damage);if(!hit.secondary&&!hit.miss)this.primaryProcs++;},
   advance(count=1){for(let i=0;i<count;i++){this.frame++;kit.onTick(this,this.players[0]);const due=this.effects.filter(effect=>effect.at<=this.frame);this.effects=this.effects.filter(effect=>effect.at>this.frame);for(const effect of due)this.impact(effect);}},
   snapshot(){return JSON.stringify({frame:this.frame,seed:this.seed,rngCalls:this.rngCalls,primaryProcs:this.primaryProcs,players:this.players.map(value=>value.id),units:[...this.units.values()],events:this.events,effects:this.effects});},
  });
  if(snapshot){const saved=JSON.parse(snapshot);Object.assign(match,{frame:saved.frame,seed:saved.seed,rngCalls:saved.rngCalls,primaryProcs:saved.primaryProcs,units:new Map(saved.units.map(value=>[value.id,value])),events:saved.events,effects:saved.effects});match.players=saved.players.map(id=>match.units.get(id));}
  return {match,hero:match.players[0],target:match.players[1]};
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[rank,0,0,0];target.windup={type:"attack",at:500};target.order={type:"cast"};
  kit.onCast(match,hero,{arg:0,target:target.id},match.rank(hero,0));assert.equal(target.maxHp-target.hp,rank*5625);assert.equal(target.stunUntil,112);assert.equal(target.windup,null);assert.equal(target.order,null);assert.equal(match.effects.length,0);
  assert(match.events.some(event=>event.kind==="skillEffect"&&event.model===data.abilities.A042.effect.model&&event.attachment==="origin"));
  const replay=fixture(match.snapshot()).match;match.advance(12);replay.advance(12);assert.equal(match.snapshot(),replay.snapshot());
 }
 report.cases.push("four-rank-native-zero-speed-beam-damage600ms-stun-interruption-and-replay");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,rank,0,0];kit.onLearn(match,hero,1);
  for(let n=3;n<=8;n++)match.units.set(n,unit(n,1,"creep",(n-1)*100));
  const hit={kind:"attack",source:hero.id,target:target.id,amount:10000,x:hero.x,y:hero.y,begin:match.frame,at:match.frame};match.impact(hit);
  assert.equal(match.effects[0].kind,"attack");assert.equal(match.effects[0].secondary,true);assert.equal(match.effects[0].amount,6500);assert.equal(match.effects[0].x,target.x);assert.equal(match.effects[0].at,103);
  const replay=fixture(match.snapshot()).match;match.advance(60);replay.advance(60);assert.equal(match.snapshot(),replay.snapshot());
  const amounts=match.events.filter(event=>event.kind==="damage").map(event=>event.amount),expected=[10000];for(let n=1;n<data.abilities.A041.levels[rank-1].totalTargets;n++)expected.push(Math.floor(expected.at(-1)*6500/10000));
  assert.deepEqual(amounts,expected);assert.equal(match.primaryProcs,1);assert.equal(match.effects.length,0);assert.equal(hero.skillState.luna.glaives.length,0);
 }
 report.cases.push("four-rank-real-physical-secondary-flights6500-loss-and-independent-checkpoint-chain");
 {
  const {match,hero,target}=fixture();hero.skills=[0,1,0,0];kit.onLearn(match,hero,1);const edge=unit(3,1,"creep",600),outside=unit(4,1,"creep",600);outside.x++;match.units.set(edge.id,edge);match.units.set(outside.id,outside);
  match.impact({kind:"attack",source:hero.id,target:target.id,amount:10000,at:match.frame,begin:match.frame,miss:true});assert.equal(match.effects.length,0);
  match.impact({kind:"attack",source:hero.id,target:target.id,amount:10000,at:match.frame,begin:match.frame});assert.equal(match.effects[0].target,edge.id);match.advance(12);assert.equal(outside.hp,outside.maxHp);
  report.cases.push("moon-glaive-exact500-fixed-boundary-and-explicit-uncalibrated-stop-on-miss-profile");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,rank,0];const ally=unit(3,0,"hero",900),outside=unit(4,0,"hero",900),creep=unit(5,0,"creep",100);outside.x++;match.units.set(3,ally);match.units.set(4,outside);match.units.set(5,creep);
  kit.onLearn(match,hero,2);match.advance();
  const bonus=data.abilities.A062.levels[rank-1].damageBonus*100;
  assert(hero.skillState.attackBonuses.some(value=>value.damageHundredths===bonus));assert(ally.skillState.attackBonuses.some(value=>value.damageHundredths===bonus));assert(!outside.skillState.attackBonuses?.length);assert(!creep.skillState.attackBonuses?.length);assert(!target.skillState.attackBonuses?.length);
  assert.equal(kit.modifySight(match,hero,800,true),1800);assert.equal(kit.modifySight(match,hero,1800,false),1800);assert.equal(kit.modifySight(match,ally,800,true),800);
  const before=match.snapshot(),visuals=kit.visuals(match,hero);assert(visuals.some(value=>value.model===data.abilities.A062.ownerEffect.model));assert.equal(match.snapshot(),before);
  hero.hp=0;match.advance();assert(!ally.skillState.attackBonuses.length);assert(!kit.visuals(match,hero).some(value=>value.buff==="B01W"));assert.equal(kit.modifySight(match,hero,800,true),1800);
 }
 report.cases.push("four-rank-flat-hero-only-blessing900-boundary-sight-research-and-owner-death");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture();hero.skills=[4,0,0,rank];const second=unit(3,1,"hero",200);match.units.set(3,second);
  const clocks=[],random=match.random;match.random=function(min,max){clocks.push(Boolean(kit.timeOfDay(this,hero)));return random.call(this,min,max);};
  kit.onCast(match,hero,{arg:3},match.rank(hero,3));assert(clocks.every(value=>value===false));assert.equal(kit.timeOfDay(match,hero).until,300);assert.equal(target.stunUntil,0);assert.equal(second.stunUntil,0);
  hero.skills[0]=1;const replay=fixture(match.snapshot()).match;
  match.random=random;match.advance(200);replay.advance(200);assert.equal(match.snapshot(),replay.snapshot());
  const pulses=match.events.filter(event=>event.kind==="eclipsePulse"),maximum=pulseCount(data.abilities.A054.levels[rank-1]);assert.equal(pulses.length,maximum);assert(match.events.filter(event=>event.kind==="damage").every(event=>event.amount===22500));
  const hits={};for(const event of match.events.filter(event=>event.kind==="damage"))hits[event.target]=(hits[event.target]??0)+1;assert(Object.values(hits).every(value=>value<=4));assert.equal(kit.timeOfDay(match,hero),null);
 }
 report.cases.push("three-rank-configurable-evaluation-profile-captured-beam-rank-no-stun-hit-cap-night-and-replay");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];kit.onCast(match,hero,{arg:3},match.rank(hero,3));assert(match.events.some(event=>event.kind==="damage"&&event.amount===0));assert.equal(target.stunUntil,0);
  const active=hero.skillState.luna.eclipses[0];assert.equal(active.hits[target.id],1);hero.hp=0;const calls=match.rngCalls;match.advance(12);assert(match.rngCalls>calls);assert.equal(hero.skillState.luna.eclipses.length,0);assert(kit.timeOfDay(match,hero));
  report.cases.push("zero-beam-rank-kept-zero-and-caster-death-stops-on-next-evaluation-with-independent-night");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[4,0,0,1];target.hidden=true;const ignored=unit(3,0,"creep",100);ignored.definition.id="u009";ignored.hp=0;ignored.hidden=true;match.units.set(3,ignored);
  kit.onCast(match,hero,{arg:3},match.rank(hero,3));assert(!match.events.some(event=>event.kind==="damage"));const ground=kit.visuals(match,hero).find(value=>value.kind==="ground");assert(ground&&ground.sequence==="birth"&&ground.releaseSequence==="death");assert.equal(hero.skillState.luna.eclipses[0].hits[ignored.id],undefined);
  const replay=fixture(match.snapshot()).match;assert.deepEqual(kit.visuals(replay,replay.players[0]),kit.visuals(match,hero));
  report.cases.push("literal-u009-exception-hidden-dead-friendly-candidate-and-original-ground-birth-death");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[4,0,0,3];hero.inventory=[{id:"I0AY"}];const baseRank=JSON.stringify(data.abilities.A054.levels[2]);assert.equal(match.rank(hero,3).beams,14);assert.equal(JSON.stringify(data.abilities.A054.levels[2]),baseRank);
  const captured=match.rank(hero,3);kit.onCast(match,hero,{arg:3},captured);hero.inventory=[];match.advance(200);assert.equal(match.events.filter(value=>value.kind==="damage").length,pulseCount(captured));assert.equal(target.stunUntil,0);
  report.cases.push("real-scepter-source-mapping-captured-beam-argument60-cap-and-immutable-rank");
 }
 for(const before of [false,true])for(const explicit of [false,true]){
  const {match,hero}=fixture();hero.skills=[1,0,0,1];
  const original=data.abilities.A054,profile={...original.evaluationCounterProfile,incrementBeforeCondition:before,incrementOnExplicitEvaluation:explicit};
  match.data={...data,abilities:{...data.abilities,A054:{...original,evaluationCounterProfile:profile}}};
  kit.onCast(match,hero,{arg:3},match.rank(hero,3));match.advance(200);
  assert.equal(match.events.filter(value=>value.kind==="eclipsePulse").length,5-(before?1:0)+(explicit?0:1));
 }
 report.cases.push("evaluation-profile-before-after-explicit-parameter-matrix-kept-separate-from-source-vy3");
 {
  const {match,hero,target}=fixture();hero.skills=[4,0,0,1];target.hidden=true;
  const victim=unit(3,1,"creep",200);victim.hp=10000;match.units.set(victim.id,victim);
  kit.onCast(match,hero,{arg:3},match.rank(hero,3));const death=kit.visuals(match,hero).find(value=>value.sequence==="death");assert(death&&death.kind==="ground"&&death.x===victim.x&&death.y===victim.y&&death.begin===match.frame);
  match.units.delete(victim.id);const replay=fixture(match.snapshot()).match;assert.deepEqual(kit.visuals(replay,replay.players[0]),kit.visuals(match,hero));match.advance(40);replay.advance(40);assert.equal(match.snapshot(),replay.snapshot());assert(!kit.visuals(match,hero).some(value=>value.key===death.key));
  report.cases.push("original-unit-death-switches-to-ground-death-phase-and-restores-after-recipient-removal");
 }
 report.passed=true;
}finally{await writeFile(new URL("hooks.json",base),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
