import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {heroes,baseUnit}from "../shared/combat-rules.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/hero-kits/",base);
await mkdir(output,{recursive:true});
const data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const report={passed:false,cases:[],scope:"Actual original-map match commands, signed native modifiers, transient proxies and independent reward attribution",nativeRuntimeObserved:false};
function fixture(key="sven"){
 const match=new DotaMatch(grid,data,"duel");assert(match.pick(0,heroes.indexOf(key)));assert(match.pick(1,heroes.indexOf("sniper")));
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 const hero=match.hero(0),target=match.hero(1);Object.assign(hero,worldPoint(-960,832),{level:16,skills:[1,0,0,0],idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(-760,832),{level:16,idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);match.vision.update(match,true);return {match,hero,target};
}
function peer(match){const value=new DotaMatch(grid,data,"duel");value.restore(match.checkpoint());return value;}
try{
 {
  const {match,hero}=fixture(),original=match.stats(hero),dice=data.heroes.sven.attackDice,baseDamage=dice.base+original.STR;
  hero.skillState.attackBonuses=[{ability:"flat",stackGroup:"flat",damageHundredths:2250,until:20}];
  hero.strengthUntil=20;hero.strengthBonus=200;
  const commandDamage=original.min+original.max;
  for(const amount of [-3601,-3600,-3599,1199,1200,1201]){
   hero.skillState.attackPercentBonuses=[{ability:"percentage",stackGroup:"native-aura",damageBasisPoints:amount,until:20}];
   const stats=match.stats(hero);assert.equal(stats.min,Math.floor((baseDamage+dice.count)*(10000+amount)/10000)+commandDamage+22);assert.equal(stats.max,Math.floor((baseDamage+dice.count*dice.sides)*(10000+amount)/10000)+commandDamage+22);assert.equal(stats.damageRemainderHundredths,50);
  }
  hero.skillState.attackPercentBonuses=[{ability:"positive",stackGroup:"same",damageBasisPoints:1200,until:20},{ability:"positive",stackGroup:"same",damageBasisPoints:2000,until:20},{ability:"negative",stackGroup:"different",damageBasisPoints:-3600,until:20}];
  assert.equal(match.stats(hero).min,Math.floor((baseDamage+dice.count)*8400/10000)+commandDamage+22);
  const definition=data.creeps.sentinel.melee,creep=baseUnit(match.nextId++,"creep",0,definition.id,[-960,832],definition.hp);Object.assign(creep,{role:"melee",growthDamage:4,skillState:structuredClone(hero.skillState),order:{type:"hold"},nextAttack:100000,nextPath:100000,idleAggro:false});match.units.set(creep.id,creep);assert.equal(match.stats(creep).min,Math.floor((definition.attackMin+4)*8400/10000)+22);
  const clone=peer(match);for(let frame=1;frame<=20;frame++){match.advance();clone.advance();assert.equal(match.checksum(),clone.checksum());}assert.equal(match.stats(hero).min,original.min);
  report.cases.push("signed-native-percentage-boundaries-same-group-independent-negative-sven-and-flat-separation","creep-native-base-upgrade-percentage-and-exact-expiry-replay");
 }
 {
  const {match,hero,target}=fixture("axe"),before=[hero.kills,hero.gold,hero.xp,target.deaths],definition={...data.creeps.sentinel.melee,id:"e02A",nativeAbilityIds:["A04R","Aloc"]};
  const proxy={...baseUnit(match.nextId++,"proxy",0,"e02A",[-960,832],100),ownerActor:0,definition};assert.equal(match.blueprint(proxy),definition);
  const victim={...baseUnit(match.nextId++,"proxy",1,"e02A",[-760,832],100),definition};
  assert(match.killNoReward(null,victim,"native-transient-death"));assert.equal(victim.hp,0);assert.equal(match.events.at(-1).source,0);assert(match.events.at(-1).noRewards);assert.deepEqual([hero.kills,hero.gold,hero.xp,target.deaths],before);assert(!match.units.has(victim.id));
  target.hp=100;assert(match.damage(proxy,target,10000,"pure",{creditHero:hero.id})>0);assert.equal(target.deaths,before[3]+1);assert.equal(hero.kills,before[0]+1);assert(hero.gold>before[1]);
  const death=match.events.find(event=>event.kind==="death"&&event.target===target.id);assert.equal(death.source,proxy.id);assert.equal(death.creditHero,hero.id);
  report.cases.push("transient-model-free-proxy-blueprint-and-null-killunit-no-reward","actual-dummy-source-kept-separate-from-hero-reward-credit");
 }
 {
  const {match,hero,target}=fixture(),kit=heroKit(hero.key),original=kit.onCastStart,starts=[];
  try{
   kit.onCastStart=(current,source,order,rank)=>{starts.push({frame:current.frame,source:source.id,slot:order.arg,mana:source.mana,cooldown:source.cooldowns[0],rank:rank.rank});return false;};
   const mana=hero.mana;assert(match.apply({actor:0,type:"cast",arg:0,target:target.id,frame:1,sequence:1}));match.advance(20);assert.equal(starts.length,1);assert.equal(starts[0].mana,mana);assert.equal(starts[0].cooldown,0);assert.equal(hero.mana,mana);assert.equal(hero.cooldowns[0],0);assert(!match.events.some(event=>event.kind==="cast"));assert.equal(hero.windup,null);
   starts.length=0;kit.onCastStart=(current,source,order,rank)=>{starts.push(rank.rank);return true;};assert(match.apply({actor:0,type:"cast",arg:0,target:target.id,frame:21,sequence:2}));match.advance(20);assert.equal(starts.length,1);assert(match.events.some(event=>event.kind==="cast"));assert(hero.mana<mana);
  }finally{if(original===undefined)delete kit.onCastStart;else kit.onCastStart=original;}
  report.cases.push("real-spell-start-once-before-cost-cooldown-and-effect-cancellation");
 }
 {
  const {match,hero,target}=fixture(),before={gold:hero.gold,mana:hero.mana,cooldowns:[...hero.cooldowns]},point=worldPoint(-512,832);
  assert(match.nav.walkable(point.x/256,point.y/256));hero.windup={type:"cast",at:30};hero.route=[[target.x,target.y]];hero.order={type:"attack",target:target.id};assert(match.transport(hero,point.x,point.y));assert.equal(hero.x,point.x);assert.equal(hero.y,point.y);assert.equal(hero.windup,null);assert.equal(hero.order,null);assert.deepEqual(hero.route,[]);assert.deepEqual({gold:hero.gold,mana:hero.mana,cooldowns:hero.cooldowns},before);
  const blocked=worldPoint(-8192,-8192);assert(!match.nav.walkable(blocked.x/256,blocked.y/256));assert(match.transport(hero,blocked.x,blocked.y,{pathing:false}));assert.equal(hero.x,blocked.x);assert.equal(hero.y,blocked.y);assert.equal(match.transport(hero,0.5,0),false);
  hero.pathingDisabled=true;match.go(hero,-8000,-8000);assert.deepEqual(hero.route,[[ -8000*256,-8000*256 ]]);const other=peer(match);other.hero(0).pathingDisabled=false;assert.notEqual(match.checksum(),other.checksum());
  hero.animationOverride={sequence:"spin",begin:match.frame,until:match.frame+12};const animation=peer(match);animation.hero(0).animationOverride.until++;assert.notEqual(match.checksum(),animation.checksum());
  report.cases.push("fixed-coordinate-native-transport-clears-order-preserves-resources-and-explicit-bypass","pathing-and-animation-state-checksum-sensitivity");
 }
 {
  const {match,hero,target}=fixture(),point=worldPoint(6000,6000);Object.assign(target,point);target.invisible=true;match.vision.update(match,true);assert(!match.visibleTo(0,target));
  const reveal=match.reveal(hero,point,500,3000,{ability:"e02A",fly:true,trueSightRadius:0});assert.equal(reveal.until,match.frame+60);assert.equal(reveal.x,point.x);assert.equal(reveal.trueSightRadius,0);match.vision.update(match,true);assert.equal(match.vision.stateAt(0,target.x,target.y),2);assert(!match.visibleTo(0,target));
  hero.hp=0;hero.respawn=100000;const clone=peer(match);for(let frame=1;frame<=60;frame++){match.advance();clone.advance();assert.equal(match.checksum(),clone.checksum());}assert.equal(match.vision.stateAt(0,target.x,target.y),1);assert(!match.detectedTo(0,target));
  report.cases.push("fixed-flying-reveal-source-death-no-true-sight-and-explored-expiration-replay");
 }
 {
  const {match,hero,target}=fixture();target.hp=100000000000;target.skillState??={};target.skillState.attackPercentBonuses=[{source:hero.id,ability:"AOac",buff:"BOac",stackGroup:"BOac",damageBasisPoints:-3600,until:100},{source:hero.id,ability:"script",stackGroup:"script",damageBasisPoints:1000,until:100}];
  match.executeUnit(hero,target,{purge:true,nativeDamageProfile:{damage:1,attackType:"ATTACK_TYPE_MELEE",damageType:"DAMAGE_TYPE_NORMAL"}});assert.equal(target.skillState.attackPercentBonuses.length,1);assert.equal(target.skillState.attackPercentBonuses[0].ability,"script");report.cases.push("purge-removes-native-percentage-buff-and-preserves-independent-script-state");
 }
 report.passed=true;
}finally{await writeFile(new URL("extensions.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
