import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {skeletonKingKit as kit}from "../shared/hero-kits/skeleton-king.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";

const base=new URL("../../../.local/dota/validation/skeleton-king/",import.meta.url);
await mkdir(base,{recursive:true});
const prepared=JSON.parse(await readFile(new URL("data.json",base)));
const data={...prepared,heroes:{skeletonKing:prepared.heroSpec},attackRules:{rangedWeaponTypes:["missile"]}};
const report={passed:false,scope:"Isolated hero-kit callback contract; source scenarios are listed before implementation; not a native or full-match observation",cases:[]};
function unit(id,team,kind="hero",ranged=false){
 return {id,key:id===1?"skeletonKing":"fixture",team,kind,...worldPoint(id===1?0:100,0),hp:50000,maxHp:100000,mana:50000,maxMana:50000,level:16,skills:id===1?[1,1,1,1]:[0,0,0,0],cooldowns:[0,0,0,0],skillState:{},stunUntil:0,slowUntil:0,respawn:0,deaths:0,definition:{id:id===1?"NC00":"fixture",weaponType:ranged?"missile":"normal",targetTypes:["ground"],movementType:"foot"}};
}
function fixture(snapshot){
 const hero=unit(1,0),target=unit(2,1),match={data,frame:100,seed:1,players:[hero,target],units:new Map([[1,hero],[2,target]]),events:[],effects:[]};
 Object.assign(match,{
  blueprint(value){return value.definition;},
  visibleTo(team,value){return !value.hidden;},
  rank(value,slot){return data.abilities[data.heroes[value.key].abilities[slot]].levels[value.skills[slot]-1];},
  canCast(value,slot,aim){return value.hp>0&&value.skills[slot]>0&&value.stunUntil<=this.frame&&value.cooldowns[slot]<=this.frame&&value.mana>=this.rank(value,slot).mana*100&&kit.canCast(this,value,slot,aim);},
  emit(kind,fields){this.events.push({kind,...fields,frame:this.frame});},
  clearOrder(value){value.windup=null;value.order=null;},
  random(min,max){this.seed=(Math.imul(this.seed,1664525)+1013904223)>>>0;return min+this.seed%(max-min+1);},
  damage(source,victim,raw,type){
   if(victim.hp<=0)return 0;
   const amount=type==="magic"&&victim.kind==="hero"?Math.floor(raw*75/100):raw;
   victim.hp=Math.max(0,victim.hp-amount);kit.onDamage(this,source,victim,amount,type);
   if(victim.hp===0&&!kit.onDeath(this,source,victim))victim.deaths++;
   return amount;
  },
  advance(count=1){for(let i=0;i<count;i++){this.frame++;for(const player of this.players)if(player.key==="skeletonKing")kit.onTick(this,player);}},
  snapshot(){return JSON.stringify({frame:this.frame,seed:this.seed,players:this.players.map(value=>value.id),units:[...this.units.values()],events:this.events,effects:this.effects});},
 });
 if(snapshot){const saved=JSON.parse(snapshot);Object.assign(match,{frame:saved.frame,seed:saved.seed,units:new Map(saved.units.map(value=>[value.id,value])),events:saved.events,effects:saved.effects});match.players=saved.players.map(id=>match.units.get(id));}
 return {match,hero:match.players[0],target:match.players[1]};
}
try{
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[rank,0,0,0];target.hp=100000;
  const parameters=match.rank(hero,0),before=target.hp;
  kit.onCast(match,hero,{arg:0,target:target.id},parameters);
  const hit=match.effects.pop();assert.equal(hit.speed,1000);assert(hit.homing);assert.equal(hit.amount,rank*5000);
  kit.onImpact(match,hero,target,hit,parameters);assert.equal(before-target.hp,rank*3750);assert.equal(target.stunUntil,140);
  const replay=fixture(match.snapshot()).match,hp=target.hp;
  match.advance(59);replay.advance(59);assert.equal(hp,target.hp);assert.equal(match.snapshot(),replay.snapshot());
  match.advance();replay.advance();assert.equal(hp-target.hp,parameters.damagePerSecond*75);assert.equal(match.snapshot(),replay.snapshot());
  match.advance(20);replay.advance(20);assert.equal(hp-target.hp,parameters.damagePerSecond*150);assert.equal(match.snapshot(),replay.snapshot());assert.equal(target.skillState.slows.length,0);
 }
 report.cases.push("four-rank-projectile-stun-fire-pulses-and-state-replay");
 {
  const {match,hero,target}=fixture();hero.skills=[1,0,0,0];kit.onCast(match,hero,{arg:0,target:target.id},match.rank(hero,0));
  const hit=match.effects.pop();hero.skills[0]=4;kit.onImpact(match,hero,target,hit,data.abilities.AHtb.levels[0]);
  assert.equal(hero.skillState.skeletonKing.blasts[0].rank,4);
  const hp=target.hp;match.advance(60);assert.equal(hp-target.hp,3750);
  report.cases.push("impact-time-rank-read-from-original-k44");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[1,0,0,0];
  const hit={source:hero.id,target:target.id,skill:0,rank:1,amount:5000};
  kit.onImpact(match,hero,target,hit,match.rank(hero,0));match.advance(40);kit.onImpact(match,hero,target,hit,match.rank(hero,0));
  assert.equal(hero.skillState.skeletonKing.blasts.length,2);match.advance(40);
  assert(!target.skillState.slows.some(value=>value.buff==="B0DN"));assert.equal(hero.skillState.skeletonKing.blasts.length,1);
  const hp=target.hp;match.advance(40);assert.equal(hp-target.hp,2250);assert.equal(hero.skillState.skeletonKing.blasts.length,0);
  report.cases.push("overlapping-k34-timers-and-shared-slow-removal");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,rank,0,0];
  const ally=unit(3,0,"creep",true);Object.assign(ally,worldPoint(925,0));match.units.set(ally.id,ally);
  const outside=unit(4,0,"creep",true);Object.assign(outside,worldPoint(926,0));match.units.set(outside.id,outside);
  hero.skills[1]=1;kit.onLearn(match,hero,1);hero.skills[1]=rank;match.advance(3);assert.equal(hero.skillState.skeletonKing.aura.members.length,0);match.advance();
  assert(hero.skillState.skeletonKing.aura.members.some(member=>member.id===ally.id));assert(!hero.skillState.skeletonKing.aura.members.some(member=>member.id===outside.id));
  const hp=hero.hp,damage=1000;kit.onAllyAttackHit(match,hero,hero,target,{miss:false},damage);
  assert.equal(hero.hp-hp,Math.floor(damage*data.abilities.AUav.levels[rank-1].lifestealBasisPoints/10000));
  Object.assign(ally,worldPoint(926,0));const replay=fixture(match.snapshot()).match;
  match.advance(4);replay.advance(4);assert.equal(match.snapshot(),replay.snapshot());
  const member=hero.skillState.skeletonKing.aura.members.find(value=>value.id===ally.id);assert(member&&!member.active);
  match.advance(60);replay.advance(60);assert.equal(match.snapshot(),replay.snapshot());assert(!hero.skillState.skeletonKing.aura.members.some(value=>value.id===ally.id));
 }
 report.cases.push("four-rank-lifesteal-original-refresh-radius-and-linger");
 {
  const {match,hero,target}=fixture();hero.skills=[0,4,0,0];
  const ally=unit(3,0,"creep",true);ally.illusion=true;match.units.set(ally.id,ally);
  hero.skills[1]=1;kit.onLearn(match,hero,1);hero.skills[1]=4;match.advance(4);
  kit.onAttackStart(match,ally,target);kit.onAttackStart(match,ally,target);assert.equal(hero.skillState.skeletonKing.aura.watches.length,1);
  const hp=ally.hp;match.damage(ally,target,0,"magic");assert.equal(ally.hp,hp);assert.equal(hero.skillState.skeletonKing.aura.watches.length,1);
  match.damage(ally,target,1000,"magic");assert.equal(ally.hp-hp,225);assert.equal(hero.skillState.skeletonKing.aura.watches.length,0);
  match.advance(4);kit.onAttackStart(match,ally,target);assert.equal(hero.skillState.skeletonKing.aura.watches.length,0);
  match.advance();kit.onAttackStart(match,ally,target);assert.equal(hero.skillState.skeletonKing.aura.watches.length,1);
  const replay=fixture(match.snapshot()).match;match.advance(50);replay.advance(50);assert.equal(match.snapshot(),replay.snapshot());
  const after=ally.hp;match.damage(ally,target,1000,"magic");assert.equal(ally.hp,after);
  report.cases.push("special-ranged-first-positive-damage-250ms-guard-and-2500ms-timeout");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,rank,0];const replay=fixture(match.snapshot()),amounts=[];
  for(let i=0;i<100;i++){
   const hit={amount:10000},other={amount:10000};kit.onAttackRoll(match,hero,target,hit);kit.onAttackRoll(replay.match,replay.hero,replay.target,other);assert.deepEqual(hit,other);amounts.push(hit.amount);
  }
  assert(amounts.includes(10000)&&amounts.includes(data.abilities.AOcr.levels[rank-1].multiplierBasisPoints));assert.equal(match.snapshot(),replay.match.snapshot());
 }
 report.cases.push("four-rank-critical-fields-and-deterministic-random-state");
 for(const rank of [1,2,3]){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,rank];hero.mana=16000;
  const position=[hero.x,hero.y],at=match.frame;match.damage(target,hero,hero.hp*2,"pure");
  assert.equal(hero.hp,0);assert.equal(hero.mana,0);assert.equal(hero.deaths,0);assert.equal(hero.cooldowns[3],at+data.abilities.A01Y.levels[rank-1].cooldownMs/50);
  assert(target.skillState.slows.some(value=>value.moveBasisPoints===7500&&value.attackBasisPoints===7500&&value.buff==="B0EP"));
  const replay=fixture(match.snapshot()).match;match.advance(59);replay.advance(59);assert.equal(hero.hp,0);assert.equal(match.snapshot(),replay.snapshot());
  match.advance();replay.advance();assert.equal(hero.hp,hero.maxHp);assert.equal(hero.mana,hero.maxMana);assert.deepEqual([hero.x,hero.y],position);assert.equal(match.snapshot(),replay.snapshot());
 }
 report.cases.push("three-rank-reincarnation-exact-timing-resources-position-and-replay");
 for(const mana of [13999,14000,14001,15999,16000,16001]){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];hero.mana=mana;match.damage(target,hero,hero.hp*2,"pure");
  assert.equal(Boolean(hero.skillState.skeletonKing?.reincarnation),mana>=16000);assert.equal(Boolean(target.skillState.slows?.length),mana>=14000);
 }
 report.cases.push("independent-native160-and-script140-mana-boundaries");
 {
  const {match,hero,target}=fixture();
  for(const slot of [1,2,3])assert.equal(match.canCast(hero,slot,target),false);
  assert.equal(kit.aiOrder(match,hero,target)?.type,"cast");target.hidden=true;assert.equal(kit.aiOrder(match,hero,target),null);
  target.hidden=false;target.magicImmune=true;assert.equal(kit.aiOrder(match,hero,target),null);
  report.cases.push("passives-target-admission-and-common-ai-eligibility");
 }
 {
  const {match,hero,target}=fixture();
  target.definition.unitTypes=["mechanical"];assert.equal(match.canCast(hero,0,target),false);
  const mechanical=unit(3,0,"creep",true),ancient=unit(4,0,"creep",true),allowed=unit(5,0,"creep",true),marker=unit(6,0,"creep",true);
  mechanical.definition.unitTypes=["mechanical"];ancient.definition.unitTypes=allowed.definition.unitTypes=["ancient"];allowed.definition.id=data.abilities.AUav.rangedSupplement.allowedAncientTypes[0];marker.definition.nativeAbilityIds=["A04R"];
  for(const value of [mechanical,ancient,allowed,marker])match.units.set(value.id,value);
  kit.onLearn(match,hero,1);match.advance(4);
  const members=hero.skillState.skeletonKing.aura.members.map(member=>member.id);
  assert(members.includes(mechanical.id));assert(!members.includes(ancient.id));assert(!members.includes(marker.id));assert(members.includes(allowed.id));
  const hp=mechanical.hp;kit.onAllyAttackHit(match,hero,mechanical,target,{miss:false},1000);assert.equal(mechanical.hp,hp);
  target.definition.unitTypes=[];kit.onAllyAttackHit(match,hero,mechanical,target,{miss:false},1000);assert.equal(mechanical.hp-hp,150);
  const melee=unit(7,0,"creep",false);melee.definition.unitTypes=["mechanical"];match.units.set(melee.id,melee);
  const meleeHp=melee.hp;kit.onAllyAttackHit(match,hero,melee,target,{miss:false},1000);assert.equal(melee.hp,meleeHp);
  report.cases.push("original-organic-marker-and-ancient-classification-filters");
 }
 {
  const {match,hero}=fixture();hero.skills=[0,1,0,0];
  const inside=unit(3,0,"creep",true),edge=unit(4,0,"creep",true),outside=unit(5,0,"creep",true);
  inside.x=925*256-1;edge.x=925*256;outside.x=925*256+1;
  for(const value of [inside,edge,outside])match.units.set(value.id,value);
  kit.onLearn(match,hero,1);match.advance(4);
  const members=hero.skillState.skeletonKing.aura.members.map(member=>member.id);
  assert(members.includes(inside.id));assert(members.includes(edge.id));assert(!members.includes(outside.id));
  report.cases.push("ranged-acquisition-exact-fixed-point-neighbors");
 }
 for(const delta of [-1,0,1]){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];hero.cooldowns[3]=match.frame+delta;match.damage(target,hero,hero.hp*2,"pure");
  assert.equal(Boolean(hero.skillState.skeletonKing?.reincarnation),delta<=0);
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];hero.illusion=true;match.damage(target,hero,hero.hp*2,"pure");assert.equal(hero.deaths,1);assert(!hero.skillState.skeletonKing?.reincarnation);assert(!target.skillState.slows?.length);
  report.cases.push("reincarnation-cooldown-adjacent-frames-and-illusion-exclusion");
 }
 {
  const {match,hero}=fixture();hero.skills=[0,0,0,0];
  const before=match.snapshot();assert.deepEqual(kit.visuals(match,hero),[]);assert.equal(match.snapshot(),before);
  hero.skills[1]=1;const learned=match.snapshot(),owner=kit.visuals(match,hero);
  assert.equal(owner.length,1);assert.equal(owner[0].target,hero.id);assert.equal(owner[0].model,data.abilities.AUav.ownerEffect.model);assert.equal(owner[0].attachment,"origin");assert.equal(owner[0].loop,true);assert.equal(match.snapshot(),learned);
  const normal=unit(3,0,"creep",true),special=unit(4,0,"creep",true);special.illusion=true;match.units.set(normal.id,normal);match.units.set(special.id,special);
  kit.onLearn(match,hero,1);match.advance(4);
  const initial=kit.visuals(match,hero),keys=initial.map(value=>value.key);
  assert.equal(initial.length,3);assert.equal(new Set(keys).size,3);
  assert.equal(initial.find(value=>value.target===normal.id).buff,"B0H4");assert.equal(initial.find(value=>value.target===special.id).buff,"B0GY");
  assert(initial.filter(value=>value.target!==hero.id).every(value=>value.model===data.abilities.AUav.buff.model&&value.attachment==="origin"));
  match.advance(40);assert.deepEqual(kit.visuals(match,hero).map(value=>value.key),keys);
  assert(!match.events.some(event=>event.kind==="skillEffect"&&event.phase==="aura"));
  const checkpoint=match.snapshot(),restored=fixture(checkpoint);assert.deepEqual(kit.visuals(restored.match,restored.hero),kit.visuals(match,hero));assert.equal(match.snapshot(),checkpoint);
  normal.hp=0;match.advance();assert(!hero.skillState.skeletonKing.aura.members.some(member=>member.id===normal.id));assert(!kit.visuals(match,hero).some(value=>value.target===normal.id));
  match.units.delete(special.id);match.advance();assert(!hero.skillState.skeletonKing.aura.members.some(member=>member.id===special.id));assert.equal(kit.visuals(match,hero).length,1);
  report.cases.push("persistent-original-aura-keys-refresh-replay-and-read-only-visual-query","dead-and-removed-recipient-attachment-cleanup");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,1,0,0];
  const normal=unit(3,0,"creep",true),special=unit(4,0,"creep",true);special.illusion=true;match.units.set(normal.id,normal);match.units.set(special.id,special);
  kit.onLearn(match,hero,1);match.advance(4);kit.onAttackStart(match,special,target);
  const expires=hero.skillState.skeletonKing.aura.members.find(member=>member.id===normal.id).expires;
  hero.hp=0;match.advance();assert.equal(kit.visuals(match,hero).length,1);assert.equal(kit.visuals(match,hero)[0].target,normal.id);assert.equal(hero.skillState.skeletonKing.aura.watches.length,1);
  const hp=special.hp;match.damage(special,target,1000,"magic");assert.equal(special.hp-hp,112);assert.equal(hero.skillState.skeletonKing.aura.watches.length,0);
  match.advance(expires-match.frame-1);assert.equal(kit.visuals(match,hero).length,1);match.advance();assert.deepEqual(kit.visuals(match,hero),[]);
  report.cases.push("owner-death-original-ranged-linger-independent-watch-and-visual-expiry");
 }
 report.passed=true;
}finally{
 await writeFile(new URL("hooks.json",base),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
