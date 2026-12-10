import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {worldPoint}from "../shared/simulation-units.mjs";

const base=new URL("../../../.local/dota/validation/axe/",import.meta.url);
await mkdir(base,{recursive:true});
const report={passed:false,scope:"Source-derived Axe callbacks with explicit pending native admission/aura/random/dispatcher profiles",cases:[],nativeRuntimeObserved:false};
await writeFile(new URL("hooks.json",base),JSON.stringify(report));
try{
 const {axeKit:kit}=await import("../shared/hero-kits/axe.mjs");
 const {forceAttack,wakeUp,executeUnit}=await import("../shared/control-effects.mjs");
 const prepared=JSON.parse(await readFile(new URL("data.json",base))),data={...prepared,heroes:{axe:prepared.heroSpec}};
 function unit(id,team,kind="hero",x=100){return {id,key:id===1?"axe":"fixture",team,kind,...worldPoint(x,0),hp:2000000,maxHp:2000000,mana:100000,maxMana:100000,skills:id===1?[1,1,1,1]:[0,0,0,0],cooldowns:[0,0,0,0],skillState:{},inventory:[],stunUntil:0,definition:{id:id===1?"Opgh":"fixture",unitTypes:[],nativeAbilityIds:[]},order:{type:"hold"},windup:null};}
 function fixture(snapshot){
  const hero=unit(1,0,"hero",0),target=unit(2,1),match={data,frame:100,seed:0,players:[hero,target],units:new Map([[1,hero],[2,target]]),events:[],effects:[],reveals:[],draws:[],randomCalls:0};
  Object.assign(match,{
   blueprint(value){return value.definition;},visibleTo(team,value){return team===value.team||!value.hidden&&!value.invisible;},
   emit(kind,fields){this.events.push({kind,...fields,frame:this.frame});},clearOrder(value){value.windup=null;value.order=null;value.route=[];value.action="stand";},
   forceAttack(value,victim){return forceAttack(this,value,victim);},wakeUp(value){return wakeUp(this,value);},executeUnit(source,victim,options){return executeUnit(this,source,victim,options);},
   random(minimum,maximum){this.randomCalls++;return this.draws.length?this.draws.shift():maximum;},
   rank(value,slot){const rank=data.abilities[data.heroes[value.key].abilities[slot]].levels[value.skills[slot]-1];return kit.modifyRank?.(this,value,slot,rank)??rank;},
   canCast(value,slot,victim){return value.hp>0&&value.skills[slot]>0&&kit.target(slot)!=="passive"&&value.stunUntil<=this.frame&&value.cooldowns[slot]<=this.frame&&value.mana>=this.rank(value,slot).mana*100&&kit.canCast(this,value,slot,victim);},
   damage(source,victim,raw,type,options){if(!victim||victim.hp<=0||victim.invulnerable)return 0;const amount=type==="magic"&&victim.kind==="hero"?Math.floor(raw*75/100):raw;victim.hp=Math.max(0,victim.hp-amount);this.emit("damage",{source:source.id,target:victim.id,amount,type,options});if(!victim.hp)kit.onUnitDeath(this,source,victim,{});return amount;},
   advance(count=1){for(let i=0;i<count;i++){this.frame++;kit.onTick(this,this.players[0]);}},
   snapshot(){return JSON.stringify({frame:this.frame,seed:this.seed,players:this.players.map(value=>value.id),units:[...this.units.values()],events:this.events,effects:this.effects,reveals:this.reveals,draws:this.draws,randomCalls:this.randomCalls});},
  });
  if(snapshot){const saved=JSON.parse(snapshot);Object.assign(match,{...saved,units:new Map(saved.units.map(value=>[value.id,value]))});match.players=saved.players.map(id=>match.units.get(id));}
  return {match,hero:match.players[0],target:match.players[1]};
 }
 function cast(match,hero,slot,target){kit.onSpellEffect(match,hero,{ability:data.heroes.axe.abilities[slot],slot,target:target?.id??0,kind:"hero"});kit.onCast(match,hero,{arg:slot,target:target?.id??0},match.rank(hero,slot));}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[rank,0,0,0];target.x=325*256;target.sleepUntil=200;target.windup={type:"attack",target:hero.id,at:200};target.order={type:"attack",target:hero.id};
  const late=unit(3,1,"creep",400),outside=unit(4,1,"creep",325),immune=unit(5,1,"creep",10),mechanical=unit(6,1,"creep",20);outside.x++;immune.magicImmune=true;immune.invisible=true;immune.hidden=true;mechanical.definition.unitTypes=["mechanical"];
  for(const value of [late,outside,immune,mechanical])match.units.set(value.id,value);
  cast(match,hero,0);assert.equal(target.sleepUntil,0);assert.equal(target.stunUntil,0);assert.equal(target.windup.at,200);assert.equal(target.skillState.taunts.length,1);assert.equal(immune.order.target,hero.id);assert.equal(mechanical.order.target,hero.id);assert.equal(outside.skillState.taunts,undefined);
  late.x=0;target.x=1000*256;const replay=fixture(match.snapshot()).match;match.advance(4);replay.advance(4);assert.equal(match.snapshot(),replay.snapshot());assert.equal(target.windup.at,200);assert.equal(late.skillState.taunts,undefined);
  const duration=[40,48,56,64][rank-1];match.advance(duration-5);assert(hero.skillState.armorBonuses.some(value=>value.until>match.frame));match.advance();assert.equal(hero.skillState.armorBonuses.length,0);assert.equal(target.skillState.taunts.length,0);assert.deepEqual(target.order,{type:"attack",target:hero.id});
 }
 report.cases.push("four-rank-source325-fixed-group-wakeup-pursuit-no-stun200ms-and-exact-armor-expiry-replay");
 {
  const {match,hero,target}=fixture();hero.skills=[1,0,0,0];cast(match,hero,0);match.advance(4);cast(match,hero,0);match.advance(36);assert.equal(hero.skillState.armorBonuses.length,0);assert.equal(target.skillState.taunts.length,1);hero.hp=0;match.advance(4);assert.equal(target.skillState.taunts.length,0);
  report.cases.push("overlapping-call-old-timer-removes-shared40armor-and-next200ms-caster-death-cleanup");
 }
 {
  const {match,hero,target}=fixture();for(const buff of ["B008","Bcyc","Bcy2","A04R"]){target.buffs=[buff];cast(match,hero,0);assert(!target.skillState.taunts?.length);}target.buffs=[];cast(match,hero,0);target.sleepUntil=200;assert.equal(kit.tauntOrderOverride(match,hero,target,{type:"stop"},target.skillState.taunts[0]),false);target.sleepUntil=0;target.buffs=["B008"];assert.equal(kit.tauntOrderOverride(match,hero,target,{type:"move"},target.skillState.taunts[0]),false);
  report.cases.push("original-call-shackle-cyclone-marker-enumeration-and-immediate-order-exemptions");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,1,0,0];kit.onLearn(match,hero,1);hero.skills[1]=rank;cast(match,hero,1,target);assert.equal(target.skillState.slows[0].moveBasisPoints,1200);match.advance(2);assert.equal(hero.skillState.speedBonuses[0].moveBasisPoints,1200);const hp=target.hp;const replay=fixture(match.snapshot()).match;match.advance(198);replay.advance(198);assert.equal(match.snapshot(),replay.snapshot());assert.equal(hp-target.hp,[16,24,32,40][rank-1]*75*10);assert.equal(hero.skillState.axe.hungers.length,0);assert.equal(target.skillState.slows.length,0);
 }
 report.cases.push("four-rank-ten1second-fire-ticks12percent-slow100ms-speed-and-state-replay");
 {
  const {match,hero,target}=fixture();hero.skills=[0,1,0,0];cast(match,hero,1,target);target.skillState.buffs=[];const hp=target.hp;match.advance(20);assert.equal(hp-target.hp,1200);assert.equal(hero.skillState.axe.hungers.length,0);
  cast(match,hero,1,target);target.magicImmune=true;const hp2=target.hp;match.advance(20);assert.equal(target.hp,hp2);assert.equal(hero.skillState.axe.hungers.length,0);
  report.cases.push("hunger-purge-final-damage-attempt-and-new-rki-immunity-cleanup");
 }
 for(const credit of ["victim","killer","deny","dummy","pet","null","unrelated"]){
  const {match,hero,target}=fixture();hero.skills=[0,1,0,0];cast(match,hero,1,target);const other=unit(3,credit==="deny"?1:0,"creep",20);let victim=other,killer=hero;if(credit==="victim")victim=target;else if(["killer","deny"].includes(credit))killer=target;else if(["dummy","pet"].includes(credit)){killer=unit(4,1,"summoned",0);killer.ownerActor=1;if(credit==="dummy")killer.abilities=["A04R"];}else if(credit==="null")killer=null;
  kit.onUnitDeath(match,killer,victim,{noRewards:credit==="null"});assert.equal(hero.skillState.axe.hungers.length,["pet","null","unrelated"].includes(credit)?1:0,credit);
 }
 report.cases.push("hunger-global-death-last-hit-deny-dummy-owner-credit-pet-and-null-killunit-distinction");
 {
  const {match,hero,target}=fixture();hero.skills=[1,1,0,0];cast(match,hero,1,target);match.advance(20);cast(match,hero,1,target);assert.equal(hero.skillState.axe.hungers.length,1);assert(target.skillState.buffs.includes("B0DO"));cast(match,hero,0);assert.equal(hero.skillState.axe.hungers[0].evalCount,1);
  kit.onLearn(match,hero,1);for(let id=3;id<=9;id++){const value=unit(id,1,"creep",200);value.skillState.buffs=["B0DO"];match.units.set(id,value);}match.advance(2);assert.equal(hero.skillState.speedBonuses.find(value=>value.ability==="A0S1").moveBasisPoints,7200);
  report.cases.push("hunger-source-eval-count-refresh-shared-buff-and-all-source-six-stack-speed-cap");
 }
 {
  for(const createdCount of [0,1]){
   const {match,hero,target}=fixture();hero.skills=[0,1,0,0];const original=data.abilities.A0S1.evaluationProfile.createdSpellEffectCount;data.abilities.A0S1.evaluationProfile.createdSpellEffectCount=createdCount;cast(match,hero,1,target);cast(match,hero,1,target);assert.equal(hero.skillState.axe.hungers.length,createdCount===0?2:1);data.abilities.A0S1.evaluationProfile.createdSpellEffectCount=original;
  }
  const {match,hero,target}=fixture();hero.skills=[0,1,0,0];cast(match,hero,1,target);kit.onSpellEffect(match,hero,{ability:"fixture-item",slot:1,target:target.id,kind:"item"});assert.equal(hero.skillState.axe.hungers[0].evalCount,1);assert.equal(hero.skillState.axe.hungers.length,1);cast(match,hero,1,target);assert.equal(hero.skillState.axe.hungers.length,1);
  report.cases.push("fast-refresh-creation-event-counter-profiles-stay-configurable-and-not-native-claimed");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,rank,0];kit.onLearn(match,hero,2);const hp=target.hp;hero.windup={type:"cast",at:999};hero.order={type:"move",x:1000,y:0};hero.stunUntil=200;
  match.draws=[5570,11139];kit.onAttackStart(match,target,hero);assert.equal(target.hp,hp);assert.equal(hero.skillState.axe.helixFailures,1);kit.onAttackStart(match,target,hero);assert.equal(hp-target.hp,[100,135,170,205][rank-1]*100);assert.equal(hero.skillState.axe.helixFailures,0);assert.equal(hero.animationOverride.sequence,"spin");assert.equal(hero.windup.at,999);assert.equal(hero.order.type,"move");const randomCalls=match.randomCalls;kit.onAttackStart(match,target,hero);assert.equal(match.randomCalls,randomCalls);match.advance([9,8,7,6][rank-1]);assert.equal(hero.skillState.axe.helixUntil,match.frame);match.draws=[0];kit.onAttackStart(match,target,hero);const reset=112;match.advance(reset-match.frame);assert.equal(hero.animationOverride.sequence,"stand");
 }
 report.cases.push("four-rank-attack-start-strict-prd-failure-reset-cooldown-no-roll-and-independent-spin-reset");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];kit.onLearn(match,hero,2);for(const invalid of ["structure","mechanical","marker","ally"]){const bad=unit(5,invalid==="ally"?0:1,invalid==="structure"?"structure":"creep");if(invalid==="mechanical")bad.definition.unitTypes=["mechanical"];if(invalid==="marker")bad.abilities=["A04R"];kit.onAttackStart(match,bad,hero);}assert.equal(match.randomCalls,0);hero.skillState.buffs=[];kit.onAttackStart(match,target,hero);assert.equal(match.randomCalls,0);kit.onLearn(match,hero,2);
  const siege=unit(3,1,"creep",300),outside=unit(4,1,"creep",300);siege.abilities=["A04R"];siege.definition.id="umtw";siege.definition.unitTypes=["mechanical"];outside.x++;match.units.set(siege.id,siege);match.units.set(outside.id,outside);match.draws=[0];kit.onAttackStart(match,target,hero);assert.equal(siege.maxHp-siege.hp,10000);assert.equal(outside.hp,outside.maxHp);
  report.cases.push("b03p-gate-original-attacker-filters-and-physical300-siege-marker-exception");
 }
 for(let rank=1;rank<=3;rank++)for(const scepter of [false,true])for(const offset of [-1,0,1]){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,rank];if(scepter)hero.inventory=[{id:"I0AY"}];const parameters=match.rank(hero,3),before=JSON.stringify(data.abilities.A0E2.levels[rank-1]);target.hp=parameters.threshold*100+offset;hero.cooldowns[3]=1000;cast(match,hero,3,target);
  assert.equal(JSON.stringify(data.abilities.A0E2.levels[rank-1]),before);if(offset<=0){assert.equal(target.hp,0);assert.equal(hero.cooldowns[3],match.frame);assert.equal(hero.skillState.speedBonuses[0].moveBasisPoints,4000);assert(match.events.some(value=>value.kind==="skillSound"&&value.key==="axeCulling"));}else{assert.equal(target.hp,parameters.threshold*100+offset-parameters.damage*75);assert.equal(hero.cooldowns[3],1000);assert.equal(hero.skillState.speedBonuses,undefined);}
 }
 report.cases.push("three-rank-normal-scepter-pre-damage-threshold-inclusive-centi-boundaries-hero-reset-and-immutable-data");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];target.kind="creep";target.hp=25000;hero.cooldowns[3]=1000;const friend=unit(3,0,"hero",925),outside=unit(4,0,"hero",925),creep=unit(5,0,"creep",20);outside.x++;for(const value of [friend,outside,creep])match.units.set(value.id,value);cast(match,hero,3,target);assert.equal(hero.cooldowns[3],1000);assert.equal(friend.skillState.speedBonuses[0].attackBasisPoints,4000);assert.equal(outside.skillState.speedBonuses,undefined);assert.equal(creep.skillState.speedBonuses,undefined);const replay=fixture(match.snapshot()).match;match.advance(120);replay.advance(120);assert.equal(match.snapshot(),replay.snapshot());assert.equal(friend.skillState.speedBonuses.length,0);
  report.cases.push("creep-execute-no-reset-still-buffs925-live-friendly-heroes-and-six-second-expiry-replay");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];target.kind="creep";target.hp=25000;cast(match,hero,3,target);match.advance(20);const second=unit(3,1,"creep",100);second.hp=25000;match.units.set(second.id,second);cast(match,hero,3,second);assert.equal(kit.visuals(match,hero).filter(value=>value.model===data.abilities.A0E2.allyBuff.auxiliaryEffect.model&&value.sequence==="stand").length,1);match.advance(100);assert.equal(hero.skillState.speedBonuses.length,0);assert(!kit.visuals(match,hero).some(value=>value.model===data.abilities.A0E2.allyBuff.auxiliaryEffect.model&&value.sequence==="stand"));
  report.cases.push("reapplied-native-culling-container-shares-one-art-instance-and-old-timer-removes-it");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,1,0,1];target.buffs=["B0BI"];assert(kit.canCast(match,hero,3,target));cast(match,hero,1,target);cast(match,hero,3,target);assert.equal(target.hp,target.maxHp);assert.equal(hero.skillState.axe.hungers.length,0);target.buffs=["B014"];assert.equal(kit.canCast(match,hero,1,target),false);assert.equal(kit.canCast(match,hero,3,target),true);target.hp=25000;cast(match,hero,3,target);assert.equal(target.hp,0);
  const before=match.snapshot();kit.visuals(match,hero);assert.equal(match.snapshot(),before);
  report.cases.push("separate-nni-effect-gate-rki-admission-and-pure-original-persistent-visuals");
 }
 report.passed=true;
}finally{await writeFile(new URL("hooks.json",base),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
