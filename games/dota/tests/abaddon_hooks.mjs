import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {worldPoint,ticks}from "../shared/simulation-units.mjs";
import {hasUnitAbility,isMagicImmune}from "../shared/spell-protection.mjs";
import {slowModifiers,speedModifiers}from "../shared/skill-modifiers.mjs";
import {applyStun,applyRoot,applyHex,isRooted,isHexed}from "../shared/status.mjs";
import {applyBlind,isBlinded}from "../shared/blind.mjs";
import {applyDisarm,isDisarmed}from "../shared/disarm.mjs";
import {applySilence,isSilenced}from "../shared/silence.mjs";

const output=new URL("../../../.local/dota/validation/abaddon/",import.meta.url);await mkdir(output,{recursive:true});
const report={passed:false,scope:"Abaddon source-faithful damage LIFE phase, strict shield, attack-start haste, delayed self-damage and checkpoint hooks",cases:[],nativeRuntimeObserved:false,selectableReady:false};await writeFile(new URL("hooks.json",output),JSON.stringify(report));
try{
 const {abaddonKit:kit}=await import("../shared/hero-kits/abaddon.mjs"),prepared=JSON.parse(await readFile(new URL("data.json",output))),data={...prepared,heroes:{abaddon:prepared.heroSpec}};
 function unit(id,team,kind="hero",x=200){return {id,key:id===1?"abaddon":"fixture",kind,team,actor:id===1?3:7,...worldPoint(x,0),hp:100000,maxHp:100000,mana:100000,maxMana:100000,skills:id===1?[1,1,1,1]:[0,0,0,0],cooldowns:[0,0,0,0],skillState:{},inventory:[],stunUntil:0,order:{type:"hold"},windup:null,definition:{id:id===1?"Udea":"fixture",unitTypes:[],targetTypes:["ground"],nativeAbilityIds:[],movementType:"foot",armorHundredths:0,moveSpeed:300,attackTimeMs:1700}};}
 function fixture(snapshot){
  const hero=unit(1,0,"hero",0),target=unit(2,1),ally=unit(3,0,"hero",100),match={data,frame:0,players:[hero,target,ally],units:new Map([[1,hero],[2,target],[3,ally]]),events:[]};
  Object.assign(match,{blueprint(value){return value.definition;},visibleTo(team,value){return value.team===team||!value.hidden&&!value.invisible;},emit(kind,fields){this.events.push({kind,...fields,frame:this.frame});},clearOrder(value){value.order=null;value.windup=null;},rank(value,slot){const rank=data.abilities[data.heroes[value.key].abilities[slot]].levels[value.skills[slot]-1];return kit.modifyRank?.(this,value,slot,rank)??rank;},canCast(value,slot,victim){return value.hp>0&&value.skills[slot]>0&&value.cooldowns[slot]<=this.frame&&kit.target(slot)!=="passive"&&kit.canCast(this,value,slot,victim);},
   damage(source,victim,raw,type,options={}){if(!victim||victim.hp<=0||victim.invulnerable||type==="magic"&&isMagicImmune(this,victim)&&!options.bypassMagicImmunity)return 0;const amount=type==="magic"&&victim.kind==="hero"?Math.floor(raw*75/100):raw,context=Object.freeze({hpBefore:victim.hp,maxHp:victim.maxHp,frame:this.frame});kit.onBeforeLifeDamage(this,source,victim,amount,type,context);const settlement=Object.freeze({...context,settlementHpBefore:victim.hp});victim.hp=Math.max(0,victim.hp-amount);kit.onDamage?.(this,source,victim,amount,type,settlement);this.emit("damage",{source:source.id,target:victim.id,amount,type,hpBefore:context.hpBefore,settlementHpBefore:settlement.settlementHpBefore});if(victim.hp===0)kit.onUnitDeath?.(this,source,victim);return amount;},
   advance(count=1){for(let n=0;n<count;n++){this.frame++;for(const owner of this.players)if(owner.key==="abaddon")kit.onTick(this,owner);}},snapshot(){return JSON.stringify({frame:this.frame,players:this.players.map(value=>value.id),units:[...this.units.values()],events:this.events});},
  });if(snapshot){const saved=JSON.parse(snapshot);Object.assign(match,{...saved,units:new Map(saved.units.map(value=>[value.id,value]))});match.players=saved.players.map(id=>match.units.get(id));}return {match,hero:match.players[0],target:match.players[1],ally:match.players[2]};
 }
 function cast(match,hero,slot,target=0){kit.onCast(match,hero,{arg:slot,target:target?.id??target},match.rank(hero,slot));}
 function replay(match,count){const peer=fixture(match.snapshot()).match;for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.snapshot(),peer.snapshot());}return peer;}
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture();hero.skills=[rank,0,0,0];const before=hero.hp;cast(match,hero,0,target);assert.equal(target.hp,100000-Math.floor([10000,15000,20000,25000][rank-1]*75/100));assert.equal(hero.hp,before);assert(kit.visuals(match,hero).some(value=>value.model===data.abilities.A0I3.effect.model));replay(match,1);assert.equal(hero.hp,before-Math.floor([7500,10000,12500,15000][rank-1]*75/100));ally.hp=20000;cast(match,hero,0,ally);assert.equal(ally.hp,20000+[10000,15000,20000,25000][rank-1]);
 }
 report.cases.push("four-coil-ranks-immediate100-150-200-250-target-and-next-frame75-100-125-150-magical-self-damage-original-effect-and-replay");
 for(const hp of [99,100,101]){const {match,hero,ally}=fixture();hero.skills=[1,0,0,0];ally.hp=hp;cast(match,hero,0,ally);assert.equal(ally.hp,hp>100?hp+10000:0);}
 {
  const {match,hero,target,ally}=fixture();assert(!kit.canCast(match,hero,0,hero));assert(kit.canCast(match,hero,0,target));assert(kit.canCast(match,hero,0,ally));target.skillState.buffs=[data.abilities.A0I3.spellBlockBuffs[0]];const before=target.hp;cast(match,hero,0,target);replay(match,1);assert.equal(target.hp,before);assert.equal(hero.hp,hero.maxHp);target.skillState.buffs=[];target.magicImmune=true;assert(!kit.canCast(match,hero,0,target));target.magicImmune=false;target.kind="structure";assert(!kit.canCast(match,hero,0,target));target.kind="hero";target.hidden=true;assert(!kit.canCast(match,hero,0,target));assert(!kit.canCast(match,hero,1,target));assert(!kit.canCast(match,hero,2,target));
 }
 report.cases.push("strict-one-hp-coil-heal-boundary-native-notself-and-three-nni-shields-gate-entire-script-without-self-cost");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture();hero.skills=[0,rank,0,0];cast(match,hero,1,ally);const capacity=[11000,14000,17000,20000][rank-1];match.damage(target,ally,capacity,"pure");assert.equal(ally.hp,100000-capacity);assert.equal(ally.skillState.abaddonShield.remaining,0);replay(match,1);assert.equal(ally.hp,100000);match.damage(target,ally,0,"pure");assert(ally.skillState.abaddonShield);const before=target.hp;match.damage(target,ally,1,"pure");assert.equal(ally.skillState.abaddonShield,undefined);assert.equal(target.hp,before-Math.floor(capacity*75/100));assert.equal(ally.hp,99999);
 }
 report.cases.push("all-four-shield-capacities-strict-equal-keeps-zero-shield-zero-damage-keeps-it-and-next-positive-breaks-with-full-rank-native-magic-damage");
 {
  const {match,hero,target,ally}=fixture();hero.skills=[0,1,0,0];ally.hp=50000;cast(match,hero,1,ally);match.damage(target,ally,11001,"pure");assert.equal(ally.hp,49999);assert(!ally.skillState.abaddonShield);assert.equal(target.hp,91750);replay(match,1);assert.equal(ally.hp,49999);
 }
 {
  const {match,hero,target,ally}=fixture();hero.skills=[0,1,0,0];Object.assign(target,worldPoint(800,0));const outside=unit(4,1,"hero",800),hidden=unit(5,1,"hero",200),mechanical=unit(6,1,"hero",200),marker=unit(7,1,"hero",200),building=unit(8,1,"structure",200);outside.x++;hidden.hidden=true;mechanical.mechanical=true;marker.skillState.nativeAbilityLevels={A04R:2};for(const value of [outside,hidden,mechanical,marker,building])match.units.set(value.id,value);cast(match,hero,1,ally);replay(match,300);assert(!ally.skillState.abaddonShield);assert.equal(target.hp,91750);for(const value of [outside,hidden,mechanical,marker,building])assert.equal(value.hp,100000);
 }
 report.cases.push("shield11001-versus11000-pre-life-offset-and15second700-equal-adjacent-visible-alive-organic-marker-zero-original-explosion");
 {
  const {match,hero,target,ally}=fixture();hero.skills=[0,1,0,0];ally.skillState.foreignPrivate={serial:17};ally.skillState.buffs=["foreignBuff",data.cleanse.explicitAbilityIds[0]];cast(match,hero,1,ally);assert.deepEqual(ally.skillState.foreignPrivate,{serial:17});assert(hasUnitAbility(match,ally,"foreignBuff"));assert(!hasUnitAbility(match,ally,data.cleanse.explicitAbilityIds[0]));const previous=target.hp;cast(match,hero,1,ally);assert.equal(target.hp,previous-8250);kit.onSpellEffect(match,target,{ability:data.abilities.A0MF.purgeAbilityIds[0],target:ally.id});assert(!ally.skillState.abaddonShield);assert.equal(target.hp,previous-16500);ally.skillState.buffs.push("BNdo");assert.equal(kit.onCastStart(match,hero,{arg:1,target:ally.id},match.rank(hero,1)),false);
 }
 report.cases.push("recast-and-e31-purge-trigger-old-shield-first-doom-start-veto-and-explicit-du1-removal-preserving-foreign-private-state");
 for(const method of ["shield","manual","automatic"]){
  const {match,hero,target,ally}=fixture(),victim=method==="shield"?ally:hero;
  victim.definition.weaponType="normal";
  assert(applyRoot(match,victim,3000,"B017"));
  assert(applyStun(match,victim,3000,"BPSE"));
  assert(applyDisarm(match,victim,3000,"Bdis"));
  assert(applyBlind(match,victim,3000,"Bbli"));
  assert(applySilence(match,victim,3000,"Bsil"));
  assert(applyHex(match,victim,3000,"Bhex",{form:{model:"critter",moveSpeed:100}}));
  const current=victim.skillState;
  current.buffs.push("B066","Bslp","Barm","Bpos","B065","Bxxx","Bfix");
  current.sleeps=[{buff:"Bslp",until:60}];victim.sleepUntil=60;
  current.speedBonuses=[{buff:"B065",attackBasisPoints:2000,until:60}];
  current.slows=[{buff:"B066",moveBasisPoints:1800,until:60},{buff:"Bfix",moveBasisPoints:200,until:60,dispellable:false},{ability:"script",moveBasisPoints:100,until:60}];
  current.armorBonuses=[{buff:"Barm",armorHundredths:-100,until:60},{buff:"Bpos",armorHundredths:500,until:60}];
  current.pauses=[{token:"other-caster"}];current.unknown={id:21};
  assert(isRooted(match,victim)&&isHexed(match,victim)&&isDisarmed(match,victim)&&isBlinded(match,victim)&&isSilenced(match,victim));
  if(method==="shield")cast(match,hero,1,ally);
  else if(method==="manual")cast(match,hero,3);
  else{hero.hp=30000;kit.onLearn(match,hero,3);match.damage(target,hero,100,"pure");}
  assert(!isRooted(match,victim)&&!isHexed(match,victim)&&!isDisarmed(match,victim)&&!isBlinded(match,victim)&&!isSilenced(match,victim));
  assert.deepEqual([victim.stunUntil,victim.stunBuffUntil,victim.sleepUntil],[0,0,0]);
  assert.deepEqual(current.buffs,["Bpos","B065","Bxxx","Bfix"]);assert.equal(current.armorBonuses.length,1);assert.equal(current.armorBonuses[0].armorHundredths,500);
  assert.deepEqual(slowModifiers(victim,match.frame).movement,[200,100]);assert.equal(speedModifiers(victim,match.frame).attack,2000);
  assert.deepEqual(current.pauses,[{token:"other-caster"}]);assert.deepEqual(current.unknown,{id:21});replay(match,1);
 }
 report.cases.push("DO4-D94-negative-only-native-control-removal-shield-manual-auto-keeps-positive-unknown-and-undispellable-markers");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture();hero.skills=[0,0,rank,0];kit.onAttackStart(match,hero,target);assert.equal(speedModifiers(hero,match.frame).attack,rank*1000);assert.equal(speedModifiers(hero,match.frame).move,1500);assert.equal(target.skillState.nativeIntegers[203],rank);assert(!hasUnitAbility(match,target,"B066"));kit.onAttackHit(match,hero,target,{amount:10000},10000);assert(hasUnitAbility(match,target,"B066"));assert.equal(slowModifiers(target,match.frame).attack,rank*500);kit.onAttackStart(match,ally,target);assert.equal(speedModifiers(ally,match.frame).attack,rank*1000);const checksum=match.snapshot();kit.visuals(match,hero);assert.equal(match.snapshot(),checksum);replay(match,49);assert(hasUnitAbility(match,target,"B066"));replay(match,1);assert(!hasUnitAbility(match,target,"B066"));assert.equal(target.skillState.nativeIntegers[203],rank);assert.equal(speedModifiers(ally,match.frame).move,1500);replay(match,40);assert.equal(speedModifiers(ally,match.frame).move,0);assert(!hasUnitAbility(match,ally,"B065"));
 }
 report.cases.push("four-frostmourne-attack-start-haste-survives-cancel-mark-only-on-successful-hit203-handoff-to-allied-attacker-and2500versus4500ms-deadlines");
 for(const scepter of [false,true])for(let rank=1;rank<=3;rank++){
  const {match,hero,target,ally}=fixture();hero.skills=[0,0,0,rank];hero.hp=50000;if(scepter)hero.inventory=[{id:data.abilities.A0NS.scepter.itemIds[0]}];cast(match,hero,3);assert.equal(hero.skillState.nativeIntegers[4250],1);assert.equal(hero.skillState.nativeIntegers[4251],1);assert.equal(hero.cooldowns[3],ticks([60000,50000,40000][rank-1]));match.damage(target,hero,10000,"pure");assert.equal(hero.hp,60000);const damage=match.events.findLast(value=>value.kind==="damage");assert.equal(damage.settlementHpBefore,70000);assert.equal(damage.hpBefore,50000);ally.hp=50000;match.damage(target,ally,10000,"pure");assert.equal(ally.hp,scepter?43500:40000);assert.equal(hero.hp,scepter?63500:60000);const duration=(scepter?[5000,6000,7000]:[4000,5000,6000])[rank-1];replay(match,ticks(duration)-1);assert.equal(hero.skillState.nativeIntegers[4250],1);replay(match,1);assert.equal(hero.skillState.nativeIntegers[4250],2);assert.equal(hero.skillState.nativeIntegers[4251],1);
 }
 report.cases.push("six-borrowed-ranks-original-qgi-twice-before-life-settlement-five-six-seven-scepter-and-allied-35percent-not-recursive-damage");
 for(const hp of [39999,40000,40001]){
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];hero.hp=hp;kit.onLearn(match,hero,3);match.damage(target,hero,10000,"pure");assert.equal(hero.hp,hp-10000);assert.equal(hero.skillState.nativeIntegers?.[4250]===1,hp<40000);if(hp<40000){match.damage(target,hero,10000,"pure");assert.equal(hero.hp,hp);}
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];hero.hp=39999;hero.skillState.buffs=["BNdo"];kit.onLearn(match,hero,3);match.damage(target,hero,10000,"pure");assert.notEqual(hero.skillState.nativeIntegers?.[4250],1);hero.skillState.buffs=[];hero.hp=100000;cast(match,hero,3);match.damage(target,hero,10000,"pure");assert.equal(hero.hp,90000);replay(match,1);assert.equal(hero.hp,100000);hero.hp=100;match.damage(target,hero,1,"pure");assert.equal(hero.hp,99);
 }
 report.cases.push("39999-40000-40001-strict-auto-boundary-trigger-damage-is-not-converted-doom-veto-qgi-full-life-deferred-and-strict100life-gate");
 for(const delta of [-1,0,1]){
  const {match,hero,target,ally}=fixture();hero.skills=[0,0,0,1];hero.inventory=[{id:data.abilities.A0NS.scepter.itemIds[0]}];hero.hp=50000;ally.hp=50000;Object.assign(ally,worldPoint(900,0));ally.x+=delta;cast(match,hero,3);match.damage(target,ally,10000,"pure");assert.equal(ally.hp,delta<0?43500:40000);assert.equal(hero.hp,delta<0?53500:50000);
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,1,0,1];cast(match,hero,1,hero);cast(match,hero,3);const before=hero.skillState.abaddonShield.remaining;hero.hp=50000;match.damage(target,hero,10000,"pure");assert.equal(hero.hp,60000);assert.equal(hero.skillState.abaddonShield.remaining,before);replay(match,1);assert.equal(hero.hp,60000);
 }
 report.cases.push("900strict-fixed256-neighbors-scepter-shares-only-heroes-and-borrowed-active-prevents-shield-consumption");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,1,0];hero.magicImmune=true;kit.onAttackStart(match,hero,target);assert.equal(speedModifiers(hero,match.frame).attack,1000);assert(hasUnitAbility(match,hero,"B065"));
 }
 {
  const {match,hero,target,ally}=fixture(),other=unit(4,0,"hero",0);other.key="abaddon";other.skills=[0,4,4,0];match.units.set(other.id,other);match.players.push(other);hero.skills=[0,1,1,0];kit.onAttackStart(match,hero,target);kit.onAttackHit(match,hero,target);kit.onAttackStart(match,other,target);kit.onAttackHit(match,other,target);assert.equal(target.skillState.abaddonFrostMark.source,other.id);assert.equal(slowModifiers(target,match.frame).attack,2000);assert.equal(target.skillState.slows.filter(value=>value.buff==="B066").length,1);assert.equal(target.skillState.nativeIntegers[203],4);cast(match,hero,1,ally);replay(match,100);cast(match,other,1,ally);replay(match,200);assert.equal(ally.skillState.abaddonShield.source,other.id);assert.equal(ally.skillState.abaddonShield.remaining,20000);replay(match,100);assert(!ally.skillState.abaddonShield);
 }
 report.cases.push("friendly-native-bloodlust-admits-magicimmune-attacker-and-multiple-abaddon-latest-marks-and-shields-ignore-stale-source-expiry");
 {
  const {match,hero,target,ally}=fixture();hero.skills=[0,1,0,0];cast(match,hero,1,ally);ally.hp=0;kit.onUnitDeath(match,target,ally);assert(ally.skillState.abaddonShield);assert.equal(target.hp,100000);replay(match,300);assert(!ally.skillState.abaddonShield);assert.equal(target.hp,91750);
 }
 {
  const {match,hero,target}=fixture(),detached=unit(4,0,"creep",100);hero.skills=[0,1,0,0];match.units.set(detached.id,detached);cast(match,hero,1,detached);match.units.delete(detached.id);replay(match,1);assert.equal(hero.skillState.abaddon.shields.length,0);assert.equal(target.hp,100000);
 }
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];cast(match,hero,3);const context=Object.freeze({hpBefore:99,maxHp:100000,frame:match.frame});hero.hp=60000;kit.onBeforeLifeDamage(match,target,hero,20000,"pure",context);assert.equal(hero.hp,100000);const settlement=Object.freeze({...context,settlementHpBefore:hero.hp});hero.hp-=20000;kit.onDamage(match,target,hero,20000,"pure",settlement);const event=match.events.findLast(value=>value.kind==="abaddonLifeSettlement");assert.equal(event.hpBefore,99);assert.equal(event.settlementHpBefore,100000);assert.equal(event.hpAfter,80000);
 }
 report.cases.push("shield-death-has-no-invented-burst-removal-cleans-handle-and-before-life-reads-synchronized-current-life-not-stale-hpBefore");
 {
  const {match,hero,target}=fixture();hero.skills=[0,0,0,1];hero.hp=39999;kit.onLearn(match,hero,3);match.damage(target,hero,1,"pure");replay(match,1199);hero.hp=39999;match.damage(target,hero,1,"pure");assert.equal(hero.skillState.nativeIntegers[4250],2);assert.equal(hero.skillState.nativeIntegers[4251],1);replay(match,1);assert.equal(hero.skillState.nativeIntegers[4251],2);hero.hp=39999;match.damage(target,hero,1,"pure");assert.equal(hero.skillState.nativeIntegers[4250],1);
 }
 report.cases.push("automatic-borrowed-cooldown-native4251-one-before-and-two-at60second-deadline-without-resetting-checkpoint-state");
 for(const [skills,slot]of [[[1,0,0,0],0],[[0,1,0,0],1],[[0,0,0,1],3]]){
  const {match,hero,target}=fixture();hero.skills=skills;hero.hp=50000;const order=kit.aiOrder(match,hero,target);assert.equal(order.arg,slot);assert.equal(order.actor,3);assert(slot!==1||match.units.get(order.target).team===hero.team);
 }
 report.cases.push("three-active-ai-slots-use-seat3-faction0-and-own-human-rule-admission");report.passed=true;
}finally{await writeFile(new URL("hooks.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
