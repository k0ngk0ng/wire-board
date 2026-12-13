import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {isPaused,isHexed}from "../status.mjs";
import {applySilence}from "../silence.mjs";
import {hasUnitAbility,isMagicImmune,isOrganicUnit,isLocustUnit,nativeTargetClassAllowed,captureSpellBlock}from "../spell-protection.mjs";
import {speedModifiers,slowModifiers}from "../skill-modifiers.mjs";

function ability(match,slot){return match.data.abilities[match.data.heroes.bloodseeker.abilities[slot]];}
function state(hero){hero.skillState??={};return hero.skillState.bloodseeker??={sequence:0,rages:[],rites:[],ruptures:[],effects:[],silenceEffects:[],rageGuard:true,thirst:null};}
function owners(match){return match.players.filter(value=>value?.key==="bloodseeker").sort((a,b)=>a.id-b.id);}
function time(match){return match.frame*50000;}
function within(a,b,radius){const dx=a.x-b.x,dy=a.y-b.y,limit=radius*fixed;return dx*dx+dy*dy<=limit*limit;}
function classified(match,target,kind){return Boolean(target[kind]||target.kind===kind||match.blueprint(target).unitTypes?.includes(kind));}
function rawType(match,target){return match.blueprint(target).id??target.key;}
function alive(match,target){return Boolean(target&&target.hp>0&&match.units.has(target.id)&&!target.removed&&rawType(match,target));}
function originalOwner(target){const native=target.nativePlayerId??target.originalPlayerId;if(Number.isSafeInteger(native))return "native:"+native;const actor=target.ownerActor??target.actor;return Number.isSafeInteger(actor)?"actor:"+actor:"map:"+target.team;}
function integer(target,key){return target.skillState?.nativeIntegers?.[key]??target.nativeIntegers?.[key]??0;}
function setInteger(target,key,value){target.skillState??={};target.skillState.nativeIntegers??={};target.skillState.nativeIntegers[key]=value;}
function addValue(target,key,id){target[key]??=[];if(Array.isArray(target[key])){if(!target[key].includes(id))target[key].push(id);}else target[key][id]=true;}
function addBuff(target,id){target.skillState??={};addValue(target.skillState,"buffs",id);}
function removeValue(target,id){for(const current of [target,target.skillState])if(current)for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"]){const values=current[key];if(Array.isArray(values))current[key]=values.filter(value=>value!==id);else if(values&&typeof values==="object")delete values[id];}if(target.skillState?.nativeAbilityLevels)delete target.skillState.nativeAbilityLevels[id];}
function addAbility(target,id,rank=1){addValue(target,"nativeAbilities",id);target.skillState??={};target.skillState.nativeAbilityLevels??={};target.skillState.nativeAbilityLevels[id]=rank;}
function nativeRank(match,target,slot){const id=ability(match,slot).id,explicit=target.skillState?.nativeAbilityLevels?.[id]??target.nativeAbilityLevels?.[id];return Number.isSafeInteger(explicit)?explicit:target.key==="bloodseeker"?target.skills[slot]??0:0;}
function scriptCandidate(match,hero,target,definition){return alive(match,target)&&target.team!==hero.team&&!classified(match,target,"structure")&&!hasUnitAbility(match,target,definition.excludedMarker)&&(!classified(match,target,"ancient")||definition.ancientExceptions.includes(rawType(match,target)));}
function nativeTarget(match,target){return alive(match,target)&&!target.invulnerable&&!classified(match,target,"structure")&&!isLocustUnit(match,target)&&isOrganicUnit(match,target);}
function disableHelp(match,hero,target){const key=ability(match,0).disableHelpKey;return target!==hero&&target.team===hero.team&&Boolean(target.disableHelp||target.skillState?.disableHelp||target.skillState?.nativePlayerBooleans?.[key]||match.playerNativeBooleans?.[target.ownerActor??target.actor]?.[key]);}

function effect(match,hero,target,slot,art,until=null,point=null){
 if(!art?.model)return 0;const current=state(hero),position=point??target,entry={serial:++current.sequence,target:point?0:target.id,x:position.x,y:position.y,slot,art,begin:match.frame,until:until??match.frame+ticks(art.modelDurationMs),sustained:until!==null,releaseAt:null};current.effects.push(entry);match.emit("skillEffect",{source:hero.id,target:entry.target,skill:slot,model:art.model,attachment:art.attachment,sequence:art.sequence,persistent:true,phase:"bloodseekerOriginal",durationMs:entry.until===Number.MAX_SAFE_INTEGER?0:(entry.until-entry.begin)*50,x:Math.round(entry.x/fixed),y:Math.round(entry.y/fixed)});return entry.serial;
}
function release(match,hero,serial){const entry=state(hero).effects.find(value=>value.serial===serial);if(!entry||entry.releaseAt!==null)return;entry.releaseAt=match.frame;entry.until=match.frame+ticks(entry.art.nativeSequences.death?.durationMs??0);}
function sound(match,hero,slot,key,point){match.emit("skillSound",{source:hero.id,skill:slot,key,global:false,x:Math.round(point.x/fixed),y:Math.round(point.y/fixed),z:0,volume:127});}
function proxy(match,hero,owner,point,slot){
 const skill=ability(match,slot),definition=skill.proxy??ability(match,0).proxy;
 const record=match.spawnSummoned(owner,definition,[point.x/fixed,point.y/fixed],{ability:skill.id,controllable:false});
 record.idleAggro=false;
 if(owner.ownerActor===undefined&&owner.actor===undefined)delete record.ownerActor;
 if(owner.kind!=="hero"&&owner.ownerHeroId===undefined){
  delete record.ownerHeroId;
  delete record.owner;
 }
 if(Number.isSafeInteger(owner.nativePlayerId))record.nativePlayerId=owner.nativePlayerId;
 if(Number.isSafeInteger(owner.originalPlayerId))record.originalPlayerId=owner.originalPlayerId;
 match.emit("bloodseekerProxy",{source:hero.id,proxy:record.id,skill:slot,rawType:definition.id,ownerActor:record.ownerActor??null,originalOwner:originalOwner(owner),x:Math.round(point.x/fixed),y:Math.round(point.y/fixed)});
 return record;
}
function endRage(match,hero,entry,reason){if(entry.complete)return;entry.complete=true;for(const serial of entry.effects)release(match,hero,serial);match.emit("bloodrageEnd",{source:hero.id,target:entry.target,skill:0,serial:entry.serial,reason});}
function bloodrage(match,hero,target,rank){
 if(!target||!classified(match,hero,"hero")||disableHelp(match,hero,target)||captureSpellBlock(match,hero,target,0))return;const definition=ability(match,0),current=state(hero),until=match.frame+ticks(rank.durationMs);proxy(match,hero,target,target,0);const entry={serial:++current.sequence,target:target.id,until,watched:[...match.units.values()].filter(value=>alive(match,value)&&!classified(match,value,"structure")&&!hasUnitAbility(match,value,definition.excludedMarker)&&within({x:0,y:0},value,definition.watcherRadius)).sort((a,b)=>a.id-b.id).map(value=>value.id),effects:definition.effects.map(art=>effect(match,hero,target,0,art,until)),complete:false};current.rages.push(entry);match.emit("bloodrage",{source:hero.id,target:target.id,skill:0,rank:rank.rank,serial:entry.serial,until,watched:entry.watched});
}
function observeDamage(match,source,target,amount){
 const guardHero=owners(match)[0];if(!guardHero||!state(guardHero).rageGuard)return;for(const hero of owners(match)){const definition=ability(match,0);for(const entry of state(hero).rages){if(entry.complete||entry.until<=match.frame||!entry.watched.includes(target.id)||entry.target!==source.id&&entry.target!==target.id)continue;const rank=nativeRank(match,hero,0),raw=Math.floor(amount*(definition.amplificationBaseBasisPoints+definition.amplificationPerRankBasisPoints*rank)/10000);state(guardHero).rageGuard=false;let dealt;try{dealt=match.damage(source,target,raw,"pure",definition.nativeDamageProfile);}finally{state(guardHero).rageGuard=true;}match.emit("bloodrageExtra",{source:hero.id,target:target.id,damageSource:source.id,skill:0,serial:entry.serial,rank,eventDamageHundredths:amount,damageHundredths:raw,amount:dealt});}}
}
function heal(match,hero,target,raw,entry,branch){if(!target)return;const before=target.hp;target.hp=Math.min(target.maxHp,target.hp+raw);effect(match,hero,target,0,ability(match,0).healEffect);match.emit("bloodrageHeal",{source:hero.id,target:target.id,skill:0,serial:entry.serial,branch,healHundredths:raw,healed:target.hp-before});}
function rageDeath(match,killer,victim){
 for(const hero of owners(match)){const definition=ability(match,0),current=state(hero);for(const entry of current.rages){if(entry.complete||entry.until<=match.frame||!entry.watched.includes(victim.id))continue;const target=match.units.get(entry.target);if(killer?.id===entry.target||victim.id===entry.target)heal(match,hero,killer,Math.floor(victim.maxHp*definition.deathHealBasisPoints/10000),entry,"killer-or-target-death");else if(target&&killer&&originalOwner(killer)===originalOwner(target)&&hasUnitAbility(match,killer,definition.excludedMarker))heal(match,hero,target,Math.floor(target.maxHp*definition.deathHealBasisPoints/10000),entry,"same-original-owner-marker-killer");if(victim.id===entry.target)endRage(match,hero,entry,"target-death");}current.rages=current.rages.filter(value=>!value.complete);}
}

function bloodRite(match,hero,order){const definition=ability(match,1),point=worldPoint(order.x,order.y),current=state(hero);current.rites.push({serial:++current.sequence,...point,atUs:time(match)+definition.delayUs,complete:false});match.reveal(hero,point,definition.fogRadius,definition.delayUs/1000,{fly:true,ability:definition.id});effect(match,hero,hero,1,definition.castEffect,null,point);sound(match,hero,1,definition.soundKeys.cast,point);}
function riteResolve(match,hero,entry){
 entry.complete=true;const definition=ability(match,1),rank=nativeRank(match,hero,1),carrier=proxy(match,hero,hero,entry,1),silence=definition.silence,nativeRankValue=Math.max(1,Math.min(silence.levels.length,rank)),values=silence.levels[nativeRankValue-1],silenced=[],hits=[];addAbility(carrier,silence.ability,nativeRankValue);for(const target of [...match.units.values()].sort((a,b)=>a.id-b.id))if(target.team!==hero.team&&nativeTarget(match,target)&&!isMagicImmune(match,target)&&nativeTargetClassAllowed(match,target,silence,nativeRankValue)&&within(entry,target,silence.radius)){const duration=target.kind==="hero"||target.illusion||target.isIllusion?values.durationMs:values.unitDurationMs;if(applySilence(match,target,duration,silence.buff.id,{source:hero.id,ability:silence.ability,allowMagicImmune:false,interruptSpells:true})){const until=match.frame+ticks(duration),serial=effect(match,hero,target,1,silence.buff,until);state(hero).silenceEffects.push({target:target.id,serial,until});silenced.push(target.id);}}effect(match,hero,hero,1,silence.nativeEffect,null,entry);match.emit("bloodRiteSilenceOrder",{source:hero.id,proxy:carrier.id,skill:1,ability:silence.ability,rank,simulatedNativeRank:nativeRankValue,order:"silence",targets:silenced,x:Math.round(entry.x/fixed),y:Math.round(entry.y/fixed)});const raw=definition.damageBaseHundredths+definition.damagePerRankHundredths*rank;for(const target of [...match.units.values()].sort((a,b)=>a.id-b.id))if(scriptCandidate(match,hero,target,definition)&&within(entry,target,definition.damageRadius)){const amount=match.damage(hero,target,raw,"magic",definition.nativeDamageProfile);hits.push({target:target.id,amount});}sound(match,hero,1,definition.soundKeys.impact,entry);for(const [x,y]of definition.impactOffsets)effect(match,hero,hero,1,definition.impactEffect,null,{x:entry.x+x*fixed,y:entry.y+y*fixed});match.emit("bloodRiteResolve",{source:hero.id,skill:1,serial:entry.serial,rank,damageHundredths:raw,hits,silenced,sourceAtUs:entry.atUs});
}

function gcd(a,b){while(b){const remainder=a%b;a=b;b=remainder;}return a;}
function missingLifeStacks(targets,rank,maximum){let numerator=0n,denominator=1n;for(const target of targets){const life=BigInt(target.maxHp),missing=life-BigInt(target.hp);numerator=numerator*life+missing*denominator;denominator*=life;const divisor=gcd(numerator<0n?-numerator:numerator,denominator);numerator/=divisor;denominator/=divisor;}const value=numerator*BigInt(rank)*2n/denominator;return Math.max(0,Math.min(maximum,Number(value)));}
function invisibleBySource(match,target){return ability(match,2).invisibilityAbilities.some(id=>hasUnitAbility(match,target,id));}
function threshold(target,basisPoints,comparison){const value=BigInt(target.hp)*10000n,boundary=BigInt(target.maxHp)*BigInt(basisPoints);return comparison==="below"?value<boundary:value>boundary;}
function clearDetection(match,hero,target){const definition=ability(match,2);removeValue(target,definition.detection.buff);if(target.skillState?.trueSightReveals)target.skillState.trueSightReveals=target.skillState.trueSightReveals.filter(value=>value.source!==hero.id||value.ability!==definition.id);}
function thirstBonuses(match,hero,stacks){
 const definition=ability(match,2),current=state(hero).thirst,damage=stacks*definition.damagePerStackHundredths/100;for(const [index,native]of definition.damageAbilities.entries())if((Math.floor(damage/2**index)%2)===1)addAbility(hero,native.id);else removeValue(hero,native.id);if(stacks===0)removeValue(hero,definition.buff.id);for(const [index,native]of definition.auraAbilities.entries())if(index+1===stacks){if(!hasUnitAbility(match,hero,native.id)){removeValue(hero,definition.buff.id);addAbility(hero,native.id);}}else removeValue(hero,native.id);const selected=definition.auraAbilities.find(native=>hasUnitAbility(match,hero,native.id)),bonus=definition.damageAbilities.filter(native=>hasUnitAbility(match,hero,native.id)).reduce((total,native)=>total+native.damageHundredths,0);hero.skillState.attackBonuses=hero.skillState.attackBonuses?.filter(value=>value.ability!==definition.id)??[];hero.skillState.speedBonuses=hero.skillState.speedBonuses?.filter(value=>value.ability!==definition.id)??[];if(bonus)hero.skillState.attackBonuses.push({source:hero.id,ability:definition.id,stackGroup:definition.id,until:Number.MAX_SAFE_INTEGER,damageHundredths:bonus});if(selected){addBuff(hero,definition.buff.id);hero.skillState.speedBonuses.push({source:hero.id,ability:definition.id,buff:definition.buff.id,stackGroup:definition.buff.id,until:Number.MAX_SAFE_INTEGER,moveBasisPoints:selected.moveBasisPoints});if(!current.auraEffect)current.auraEffect=effect(match,hero,hero,2,definition.buff,Number.MAX_SAFE_INTEGER);}else{removeValue(hero,definition.buff.id);release(match,hero,current.auraEffect);current.auraEffect=0;}if(stacks<definition.speedGateMinimumStacks)removeValue(hero,definition.speedGateAbility);else addAbility(hero,definition.speedGateAbility);setInteger(hero,definition.nativeIntegerKey,stacks);current.stacks=stacks;
}
function thirstPulse(match,hero,atUs){
 const definition=ability(match,2),current=state(hero).thirst;
 const targets=[...match.units.values()].filter(target=>
  scriptCandidate(match,hero,target,definition)&&classified(match,target,"hero")&&
  !target.illusion&&!target.isIllusion&&within(hero,target,definition.radius)
 ).sort((a,b)=>a.id-b.id);
 const eligible=alive(match,hero),rank=nativeRank(match,hero,2);
 const stacks=eligible?missingLifeStacks(targets,rank,definition.maximumStacks):0;
 for(const target of targets){
  if(eligible&&!current.tracked.includes(target.id)&&threshold(target,definition.visionEntryBasisPoints,"below"))current.tracked.push(target.id);
 }
 for(const id of [...current.tracked]){
  const target=match.units.get(id);
  if(!target||!eligible||!targets.includes(target)||threshold(target,definition.visionEntryBasisPoints,"above")||
     invisibleBySource(match,target)&&threshold(target,definition.invisibleExitBasisPoints,"above")){
   current.tracked=current.tracked.filter(value=>value!==id);
   if(target)clearDetection(match,hero,target);
  }
 }
 for(const id of current.tracked){
  const target=match.units.get(id);
  if(!invisibleBySource(match,target))clearDetection(match,hero,target);
  else if(!hasUnitAbility(match,target,definition.detection.buff)&&!definition.detection.blockedBuffs.some(buff=>hasUnitAbility(match,target,buff))){
   const source=proxy(match,hero,hero,target,2);
   addAbility(source,definition.detection.ability);
   addBuff(target,definition.detection.buff);
   match.emit("bloodseekerThirstDetection",{source:hero.id,proxy:source.id,target:id,skill:2,ability:definition.detection.ability,orderId:852625});
  }
 }
 thirstBonuses(match,hero,stacks);
 match.emit("bloodseekerThirst",{source:hero.id,skill:2,rank,stacks,targets:targets.map(value=>value.id),tracked:[...current.tracked],sourceAtUs:atUs});
}
function thirstVision(match,hero){
 const definition=ability(match,2),current=state(hero).thirst;
 const otherSource=entry=>entry.source!==hero.id||entry.ability!==definition.id;
 const previous=match.reveals.filter(entry=>!otherSource(entry));
 if(!previous.length&&!current.tracked.length)return;
 const slots=new Map();
 for(const id of current.tracked){
  const target=match.units.get(id);
  if(target)slots.set(originalOwner(target),target);
 }
 const viewers=[];
 for(const target of slots.values()){
  if(!alive(match,target)||target.team===hero.team||definition.hiddenIntegerKeys.some(key=>integer(target,key)===1))continue;
  const old=previous.find(viewer=>viewer.target===target.id&&viewer.x===target.x&&viewer.y===target.y);
  viewers.push(old??{source:hero.id,target:target.id,team:hero.team,ability:definition.id,x:target.x,y:target.y,radius:definition.viewer.sight.day,fly:true,from:match.frame,until:Number.MAX_SAFE_INTEGER});
  if(hasUnitAbility(match,target,definition.detection.buff)){
   target.skillState??={};
   const detections=target.skillState.trueSightReveals??=[];
   if(detections.every(otherSource))detections.push({source:hero.id,team:hero.team,ability:definition.id,buff:definition.detection.buff,from:match.frame,until:Number.MAX_SAFE_INTEGER});
  }else if(target.skillState?.trueSightReveals){
   target.skillState.trueSightReveals=target.skillState.trueSightReveals.filter(otherSource);
  }
 }
 if(previous.length===viewers.length&&viewers.every((viewer,index)=>viewer===previous[index]))return;
 for(const lost of previous){
  if(viewers.some(viewer=>viewer.target===lost.target))continue;
  const target=match.units.get(lost.target);
  if(target?.skillState?.trueSightReveals)target.skillState.trueSightReveals=target.skillState.trueSightReveals.filter(otherSource);
 }
 match.reveals=match.reveals.filter(otherSource).concat(viewers);
 match.vision?.update?.(match,true);
}
function beginThirst(match,hero){const current=state(hero);if(current.thirst?.registered)return;const definition=ability(match,2);current.thirst={registered:true,stacks:0,tracked:[],nextUs:time(match)+definition.periodUs,nextVisionUs:time(match)+definition.visionPeriodUs,auraEffect:0};match.emit("bloodseekerThirstRegistered",{source:hero.id,skill:2});}
function uncappedSpeed(match,hero,stats){
 const definition=ability(match,2),stacks=hero.skillState?.bloodseeker?.thirst?.stacks??0;if(stats.speed!==definition.nativeSpeedCap||stacks<=0||definition.movementBlockedIntegerKeys.some(key=>integer(hero,key)===1))return stats;const bonuses=match.itemRules.effects(hero),positive=speedModifiers(hero,match.frame),slows=slowModifiers(hero,match.frame);let percentage=10000+(hero.warcryUntil>match.frame?match.data.abilities.A2IS.levels[0].moveSpeedBasisPoints:0)+positive.move;for(const slow of slows.movement)percentage=Math.floor(percentage*Math.max(0,10000-slow)/10000);const inferred=Math.min(percentage-10000,10000+stacks*500),base=match.blueprint(hero).moveSpeed+(bonuses.moveSpeed??0),speed=Math.round(base*(10000+inferred)/10000);return speed>stats.speed?{...stats,speed}:stats;
}

function endRupture(match,hero,entry,remove,reason){if(entry.complete)return;entry.complete=true;const target=match.units.get(entry.target),definition=ability(match,3);if(remove&&target){removeValue(target,definition.markerAbility);removeValue(target,definition.buff.id);}match.emit("ruptureEnd",{source:hero.id,target:entry.target,skill:3,serial:entry.serial,reason});}
function rupture(match,hero,target,rank){if(!target||captureSpellBlock(match,hero,target,3))return;const definition=ability(match,3),current=state(hero);addAbility(target,definition.markerAbility,rank.rank);addBuff(target,definition.buff.id);effect(match,hero,target,3,definition.castEffect);current.ruptures.push({serial:++current.sequence,target:target.id,rank:rank.rank,x:target.x,y:target.y,counter:0,nextUs:time(match)+definition.periodUs,complete:false});match.emit("rupture",{source:hero.id,target:target.id,skill:3,rank:rank.rank});}
function ruptureSample(match,hero,entry,atUs){
 const definition=ability(match,3),target=match.units.get(entry.target);if(!target){endRupture(match,hero,entry,false,"removed");return;}const dx=target.x-entry.x,dy=target.y-entry.y,distanceFixed=Math.round(Math.hypot(dx,dy)),numerator=distanceFixed*definition.distanceCoefficientBasisPointsPerRank*entry.rank,denominator=fixed*100;let raw=distanceFixed>definition.teleportThreshold*fixed?0:Math.floor(numerator/denominator);if(distanceFixed<=definition.teleportThreshold*fixed&&numerator>definition.bloodThresholdHundredths*denominator){effect(match,hero,target,3,definition.bloodEffect);match.emit("ruptureBlood",{source:hero.id,target:target.id,skill:3,serial:entry.serial,sourceAtUs:atUs});}if(integer(target,definition.graveKey)===1&&raw>=target.hp-definition.graveMinimumLifeHundredths)raw=target.hp-definition.graveMinimumLifeHundredths;if(definition.excludedScriptUnitTypes.includes(rawType(match,target)))raw=0;const before=target.hp,blocked=Boolean(target.skillState?.nativeBooleans?.[definition.blockedBooleanKey]??target.nativeBooleans?.[definition.blockedBooleanKey])||hasUnitAbility(match,target,definition.blockedAbility);let executed=false;if(raw>0&&alive(match,target)&&!blocked){target.hp=Math.max(target.hp-raw,definition.lifeLossMinimumHundredths);if(target.hp<definition.executeBelowHundredths){const carrier=proxy(match,hero,hero,{x:0,y:0},3);executed=match.executeUnit(carrier,target,{purge:true,removeAbilities:definition.executeRemoveAbilities,nativeDamageProfile:definition.executeDamageProfile});}}entry.x=target.x;entry.y=target.y;const oldCounter=entry.counter;entry.counter++;entry.nextUs+=definition.periodUs;match.emit("ruptureSample",{source:hero.id,target:target.id,skill:3,serial:entry.serial,rank:entry.rank,counter:entry.counter,distanceFixed,damageHundredths:raw,lifeLossHundredths:Math.max(0,before-(executed?definition.lifeLossMinimumHundredths:target.hp)),executed,sourceAtUs:atUs});if(!alive(match,target))endRupture(match,hero,entry,false,"dead-or-removed");else if(oldCounter>definition.expireAfterOldCounter)endRupture(match,hero,entry,true,"expired");
}

export const bloodseekerKit={
 target(slot){return ["unit","point","passive","unit"][slot];},
 canCast(match,hero,slot,target){if(slot===1)return true;if(slot===2||!nativeTarget(match,target)||!match.visibleTo(hero.team,target))return false;if(slot===0)return !classified(match,target,"ancient")&&!isMagicImmune(match,target)&&!disableHelp(match,hero,target);return slot===3&&target.team!==hero.team&&(ability(match,3).magicImmuneTargetsAllowed||!isMagicImmune(match,target));},
 onLearn(match,hero,slot){if(slot===2&&nativeRank(match,hero,2)===1&&!hero.illusion&&!hero.isIllusion)beginThirst(match,hero);},
 onCast(match,hero,order,rank){if(order.arg===0)bloodrage(match,hero,match.units.get(order.target),rank);else if(order.arg===1)bloodRite(match,hero,order);else if(order.arg===3)rupture(match,hero,match.units.get(order.target),rank);},
 onBeforeLifeDamage(match,source,target,amount){observeDamage(match,source,target,amount);},
 modifyStats(match,hero,stats){return uncappedSpeed(match,hero,stats);},
 onUnitDeath(match,killer,target){rageDeath(match,killer,target);for(const hero of owners(match)){const current=hero.skillState?.bloodseeker;if(!current)continue;for(const entry of current.ruptures)if(entry.target===target.id)endRupture(match,hero,entry,true,"death");current.ruptures=current.ruptures.filter(value=>!value.complete);}},
 onTick(match,hero){
  const current=state(hero),nowUs=time(match);
  for(const entry of current.rages)if(entry.until<=match.frame)endRage(match,hero,entry,"expired");
  current.rages=current.rages.filter(value=>!value.complete);
  for(const entry of current.rites)if(entry.atUs<=nowUs)riteResolve(match,hero,entry);
  current.rites=current.rites.filter(value=>!value.complete);
  const thirst=current.thirst;
  if(thirst?.registered){
   const definition=ability(match,2);
   while(thirst.nextUs<=nowUs){
    const atUs=thirst.nextUs;
    thirst.nextUs+=definition.periodUs;
    thirstPulse(match,hero,atUs);
   }
   while(thirst.nextVisionUs<=nowUs){
    thirst.nextVisionUs+=definition.visionPeriodUs;
    thirstVision(match,hero);
   }
  }
  for(const entry of [...current.ruptures]){
   while(!entry.complete&&entry.nextUs<=nowUs)ruptureSample(match,hero,entry,entry.nextUs);
  }
  current.ruptures=current.ruptures.filter(value=>!value.complete);
  current.silenceEffects=current.silenceEffects.filter(entry=>{
   const target=match.units.get(entry.target),silence=ability(match,1).silence;
   if(entry.until>match.frame&&target?.hp>0&&hasUnitAbility(match,target,silence.buff.id)&&
    target.skillState?.silences?.some(value=>value.source===hero.id&&value.ability===silence.ability&&value.until>match.frame))return true;
   release(match,hero,entry.serial);
   return false;
  });
  for(const entry of current.effects){
   const target=match.units.get(entry.target);
   if(target){entry.x=target.x;entry.y=target.y;}
  }
  current.effects=current.effects.filter(value=>value.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(hero.hp<=0||isPaused(match,hero)||isHexed(match,hero)||match.isSleeping(hero)||hero.skillState?.channel||!target||target.team===hero.team||!match.visibleTo(hero.team,target))return null;
  for(const slot of [3,1,0]){
   if(!hero.skills[slot])continue;
   const recipient=slot===0?hero:target;
   if(!match.canCast(hero,slot,slot===1?undefined:recipient)||!within(hero,target,match.rank(hero,slot).castRange))continue;
   if(slot===0&&hero.skillState?.bloodseeker?.rages.some(value=>value.target===hero.id&&!value.complete))continue;
   const actor=hero.actor??hero.team;
   return slot===1?{actor,type:"groundCast",arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)}:{actor,type:"cast",arg:slot,target:recipient.id};
  }
  return null;
 },
 visuals(match,hero){
  const result=[];
  for(const entry of hero.skillState?.bloodseeker?.effects??[]){
   if(entry.until<=match.frame)continue;
   const target=match.units.get(entry.target),ground=!target||target.hp<=0,art=entry.art;
   let sequence=art.sequence,begin=entry.begin,loop=false;
   if(entry.releaseAt!==null){
    sequence="death";
    begin=entry.releaseAt;
   }else if(entry.sustained){
    const stand=Object.keys(art.nativeSequences).find(name=>/^stand\b/.test(name));
    const birth=ticks(art.nativeSequences.birth?.durationMs??0);
    if(stand&&match.frame>=entry.begin+birth){
     sequence=stand;
     begin=entry.begin+birth;
     loop=true;
    }
   }
   result.push({
    kind:ground?"ground":"attachment",
    key:`bloodseeker:${hero.id}:${entry.serial}:${sequence}`,
    source:hero.id,target:ground?0:target.id,skill:entry.slot,
    model:art.model,attachment:art.attachment,sequence,loop,begin,
    until:entry.until===Number.MAX_SAFE_INTEGER?null:entry.until,
    x:ground?entry.x:target.x,y:ground?entry.y:target.y,height:0,allowDead:true,
   });
  }
  return result;
 },
};
