import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";
import {armorDamage}from "../shared/combat-rules.mjs";

const base=new URL("../../../.local/dota/validation/viper/",import.meta.url);await mkdir(base,{recursive:true});
const report={passed:false,scope:"Viper original-source temporal, life-segment, orb, resistance, native buff and captured-level profiles",cases:[],nativeRuntimeObserved:false};await writeFile(new URL("hooks.json",base),JSON.stringify(report));
try{
 const {viperKit:kit}=await import("../shared/hero-kits/viper.mjs"),prepared=JSON.parse(await readFile(new URL("data.json",base))),data={...prepared,heroes:{viper:prepared.heroSpec}};
 function unit(id,team,kind="hero",x=100){return {id,key:id===1?"viper":"fixture",actor:id-1,team,kind,...worldPoint(x,0),hp:1000000,maxHp:1000000,mana:100000,maxMana:100000,skills:id===1?[1,1,1,1]:[0,0,0,0],cooldowns:[0,0,0,0],inventory:[],skillState:{},stunUntil:0,order:{type:"hold"},nextAttack:0,windup:null,facing:0,radius:24,disjointGeneration:0,definition:{id:id===1?"EC77":"fixture",nativeAbilityIds:[],unitTypes:[],targetTypes:["ground"],armorType:"hero",weaponVisual:{launchX:0,launchY:0,launchZ:0,impactZ:60,arcBasisPoints:1500}}};}
 function fixture(snapshot){
  const hero=unit(1,0,"hero",0),target=unit(2,1),match={data,frame:0,started:0,nextId:100,players:[hero,target],units:new Map([[1,hero],[2,target]]),effects:[],events:[],draws:0};Object.assign(match,{
   blueprint(value){return value.definition;},visibleTo(team,value){return value.team===team||!value.hidden&&!value.invisible;},emit(kind,fields){this.events.push({kind,...fields,frame:this.frame});},clearOrder(value){value.windup=null;value.order=null;},clearMotion(value){value.windup=null;},
   rank(value,slot,captured){const r=data.abilities[data.heroes[value.key].abilities[slot]].levels[(captured??value.skills[slot])-1];return captured?r:kit.modifyRank(this,value,slot,r);},canCast(value,slot,victim){return value.hp>0&&value.skills[slot]>0&&kit.target(slot)!=="passive"&&value.cooldowns[slot]<=this.frame&&value.mana>=this.rank(value,slot).mana*100&&kit.canCast(this,value,slot,victim);},
   stats(value){const stats={min:100,max:100,damageRemainderHundredths:0,range:575,projectile:1200,interval:34,windup:7,armor100:value.armor100??0};if(value.key==="viper")kit.modifyStats(this,value,stats);return stats;},
   random(a,b){this.draws++;return a;},damage(source,victim,raw,type,options={}){if(!victim||victim.hp<=0||victim.invulnerable||type==="magic"&&victim.magicImmune&&!options.bypassMagicImmunity)return 0;let amount=type==="magic"&&victim.kind==="hero"?Math.floor(raw*75/100):type==="physical"?armorDamage(raw,victim.armor100??0):raw;if(victim.key==="viper")amount=kit.modifyIncomingDamage(this,source,victim,amount,type,options);victim.hp=Math.max(0,victim.hp-amount);this.emit("damage",{source:source.id,target:victim.id,amount,type});kit.onDamage(this,source,victim,amount,type);if(victim.hp===0)kit.onUnitDeath(this,source,victim);return amount;},
   launchAttack(source,victim,attackAbility=null){const stats=this.stats(source),hit={kind:"attack",source:source.id,target:victim.id,amount:this.random(stats.min,stats.max)*100,miss:false,at:this.frame+ticks(1000*Math.round(Math.hypot(source.x-victim.x,source.y-victim.y))/256/stats.projectile),x:source.x,y:source.y,begin:this.frame,disjointable:true,targetGeneration:victim.disjointGeneration,...(attackAbility?{attackAbility}: {})};kit.onAttackRoll(this,source,victim,hit);if(hit.projectile?.speed)hit.at=this.frame+ticks(1000*Math.round(Math.hypot(source.x-victim.x,source.y-victim.y))/256/hit.projectile.speed);this.effects.push(hit);return hit;},
   impact(hit){const source=this.units.get(hit.source),victim=this.units.get(hit.target);if(!source||!victim||victim.hp<=0||hit.disjointable&&hit.targetGeneration!==victim.disjointGeneration)return;if(hit.kind==="spell")kit.onImpact(this,source,victim,hit,this.rank(source,hit.skill,hit.rank));else if(!hit.miss){const damage=this.damage(source,victim,hit.amount,"physical");kit.onAttackHit(this,source,victim,hit,damage);}},
   advance(count=1){for(let n=0;n<count;n++){this.frame++;for(const owner of this.players)if(owner.key==="viper")kit.onTick(this,owner);for(const hit of this.effects.filter(value=>value.at<=this.frame))this.impact(hit);this.effects=this.effects.filter(value=>value.at>this.frame);}},
   snapshot(){return JSON.stringify({frame:this.frame,started:this.started,nextId:this.nextId,players:this.players.map(v=>v.id),units:[...this.units.values()],effects:this.effects,events:this.events,draws:this.draws});},
  });if(snapshot){const saved=JSON.parse(snapshot);Object.assign(match,{...saved,units:new Map(saved.units.map(value=>[value.id,value]))});match.players=saved.players.map(id=>match.units.get(id));}return {match,hero:match.players[0],target:match.players[1]};
 }
 function learnSkin(match,hero){const rank=hero.skills[2];hero.skills[2]=1;kit.onLearn(match,hero,2);hero.skills[2]=rank;}
 function replay(match,count){const peer=fixture(match.snapshot()).match;for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.snapshot(),peer.snapshot());}return peer;}
 function cast(match,hero,slot,target){const rank=match.rank(hero,slot),order={arg:slot,target:target.id};kit.onSpellStart?.(match,hero,{ability:data.heroes.viper.abilities[slot],slot,target:target.id,kind:"hero"});hero.mana-=rank.mana*100;if(slot===0){assert.deepEqual(kit.attackAbility(match,hero,0),{spellStart:true});kit.onAttackStart(match,hero,target);match.launchAttack(hero,target,{command:0,ability:"A09V",rank:rank.rank,manual:true,costPaid:true});}else kit.onCast(match,hero,order,rank);}
 for(let rank=1;rank<=4;rank++)for(const kind of ["hero","creep"])for(const hp of [800001,800000,799999,600001,600000,599999,400001,400000,399999,200001,200000,199999]){
  const {match,hero,target}=fixture();hero.skills=[0,rank,0,0];target.kind=kind;target.hp=hp;kit.onAttackStart(match,hero,target);const factor=hp>800000?1:hp>600000?2:hp>400000?4:hp>200000?8:16,expected=Math.trunc(rank*10*factor/(kind==="hero"?4:8));assert.equal(match.stats(hero).min,100+expected);assert.equal(hero.skillState.nativeIntegers[4277],1);target.hp=1;kit.onAttackStart(match,hero,target);assert.equal(match.stats(hero).min,100+expected);replay(match,6);assert.equal(match.stats(hero).min,100+expected);replay(match,1);assert.equal(match.stats(hero).min,100);assert.equal(hero.skillState.nativeIntegers[4277],2);
 }
 report.cases.push("four-rank-hero-and-half-nonhero-h45-strict80-60-40-20-equal-adjacent-capture-r2i-and350ms-guard");
 {
  const {match,hero,target}=fixture();hero.skills=[1,1,0,0];hero.illusion=true;kit.onAttackStart(match,hero,target);assert.equal(match.stats(hero).min,100);kit.onSpellStart(match,hero,{ability:"A09V",slot:0,target:target.id,kind:"hero"});assert.equal(match.stats(hero).min,102);match.advance(2);target.hp=100000;kit.onSpellStart(match,hero,{ability:"A09V",slot:0,target:target.id,kind:"hero"});assert.equal(match.stats(hero).min,140);replay(match,5);assert.equal(match.stats(hero).min,100);replay(match,2);assert.equal(match.stats(hero).min,100);
  report.cases.push("h55-illusion-excludes-attacked-but-not-explicit-poison-spellcast-and-old-reset-clears-new-bits");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[rank,0,0,0];const before=match.snapshot();assert.deepEqual(kit.autocastState(match,hero,0),{enabled:false});assert.equal(match.snapshot(),before);assert(kit.onAutocastOrder(match,hero,0,true));const mana=hero.mana;kit.onAttackStart(match,hero,target);const hit=match.launchAttack(hero,target);assert.equal(hero.mana,mana-2000);assert.equal(hit.viperPoison.rank,rank);assert.equal(hit.projectile.model,data.abilities.A09V.projectile.model);assert.equal(hit.projectile.speed,1500);hero.skills[0]=4;replay(match,2);assert.equal(target.skillState.slows[0].moveBasisPoints,rank*1000);const hp=target.hp;replay(match,19);assert.equal(target.hp,hp);replay(match,1);assert.equal(hp-target.hp,[750,1200,1650,2100][rank-1]);replay(match,20);assert.equal(hp-target.hp,[1500,2400,3300,4200][rank-1]);assert.equal(target.skillState.slows.length,0);assert(!target.skillState.buffs.includes("B06D"));assert.equal(hero.skillState.viper.poisons.length,0);
 }
 report.cases.push("four-rank-auto-orb-real-physical-flight1500-captured-rank-two-native-poison-ticks-slow-and-replay");
 for(const reason of ["miss","immune","structure","mechanical","ally","nomana","secondary"]){
  const {match,hero,target}=fixture();hero.skills=[1,0,0,0];kit.onAutocastOrder(match,hero,0,true);if(reason==="immune")target.magicImmune=true;if(reason==="structure")target.kind="structure";if(reason==="mechanical")target.mechanical=true;if(reason==="ally")target.team=0;if(reason==="nomana")hero.mana=1999;const hit={kind:"attack",amount:10000,at:2,begin:0,miss:reason==="miss",secondary:reason==="secondary"};kit.onAttackRoll(match,hero,target,hit);kit.onAttackHit(match,hero,target,hit,10000);assert.equal(target.skillState.slows?.length??0,0);replay(match,50);assert.equal(target.hp,target.maxHp);
 }
 report.cases.push("miss-secondary-enemy-organic-mana-immunity-admission-never-applies-false-poison");
 {
  const {match,hero,target}=fixture();hero.skills=[1,1,0,0];const mana=hero.mana;cast(match,hero,0,target);assert.equal(hero.mana,mana-2000);assert.equal(match.effects.length,1);assert.equal(match.effects[0].kind,"attack");assert.equal(match.effects[0].viperPoison.manual,true);replay(match,1);target.disjointGeneration++;const hp=target.hp;replay(match,20);assert.equal(target.hp,hp);assert.equal(hero.skillState.viper.poisons.length,0);
  report.cases.push("manual-orb-single-real-attack-physical-roll-no-extra-cost-and-disjoint-generation");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture();hero.skills=[0,0,rank,0];learnSkin(match,hero);const hp=hero.hp;match.damage(target,hero,10000,"magic");assert.equal(hp-hero.hp,Math.floor(7500*[9000,8500,8000,7500][rank-1]/10000));assert.equal(target.skillState.slows[0].moveBasisPoints,[1000,1500,2000,2500][rank-1]);const before=target.hp;replay(match,20);assert.equal(before-target.hp,[750,1125,1500,1875][rank-1]);replay(match,60);assert.equal(before-target.hp,[3000,4500,6000,7500][rank-1]);assert(target.skillState.slows.length);replay(match,20);assert.equal(target.skillState.slows.length,0);assert.equal(hero.skillState.viper.skins.length,0);
 }
 report.cases.push("four-rank-aidd-magic-resistance-h85anydamage-h75skin-h65equal-fourth-tick-and-strict-fifth-cleanup");
 for(const reason of ["edge","outside","ally","structure","immune","doom","illusion"]){
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];if(reason==="illusion")hero.illusion=true;learnSkin(match,hero);if(reason==="edge")target.x=1400*256;if(reason==="outside")target.x=1401*256;if(reason==="ally")target.team=0;if(reason==="structure")target.kind="structure";if(reason==="immune")target.magicImmune=true;if(reason==="doom")hero.buffs=["BNdo"];kit.onDamage(match,target,hero,0,"pure");assert.equal(hero.skillState.viper.skins.length,0);
 }
 report.cases.push("skin-zero-damage-observer-strict1400-equality-alliance-structure-immunity-doom-real-first-learn-filters");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];learnSkin(match,hero);target.x=1399*256;kit.onDamage(match,target,hero,0,"pure");match.advance(10);hero.skills[2]=4;kit.onDamage(match,target,hero,100,"physical");assert.equal(hero.skillState.viper.skins[0].rank,1);replay(match,10);assert.equal(target.maxHp-target.hp,750);replay(match,79);assert.equal(target.maxHp-target.hp,3000);replay(match,1);assert.equal(hero.skillState.viper.skins.length,0);assert.equal(target.skillState.slows.length,0);
  report.cases.push("skin-zero-damage-trigger-refresh-keeps-first-rank-source-cadence-and-strict-polled-expiry");
 }
 for(let rank=1;rank<=3;rank++)for(const scepter of [false,true]){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,rank];if(scepter)hero.inventory=[{id:data.abilities.A080.scepter.itemIds[0]}];const effective=match.rank(hero,3);assert.equal(effective.mana,scepter?125:[125,175,250][rank-1]);assert.equal(effective.castRange,scepter?900:500);target.buffs=["BEsh","B0AQ"];cast(match,hero,3,target);assert(!target.buffs.includes("BEsh")&&!target.buffs.includes("B0AQ"));const shot=match.effects[0];assert.equal(shot.rank,rank);assert.equal(shot.viperRank.damagePerTickHundredths,[6000,10000,14500][rank-1]);hero.skills[3]=1;hero.inventory=[];replay(match,2);assert.equal(target.skillState.slows[0].moveBasisPoints,[4000,6000,8000][rank-1]);const hp=target.hp;replay(match,100);assert.equal(hp-target.hp,[22500,37500,54375][rank-1]);replay(match,2);assert.equal(target.skillState.slows.length,0);
 }
 report.cases.push("three-rank-normal-and-real-scepter-aesh-captured-flight-cost-range-cadence-five-ticks-and-b001");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];target.magicImmune=true;assert(kit.canCast(match,hero,3,target));cast(match,hero,3,target);replay(match,2);assert.equal(target.skillState.slows[0].moveBasisPoints,4000);replay(match,104);assert.equal(target.hp,target.maxHp);target.magicImmune=false;target.buffs=["B0BI"];cast(match,hero,3,target);replay(match,120);assert.equal(target.hp,target.maxHp);assert(match.events.some(e=>e.kind==="spellBlock"));
  report.cases.push("native-ultimate-immunity-slow-only-and-launch-captured-spellblock-profile");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[1,0,0,1];assert.equal(kit.aiOrder(match,hero,target).arg,3);hero.skills[3]=0;assert.equal(kit.aiOrder(match,hero,target).arg,0);target.invisible=true;assert.equal(kit.aiOrder(match,hero,target),null);const snapshot=match.snapshot();kit.visuals(match,hero);kit.autocastState(match,hero,0);kit.modifyStats(match,hero,{min:100,max:100});assert.equal(match.snapshot(),snapshot);
  report.cases.push("human-ai-actor-visibility-and-pure-queries");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[1,0,0,0];kit.onAutocastOrder(match,hero,0,true);kit.onAttackHit(match,hero,target,{viperPoison:{rank:1,manual:false}},100);match.advance(10);kit.onAttackHit(match,hero,target,{viperPoison:{rank:4,manual:false}},100);assert.equal(kit.visuals(match,hero).filter(v=>v.target===target.id&&v.skill===0).length,1);assert.equal(target.skillState.slows[0].moveBasisPoints,4000);const hp=target.hp;replay(match,19);assert.equal(target.hp,hp);replay(match,1);assert.equal(hp-target.hp,2100);replay(match,20);assert.equal(hp-target.hp,4200);
  report.cases.push("reapplied-poison-immediately-replaces-original-buff-art-rank-and-cadence-without-double-visual");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];learnSkin(match,hero);const second=unit(3,0,"hero",200);second.key="viper";second.actor=2;second.skills=[0,0,4,0];match.players.push(second);match.units.set(3,second);learnSkin(match,second);kit.onDamage(match,target,hero,0,"pure");match.advance(10);kit.onDamage(match,target,second,0,"pure");assert.equal(second.skillState.viper.skins.length,0);assert.equal(hero.skillState.viper.skins[0].rank,1);replay(match,90);const damage=match.events.filter(v=>v.kind==="viperSkinTick");assert.equal(damage.length,4);assert(damage.every(v=>v.source===hero.id&&v.rank===1));
  report.cases.push("two-vipers-share-target684-refresh-retaining-first-source-rank-and-independent-owner-actors");
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];target.key="viper";target.skills=[0,0,1,0];learnSkin(match,hero);learnSkin(match,target);kit.onDamage(match,target,hero,0,"pure");replay(match,100);assert.equal(match.events.filter(v=>v.kind==="viperSkinTick").length,4);assert.equal(target.skillState.viper.skins.length,0);
  report.cases.push("native-global-w3i-suppresses-mutual-corrosive-retaliation-during-original-fire-ticks");
 }
 for(let rank=1;rank<=3;rank++)for(const scepter of [false,true]){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,rank];if(scepter)hero.inventory=[{id:data.abilities.A080.scepter.nativeItem.id}];cast(match,hero,3,target);match.advance(2);const initial=[4000,6000,8000][rank-1];assert.equal(target.skillState.slows[0].moveBasisPoints,initial);for(let n=1;n<=5;n++){replay(match,19);assert.equal(target.skillState.slows[0].moveBasisPoints,Math.floor(initial*(5100-1000*(n-1))/5100));replay(match,1);const slow=target.skillState.slows[0],expected=Math.floor(initial*(5100-1000*n)/5100);assert.equal(slow.moveBasisPoints,expected);assert.equal(slow.attackBasisPoints,expected);}replay(match,1);assert(target.skillState.buffs.includes("B001"));replay(match,1);assert(!target.skillState.buffs.includes("B001"));
 }
 report.cases.push("native-static-aesh-dataD1-slow-recovery-steps-every-one-second-holds-between-steps-five-updates5100ms-expiry-and-replay");
 report.passed=true;
}finally{await writeFile(new URL("hooks.json",base),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
