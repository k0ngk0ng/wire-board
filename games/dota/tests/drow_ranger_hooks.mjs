import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {ticks}from "../shared/simulation-units.mjs";

const output=new URL("../../../.local/dota/validation/drow-ranger/",import.meta.url);await mkdir(output,{recursive:true});
const report={passed:false,scope:"Original Drow Ranger deterministic skill hooks, integer boundaries and checkpoint profiles",cases:[],nativeRuntimeObserved:false};
try{
 const {drowRangerKit:kit}=await import("../shared/hero-kits/drow-ranger.mjs"),data=JSON.parse(await readFile(new URL("data.json",output)));
 function unit(id,team,kind,x=0,y=0){return {id,team,kind,key:kind==="hero"?"drowRanger":"fixture",x:x*256,y:y*256,hp:100000,maxHp:100000,mana:100000,maxMana:100000,radius:24,skills:[0,0,0,0],cooldowns:[0,0,0,0],inventory:[],skillState:{},order:null,windup:null,stunUntil:0,nextAttack:0,action:"stand",disjointGeneration:0,definition:{id:"fixture",unitTypes:[],nativeAbilityIds:[],attackProjectileSpeed:kind==="hero"?1250:900,range:625,weaponVisual:{impactZ:60},sight:{day:0,night:0}}};}
 function fixture(saved){
  const hero=unit(1,0,"hero"),target=unit(2,1,"hero",500);target.key="sniper";hero.skills=[1,1,1,1];
  const match={frame:0,nextId:3,units:new Map([[1,hero],[2,target]]),players:[hero,target],events:[],effects:[],trees:[],data:{abilities:data.abilities,heroes:{drowRanger:{abilities:data.heroSpec.abilities}}},
   blueprint(value){return value.definition;},visibleTo(team,value){return !value.hidden;},rank(value,slot){return data.abilities[data.heroSpec.abilities[slot]].levels[value.skills[slot]-1]??{};},
   stats(value){const attributes=kit.modifyAttributes(this,value,{AGI:26,STR:17,INT:15}),bonus=attributes.AGI-26,percent=10000+attributes.AGI*100;return {...attributes,min:44+bonus,max:55+bonus,interval:ticks(Math.round(1700*10000/percent)),windup:ticks(Math.round(700*10000/percent)),armor100:164+bonus*14,projectile:1250};},
   canCast(value,slot,aim){return Boolean(value.hp>0&&value.skills[slot]&&value.cooldowns[slot]<=this.frame&&value.mana>=(this.rank(value,slot).mana??0)*100&&kit.canCast(this,value,slot,aim));},
   canAttack(source,victim){return Boolean(victim&&victim.hp>0&&victim.team!==source.team&&!victim.invulnerable&&this.visibleTo(source.team,victim));},
   emit(kind,fields){this.events.push({kind,frame:this.frame,...fields});},clearOrder(value){value.order=null;value.windup=null;},
   killNoReward(source,victim,reason){victim.hp=0;this.emit("death",{source:source?.id??0,target:victim.id,noRewards:true,reason});return true;},
   killTreesInSquare(x,y,radius){this.trees.push({x,y,radius});return 0;},
   launchAttack(source,victim){const hit={kind:"attack",source:source.id,target:victim.id,amount:5000,begin:this.frame,at:this.frame+8};kit.onAttackRoll(this,source,victim,hit);this.effects.push(hit);return hit;},
   advance(count=1){for(let n=0;n<count;n++){this.frame++;kit.onTick(this,this.players[0]);}},
   snapshot(){return JSON.stringify({frame:this.frame,nextId:this.nextId,units:[...this.units.values()],players:this.players.map(value=>value.id),events:this.events,effects:this.effects,trees:this.trees});},
  };
  if(saved){const values=JSON.parse(saved);Object.assign(match,{frame:values.frame,nextId:values.nextId,units:new Map(values.units.map(value=>[value.id,value])),events:values.events,effects:values.effects,trees:values.trees});match.players=values.players.map(id=>match.units.get(id));}
  return {match,hero:match.players[0],target:match.players[1]};
 }
 function replay(match,count){const peer=fixture(match.snapshot()).match;for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.snapshot(),peer.snapshot());}return peer;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[rank,0,0,0];const before=match.snapshot();assert.deepEqual(kit.autocastState(match,hero,0),{enabled:false});assert.equal(match.snapshot(),before);
  hero.order={type:"attack",target:target.id};hero.windup={type:"attack",target:target.id,at:12};const order=JSON.stringify(hero.order),windup=JSON.stringify(hero.windup),mana=hero.mana;
  assert(kit.onAutocastOrder(match,hero,0,true));assert.equal(hero.mana,mana);assert.equal(JSON.stringify(hero.order),order);assert.equal(JSON.stringify(hero.windup),windup);
  const hit={amount:5000,begin:0,at:8};kit.onAttackRoll(match,hero,target,hit);assert.equal(mana-hero.mana,1200);assert.equal(hit.amount,5000);assert.equal(hit.drowFrost.rank,rank);assert.equal(hit.projectile.speed,1500);assert.equal(hit.projectile.arcBasisPoints,1500);assert.equal(target.skillState.slows,undefined);
  kit.onAttackHit(match,hero,target,hit,3000);const slow=target.skillState.slows[0];assert.equal(slow.moveBasisPoints,rank*1500);assert.equal(slow.attackBasisPoints,0);assert.equal(slow.until,30);assert.equal(slow.stackGroup,"BHca");
  const creep=unit(3,1,"creep",500);match.units.set(3,creep);kit.onAttackHit(match,hero,creep,hit,3000);assert.equal(creep.skillState.slows[0].until,140);
  hero.mana=1199;const empty={amount:5000};kit.onAttackRoll(match,hero,target,empty);assert.equal(empty.drowFrost,undefined);assert.equal(hero.mana,1199);hero.mana=1200;const exact={amount:5000};kit.onAttackRoll(match,hero,target,exact);assert.equal(hero.mana,0);assert(exact.drowFrost);
  replay(match,140);assert.equal(target.skillState.slows.length,0);assert.equal(creep.skillState.slows.length,0);
 }
 report.cases.push("four-rank-ahca-autocast-pure-query-order-preserving-toggle12mana-projectile-impact-only-slow-and-replay");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,rank,0,0];target.x=300*256;target.order={type:"attack",target:hero.id};const order=JSON.stringify(target.order),hp=target.hp;
  kit.onCast(match,hero,{arg:1,x:900,y:0},match.rank(hero,1));assert.equal(hero.skillState.drowRanger.waves.length,1);const visual=kit.visuals(match,hero).find(value=>value.kind==="unit");assert(visual&&visual.model===data.abilities.A2WF.projectile.model);assert.equal(visual.loop,Boolean(data.abilities.A2WF.projectile.nativeSequences.stand));
  match.advance();assert.equal(hero.skillState.drowRanger.waves[0].x,80*256);const historySnapshot=match.snapshot(),history=kit.visuals(match,hero).find(value=>value.kind==="unit").nativeEmitterHistory;assert.deepEqual(history.map(value=>[value.elapsedMs,value.x,value.y,value.height,value.facingMilliRadians]),[[0,0,0,100,0],[20,40*256,0,100,0],[40,80*256,0,100,0],[50,80*256,0,100,0]]);assert.equal(match.snapshot(),historySnapshot);assert.equal(target.hp,hp);assert(target.skillState.silences.some(value=>value.buff==="B07V"&&value.until===1+ticks((rank+2)*1000)));assert.equal(target.stunUntil,0);assert.equal(JSON.stringify(target.order),order);
  const push=hero.skillState.drowRanger.pushes[0];assert.equal(push.rank,rank);const start=target.x;replay(match,30);assert(target.x>start);assert.equal(target.hp,hp);assert.equal(hero.skillState.drowRanger.waves.length,0);assert.equal(hero.skillState.drowRanger.pushes.length,0);assert.equal(match.trees.length,1);
 }
 report.cases.push("four-rank20ms-wave-native-gust-body-victim-owned-silence-order-preserving-push-tree-release-and-checkpoint");
 {
  const {match,hero,target}=fixture();hero.skills=[0,1,0,0];target.x=315*256;const outside=unit(3,1,"creep",315);outside.y=275*256+1;const boundary=unit(4,1,"creep",40,275);for(const value of [outside,boundary])match.units.set(value.id,value);
  kit.onCast(match,hero,{arg:1,x:900,y:0},match.rank(hero,1));match.advance();assert.equal(outside.skillState.silences,undefined);assert(boundary.skillState.silences?.length);assert(target.skillState.silences?.length);
  hero.hp=0;hero.skills[1]=4;replay(match,20);assert.equal(match.events.filter(value=>value.kind==="drowGustHit"&&value.target===target.id).length,1);assert.equal(target.skillState.silences[0].until,61);
  report.cases.push("gust-inclusive-fixed256-enumeration-once-captured-silence-current-rank-push-and-flight-survives-source-death");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];kit.onLearn(match,hero,2);hero.skills[2]=rank;const ranged=unit(3,0,"creep",8000),melee=unit(4,0,"creep",8000);melee.definition.attackProjectileSpeed=0;const ally=unit(5,0,"hero",8000);ally.key="sniper";for(const value of [ranged,melee,ally])match.units.set(value.id,value);
  assert.equal(kit.modifyUnitStats(match,hero,ally,{min:20,max:30}).min,22);match.advance(2);const amount=Math.floor((26*(1200+rank*600)+10000)/20000)*2;assert.equal(hero.skillState.drowRanger.aura.damage,amount);
  assert.equal(kit.modifyUnitStats(match,hero,ally,{min:20,max:30}).min,20+amount);assert.equal(kit.modifyUnitStats(match,hero,ranged,{min:20,max:30}).min,20);assert.equal(kit.modifyUnitStats(match,hero,melee,{min:20,max:30}).min,20);assert.equal(kit.modifyUnitStats(match,hero,target,{min:20,max:30}).min,20);
  kit.onCast(match,hero,{arg:2},match.rank(hero,2));assert.equal(kit.modifyUnitStats(match,hero,ranged,{min:20,max:30}).min,20+amount);replay(match,600);assert.equal(hero.skillState.drowRanger.aura.active,true);match.advance(2);assert.equal(hero.skillState.drowRanger.aura.active,false);
  hero.hp=0;match.advance(2);assert.equal(kit.modifyUnitStats(match,hero,ally,{min:20,max:30}).min,20);
 }
 report.cases.push("four-rank-trueshot-global-ranged-hero-passive-creep-active-flat-two-damage-quantization-strict30second-expiry");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];target.x=425*256+1;kit.onLearn(match,hero,3);hero.skills[3]=rank;assert.equal(kit.modifyAttributes(match,hero,{AGI:26}).AGI,26);match.advance(2);let stats=match.stats(hero);assert.equal(stats.AGI,26+[40,60,80][rank-1]);assert.equal(stats.min,44+[40,60,80][rank-1]);assert(stats.interval<27);target.x=425*256;target.hidden=true;match.advance(2);stats=match.stats(hero);assert.equal(stats.AGI,26);target.hp=0;hero.hp=0;replay(match,2);assert.equal(match.stats(hero).AGI,26+[40,60,80][rank-1]);
 }
 report.cases.push("three-rank-marksmanship100ms425inclusive-hidden-hero-boundaries-original-agility-armor-damage-ias-and-dead-owner-profile");
 {
  const {match,hero,target}=fixture();hero.skills=[1,1,1,1];kit.onLearn(match,hero,2);kit.onLearn(match,hero,3);assert(kit.aiOrder(match,hero,target));target.hidden=true;assert.equal(kit.aiOrder(match,hero,target),null);const before=match.snapshot();kit.visuals(match,hero);kit.autocastState(match,hero,0);assert.equal(match.snapshot(),before);report.cases.push("legal-ai-target-visibility-and-pure-presentation");
 }
 report.passed=true;
}finally{await writeFile(new URL("hooks.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
