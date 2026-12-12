import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {setAbilityCooldown}from "../cooldowns.mjs";
import {isPaused,isHexed}from "../status.mjs";
import {hasUnitAbility,isMagicImmune,isOrganicUnit,nativeTargetClassAllowed}from "../spell-protection.mjs";

function state(hero){hero.skillState??={};return hero.skillState.abaddon??={sequence:0,eventSequence:0,effects:[],shields:[],timers:[],borrowedRegistered:0,activeUntil:0};}
function ability(match,slot){return match.data.abilities[match.data.heroes.abaddon.abilities[slot]];}
function owners(match){return match.players.filter(hero=>hero?.key==="abaddon");}
function registration(match){const coordinator=owners(match)[0];return ++state(coordinator).eventSequence;}
function distanceSquared(a,b){const dx=a.x-b.x,dy=a.y-b.y;return dx*dx+dy*dy;}
function within(a,b,radius,strict=false){const limit=(radius*fixed)**2;return strict?distanceSquared(a,b)<limit:distanceSquared(a,b)<=limit;}
function classified(match,target,kind){return target.kind===kind||Boolean(target[kind]||match.blueprint(target).unitTypes?.includes(kind));}
function nativeLevel(match,target,id){const override=target.nativeAbilityLevels?.[id]??target.skillState?.nativeAbilityLevels?.[id];if(Number.isSafeInteger(override))return Math.max(0,override);if(target.removedNativeAbilities?.includes(id))return 0;const slot=match.data.heroes[target.key]?.abilities?.indexOf(id)??-1;return slot>=0?target.skills[slot]??0:hasUnitAbility(match,target,id)?1:0;}
function addBuff(target,id){target.skillState??={};target.skillState.buffs??=[];if(!target.skillState.buffs.includes(id))target.skillState.buffs.push(id);}
function removeBuff(target,id){for(const source of [target,target.skillState])if(source){for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"]){const values=source[key];if(Array.isArray(values))source[key]=values.filter(value=>value!==id);else if(values&&typeof values==="object")delete values[id];}if(source.nativeAbilityLevels)delete source.nativeAbilityLevels[id];}}
function setInteger(target,key,value){target.skillState??={};target.skillState.nativeIntegers??={};target.skillState.nativeIntegers[key]=value;}
function integer(target,key){return target.skillState?.nativeIntegers?.[key]??target.nativeIntegers?.[key]??0;}
function upgraded(match,hero){return hero.inventory?.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id))??false;}
function active(match,hero){return integer(hero,ability(match,3).activeKey)===1&&state(hero).activeUntil>match.frame;}
function explicitCleanse(match,target){
 const cleanse=ability(match,3).cleanse,current=target.skillState,negative=new Set();
 if(cleanse.removeNegativeBuffs!==false){
  for(const key of ["roots","silences","hexes","disarms","blinds","sleeps","slows","attackBonuses","armorBonuses","attackPercentBonuses"]){
   if(!current?.[key]?.length)continue;
   current[key]=current[key].filter(entry=>{
    if(!entry.buff||entry.dispellable===false||entry.positive===true)return true;
    if(key==="armorBonuses"&&!(entry.armorHundredths<0)||key==="attackBonuses"&&!(entry.damageHundredths<0)||key==="attackPercentBonuses"&&!(entry.damageBasisPoints<0))return true;
    negative.add(entry.buff);
    return false;
   });
  }
  if(target.stunBuff&&target.stunUntil>match.frame){
   negative.add(target.stunBuff);
   target.stunUntil=0;
   target.stunBuffUntil=0;
   delete target.stunBuff;
  }
  if(negative.has("Bslp")||target.sleepBuff&&negative.has(target.sleepBuff)){
   target.sleepUntil=0;
   delete target.sleepBuff;
  }
  for(const id of negative)removeBuff(target,id);
 }
 for(const id of cleanse.explicitAbilityIds)removeBuff(target,id);
}
function nativeClass(match,target,definition){const types=definition.targetTypes??[],native=match.blueprint(target),air=native.targetTypes?.includes("air"),ground=native.targetTypes?.includes("ground");return nativeTargetClassAllowed(match,target,definition,1)&&!classified(match,target,"structure")&&!hasUnitAbility(match,target,"Aloc")&&!target.invulnerable&&!(air&&!ground&&!types.includes("air")||ground&&!air&&!types.includes("ground"));}

function effect(match,hero,target,slot,art,durationMs=null){
 if(!art?.model)return 0;const current=state(hero),until=match.frame+ticks(durationMs??art.modelDurationMs),entry={serial:++current.sequence,target:target.id,x:target.x,y:target.y,slot,art,begin:match.frame,until,sustained:durationMs!==null,releaseAt:null};current.effects.push(entry);match.emit("skillEffect",{source:hero.id,target:target.id,skill:slot,model:art.model,attachment:art.attachment,sequence:art.sequence,durationMs:durationMs??art.modelDurationMs,persistent:true,phase:"abaddonOriginal",x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});return entry.serial;
}
function releaseEffect(match,hero,serial){const entry=state(hero).effects.find(value=>value.serial===serial);if(!entry||entry.releaseAt!==null)return;entry.releaseAt=match.frame;entry.until=match.frame+ticks(entry.art.nativeSequences.death?.durationMs??0);}
function timer(match,hero,fields){const current=state(hero);current.timers.push({serial:++current.sequence,at:match.frame+1,...fields});}
function guardHeal(match,hero,target,amount,reason){
 const definition=ability(match,3),before=target.hp;if(before<=definition.guard.strictLifeThresholdHundredths)return;const deficit=target.maxHp-before;if(amount>deficit){if(amount>=before){target.hp=target.maxHp;timer(match,hero,{kind:"heal",target:target.id,amount:amount-deficit,reason});}else timer(match,hero,{kind:"heal",target:target.id,amount,reason});}else target.hp+=amount;match.emit("abaddonQgi",{source:hero.id,target:target.id,reason,amount,hpBefore:before,hpAfter:target.hp});
}
function registerBorrowed(match,hero){if(!state(hero).borrowedRegistered)state(hero).borrowedRegistered=registration(match);}
function activateBorrowed(match,hero,automatic=false){
 const current=state(hero),definition=ability(match,3),rank=hero.skills[3];if(!rank)return;registerBorrowed(match,hero);const scepter=upgraded(match,hero),parameters=(scepter?definition.scepter:definition).levels[rank-1];current.activeUntil=match.frame+ticks(parameters.durationMs);setInteger(hero,definition.activeKey,1);setInteger(hero,definition.cooldownKey,1);setAbilityCooldown(hero,3,match.frame,match.frame+ticks(parameters.cooldownMs));current.timers.push({serial:++current.sequence,kind:"integer",target:hero.id,key:definition.activeKey,at:current.activeUntil},{serial:++current.sequence,kind:"integer",target:hero.id,key:definition.cooldownKey,at:hero.cooldowns[3]});explicitCleanse(match,hero);effect(match,hero,hero,3,definition.effect,parameters.durationMs);match.emit("abaddonBorrowedTime",{source:hero.id,skill:3,rank,scepter,automatic,durationMs:parameters.durationMs,cooldownMs:parameters.cooldownMs});
}
function coil(match,hero,target,rank){
 if(!target)return;const definition=ability(match,0);if(target.team!==hero.team&&definition.spellBlockBuffs.some(id=>hasUnitAbility(match,target,id))){match.emit("abaddonCoilBlocked",{source:hero.id,target:target.id,skill:0});return;}effect(match,hero,target,0,definition.effect);const before=target.hp;let amount=0;if(target.team===hero.team&&target.hp>definition.healingLifeThresholdHundredths)target.hp=Math.min(target.maxHp,target.hp+rank.healHundredths);else amount=match.damage(hero,target,rank.damageHundredths,"magic",definition.targetDamageProfile);timer(match,hero,{kind:"selfDamage",target:hero.id,amount:rank.selfDamageHundredths,rank:rank.rank});match.emit("abaddonCoil",{source:hero.id,target:target.id,skill:0,rank:rank.rank,healedHundredths:target.hp-before,amount});
}
function shieldExplosion(match,hero,target,rank,reason){
 const definition=ability(match,1),parameters=definition.levels[rank-1],hits=[];for(const victim of [...match.units.values()].sort((a,b)=>a.id-b.id)){if(victim.hp<=0||victim.team===hero.team||classified(match,victim,"structure")||nativeLevel(match,victim,definition.excludedMarker)!==definition.excludedMarkerLevel||!match.visibleTo(hero.team,victim)||!within(target,victim,definition.scriptRadius)||!nativeTargetClassAllowed(match,victim,definition.damageAbility,rank)||victim.invulnerable||isMagicImmune(match,victim)||hasUnitAbility(match,victim,"Aloc"))continue;effect(match,hero,victim,1,definition.damageAbility.effect);hits.push({target:victim.id,amount:match.damage(hero,victim,parameters.damageHundredths,"magic",{attack:false,ranged:true,attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_MAGIC"})});}match.emit("abaddonShieldBurst",{source:hero.id,target:target.id,skill:1,rank,reason,damageHundredths:parameters.damageHundredths,hits});
}
function endShield(match,hero,entry,reason){
 if(entry.complete)return;entry.complete=true;const target=match.units.get(entry.target),token=target?.skillState?.abaddonShield;if(token?.source===hero.id&&token.serial===entry.serial)delete target.skillState.abaddonShield;releaseEffect(match,hero,entry.effect);if(target)shieldExplosion(match,hero,target,entry.rank,reason);
}
function shield(match,hero,target,rank){
 if(!target)return;const old=target.skillState?.abaddonShield;if(old){const source=match.units.get(old.source),entry=source&&state(source).shields.find(value=>value.serial===old.serial);if(entry)endShield(match,source,entry,"recast");}explicitCleanse(match,target);const current=state(hero),token={source:hero.id,serial:++current.sequence,registration:registration(match),rank:rank.rank,remaining:rank.capacityHundredths,until:match.frame+ticks(rank.durationMs),effect:effect(match,hero,target,1,ability(match,1).effect,rank.durationMs)};target.skillState??={};target.skillState.abaddonShield=token;current.shields.push({...token,target:target.id,complete:false});match.emit("abaddonShield",{source:hero.id,target:target.id,skill:1,rank:rank.rank,capacityHundredths:rank.capacityHundredths});
}
function borrowedDamage(match,hero,target,amount){
 const definition=ability(match,3);if(active(match,hero)){if(target.id===hero.id){guardHeal(match,hero,target,amount,"borrowedFirst");guardHeal(match,hero,target,amount,"borrowedSecond");}else if(upgraded(match,hero)&&target.kind==="hero"&&!target.illusion&&!target.isIllusion&&target.team===hero.team&&within(target,hero,definition.scepter.radius,true)){const share=Math.floor(amount*definition.scepter.redirectBasisPoints/10000);guardHeal(match,hero,target,share,"scepterAlly");guardHeal(match,hero,hero,share,"scepterOwner");}}else if(target.id===hero.id&&integer(hero,definition.cooldownKey)!==1&&hero.hp<definition.autoLifeThresholdHundredths&&!hasUnitAbility(match,hero,definition.doomBuff))activateBorrowed(match,hero,true);
}
function shieldDamage(match,hero,entry,target,amount){
 const token=target.skillState?.abaddonShield;if(entry.complete||token?.source!==hero.id||token.serial!==entry.serial||integer(target,ability(match,3).activeKey)===1)return;const remaining=token.remaining;if(remaining<amount){guardHeal(match,hero,target,remaining,"shieldRemaining");endShield(match,hero,entry,"damage");}else if(amount>0){guardHeal(match,hero,target,amount,"shieldDamage");token.remaining-=amount;entry.remaining=token.remaining;}
}
function clearMark(match,target){const token=target.skillState?.abaddonFrostMark;if(!token)return;const source=match.units.get(token.source);if(source)releaseEffect(match,source,token.effect);removeBuff(target,ability(match,2).buff.id);target.skillState.slows=target.skillState.slows?.filter(value=>value.buff!==ability(match,2).buff.id)??[];delete target.skillState.abaddonFrostMark;}
function mark(match,hero,target){
 const definition=ability(match,2),rank=hero.skills[2];if(!rank||target.hp<=0||target.team===hero.team||!nativeClass(match,target,definition)||!isOrganicUnit(match,target)||isMagicImmune(match,target))return;clearMark(match,target);const parameters=definition.levels[rank-1],until=match.frame+ticks(parameters.durationMs);addBuff(target,definition.buff.id);target.skillState.abaddonFrostMark={source:hero.id,rank,until,nextUs:match.frame*50000+definition.poisonPeriodUs,damageHundredths:parameters.poisonDamageHundredthsPerSecond,effect:effect(match,hero,target,2,definition.buff,parameters.durationMs)};target.skillState.slows??=[];target.skillState.slows.push({source:hero.id,ability:definition.id,buff:definition.buff.id,stackGroup:definition.buff.id,until,moveBasisPoints:parameters.moveSlowBasisPoints,attackBasisPoints:parameters.attackSlowBasisPoints});match.emit("abaddonFrostMark",{source:hero.id,target:target.id,skill:2,rank,until});
}
function haste(match,attacker,target){
 const definition=ability(match,2),rank=nativeLevel(match,attacker,definition.id);if(!rank&&!hasUnitAbility(match,target,definition.buff.id))return;let captured=rank;if(rank)setInteger(target,definition.savedRankKey,rank);else captured=integer(target,definition.savedRankKey);if(target.team===attacker.team||captured<1||captured>definition.haste.levels.length||!isOrganicUnit(match,attacker)||!nativeClass(match,attacker,definition.haste))return;const parameters=definition.haste.levels[captured-1],until=match.frame+ticks(parameters.durationMs);addBuff(attacker,definition.haste.buff.id);attacker.skillState.abaddonFrostHaste={rank:captured,until};attacker.skillState.speedBonuses??=[];attacker.skillState.speedBonuses=attacker.skillState.speedBonuses.filter(value=>value.buff!==definition.haste.buff.id);attacker.skillState.speedBonuses.push({source:attacker.id,ability:definition.haste.id,buff:definition.haste.buff.id,stackGroup:definition.haste.buff.id,until,moveBasisPoints:parameters.moveBonusBasisPoints,attackBasisPoints:parameters.attackBonusBasisPoints});match.emit("abaddonFrostHaste",{source:attacker.id,target:target.id,skill:2,rank:captured,until});
}
function syncFrost(match){
 const definition=ability(match,2);for(const target of match.units.values()){const token=target.skillState?.abaddonFrostMark;if(token){if(target.hp<=0||token.until<=match.frame||!hasUnitAbility(match,target,definition.buff.id)||isMagicImmune(match,target))clearMark(match,target);else{while(token.nextUs<=match.frame*50000&&token.nextUs<token.until*50000){const atUs=token.nextUs;token.nextUs+=definition.poisonPeriodUs;const source=match.units.get(token.source);if(source&&token.damageHundredths>0)match.damage(source,target,token.damageHundredths,"magic",{attack:false,ranged:true,attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_POISON"});match.emit("abaddonFrostPoison",{source:token.source,target:target.id,skill:2,atUs,rawHundredths:token.damageHundredths});}}}const bonus=target.skillState?.abaddonFrostHaste;if(bonus&&(target.hp<=0||bonus.until<=match.frame||!hasUnitAbility(match,target,definition.haste.buff.id))){removeBuff(target,definition.haste.buff.id);target.skillState.speedBonuses=target.skillState.speedBonuses?.filter(value=>value.buff!==definition.haste.buff.id)??[];delete target.skillState.abaddonFrostHaste;}}
}

export const abaddonKit={
 target(slot){return ["unit","unit","passive","none"][slot];},
 canCast(match,hero,slot,target){if(slot===2)return false;if(slot===3)return true;if(!target||target.hp<=0||!match.visibleTo(hero.team,target)||!nativeClass(match,target,ability(match,slot)))return false;if(slot===0)return target.id!==hero.id&&!isMagicImmune(match,target)&&(target.team===hero.team||target.team>=0);return (target.team===hero.team||target.team<0)&&!isMagicImmune(match,target);},
 onCastStart(match,hero,order){const target=match.units.get(order.target);if(order.arg===1&&target&&hasUnitAbility(match,target,ability(match,1).doomBuff)){match.emit("abaddonShieldDoomRejected",{source:hero.id,target:order.target,skill:1});return false;}return true;},
 modifyRank(match,hero,slot,rank){return slot===3&&upgraded(match,hero)?{...rank,...ability(match,3).scepter.levels[rank.rank-1],nativeAbility:ability(match,3).scepter.ability,nativeRank:rank.rank,scepter:true}:rank;},
 onLearn(match,hero,slot){if(slot===3&&hero.skills[3]===1&&!hero.illusion&&!hero.isIllusion)registerBorrowed(match,hero);},
 onCast(match,hero,order,rank){if(order.arg===0)coil(match,hero,match.units.get(order.target),rank);else if(order.arg===1)shield(match,hero,match.units.get(order.target),rank);else if(order.arg===3)activateBorrowed(match,hero);},
 onAttackStart(match,attacker,target){haste(match,attacker,target);},
 onAttackHit(match,hero,target){mark(match,hero,target);},
 onSpellEffect(match,source,event){if(!ability(match,1).purgeAbilityIds.includes(event.ability))return;const target=match.units.get(event.target),token=target?.skillState?.abaddonShield,owner=token&&match.units.get(token.source),entry=owner&&state(owner).shields.find(value=>value.serial===token.serial);if(entry)endShield(match,owner,entry,"purgeSpell");},
 onBeforeLifeDamage(match,source,target,amount){const listeners=[];for(const hero of owners(match)){const current=state(hero);if(current.borrowedRegistered)listeners.push({hero,registration:current.borrowedRegistered,kind:"borrowed"});for(const entry of current.shields)if(!entry.complete&&entry.target===target.id)listeners.push({hero,registration:entry.registration,kind:"shield",entry});}listeners.sort((a,b)=>a.registration-b.registration);for(const listener of listeners)if(listener.kind==="borrowed")borrowedDamage(match,listener.hero,target,amount);else shieldDamage(match,listener.hero,listener.entry,target,amount);},
 onDamage(match,source,target,amount,type,context){if(!Number.isSafeInteger(context?.settlementHpBefore))throw Error("Abaddon requires synchronized settlement LIFE context");if(target.key==="abaddon"||target.skillState?.abaddonShield)match.emit("abaddonLifeSettlement",{source:source.id,target:target.id,amount,type,hpBefore:context.hpBefore,settlementHpBefore:context.settlementHpBefore,hpAfter:target.hp});},
 onUnitDeath(match,killer,target){clearMark(match,target);const haste=target.skillState?.abaddonFrostHaste;if(haste){removeBuff(target,ability(match,2).haste.buff.id);target.skillState.speedBonuses=target.skillState.speedBonuses?.filter(value=>value.buff!==ability(match,2).haste.buff.id)??[];delete target.skillState.abaddonFrostHaste;}},
 onTick(match,hero){
  const current=state(hero),ready=current.timers.filter(value=>value.at<=match.frame).sort((a,b)=>a.at-b.at||a.serial-b.serial);current.timers=current.timers.filter(value=>value.at>match.frame);for(const entry of ready){const target=match.units.get(entry.target);if(!target)continue;if(entry.kind==="integer")setInteger(target,entry.key,2);else if(entry.kind==="heal"){if(target.hp>0)target.hp=Math.min(target.maxHp,target.hp+entry.amount);match.emit("abaddonQgiDeferred",{source:hero.id,target:target.id,amount:entry.amount,reason:entry.reason,hp:target.hp});}else if(entry.kind==="selfDamage"){const amount=match.damage(hero,target,entry.amount,"magic",ability(match,0).selfDamageProfile);match.emit("abaddonCoilSelf",{source:hero.id,target:target.id,rank:entry.rank,rawHundredths:entry.amount,amount});}}for(const entry of current.shields)if(!entry.complete){const target=match.units.get(entry.target),token=target?.skillState?.abaddonShield;if(!target||token?.source!==hero.id||token.serial!==entry.serial){entry.complete=true;releaseEffect(match,hero,entry.effect);}else if(entry.until<=match.frame)endShield(match,hero,entry,"expiry");}current.shields=current.shields.filter(value=>!value.complete);if(owners(match)[0]?.id===hero.id)syncFrost(match);for(const entry of current.effects){const target=match.units.get(entry.target);if(target){entry.x=target.x;entry.y=target.y;}if(entry.releaseAt===null&&entry.until<=match.frame)releaseEffect(match,hero,entry.serial);}current.effects=current.effects.filter(value=>value.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(hero.hp<=0||hero.skillState?.channel||isPaused(match,hero)||isHexed(match,hero))return null;const threat=target&&target.team!==hero.team&&match.visibleTo(hero.team,target);if(hero.skills[3]&&match.canCast(hero,3)&&threat&&!active(match,hero)&&hero.hp*4<hero.maxHp*3)return {actor:hero.actor,type:"cast",arg:3,target:0};if(hero.skills[0]){const parameters=match.rank(hero,0),friends=[...match.units.values()].filter(value=>value.team===hero.team&&match.canCast(hero,0,value)&&within(hero,value,parameters.castRange)&&(value.maxHp-value.hp)>=parameters.healHundredths).sort((a,b)=>(b.maxHp-b.hp)-(a.maxHp-a.hp)||a.id-b.id),candidate=friends[0]??(threat&&match.canCast(hero,0,target)&&within(hero,target,parameters.castRange)?target:null);if(candidate)return {actor:hero.actor,type:"cast",arg:0,target:candidate.id};}if(hero.skills[1]&&threat){const parameters=match.rank(hero,1),candidate=[...match.units.values()].filter(value=>value.team===hero.team&&match.canCast(hero,1,value)&&!value.skillState?.abaddonShield&&!hasUnitAbility(match,value,ability(match,1).doomBuff)&&within(hero,value,parameters.castRange)&&within(value,target,700)).sort((a,b)=>a.hp*b.maxHp-b.hp*a.maxHp||a.id-b.id)[0];if(candidate)return {actor:hero.actor,type:"cast",arg:1,target:candidate.id};}return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.abaddon,result=[];if(!current)return result;for(const entry of current.effects){if(entry.until<=match.frame)continue;const target=match.units.get(entry.target),art=entry.art;let sequence=art.sequence,begin=entry.begin,phase="initial",loop=false;if(entry.releaseAt!==null){sequence="death";begin=entry.releaseAt;phase="release";}else if(entry.sustained&&art.nativeSequences.stand){const birth=ticks(art.nativeSequences.birth?.durationMs??0);if(match.frame>=entry.begin+birth){sequence="stand";begin=entry.begin+birth;phase="stand";loop=true;}}result.push({kind:target?"attachment":"ground",key:`abaddon:${hero.id}:effect:${entry.serial}:${phase}`,source:hero.id,target:target?entry.target:0,skill:entry.slot,model:art.model,attachment:art.attachment,sequence,loop,begin,until:entry.until,x:entry.x,y:entry.y,height:0,allowDead:true});}return result;
 },
};
