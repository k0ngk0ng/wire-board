import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {worldPoint,ticks}from "../shared/simulation-units.mjs";
import {updateSpells}from "../shared/spells.mjs";

const base=new URL("../../../.local/dota/validation/vengeful-spirit/",import.meta.url);
await mkdir(base,{recursive:true});
const report={passed:false,scope:"Original Vengeful Spirit source-derived callbacks with explicit native aura, transport and damage profiles",cases:[],nativeRuntimeObserved:false};
await writeFile(new URL("hooks.json",base),JSON.stringify(report));
try{
 const {vengefulSpiritKit:kit}=await import("../shared/hero-kits/vengeful-spirit.mjs");
 const prepared=JSON.parse(await readFile(new URL("data.json",base))),data={...prepared,heroes:{vengefulSpirit:prepared.heroSpec}};
 function unit(id,team,kind="hero",x=100,y=0){return {id,key:id===1?"vengefulSpirit":"fixture",team,kind,...worldPoint(x,y),hp:2000000,maxHp:2000000,mana:100000,skills:id===1?[1,1,1,1]:[0,0,0,0],cooldowns:[0,0,0,0],inventory:[],skillState:{},stunUntil:0,order:{type:"hold"},windup:null,definition:{id:id===1?"Hvwd":"fixture",nativeAbilityIds:[],unitTypes:[]}};}
 function fixture(snapshot){
  const hero=unit(1,0,"hero",0),target=unit(2,1),match={data,frame:100,nextId:100,players:[hero,target],units:new Map([[1,hero],[2,target]]),effects:[],reveals:[],events:[],trees:[],deaths:[],blocked:[]};
  Object.assign(match,{
   blueprint(value){return value.definition;},visibleTo(team,value){return team===value.team||!value.hidden&&!value.invisible;},
   emit(kind,fields){this.events.push({kind,...fields,frame:this.frame});},clearOrder(value){value.windup=null;value.order=null;value.route=[];value.nextPath=0;},
   rank(value,slot,requested){const rank=data.abilities[data.heroes[value.key].abilities[slot]].levels[(requested??value.skills[slot])-1];return kit.modifyRank?.(this,value,slot,rank)??rank;},
   canCast(value,slot,victim){return value.hp>0&&value.skills[slot]>0&&kit.target(slot)!=="passive"&&value.stunUntil<=this.frame&&value.cooldowns[slot]<=this.frame&&value.mana>=this.rank(value,slot).mana*100&&kit.canCast(this,value,slot,victim);},
   damage(source,victim,raw,type,options){if(!victim||victim.hp<=0||victim.invulnerable)return 0;const amount=type==="magic"&&victim.kind==="hero"?Math.floor(raw*75/100):raw;victim.hp=Math.max(0,victim.hp-amount);this.emit("damage",{source:source.id,target:victim.id,amount,type,options});if(!victim.hp)kit.onUnitDeath(this,source,victim,{});return amount;},
   impact(hit){const source=this.units.get(hit.source),victim=this.units.get(hit.target);if(source&&victim)kit.onImpact(this,source,victim,hit,this.rank(source,hit.skill,hit.rank));},
   transport(value,x,y,options){this.clearOrder(value);value.x=x;value.y=y;this.emit("transport",{target:value.id,x,y,options});},
   killTreesInSquare(x,y,radius){this.trees.push({x,y,radius,at:this.frame});},
   killNoReward(source,victim,reason){victim.hp=0;this.deaths.push({killer:source?.id??null,victim:victim.id,definition:victim.definition,reason});kit.onUnitDeath(this,source,victim,{noRewards:true});},
   reveal(source,point,radius,durationMs,options){this.reveals.push({...point,source:source.id,team:source.team,radius,from:this.frame,until:this.frame+ticks(durationMs),...options});},
   advance(count=1){for(let n=0;n<count;n++){this.frame++;kit.onTick(this,this.players[0]);updateSpells(this);const due=this.effects.filter(value=>value.at<=this.frame);this.effects=this.effects.filter(value=>value.at>this.frame);for(const hit of due)this.impact(hit);}},
   snapshot(){return JSON.stringify({frame:this.frame,nextId:this.nextId,players:this.players.map(value=>value.id),units:[...this.units.values()],effects:this.effects,reveals:this.reveals,events:this.events,trees:this.trees,deaths:this.deaths,blocked:this.blocked});},
  });
  match.nav={walkable(x,y){return !match.blocked.some(point=>point[0]===x&&point[1]===y);}};
  if(snapshot){const saved=JSON.parse(snapshot);Object.assign(match,{...saved,units:new Map(saved.units.map(value=>[value.id,value]))});match.players=saved.players.map(id=>match.units.get(id));}
  return {match,hero:match.players[0],target:match.players[1]};
 }
 function cast(match,hero,slot,target,point){const order={arg:slot,target:target?.id??0,x:point?.[0]??0,y:point?.[1]??0};if(kit.onCastStart(match,hero,order,match.rank(hero,slot))===false)return false;kit.onCast(match,hero,order,match.rank(hero,slot));return true;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[rank,0,0,0];cast(match,hero,0,target);assert.equal(target.hp,target.maxHp);assert.equal(match.effects.length,1);assert(kit.visuals(match,hero).some(value=>value.model===data.abilities.A02A.casterEffect.model&&value.attachment==="weapon"));hero.skills[0]=4;hero.hp=0;target.invisible=true;const replay=fixture(match.snapshot()).match;match.advance(20);replay.advance(20);assert.equal(match.snapshot(),replay.snapshot());assert.equal(target.maxHp-target.hp,[100,175,250,325][rank-1]*75);assert(target.stunUntil>=100+ticks([1450,1550,1650,1750][rank-1]));assert(kit.visuals(match,hero).some(value=>value.model===data.abilities.A02A.stunBuff.model));
 }
 report.cases.push("four-rank-homing-original-projectile-captured-rank-cast-start-art-and-caster-death-replay");
 {
  const {match,hero,target}=fixture();hero.skills=[1,0,0,0];target.buffs=["B0BI"];assert(kit.canCast(match,hero,0,target));cast(match,hero,0,target);match.advance(20);assert.equal(target.hp,target.maxHp);assert.equal(target.stunUntil,0);assert(match.events.some(value=>value.kind==="spellBlock"));target.buffs=["B014"];assert.equal(kit.canCast(match,hero,0,target),false);
  report.cases.push("native-missile-spell-block-effect-gate-keeps-rki-admission-distinct");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,rank,0,0];target.x=325*256;
  const armorEdge=unit(3,1,"hero",300),armorOutside=unit(4,1,"hero",301),damageOutside=unit(5,1,"hero",326),far=unit(6,1,"hero",2125),beyond=unit(7,1,"hero",2126),immune=unit(8,1,"hero",10),ethereal=unit(9,1,"hero",20),marker=unit(10,1,"hero",30);immune.magicImmune=true;ethereal.abilities=["Aetl"];marker.abilities=["A04R"];
  for(const value of [armorEdge,armorOutside,damageOutside,far,beyond,immune,ethereal,marker])match.units.set(value.id,value);
  cast(match,hero,1,null,[1700,0]);match.advance(2);const damage=[30,50,70,90][rank-1]*100;assert.equal(target.maxHp-target.hp,damage);assert.equal(damageOutside.hp,damageOutside.maxHp);assert.equal(target.skillState.armorBonuses,undefined);assert.equal(armorEdge.skillState.armorBonuses[0].armorHundredths,-[300,400,500,600][rank-1]);assert.equal(armorOutside.skillState.armorBonuses,undefined);assert.equal(immune.maxHp-immune.hp,damage);assert.equal(immune.skillState.armorBonuses,undefined);assert.equal(ethereal.maxHp-ethereal.hp,Math.floor(damage*75/100));assert.equal(marker.hp,marker.maxHp);
  const replay=fixture(match.snapshot()).match;match.advance(20);replay.advance(20);assert.equal(match.snapshot(),replay.snapshot());assert.equal(target.maxHp-target.hp,damage);assert.equal(far.maxHp-far.hp,damage);assert.equal(beyond.hp,beyond.maxHp);assert.equal(match.deaths.length,5);assert(match.deaths.every(value=>value.killer===null&&value.definition.id==="e02A"));assert.equal(match.reveals.length,5);assert(match.reveals.every(value=>value.radius===500&&value.fly&&value.trueSightRadius===0));assert.equal(hero.skillState.vengefulSpirit.waves.length,0);match.advance(60);assert.equal(match.reveals.length,0);
 }
 report.cases.push("four-rank-source-ten-centers-single-hit325-native300armor-universal-ethereal-and-five-dead-proxies");
 {
  const {match,hero,target}=fixture();hero.skills=[0,1,0,0];target.hidden=true;target.invisible=true;target.definition.unitTypes=["mechanical"];cast(match,hero,1,null,[1700,0]);hero.hp=0;match.advance(22);assert.equal(target.maxHp-target.hp,3000);
  report.cases.push("independent-wave-survives-caster-death-and-keeps-script-fog-invisible-mechanical-enumeration");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];kit.onLearn(match,hero,2);hero.skills[2]=rank;target.team=0;target.x=900*256;const outside=unit(3,0,"hero",900),mechanical=unit(4,0,"creep",20);outside.x++;mechanical.definition.unitTypes=["mechanical"];match.units.set(outside.id,outside);match.units.set(mechanical.id,mechanical);match.advance(2);assert.equal(target.skillState.attackPercentBonuses[0].damageBasisPoints,[1200,2000,2800,3600][rank-1]);assert.equal(outside.skillState.attackPercentBonuses,undefined);assert.equal(mechanical.skillState.attackPercentBonuses[0].damageBasisPoints,[1200,2000,2800,3600][rank-1]);assert(hero.skillState.vengefulSpirit.deathRegistered);
 }
 report.cases.push("four-rank-native900-base-percent-aura-boundary-melee-ranged-mechanical-and-real-first-learn-registration");
 for(const killerType of ["hero","hero-illusion","dummy","pet","null"]){
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];kit.onLearn(match,hero,2);hero.skills[2]=3;let killer=target;
  if(killerType==="hero-illusion")target.illusion=true;
  if(["dummy","pet"].includes(killerType)){killer=unit(3,1,"summoned",100);killer.ownerActor=1;if(killerType==="dummy")killer.abilities=["A04R"];match.units.set(killer.id,killer);}
  if(killerType==="null")killer=null;
  hero.hp=0;kit.onUnitDeath(match,killer,hero,{});match.advance(2);assert.equal(target.skillState.attackPercentBonuses?.[0]?.damageBasisPoints??0,["pet","null"].includes(killerType)?0:-2800,killerType);
  if(!["pet","null"].includes(killerType)){const replay=fixture(match.snapshot()).match;hero.hp=hero.maxHp;replay.players[0].hp=hero.hp;match.advance(18);replay.advance(18);assert.equal(match.snapshot(),replay.snapshot());assert(!target.skillState.attackPercentBonuses.some(value=>value.damageBasisPoints<0));assert.equal(hero.skillState.vengefulSpirit.deathMonitors.length,1);}
 }
 report.cases.push("original-zmo-hero-illusion-dummy-versus-pet-null-negative-aura-and-persistent-resurrection-poll-replay");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];hero.illusion=true;kit.onLearn(match,hero,2);assert.equal(hero.skillState.vengefulSpirit.deathRegistered,false);match.advance(2);assert(hero.skillState.attackPercentBonuses.length);hero.hp=0;kit.onUnitDeath(match,target,hero,{});assert.equal(hero.skillState.vengefulSpirit.deathMonitors.length,0);
  hero.illusion=false;hero.hp=hero.maxHp;kit.onLearn(match,hero,2);hero.hp=0;kit.onUnitDeath(match,target,hero,{});match.advance(2);target.hp=0;kit.onUnitDeath(match,hero,target,{});assert.equal(target.skillState.vengeDeathAuras.length,0);
  report.cases.push("illusion-bestows-positive-aura-without-death-registration-and-killer-widget-death-clears-negative-containers");
 }
 for(let rank=1;rank<=3;rank++)for(const scepter of [false,true]){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,rank];if(scepter)hero.inventory=[{id:"I0AY"}];target.x=1000*256;const raw=JSON.stringify(data.abilities.A0IN.levels[rank-1]);assert.equal(match.rank(hero,3).cooldownMs,scepter?10000:45000);assert.equal(kit.canCast(match,hero,3,{...target,kind:"creep"}),scepter);
  cast(match,hero,3,target);assert.equal(hero.x,0);assert.equal(target.x,1000*256);assert.equal(match.trees.length,2);assert.deepEqual(match.trees.map(value=>value.radius),[300,300]);const line=kit.visuals(match,hero).find(value=>value.kind==="lightning");assert(line?.type==="SPLK");assert.deepEqual(line.settings.color,[128,0,255,255]);target.x=1500*256;const replay=fixture(match.snapshot()).match;match.advance();replay.advance();assert.equal(match.snapshot(),replay.snapshot());assert.equal(hero.x,1000*256);assert.equal(target.x,0);assert.equal(target.skillState.nativeIntegers[4407],1);match.advance(20);assert.equal(target.skillState.nativeIntegers[4407],0);assert.equal(JSON.stringify(data.abilities.A0IN.levels[rank-1]),raw);
 }
 report.cases.push("three-rank-scepter-swap-zero-timer-captured-points-original-purple-splk-square-trees-and-4407-replay");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];target.buffs=["B0BI"];cast(match,hero,3,target);match.advance();assert.equal(hero.x,0);assert.equal(match.trees.length,0);target.team=0;cast(match,hero,3,target);match.advance();assert.equal(hero.x,100*256);
  match.blocked=[[hero.x/256,hero.y/256]];const mana=hero.mana,cooldown=hero.cooldowns[3];assert.equal(cast(match,hero,3,target),false);assert.equal(hero.mana,mana);assert.equal(hero.cooldowns[3],cooldown);assert(match.events.some(value=>value.kind==="skillSound"&&value.key==="vengeSwapError"&&value.audienceActor===hero.team));
  report.cases.push("enemy-nni-versus-friendly-bypass-and-unwalkable-cast-start-cancel-with-owner-error-before-costs");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];Object.assign(hero,worldPoint(800,4500));Object.assign(target,worldPoint(1000,4500));cast(match,hero,3,target);match.advance();assert(target.pathingDisabled);target.route=[[0,0]];target.nextPath=100000;match.advance(100);assert.equal(target.pathingDisabled,false);assert.deepEqual(target.route,[]);assert.equal(target.nextPath,match.frame);
  const before=match.snapshot();kit.visuals(match,hero);assert.equal(match.snapshot(),before);
  report.cases.push("native-mn-region-target-five-second-pathing-restoration-clears-route-and-pure-persistent-visual-query");
 }
 for(const [skills,slot]of [[[1,0,0,0],0],[[0,1,0,0],1],[[0,0,0,1],3]]){
  const {match,hero,target}=fixture();hero.skills=skills;const order=kit.aiOrder(match,hero,target);assert.equal(order.arg,slot);assert.equal(order.type,slot===1?"groundCast":"cast");target.invisible=true;assert.equal(kit.aiOrder(match,hero,target),null);
 }
 report.cases.push("legal-skill-specific-ai-orders-use-visibility-and-source-target-admission");
 report.passed=true;
}finally{await writeFile(new URL("hooks.json",base),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
