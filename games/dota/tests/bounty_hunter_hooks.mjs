import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {worldPoint,ticks}from "../shared/simulation-units.mjs";
import {armorDamage}from "../shared/combat-rules.mjs";
import {isInvisible}from "../shared/detection.mjs";

const base=new URL("../../../.local/dota/validation/bounty-hunter/",import.meta.url);
await mkdir(base,{recursive:true});
const report={passed:false,scope:"Source-derived Bounty Hunter edge cases for original bounce timers, strict Jinada watch, Wind Walk guards and Track payout metadata",cases:[],nativeRuntimeObserved:false};
await writeFile(new URL("hooks.json",base),JSON.stringify(report));
try{
 const {bountyHunterKit:kit}=await import("../shared/hero-kits/bounty-hunter.mjs");
 const prepared=JSON.parse(await readFile(new URL("data.json",base))),data={...prepared,heroes:{bountyHunter:prepared.heroSpec}};
 function unit(id,team,kind="hero",x=100,y=0){return {id,key:id===1?"bountyHunter":"fixture",actor:id-1,team,kind,...worldPoint(x,y),hp:2000000,maxHp:2000000,mana:100000,gold:0,skills:id===1?[1,1,1,1]:[0,0,0,0],cooldowns:[0,0,0,0],inventory:[],skillState:{},stunUntil:0,order:{type:"hold"},windup:null,definition:{id:id===1?"Naka":"fixture",nativeAbilityIds:[],unitTypes:[],targetTypes:["ground"],armorType:"hero",sight:{day:1800,night:800}}};}
 function fixture(snapshot){
  const hero=unit(1,0,"hero",0),target=unit(2,1),match={data,frame:0,started:0,nextId:100,players:[hero,target],units:new Map([[1,hero],[2,target]]),effects:[],reveals:[],events:[],deaths:[],randomState:1};
  Object.assign(match,{
   blueprint(value){return value.definition;},isInvisible(value){return isInvisible(this,value);},visibleTo(team,value){return team===value.team||(value.skillState?.directSightReveals??[]).some(entry=>entry.team===team&&entry.until>this.frame)||!value.hidden&&!this.isInvisible(value);},emit(kind,fields){this.events.push({kind,...fields,frame:this.frame});},clearOrder(value){value.windup=null;value.order=null;value.route=[];value.nextPath=0;},
   rank(value,slot,requested){return data.abilities[data.heroes[value.key].abilities[slot]].levels[(requested??value.skills[slot])-1];},
   canCast(value,slot,victim){return value.hp>0&&value.skills[slot]>0&&kit.target(slot)!=="passive"&&value.cooldowns[slot]<=this.frame&&value.mana>=this.rank(value,slot).mana*100&&kit.canCast(this,value,slot,victim);},
   random(min,max){this.randomState=(Math.imul(this.randomState,1664525)+1013904223)>>>0;return min+this.randomState%(max-min+1);},
   damage(source,victim,raw,type,options={}){if(!victim||victim.hp<=0||victim.invulnerable)return 0;const amount=type==="magic"&&victim.kind==="hero"?Math.floor(raw*75/100):type==="physical"?armorDamage(raw,victim.armor100??0):raw;victim.hp=Math.max(0,victim.hp-amount);this.emit("damage",{source:source.id,target:victim.id,amount,type,options,sourceType:this.blueprint(source).id});kit.onDamage(this,source,victim,amount,type);if(victim.hp<=0)kit.onUnitDeath(this,source,victim,{});return amount;},
   killNoReward(source,victim,reason){if(victim.hp<=0)return;victim.hp=0;this.deaths.push({killer:source?.id??null,victim:victim.id,definition:victim.definition,reason});kit.onUnitDeath(this,null,victim,{reason,noRewards:true});},
   advance(count=1){for(let n=0;n<count;n++){this.frame++;kit.onTick(this,this.players[0]);}},
   snapshot(){return JSON.stringify({frame:this.frame,started:this.started,nextId:this.nextId,players:this.players.map(value=>value.id),units:[...this.units.values()],effects:this.effects,reveals:this.reveals,events:this.events,deaths:this.deaths,randomState:this.randomState});},
  });
  if(snapshot){const saved=JSON.parse(snapshot);Object.assign(match,{...saved,units:new Map(saved.units.map(value=>[value.id,value]))});match.players=saved.players.map(id=>match.units.get(id));}
  return {match,hero:match.players[0],target:match.players[1]};
 }
 function cast(match,hero,slot,target){const rank=match.rank(hero,slot),order={arg:slot,target:target?.id??0};if(kit.onCastStart?.(match,hero,order,rank)===false)return false;kit.onSpellEffect?.(match,hero,{kind:"hero",slot,target:target?.id??0,ability:data.heroes.bountyHunter.abilities[slot]});kit.onCast(match,hero,order,rank);return true;}
 function attack(match,hero,target,amount=10000){kit.onAttackStart(match,hero,target);const hit={amount,miss:false};kit.onAttackRoll(match,hero,target,hit);if(!hit.miss)match.damage(hero,target,hit.amount,"physical");return hit;}
 function replay(match,count){const restored=fixture(match.snapshot()).match;for(let n=0;n<count;n++){match.advance();restored.advance();assert.equal(match.snapshot(),restored.snapshot());}return restored;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[rank,0,0,1];target.x=500*256;const bounce=unit(3,1,"hero",1400),outside=unit(4,1,"hero",1401);bounce.skillState.buffs=["B00L"];outside.skillState.buffs=[];bounce.hidden=true;bounce.invisible=true;match.units.set(3,bounce);match.units.set(4,outside);cast(match,hero,0,target);hero.hp=0;match.advance(10);const caster=hero.skillState.bountyHunter.shots.find(value=>value.source)?.source;assert(caster.abilities.includes("A004"));assert.equal(caster.abilityLevels.A004,rank);replay(match,20);assert.equal(target.maxHp-target.hp,[100,200,250,325][rank-1]*75);assert.equal(bounce.maxHp-bounce.hp,[100,200,250,325][rank-1]*75);assert.equal(outside.hp,outside.maxHp);const proxy=match.events.find(value=>value.kind==="damage"&&value.target===bounce.id);assert.equal(proxy.sourceType,"e00E");assert.equal(proxy.options.creditHero,hero.id);assert.equal(match.events.filter(value=>value.kind==="damage"&&value.target===bounce.id).length,1);
 }
 report.cases.push("four-rank-native1000-flight900-inclusive-hidden-bounce-no-repeat-proxy-source-credit-caster-death-and-replay");
 {
  const {match,hero,target}=fixture();hero.skills=[1,0,0,0];target.buffs=["B0BI"];const bounce=unit(3,1,"hero",200);bounce.skillState.buffs=["B00L"];match.units.set(3,bounce);cast(match,hero,0,target);match.advance(30);assert.equal(target.hp,target.maxHp);assert.equal(bounce.hp,bounce.maxHp);assert.equal(hero.skillState.bountyHunter.chains.length,0);assert(match.events.some(value=>value.kind==="spellBlock"));target.buffs=[];bounce.team=0;cast(match,hero,0,target);match.advance(30);assert.equal(bounce.hp,bounce.maxHp);assert(match.events.some(value=>value.kind==="shurikenBounce"&&value.target===bounce.id));
  report.cases.push("nni-disables-iq3-chain-while-ir3-keeps-tracked-allied-random-group-candidates");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,1,0,0];kit.onLearn(match,hero,1);hero.skills[1]=rank;match.advance(ticks([12000,10000,8000,6000][rank-1]));assert.equal(hero.skillState.bountyHunter.jinada.ready,false);match.advance(10);assert.equal(hero.skillState.bountyHunter.jinada.ready,true);const hit=attack(match,hero,target);assert.equal(hit.amount,[15000,17500,20000,22500][rank-1]);assert.equal(hero.skillState.bountyHunter.jinada.ready,false);assert.equal(target.skillState.slows[0].until,match.frame+60);replay(match,60);assert.equal(target.skillState.slows.length,0);
 }
 report.cases.push("four-rank-strict500ms-ready-native-crit-multipliers-three-second-dual-maim-expiry-and-replay");
 {
  const {match,hero,target}=fixture();hero.skills=[0,1,0,0];kit.onLearn(match,hero,1);match.advance(250);hero.skills[1]=2;kit.onLearn(match,hero,1);const hit=attack(match,hero,target,10000);assert.equal(hit.amount,10000);assert.equal(hero.skillState.bountyHunter.jinada.ready,false);assert(target.skillState.slows.some(value=>value.buff==="B0CA"));
  report.cases.push("native-rank-change-ready-container-is-filtered-without-invented-new-critical-ability");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,1,0,0];kit.onLearn(match,hero,1);match.advance(250);kit.onAttackStart(match,hero,target);match.damage(hero,target,4000,"pure");assert.equal(hero.skillState.bountyHunter.jinada.ready,true);const other=unit(3,0);match.damage(other,target,10000,"pure");assert.equal(hero.skillState.bountyHunter.jinada.ready,true);match.damage(hero,target,4001,"pure");assert.equal(hero.skillState.bountyHunter.jinada.ready,false);assert(target.skillState.slows.some(value=>value.buff==="B0CA"));match.advance(250);kit.onAttackStart(match,hero,target);match.advance(50);match.damage(hero,target,10000,"pure");assert.equal(hero.skillState.bountyHunter.jinada.ready,true);
  report.cases.push("if3-exact40-source-filter-qualifying-spell-damage-and2500ms-watch-expiry");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,rank,0];target.armor100=1000;cast(match,hero,2);const fade=ticks([1000,750,500,250][rank-1]);match.advance(fade-1);assert.equal(match.isInvisible(hero),false);replay(match,1);assert.equal(match.isInvisible(hero),true);hero.skills[2]=4;const hp=target.hp;attack(match,hero,target,10000);assert.equal(hp-target.hp,armorDamage(10000,1000)+armorDamage(12000,1000));assert.equal(match.isInvisible(hero),false);assert.equal(match.events.filter(value=>value.kind==="windWalkBackstab").length,1);const floating=match.events.find(value=>value.kind==="windWalkBackstab");assert.equal(floating.textTarget,hero.id);assert.equal(floating.text,"120");assert.deepEqual(floating.floatingText,data.abilities.A07A.floatingText);replay(match,15);
 }
 report.cases.push("four-fades-native-buff-owned-invisibility-current-rank-physical-backstab-and-recursive-damage-guard");
 {
  const {match,hero,target}=fixture();hero.skills=[1,0,1,0];cast(match,hero,2);match.advance(20);assert(match.isInvisible(hero));kit.onCastStart(match,hero,{arg:0,target:target.id},match.rank(hero,0));assert.equal(match.isInvisible(hero),false);cast(match,hero,2);match.advance(20);kit.onSpellEffect(match,hero,{kind:"item",ability:"fixture-item",slot:0,target:target.id});assert.equal(match.isInvisible(hero),false);cast(match,hero,2);replay(match,400);assert.equal(match.isInvisible(hero),false);
  report.cases.push("hero-cast-start-and-accepted-item-break-fade-duration-expiry-and-checkpoint");
 }
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,rank];const ally=unit(3,0,"hero",1049),outside=unit(4,0,"hero",1050);ally.hp=0;hero.hp=0;match.units.set(3,ally);match.units.set(4,outside);match.players.push(ally,outside);cast(match,hero,3,target);match.advance(2);assert.equal(ally.skillState.speedBonuses?.length??0,0);target.skillState.buffs=[];replay(match,22);const gold=hero.gold,allyGold=ally.gold;match.killNoReward(null,target,"track-purge-probe");assert.equal(hero.gold-gold,[200,275,350][rank-1]);assert.equal(ally.gold-allyGold,[50,100,150][rank-1]);assert.equal(outside.gold,0);assert.equal(match.deaths.filter(value=>value.reason==="bounty-track-proxy").length,1);const floating=match.events.find(value=>value.kind==="bountyGold"&&value.target===hero.id);assert.equal(floating.text,"+"+String(hero.gold-gold));assert.deepEqual(floating.floatingText,data.abilities.A0B4.floatingText);assert.equal(floating.audienceActor,hero.actor);
 }
 report.cases.push("three-rank-purged-buff-keeps-owner-and-dead-ally-bounty-strict950-null-killer-and-proxy-cleanup");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];cast(match,hero,3,target);assert(hero.skillState.bountyHunter.tracks[0].proxy.abilities.includes("A115"));assert.equal(hero.skillState.bountyHunter.tracks[0].proxy.abilityLevels.A115,1);match.advance(2);assert.equal(hero.skillState.speedBonuses[0].moveBasisPoints,2000);target.invisible=true;target.hidden=true;target.x=5000*256;match.advance(2);assert(match.visibleTo(0,target));const unrelated=unit(3,1,"hero",5000);unrelated.invisible=true;assert(!match.visibleTo(0,unrelated));const previous=match.snapshot();kit.visuals(match,hero);assert.equal(match.snapshot(),previous);match.advance(596);const gold=hero.gold;match.killNoReward(null,target,"track-expired-probe");assert.equal(hero.gold,gold);
  report.cases.push("track-moving-target-only-direct-vision-no-aura-range-stack-and-exact30second-reward-expiry");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];cast(match,hero,3,target);match.advance(1);hero.skills[3]=3;cast(match,hero,3,target);match.advance(1);const gold=hero.gold;match.killNoReward(null,target,"track-refresh-probe");assert.equal(hero.gold-gold,350);assert.equal(match.deaths.filter(value=>value.reason==="bounty-track-proxy").length,2);
  report.cases.push("recast-overwrites-shared-bounty-rank-pays-once-and-cleans-each-original-proxy");
 }
 for(const [skills,slot]of [[[1,0,0,0],0],[[0,0,1,0],2],[[0,0,0,1],3]]){
  const {match,hero,target}=fixture();hero.skills=skills;assert.equal(kit.aiOrder(match,hero,target).arg,slot);target.invisible=true;assert.equal(kit.aiOrder(match,hero,target),null);
 }
 report.cases.push("all-active-ai-slots-legal-visibility-and-passive-jinada");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];target.buffs=["B014"];assert(kit.canCast(match,hero,3,target));cast(match,hero,3,target);assert(target.skillState.buffs.includes("B00L"));target.invisible=true;target.hidden=true;target.x=5000*256;match.advance(2);assert(match.visibleTo(0,target));
  report.cases.push("classic-ultimate-track-admits-magic-immune-hero-and-keeps-targeted-sight");
 }
 report.passed=true;
}finally{await writeFile(new URL("hooks.json",base),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
