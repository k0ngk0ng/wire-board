import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {worldPoint}from "../shared/simulation-units.mjs";

const base=new URL("../../../.local/dota/validation/lich/",import.meta.url);
await mkdir(base,{recursive:true});
const report={passed:false,scope:"Isolated Lich callback contract with source-derived native/script distinctions; not native Warcraft observation",cases:[]};
await writeFile(new URL("hooks.json",base),JSON.stringify(report));
try{
 const {lichKit:kit}=await import("../shared/hero-kits/lich.mjs");
 const prepared=JSON.parse(await readFile(new URL("data.json",base)));
 const data={...prepared,heroes:{lich:prepared.heroSpec},experience:JSON.parse(await readFile(new URL("../../assets/combat.json",base))).experience};
 function unit(id,team,kind="hero",x=100){return {id,key:id===1?"lich":"fixture",team,kind,...worldPoint(x,0),hp:20000000,maxHp:20000000,mana:100000,maxMana:100000,xp:0,gold:1000,kills:0,lastHits:0,denies:0,skills:id===1?[1,1,1,1]:[0,0,0,0],cooldowns:[0,0,0,0],skillState:{},inventory:[],stunUntil:0,definition:{id:id===1?"Ulic":"fixture",unitTypes:[],targetTypes:["ground"],weaponType:"missile",experience:62,level:3}};}
 function fixture(snapshot){
  const hero=unit(1,0,"hero",0),target=unit(2,1),match={data,frame:100,seed:1,players:[hero,target],units:new Map([[1,hero],[2,target]]),events:[],effects:[]};
  Object.assign(match,{
   blueprint(value){return value.definition;},visibleTo(team,value){return !value.hidden;},emit(kind,fields){this.events.push({kind,...fields,frame:this.frame});},
   rank(value,slot){const rank=data.abilities[data.heroes[value.key].abilities[slot]].levels[value.skills[slot]-1];return kit.modifyRank?.(this,value,slot,rank)??rank;},
   canCast(value,slot,aim){return value.hp>0&&value.skills[slot]>0&&value.stunUntil<=this.frame&&value.cooldowns[slot]<=this.frame&&value.mana>=this.rank(value,slot).mana*100&&kit.canCast(this,value,slot,aim);},
   clearOrder(value){value.windup=null;value.order=null;},giveExperience(value,amount){value.xp+=amount;},
   killNoReward(source,victim,reason){if(victim.hp<=0)return false;victim.hp=0;this.clearOrder(victim);this.emit("death",{source:source.id,target:victim.id,noRewards:true,reason});return true;},
   damage(source,victim,raw,type){if(victim.hp<=0)return 0;const amount=type==="magic"&&victim.kind==="hero"?Math.floor(raw*75/100):raw;victim.hp=Math.max(0,victim.hp-amount);this.emit("damage",{source:source.id,target:victim.id,amount,type});return amount;},
   random(min,max){this.seed=(Math.imul(this.seed,1664525)+1013904223)>>>0;return min+this.seed%(max-min+1);},
   advance(count=1){for(let i=0;i<count;i++){this.frame++;for(const hero of this.players)if(hero.key==="lich")kit.onTick(this,hero);}},
   snapshot(){return JSON.stringify({frame:this.frame,seed:this.seed,players:this.players.map(value=>value.id),units:[...this.units.values()],events:this.events,effects:this.effects});},
  });
  if(snapshot){const saved=JSON.parse(snapshot);Object.assign(match,{frame:saved.frame,seed:saved.seed,units:new Map(saved.units.map(value=>[value.id,value])),events:saved.events,effects:saved.effects});match.players=saved.players.map(id=>match.units.get(id));}
  return {match,hero:match.players[0],target:match.players[1]};
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[rank,0,0,0];
  const near=unit(3,1,"creep",300),outside=unit(4,1,"creep",300);outside.x++;
  const ally=unit(5,0,"creep",100),mechanical=unit(6,1,"creep",100);mechanical.definition.unitTypes=["mechanical"];
  for(const value of [near,outside,ally,mechanical])match.units.set(value.id,value);
  const hp=target.hp,nearHp=near.hp,outHp=outside.hp;
  kit.onCast(match,hero,{arg:0,target:target.id},match.rank(hero,0));const parameters=match.rank(hero,0);
  assert.equal(hp-target.hp,Math.floor((parameters.targetDamage+parameters.novaDamage)*75));assert.equal(nearHp-near.hp,parameters.novaDamage*100);assert.equal(outside.hp,outHp);assert.equal(mechanical.hp,mechanical.maxHp);assert.equal(ally.hp,ally.maxHp);
  assert(target.skillState.slows.some(value=>value.buff==="Bfro"&&value.moveBasisPoints===3000&&value.attackBasisPoints===2000&&value.until===180));
  assert.equal(match.effects.length,0);const replay=fixture(match.snapshot()).match;match.advance(80);replay.advance(80);assert.equal(match.snapshot(),replay.snapshot());assert.equal(target.skillState.slows.length,0);
 }
 report.cases.push("four-rank-primary-plus-nova-exact-fixed-boundary-original-cold-and-replay");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,rank,0,0];const ally=unit(3,0,"creep",100);match.units.set(ally.id,ally);
  kit.onCast(match,hero,{arg:1,target:ally.id},match.rank(hero,1));
  const armor=ally.skillState.armorBonuses[0];assert.equal(armor.armorHundredths,[300,500,700,900][rank-1]);assert.equal(armor.until,920);
  assert(kit.visuals(match,hero).some(value=>value.target===ally.id&&value.buff==="BUfa"));match.advance();assert(!kit.visuals(match,hero).some(value=>value.target===ally.id&&value.buff==="BUfa"));
  match.advance(9);kit.onCast(match,hero,{arg:1,target:ally.id},match.rank(hero,1));assert.equal(ally.skillState.armorBonuses[0].until,920);
  kit.onAttackStart(match,target,ally);assert(target.skillState.slows.some(value=>value.buff==="B0GV"&&value.moveBasisPoints===3000&&value.attackBasisPoints===2000&&value.until===150));
  const replay=fixture(match.snapshot()).match;match.advance(809);replay.advance(809);assert.equal(match.snapshot(),replay.snapshot());assert.equal(ally.skillState.armorBonuses.length,1);match.advance();replay.advance();assert.equal(match.snapshot(),replay.snapshot());assert.equal(ally.skillState.armorBonuses.length,0);
 }
 report.cases.push("four-rank-script-armor-strict-poll-recast-phase-and-native20ms-visual");
 for(const refreshDelta of [1,2]){
  const {match,hero,target}=fixture(),ally=unit(3,0,"creep",100);match.units.set(ally.id,ally);hero.skills=[0,1,0,0];kit.onCast(match,hero,{arg:1,target:ally.id},match.rank(hero,1));
  kit.onAttackStart(match,target,ally);match.advance(refreshDelta);kit.onAttackStart(match,target,ally);
  match.advance(140-match.frame);assert.equal(Boolean(target.skillState.slows.length),refreshDelta===2);
  if(refreshDelta===2){match.advance(2);assert.equal(target.skillState.slows.length,0);}
 }
 report.cases.push("retaliation-independent-timers100ms-stamp-and-strict-equality");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,rank,0];hero.mana=0;
  const victim=unit(3,0,"creep",100);victim.hp=10000;victim.maxHp=50000;match.units.set(victim.id,victim);
  const far=unit(4,1,"hero",1425);far.x++;match.units.set(far.id,far);match.players.push(far);
  kit.onCast(match,hero,{arg:2,target:victim.id},match.rank(hero,2));assert.equal(hero.mana,[2500,4000,5500,7000][rank-1]);assert.equal(victim.hp,0);
  assert.equal(hero.xp,62);assert.equal(target.xp,62);assert.equal(far.xp,0);assert.equal(hero.gold,1000);assert.equal(hero.denies,0);assert.equal(hero.lastHits,0);
  assert(match.events.some(value=>value.kind==="death"&&value.noRewards&&value.reason==="dark-ritual"));
 }
 report.cases.push("four-rank-current-hp-mana-conversion-two-sided-xp-and-no-normal-rewards");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];hero.mana=99900;
  const victim=unit(3,0,"summoned",100);victim.key="n004";victim.definition.id="n004";victim.definition.unitTypes=[];match.units.set(victim.id,victim);
  kit.onCast(match,hero,{arg:2,target:victim.id},match.rank(hero,2));assert.equal(hero.mana,hero.maxMana);assert.equal(hero.xp,300);assert.equal(target.xp,300);
  const timed=unit(4,0,"summoned",100);timed.key=timed.definition.id="n00H";timed.skillState.nativeTimedLife={buff:"BTLF",until:match.frame+10};match.units.set(timed.id,timed);
  kit.onCast(match,hero,{arg:2,target:timed.id},match.rank(hero,2));assert.equal(hero.xp,400);assert.equal(target.xp,400);
  for(const changes of [{kind:"hero"},{team:1},{definition:{id:"fixture",unitTypes:["mechanical"]}},{definition:{id:"fixture",unitTypes:["ancient"]}},{definition:{id:data.abilities.A053.excludedUnitTypes[0],unitTypes:[]}}]){
   const value=Object.assign(unit(5,0,"creep",100),changes);assert.equal(kit.canCast(match,hero,2,value),false);
  }
  report.cases.push("ritual-summoned-half-xp-native-overrides-mana-cap-and-target-exclusions");
 }
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,rank];const second=unit(3,1,"hero",200);match.units.set(second.id,second);
  kit.onCast(match,hero,{arg:3,target:target.id},match.rank(hero,3));assert.equal(target.stunUntil,101);assert.equal(match.effects.length,0);
  const original=kit.visuals(match,hero).find(value=>value.kind==="projectile");assert(original&&original.x===0&&original.height===30);
  const before=match.snapshot();kit.visuals(match,hero);assert.equal(match.snapshot(),before);
  match.advance();assert.equal(hero.skillState.lich.chains[0].x,6912);assert.equal(hero.skillState.lich.chains[0].carryMs,10);assert.equal(kit.visuals(match,hero).find(value=>value.kind==="projectile").key,original.key);
  const replay=fixture(match.snapshot()).match;match.advance(199);replay.advance(199);assert.equal(match.snapshot(),replay.snapshot());
  const impacts=match.events.filter(value=>value.kind==="impact"&&value.skill===3);assert.equal(impacts.length,11);assert.equal(impacts[0].elapsedMs,140);assert.equal(hero.skillState.lich.chains.length,0);assert(!kit.visuals(match,hero).some(value=>value.kind==="projectile"));
  const damage=match.events.filter(value=>value.kind==="damage").reduce((sum,value)=>sum+value.amount,0);assert.equal(damage,data.abilities.A05T.levels[rank-1].damage*75*11);
 }
 report.cases.push("three-rank20ms-flight-carry-arrival-pause-eleven-impacts-and-checkpoint");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];const second=unit(3,1,"hero",200);second.magicImmune=true;match.units.set(second.id,second);
  kit.onCast(match,hero,{arg:3,target:target.id},match.rank(hero,3));match.advance(200);
  const impacts=match.events.filter(value=>value.kind==="impact"&&value.skill===3);assert.equal(impacts.length,11);assert.equal(second.hp,second.maxHp);assert.equal(match.events.filter(value=>value.kind==="damage").length,6);
  report.cases.push("bounce-c81-admission-kept-separate-from-native-damage-admission");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];const second=unit(3,1,"hero",200);match.units.set(second.id,second);
  const source=JSON.stringify(data.abilities.A05T);hero.inventory=[{id:"I0AY"}];assert.equal(match.rank(hero,3).castRange,850);assert.equal(match.rank(hero,3).damage,370);assert.equal(JSON.stringify(data.abilities.A05T),source);
  kit.onCast(match,hero,{arg:3,target:target.id},match.rank(hero,3));hero.inventory=[];hero.hp=0;match.advance(200);
  assert(match.events.filter(value=>value.kind==="impact"&&value.skill===3).length>11);assert.equal(hero.skillState.lich.chains[0].limit,100000);
  report.cases.push("source-backed-scepter-effective-rank-immutable-data-and-flight-survival-after-drop-and-death");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[1,1,1,1];assert.equal(kit.aiOrder(match,hero,target)?.type,"cast");target.hidden=true;assert.equal(kit.aiOrder(match,hero,target),null);
  report.cases.push("ai-original-target-admission");
 }
 report.passed=true;
}finally{
 await writeFile(new URL("hooks.json",base),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
