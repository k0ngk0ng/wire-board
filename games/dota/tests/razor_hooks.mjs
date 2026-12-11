import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {worldPoint}from "../shared/simulation-units.mjs";
import {speedModifiers,slowModifiers}from "../shared/skill-modifiers.mjs";
import {armorDamage}from "../shared/combat-rules.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";

const out=new URL("../../../.local/dota/validation/razor/",import.meta.url);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Razor source-derived callbacks, all ranks and checkpointed timers; native timing and purge profiles pending",nativeRuntimeObserved:false,cases:[]};
await writeFile(new URL("hooks.json",out),JSON.stringify(report));
try{
 const {razorKit:kit}=await import("../shared/hero-kits/razor.mjs"),prepared=JSON.parse(await readFile(new URL("data.json",out))),data={...prepared,heroes:{razor:prepared.heroSpec}};
 function unit(id,team,kind="hero",x=100,y=0){return {id,actor:id-1,key:id===1?"razor":"fixture",team,kind,...worldPoint(x,y),hp:10000000,maxHp:10000000,mana:100000,maxMana:100000,skills:id===1?[1,1,0,1]:[0,0,0,0],skillState:{},inventory:[],cooldowns:[0,0,0,0],definition:{id:id===1?"E002":"fixture",nativeAbilityIds:[],unitTypes:[],targetTypes:["ground"],weaponVisual:{launchZ:60,impactZ:60},sight:{day:1800,night:800},movementType:"foot"}};}
 function fixture(snapshot){
  const hero=unit(1,0,"hero",0),target=unit(2,1),match={data,frame:0,nextId:3,players:[hero,target],units:new Map([[1,hero],[2,target]]),events:[],effects:[],reveals:[],seed:1};
  Object.assign(match,{
   blueprint(value){return value.definition;},visibleTo(team,value){return value.team===team||!value.hidden&&!value.invisible;},isInvisible(value){return Boolean(value.invisible);},
   emit(kind,fields){this.events.push({kind,...fields,frame:this.frame});},clearOrder(value){value.windup=null;value.order=null;},
   rank(value,slot){const rank=data.abilities[data.heroes.razor.abilities[slot]].levels[value.skills[slot]-1];return kit.modifyRank?.(this,value,slot,rank)??rank;},
   stats(value){let stats={speed:295,min:50,max:60,armor100:0};const positive=speedModifiers(value,this.frame),negative=slowModifiers(value,this.frame);stats.speed=Math.round(stats.speed*(10000+positive.move)/10000);for(const amount of negative.movement)stats.speed=Math.floor(stats.speed*(10000-amount)/10000);for(const owner of this.players)if(owner.key==="razor")stats=kit.modifyUnitStats?.(this,owner,value,stats)??stats;return stats;},
   canCast(value,slot,target){return Boolean(value.hp>0&&value.skills[slot]&&kit.canCast(this,value,slot,target));},
   damage(source,target,raw,type,options={}){if(!target||target.hp<=0||target.invulnerable||type==="magic"&&target.magicImmune)return 0;const amount=type==="magic"&&target.kind==="hero"?Math.floor(raw*75/100):type==="physical"?armorDamage(raw,this.stats(target).armor100):raw;target.hp=Math.max(0,target.hp-amount);this.emit("damage",{source:source.id,target:target.id,amount,type,options});if(target.hp===0)kit.onUnitDeath?.(this,source,target,{reason:"damage"});return amount;},
   killNoReward(source,target,reason){target.hp=0;this.emit("killNoReward",{source:source?.id??0,target:target.id,reason});kit.onUnitDeath?.(this,source,target,{reason});},
   advance(count=1){for(let i=0;i<count;i++){this.frame++;for(const owner of this.players)if(owner.key==="razor")kit.onTick(this,owner);}},
   snapshot(){return JSON.stringify({frame:this.frame,nextId:this.nextId,players:this.players.map(value=>value.id),units:[...this.units.values()],events:this.events,effects:this.effects,reveals:this.reveals,seed:this.seed});},
  });
  if(snapshot){const saved=JSON.parse(snapshot);Object.assign(match,{...saved,units:new Map(saved.units.map(value=>[value.id,value]))});match.players=saved.players.map(id=>match.units.get(id));}
  return {match,hero:match.players[0],target:match.players[1]};
 }
 function cast(match,hero,slot,target){kit.onCast(match,hero,{type:"cast",arg:slot,target:target?.id??0},match.rank(hero,slot));}
 function stats(match,target){return match.stats(target);}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[rank,0,0,0];Object.assign(target,worldPoint(720,0));const edge=unit(3,1,"creep",820),outside=unit(4,1,"creep",820),friend=unit(5,0,"creep",100),building=unit(6,1,"structure",100),marker=unit(7,1,"creep",100);outside.x++;marker.abilities=["A04R"];
  for(const value of [edge,outside,friend,building,marker])match.units.set(value.id,value);
  cast(match,hero,0);const replay=fixture(match.snapshot()).match;match.advance(48);replay.advance(48);assert.equal(match.snapshot(),replay.snapshot());
  const hits=match.events.filter(value=>value.kind==="plasmaHit"&&value.target===target.id);assert.equal(hits.length,2);assert.deepEqual(hits.map(value=>value.phase),["outward","inward"]);assert.equal(hits[0].radius,648);assert.equal(hits[1].radius,720);
  const formula=(radius)=>Math.floor(((10+20*rank)*700+(80+50*rank)*radius)*100/1400);assert.equal(hits[0].damageHundredths,formula(648));assert.equal(hits[1].damageHundredths,formula(720));assert.equal(match.events.filter(value=>value.kind==="plasmaHit"&&value.target===edge.id).length,2);
  for(const value of [outside,friend,building,marker])assert.equal(value.hp,value.maxHp);assert.equal(hero.skillState.razor.fields.length,0);
 }
 report.cases.push("four-rank37-circle-two-phase-live-center-discrete-damage820-fixed-boundary-and-checkpoint");
 {
  const {match,hero,target}=fixture();hero.skills=[1,0,0,0];Object.assign(target,worldPoint(0,0));target.definition.unitTypes=["mechanical","ancient","ward"];target.hidden=true;cast(match,hero,0);match.advance(2);assert.equal(match.events.filter(value=>value.kind==="plasmaHit").length,1);hero.skills[0]=4;hero.hp=0;match.advance(46);assert.equal(match.events.filter(value=>value.kind==="plasmaHit").length,2);assert.equal(match.events.filter(value=>value.kind==="plasmaHit")[1].rank,4);
  const moving=fixture();moving.hero.skills=[1,0,0,0];Object.assign(moving.target,worldPoint(2000,0));cast(moving.match,moving.hero,0);moving.hero.x=2000*256;moving.match.advance(2);assert.equal(moving.match.events.filter(value=>value.kind==="plasmaHit").length,1);
  report.cases.push("plasma-ch1-mechanical-ancient-ward-fog-allowed-live-learned-rank-and-timer-survives-death");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,rank,0,0];cast(match,hero,1,target);match.advance(19);assert.equal(stats(match,hero).min,50);assert.equal(stats(match,target).min,50);match.advance();assert.equal(stats(match,hero).min,50+rank*7);assert.equal(stats(match,target).min,50-rank*7);for(const bit of data.abilities.A1DP.positiveBits)assert.equal(hasUnitAbility(match,hero,bit.id),Boolean(rank*7&bit.damage));
  hero.skills[1]=1;target.magicImmune=true;target.hidden=true;target.stunUntil=10000;const replay=fixture(match.snapshot()).match;match.advance(140);replay.advance(140);assert.equal(match.snapshot(),replay.snapshot());assert.equal(stats(match,hero).min,50+rank*56);assert.equal(stats(match,target).min,50-rank*56);match.advance();assert.equal(hero.skillState.razor.links[0].active,false);
  assert(kit.visuals(match,hero).every(value=>!value.key.includes(":link:")));match.advance(359);assert.equal(stats(match,hero).min,50+rank*56);match.advance();assert.equal(stats(match,hero).min,50);assert.equal(stats(match,target).min,50);
 }
 report.cases.push("four-rank-captured-link-integer-second-native-bits160-161-and18second-post-link-timeout");
 {
  const {match,hero,target}=fixture();hero.skills=[0,1,0,0];target.x=700*256;cast(match,hero,1,target);match.advance(20);assert(hero.skillState.razor.links[0].active);target.x++;match.advance();assert.equal(hero.skillState.razor.links[0].endReason,"distance");assert.equal(stats(match,hero).min,57);target.hp=0;kit.onUnitDeath(match,hero,target,{});assert.equal(stats(match,target).min,50);assert.equal(stats(match,hero).min,57);match.advance(360);assert.equal(stats(match,hero).min,50);
  const blocked=fixture();blocked.hero.skills=[0,1,0,0];blocked.target.buffs=["B0BI"];cast(blocked.match,blocked.hero,1,blocked.target);assert.equal(blocked.hero.skillState.razor?.links.length??0,0);assert(blocked.match.events.some(value=>value.kind==="spellBlock"));
  assert(kit.canCast(match,hero,1,{...target,hp:1,magicImmune:true,x:100*256}));assert(!kit.canCast(match,hero,1,unit(8,0)));assert(!kit.canCast(match,hero,1,unit(9,1,"creep")));assert(!kit.canCast(match,hero,1,{...target,hp:1,invulnerable:true}));
  report.cases.push("700-and-adjacent-fixed-distance-spell-block-and-independent-dead-side-attack-bit-clear");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,1,0,0];cast(match,hero,1,target);match.advance(20);target.x=701*256;match.advance();target.x=100*256;hero.skills[1]=4;cast(match,hero,1,target);match.advance(20);assert.equal(stats(match,hero).min,78);match.advance(340);assert.equal(stats(match,hero).min,50);
  report.cases.push("shared-native-link-abilities-overwrite-and-earlier-linger-timeout-clears-later-link");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,rank,0];if(rank===1)kit.onLearn(match,hero,2);else{hero.skills[2]=1;kit.onLearn(match,hero,2);hero.skills[2]=rank;kit.onLearn(match,hero,2);}assert.equal(speedModifiers(hero,match.frame).move,rank*400);
  kit.onSpellEffect(match,target,{ability:"A020",slot:0,target:hero.id,kind:"hero"});assert(target.skillState.slows.some(value=>value.buff==="B0BN"));const before=target.hp,replay=fixture(match.snapshot()).match;match.advance(20);replay.advance(20);assert.equal(match.snapshot(),replay.snapshot());assert.equal(before-target.hp,[4000,7000,10000,13000][rank-1]*75/100);assert.equal(hero.skillState.razor.retaliations.length,0);
  const damage=match.events.find(value=>value.kind==="damage");assert.equal(damage.type,"magic");assert.notEqual(damage.source,hero.id);assert.equal(damage.options.creditHero,hero.id);const impact=match.events.find(value=>value.kind==="unstableCurrentImpact");assert(impact&&impact.damageSource===damage.source&&impact.amount===damage.amount);
  assert.equal(hero.skillState.razor.retaliationProxies.length,1);assert.equal(hero.skillState.razor.retaliationProxies[0].unit.hp,data.abilities.A1E6.proxy.hp*100);match.advance(379);assert.equal(hero.skillState.razor.retaliationProxies.length,1);match.advance();assert.equal(hero.skillState.razor.retaliationProxies.length,0);
 }
 report.cases.push("four-rank-native-self-aura-and-enemy-hero-retaliation-real-proxy-damage-purge-duration-replay");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];kit.onLearn(match,hero,2);hero.skills[2]=rank;kit.onLearn(match,hero,2);kit.onSpellEffect(match,target,{ability:"A020",target:hero.id,kind:"hero"});match.advance(6);assert.deepEqual(slowModifiers(target,match.frame),{movement:[10000],attack:10000});const duration=[10,20,30,40][rank-1];match.advance(duration-7);assert.deepEqual(slowModifiers(target,match.frame),{movement:[10000],attack:10000});match.advance();assert.deepEqual(slowModifiers(target,match.frame),{movement:[],attack:0});
 }
 report.cases.push("native-static-aprg-factor-one100percent-slow-retains-full-duration-after300ms-pause");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];kit.onLearn(match,hero,2);for(const ability of data.abilities.A1E6.excludedAbilityIds)kit.onSpellEffect(match,target,{ability,target:hero.id,kind:"hero"});const friend=unit(3,0),creep=unit(4,1,"creep");for(const caster of [friend,creep])kit.onSpellEffect(match,caster,{ability:"A020",target:hero.id,kind:"hero"});kit.onSpellEffect(match,target,{ability:"A020",target:0,kind:"hero"});assert.equal(hero.skillState.razor.retaliations.length,0);
  target.magicImmune=true;kit.onSpellEffect(match,target,{ability:"A020",target:hero.id,kind:"hero"});match.advance(20);assert.equal(target.hp,target.maxHp);assert.equal(target.skillState.slows?.length??0,0);
  const illusion=fixture();illusion.hero.skills=[0,0,1,0];illusion.hero.illusion=true;kit.onLearn(illusion.match,illusion.hero,2);kit.onSpellEffect(illusion.match,illusion.target,{ability:"A020",target:illusion.hero.id,kind:"hero"});assert.equal(illusion.hero.skillState.razor.retaliations.length,0);
  report.cases.push("ap5-eight-spells-target-owner-hero-illusion-immunity-admission-distinct-from-aura");
 }
 for(let rank=1;rank<=3;rank++)for(const scepter of [false,true]){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,rank];if(scepter)hero.inventory=[{id:"I0AY"}];cast(match,hero,3);const before=target.hp;match.advance();assert.equal(target.hp,before);assert.equal(stats(match,target).armor100,-100);const hit=match.events.find(value=>value.kind==="stormStrike");assert(hit&&hit.evaluation===1);const replay=fixture(match.snapshot()).match;match.advance(5);replay.advance(5);assert.equal(target.hp,before);match.advance();replay.advance();assert.equal(match.snapshot(),replay.snapshot());assert.equal(before-target.hp,armorDamage([3750,5000,6250][rank-1],scepter&&rank===3?-200:-100));
  const period=(scepter?[11,9,7]:[14,12,10])[rank-1];match.advance(period-7);const strikes=match.events.filter(value=>value.kind==="stormStrike");assert.deepEqual(strikes.map(value=>value.evaluation),[1,period]);assert(kit.visuals(match,hero).some(value=>value.kind==="lightning"&&value.type==="FORK"));
 }
 report.cases.push("three-rank-base-and-scepter-first50ms-modulo-intervals-300ms-physical-delayed-armor-hit-replay");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];target.hp=90000;const building=unit(3,1,"structure",525),outside=unit(4,1,"creep",525),hidden=unit(5,1,"creep",100),marker=unit(6,1,"creep",100),excluded=unit(7,1,"creep",100);building.hp=100;outside.x++;outside.hp=1;hidden.hp=1;hidden.hidden=true;marker.hp=1;marker.abilities=["A04R"];excluded.hp=1;excluded.definition.id="n00L";for(const value of [building,outside,hidden,marker,excluded])match.units.set(value.id,value);cast(match,hero,3);match.advance();assert.equal(match.events.find(value=>value.kind==="stormStrike").target,target.id);hero.inventory=[{id:"I0AY"}];match.advance(10);assert.equal(match.events.filter(value=>value.kind==="stormStrike").at(-1).target,building.id);assert.equal(stats(match,building).armor100,0);hero.inventory=[];match.advance(3);assert.equal(match.events.filter(value=>value.kind==="stormStrike").at(-1).evaluation,14);assert.equal(match.events.filter(value=>value.kind==="stormStrike").at(-1).target,target.id);
  report.cases.push("525-boundary-lowest-absolute-hp-visible-filter-live-scepter-structure-eligibility-no-structure-armor");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];target.hp=99999900;cast(match,hero,3);match.advance();assert.equal(match.events.filter(value=>value.kind==="stormStrike").length,0);target.hp--;match.advance(13);assert.equal(match.events.filter(value=>value.kind==="stormStrike").length,1);assert.equal(match.events.find(value=>value.kind==="stormStrike").target,target.id);report.cases.push("bz5-initial999999-life-sentinel-exact-and-adjacent-hundredth-boundary");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,3];hero.inventory=[{id:"I0AY"}];cast(match,hero,3);match.advance(31*7);assert.equal(match.events.filter(value=>value.kind==="stormStrike").length,32);assert.equal(stats(match,target).armor100,0);match.advance(7);assert.equal(stats(match,target).armor100,-100);hero.hp=0;kit.onUnitDeath(match,target,hero,{});assert.equal(stats(match,target).armor100,0);const pending=hero.skillState.razor.stormDamage.length;assert(pending>0);match.advance(6);assert.equal(hero.skillState.razor.stormDamage.length,0);
  const expiry=fixture();expiry.hero.skills=[0,0,0,1];cast(expiry.match,expiry.hero,3);expiry.match.advance(600);assert.equal(expiry.hero.skillState.razor.storms.length,0);assert.equal(stats(expiry.match,expiry.target).armor100,0);
  report.cases.push("original-five-bit-armor31-wrap32-per-storm-death30second-reset-pending-hit-survives");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[1,1,1,1];kit.onLearn(match,hero,2);cast(match,hero,0);cast(match,hero,1,target);cast(match,hero,3);match.advance(4);const before=match.snapshot(),visuals=kit.visuals(match,hero);assert.equal(match.snapshot(),before);assert(visuals.some(value=>value.model===data.abilities.A1E7.proxy.model));assert(visuals.some(value=>value.type==="CLSB"&&value.settings.colorBasisPoints[0]===3000&&value.until>match.frame));assert(visuals.some(value=>value.model===data.abilities.A1AO.proxy.model));const replay=fixture(before).match;for(let i=0;i<650;i++){match.advance();replay.advance();assert.equal(match.snapshot(),replay.snapshot());}report.cases.push("all-skill-overlap-pure-original-model-lightning-visuals-and-checkpoint-replay");
 }
 report.passed=true;
}finally{await writeFile(new URL("hooks.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
