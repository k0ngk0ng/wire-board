import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {applyStun,isPaused,isHexed}from "../status.mjs";
import {hasUnitAbility,isOrganicUnit,isMagicImmune,captureSpellBlock,nativeTargetClassAllowed}from "../spell-protection.mjs";
import {retainScriptUnit,releaseScriptUnit}from "../script-unit-references.mjs";

function ability(match,slot){return match.data.abilities[match.data.heroes.necrolyte.abilities[slot]];}
function state(hero){hero.skillState??={};return hero.skillState.necrolyte??={sequence:0,pulses:[],auraTimers:[],sadists:[],scythes:[],flagTimers:[],effects:[],dispatchAtUs:null};}
function owners(match){return match.players.filter(value=>value?.key==="necrolyte");}
function now(match){for(const hero of owners(match)){const value=hero.skillState?.necrolyte?.dispatchAtUs;if(Number.isSafeInteger(value))return value;}return match.frame*50000;}
function dead(unit){return !unit||unit.hp<=0||unit.deathNotified===true;}
function classified(match,unit,kind){return Boolean(unit[kind]||unit.kind===kind||match.blueprint(unit).unitTypes?.includes(kind));}
function within(a,b,radius){const dx=a.x-b.x,dy=a.y-b.y,limit=radius*fixed;return dx*dx+dy*dy<=limit*limit;}
function nativeLevel(match,unit,id){const explicit=unit?.skillState?.nativeAbilityLevels?.[id]??unit?.nativeAbilityLevels?.[id];if(Number.isSafeInteger(explicit))return explicit;const slot=match.data.heroes[unit?.key]?.abilities?.indexOf(id)??-1;return slot>=0?unit.skills[slot]??0:unit&&hasUnitAbility(match,unit,id)?1:0;}
function markInteger(unit,key,value){unit.skillState??={};unit.skillState.nativeIntegers??={};unit.skillState.nativeIntegers[key]=value;}
function auraSource(match,hero){
 if(dead(hero)||hero.illusion||hero.isIllusion)return [];
 return [1,2].flatMap(slot=>{
  const definition=ability(match,slot),rank=nativeLevel(match,hero,definition.id);
  if(!definition.levels[rank-1]||hero.removedNativeAbilities?.includes(definition.id))return [];
  return [{source:hero.id,slot,ability:definition.id,rank,buff:definition.buff.id,nativeFields:definition.nativeFields,targetTypes:definition.targetTypes,runtimeIntegrated:true}];
 });
}
function auraAdmits(match,source,target,entry){
 if(dead(target)||target.removedNativeAbilities?.includes(entry.buff))return false;
 if(entry.targetTypes.includes("self"))return source.id===target.id;
 if(entry.targetTypes.includes("enemies")&&source.team===target.team)return false;
 if(entry.targetTypes.includes("nonancient")&&classified(match,target,"ancient"))return false;
 const definition=ability(match,entry.slot);
 if(!within(source,target,definition.levels[entry.rank-1].aoe)||classified(match,target,"structure")||hasUnitAbility(match,target,"Aloc"))return false;
 const classes=match.blueprint(target).targetTypes;
 if(classes?.includes("air")&&!entry.targetTypes.includes("air"))return false;
 if(classes?.includes("ground")&&!entry.targetTypes.includes("ground"))return false;
 return nativeTargetClassAllowed(match,target,definition,entry.rank);
}
function syncAuras(match){
 const sources=owners(match).flatMap(hero=>auraSource(match,hero)).sort((a,b)=>b.rank-a.rank||a.source-b.source);
 for(const target of match.units.values()){
  if(target.skillState?.necrolyteDeadLife&&!dead(target))delete target.skillState.necrolyteDeadLife;
  for(const slot of [1,2]){
   const previous=target.skillState?.necrolyteAuras?.[slot];
   const source=sources.find(entry=>entry.slot===slot&&auraAdmits(match,match.units.get(entry.source),target,entry));
   if(!source&&!previous)continue;
   if(previous&&(!source||previous.source!==source.source||previous.rank!==source.rank||!hasUnitAbility(match,target,previous.buff))){
    target.skillState.buffs=target.skillState.buffs?.filter(value=>value!==previous.buff)??[];
    delete target.skillState.necrolyteAuras[slot];
    if(!Object.keys(target.skillState.necrolyteAuras).length)delete target.skillState.necrolyteAuras;
   }
   if(!source||hasUnitAbility(match,target,source.buff))continue;
   target.skillState??={};
   target.skillState.buffs??=[];
   target.skillState.buffs.push(source.buff);
   target.skillState.necrolyteAuras??={};
   target.skillState.necrolyteAuras[slot]={source:source.source,rank:source.rank,buff:source.buff,slot,begin:match.frame};
  }
 }
}
function auraVisuals(match,hero){
 const result=[];
 for(const target of match.units.values()){
  if(dead(target)||!target.skillState?.necrolyteAuras)continue;
  for(const entry of Object.values(target.skillState.necrolyteAuras)){
   if(entry.source!==hero.id||!hasUnitAbility(match,target,entry.buff))continue;
   const art=ability(match,entry.slot).buff;
   result.push({kind:"attachment",key:`necrolyte:aura:${hero.id}:${target.id}:${entry.slot}`,source:hero.id,target:target.id,skill:entry.slot,model:art.model,attachment:art.attachment,sequence:art.sequence,loop:true,begin:entry.begin,until:Number.MAX_SAFE_INTEGER,x:target.x,y:target.y,height:0});
  }
 }
 return result;
}
function applyDeadState(match,hero,request){
 if(typeof match.applyNativeDeadUnitStateDelta==="function")return match.applyNativeDeadUnitStateDelta(hero,request)===true;
 if(!dead(hero))return false;
 hero.skillState??={};
 const serial=hero.deathSerial??0,previous=hero.skillState.necrolyteDeadLife;
 const base=previous?.deathSerial===serial?previous.lifeHundredths:0;
 hero.mana=Math.min(hero.maxMana??0,(hero.mana??0)+request.manaDeltaHundredths);
 hero.skillState.necrolyteDeadLife={deathSerial:serial,lifeHundredths:Math.min(hero.maxHp,base+request.lifeDeltaHundredths)};
 return true;
}
function effect(match,owner,target,slot,art,durationMs=art?.modelDurationMs){if(!art?.model)return;const current=state(owner),serial=++current.sequence,atUs=now(match);current.effects.push({serial,target:target.id,x:target.x,y:target.y,slot,art,beginUs:atUs,untilUs:atUs+durationMs*1000});match.emit("skillEffect",{source:owner.id,target:target.id,skill:slot,model:art.model,attachment:art.attachment,sequence:art.sequence,durationMs,persistent:true,phase:"necrolyteOriginal",x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});}
function refToken(owner,kind,serial,role){return `necrolyte:${kind}:${owner.id}:${serial}:${role}`;}
function retainPair(match,owner,entry,kind){entry.sourceToken=refToken(owner,kind,entry.serial,"source");entry.targetToken=refToken(owner,kind,entry.serial,"target");retainScriptUnit(match,owner.id,entry.sourceToken);retainScriptUnit(match,entry.target,entry.targetToken);}
function releasePair(match,owner,entry){releaseScriptUnit(match,owner.id,entry.sourceToken);releaseScriptUnit(match,entry.target,entry.targetToken);}
function globalCaster(match){const token=ability(match,3).globalCasterToken,entry=match.scriptUnitReferences?.find(value=>value.token===token);return entry?match.units.get(entry.unitId)??null:null;}
function setGlobalCaster(match,hero){const token=ability(match,3).globalCasterToken;for(const entry of [...match.scriptUnitReferences??[]])if(entry.token===token)releaseScriptUnit(match,entry.unitId,token);retainScriptUnit(match,hero.id,token);}
function upgradedLevel(match,hero){const definition=ability(match,3),explicit=hero.skillState?.nativeAbilityLevels?.[definition.scepter.ability]??hero.nativeAbilityLevels?.[definition.scepter.ability];if(Number.isSafeInteger(explicit))return explicit;return hero.inventory?.some(value=>value&&definition.scepter.itemIds.includes(value.id))?hero.skills[3]??0:0;}
function scytheRatio(match,hero){const definition=ability(match,3),upgrade=upgradedLevel(match,hero),explicit=hero.skillState?.nativeAbilityLevels?.[definition.id]??hero.nativeAbilityLevels?.[definition.id],base=Number.isSafeInteger(explicit)?explicit:upgrade?0:hero.skills[3]??0;return base===1?4000:base===2||upgrade===1?6000:base===3||upgrade===2?9000:upgrade===3?12000:0;}
function pulseVictim(match,target){return !dead(target)&&!classified(match,target,"structure")&&!hasUnitAbility(match,target,ability(match,0).excludedMarker);}
function pulse(match,hero){const definition=ability(match,0),rank=definition.levels[nativeLevel(match,hero,definition.id)-1];if(!rank)return;effect(match,hero,hero,0,definition.casterEffect);const current=state(hero),targets=[...match.units.values()].filter(value=>value.id!==hero.id&&pulseVictim(match,value)&&within(hero,value,definition.scriptRadius)).sort((a,b)=>a.id-b.id);for(const target of targets){const child=match.spawnSummoned(hero,match.data.summonedUnits[definition.projectile.unitId],[hero.x/fixed,hero.y/fixed],{controllable:false,ability:definition.id});child.pathingDisabled=true;child.idleAggro=false;child.order={type:"hold"};const entry={serial:++current.sequence,target:target.id,unit:child.id,rank:rank.rank,damageHundredths:rank.damageHundredths,healHundredths:rank.healHundredths,nextUs:now(match)+definition.projectile.periodUs,complete:false};retainPair(match,hero,entry,"pulse");current.pulses.push(entry);}const before=hero.hp;hero.hp=Math.min(hero.maxHp,hero.hp+rank.healHundredths);match.emit("necrolytePulseCast",{source:hero.id,skill:0,rank:rank.rank,targets:targets.map(value=>value.id),selfHealHundredths:hero.hp-before,atUs:now(match)});}
function pulseStep(match,hero,entry,atUs){const definition=ability(match,0),target=match.units.get(entry.target),child=match.units.get(entry.unit),step=definition.projectile.stepFixed;entry.nextUs+=definition.projectile.periodUs;if(!child||!target){entry.complete=true;releasePair(match,hero,entry);match.emit("necrolytePulseCancel",{source:hero.id,target:entry.target,atUs,reason:"missing-handle"});return;}const dx=target.x-child.x,dy=target.y-child.y,length=Math.round(Math.hypot(dx,dy));child.x+=length===0?step:Math.round(dx*step/length);child.y+=length===0?0:Math.round(dy*step/length);child.facing=Math.round(Math.atan2(dy,dx)*1000);const rx=target.x-child.x,ry=target.y-child.y,cancel=dead(target);if(!cancel&&rx*rx+ry*ry>step*step)return;entry.complete=true;if(child.hp>0)match.killNoReward(null,child,cancel?"necrolyte-pulse-cancel":"necrolyte-pulse-impact");if(cancel)match.emit("necrolytePulseCancel",{source:hero.id,target:target.id,atUs,reason:"dead-target"});else{const heal=target.team===hero.team;let amount;if(heal){const before=target.hp;target.hp=Math.min(target.maxHp,target.hp+entry.healHundredths);amount=target.hp-before;}else amount=match.damage(hero,target,entry.damageHundredths,"magic",definition.nativeDamageProfile);match.emit("necrolytePulseHit",{source:hero.id,target:target.id,skill:0,rank:entry.rank,heal,rawDamageHundredths:entry.damageHundredths,rawHealHundredths:entry.healHundredths,amount,atUs});}releasePair(match,hero,entry);}
function auraVictim(match,hero,target){const definition=ability(match,1);return !dead(target)&&target.team!==hero.team&&!classified(match,target,"structure")&&!hasUnitAbility(match,target,definition.excludedMarker)&&(!classified(match,target,"ancient")||definition.ancientExceptions.includes(match.blueprint(target).id))&&hasUnitAbility(match,target,definition.buff.id);}
function auraTick(match,hero,entry,atUs){const definition=ability(match,1);entry.nextUs+=definition.periodUs;if(dead(hero))return;const rank=nativeLevel(match,hero,definition.id),factor=definition.drainBaseBasisPoints+definition.drainPerRankBasisPoints*rank,denominator=10000*definition.drainPeriodDivisor;for(const target of [...match.units.values()].sort((a,b)=>a.id-b.id))if(within(hero,target,definition.scanRadius)&&auraVictim(match,hero,target)){const numerator=target.maxHp*factor;if(!Number.isSafeInteger(numerator)||!Number.isSafeInteger(target.hp*denominator))throw Error("Heartstopper scaled LIFE products must be safe integers");if(target.hp*denominator<numerator){target.hp=definition.minimumLifeHundredths;const amounts=definition.executeProfiles.map(profile=>match.damage(hero,target,definition.executeDamageHundredths,profile.p6iMode===2?"physical":"magic",profile));match.emit("necrolyteHeartstopperExecute",{source:hero.id,target:target.id,skill:1,rank,attemptedModes:definition.executeProfiles.map(value=>value.p6iMode),amounts,atUs});}else{const before=target.hp;target.hp=Math.max(definition.minimumLifeHundredths,target.hp-Math.floor(numerator/denominator));match.emit("necrolyteHeartstopperDrain",{source:hero.id,target:target.id,skill:1,rank,lifeLossHundredths:before-target.hp,numerator,denominator,atUs});}}}
function startSadist(match,beneficiary,victim){if(!beneficiary)return;const owner=owners(match).find(value=>value.id===beneficiary.id)??owners(match)[0];if(!owner)return;const current=state(owner),definition=ability(match,2),entry={serial:++current.sequence,source:beneficiary.id,multiplier:victim.kind==="hero"||victim.hero?definition.heroMultiplier:1,executions:0,nextUs:now(match)+definition.periodUs,complete:false};entry.sourceToken=refToken(owner,"sadist",entry.serial,"source");retainScriptUnit(match,beneficiary.id,entry.sourceToken);current.sadists.push(entry);effect(match,owner,beneficiary,2,definition.effect);match.emit("necrolyteSadistStart",{source:beneficiary.id,target:victim.id,skill:2,multiplier:entry.multiplier,atUs:now(match)});}
function sadistTick(match,owner,entry,atUs,deathEvent=false){const hero=match.units.get(entry.source);if(!hero){entry.complete=true;releaseScriptUnit(match,entry.source,entry.sourceToken);return;}const definition=ability(match,2),rank=nativeLevel(match,hero,definition.id),level=definition.levels[rank-1],lifeDeltaHundredths=(level?.lifePerEvaluationHundredths??0)*entry.multiplier,manaDeltaHundredths=(level?.manaPerEvaluationHundredths??0)*entry.multiplier;entry.executions++;entry.nextUs+=definition.periodUs;if(deathEvent||dead(hero)){const request={ability:definition.id,lifeDeltaHundredths,manaDeltaHundredths,atUs,stateOrder:["mana","life"]};if(!applyDeadState(match,hero,request))match.emit("necrolyteSadistDeadStateWriteRequired",{source:hero.id,target:hero.id,skill:2,...request,runtimeIntegrated:false});}else{hero.mana=Math.min(hero.maxMana??0,(hero.mana??0)+manaDeltaHundredths);hero.hp=Math.min(hero.maxHp,hero.hp+lifeDeltaHundredths);}match.emit("necrolyteSadistTick",{source:hero.id,skill:2,rank,multiplier:entry.multiplier,lifeDeltaHundredths,manaDeltaHundredths,index:entry.executions,deathEvent,atUs});if(deathEvent||entry.executions>=definition.timerEvaluations){entry.complete=true;releaseScriptUnit(match,hero.id,entry.sourceToken);}}
function flag(match,hero,target,key,durationUs){const current=state(hero),entry={serial:++current.sequence,target:target.id,key,untilUs:now(match)+durationUs,complete:false};entry.targetToken=refToken(hero,"flag",entry.serial,"target");retainScriptUnit(match,target.id,entry.targetToken);markInteger(target,key,1);current.flagTimers.push(entry);}
function expireFlag(match,entry,atUs){const target=match.units.get(entry.target);if(target)markInteger(target,entry.key,2);entry.complete=true;releaseScriptUnit(match,entry.target,entry.targetToken);match.emit("necrolyteNativeFlagExpire",{target:entry.target,key:entry.key,value:2,atUs});}
function scytheVictim(match,hero,target){const definition=ability(match,3);return Boolean(target&&!dead(target)&&target.team!==hero.team&&!classified(match,target,"structure")&&!classified(match,target,"ancient")&&isOrganicUnit(match,target)&&!target.invulnerable&&!hasUnitAbility(match,target,"Aloc")&&(!isMagicImmune(match,target)||definition.magicImmuneTargetsAllowed)&&match.visibleTo(hero.team,target));}
function scythe(match,hero,target,rank){if(!target||captureSpellBlock(match,hero,target,3))return;const definition=ability(match,3),current=state(hero),multiplierBasisPoints=scytheRatio(match,hero),entry={serial:++current.sequence,target:target.id,rank:rank.rank,multiplierBasisPoints,atUs:now(match)+definition.damageDelayUs,complete:false};retainPair(match,hero,entry,"scythe");current.scythes.push(entry);applyStun(match,target,rank.durationMs,definition.buff.id);effect(match,hero,target,3,definition.buff,rank.durationMs);flag(match,hero,target,definition.creditFlagKey,definition.creditDurationUs);if(upgradedLevel(match,hero)>0)flag(match,hero,target,definition.buybackFlagKey,definition.buybackDurationUs);setGlobalCaster(match,hero);match.emit("necrolyteScytheCast",{source:hero.id,target:target.id,skill:3,rank:rank.rank,multiplierBasisPoints,scepterAtCast:upgradedLevel(match,hero)>0,atUs:now(match)});}
function scytheDamage(match,hero,entry,atUs){entry.complete=true;const target=match.units.get(entry.target),definition=ability(match,3);if(target){effect(match,hero,target,3,definition.damageEffect);const missingLifeHundredths=target.maxHp-target.hp,rawHundredths=Math.max(0,Math.floor(missingLifeHundredths*entry.multiplierBasisPoints/10000)),liveScepter=upgradedLevel(match,hero)>0,amount=match.damage(hero,target,rawHundredths,"magic",definition.nativeDamageProfile);match.emit("necrolyteScytheDamage",{source:hero.id,target:target.id,skill:3,rank:entry.rank,multiplierBasisPoints:entry.multiplierBasisPoints,missingLifeHundredths,rawHundredths,amount,liveScepter,atUs});}releasePair(match,hero,entry);}
function runTimers(match,hero){const current=state(hero),through=match.frame*50000;while(true){const due=[...current.pulses.filter(value=>!value.complete).map(value=>({entry:value,atUs:value.nextUs,kind:"pulse"})),...current.auraTimers.map(value=>({entry:value,atUs:value.nextUs,kind:"aura"})),...current.sadists.filter(value=>!value.complete).map(value=>({entry:value,atUs:value.nextUs,kind:"sadist"})),...current.scythes.filter(value=>!value.complete).map(value=>({entry:value,atUs:value.atUs,kind:"scythe"})),...current.flagTimers.filter(value=>!value.complete).map(value=>({entry:value,atUs:value.untilUs,kind:"flag"}))].filter(value=>value.atUs<=through).sort((a,b)=>a.atUs-b.atUs||a.entry.serial-b.entry.serial);if(!due.length)break;const next=due[0];current.dispatchAtUs=next.atUs;try{if(next.kind==="pulse")pulseStep(match,hero,next.entry,next.atUs);else if(next.kind==="aura")auraTick(match,hero,next.entry,next.atUs);else if(next.kind==="sadist")sadistTick(match,hero,next.entry,next.atUs);else if(next.kind==="scythe")scytheDamage(match,hero,next.entry,next.atUs);else expireFlag(match,next.entry,next.atUs);}finally{current.dispatchAtUs=null;}}current.pulses=current.pulses.filter(value=>!value.complete);current.sadists=current.sadists.filter(value=>!value.complete);current.scythes=current.scythes.filter(value=>!value.complete);current.flagTimers=current.flagTimers.filter(value=>!value.complete);current.effects=current.effects.filter(value=>value.untilUs>through);}

export const necrolyteKit={
 target(slot){return ["none","passive","passive","unit"][slot];},
 canCast(match,hero,slot,target){return slot===0||slot===3&&scytheVictim(match,hero,target);},
 modifyRank(match,hero,slot,rank){const definition=ability(match,3),upgraded=upgradedLevel(match,hero);return slot===3&&upgraded>0?{...rank,...definition.scepter.levels[rank.rank-1],nativeAbility:definition.scepter.ability,nativeRank:rank.rank,scepter:true}:rank;},
 nativeAuraDefinitions:auraSource,
 modifyUnitStats(match,hero,target,stats){
  if(hero!==target||dead(hero))return stats;
  const definition=ability(match,2),rank=nativeLevel(match,hero,definition.id),level=definition.levels[rank-1];
  if(!level||!hasUnitAbility(match,hero,definition.buff.id))return stats;
  const bonus=level.manaRegenHundredths??Math.round(Number(definition.nativeFields["DataA"+rank])*100);
  return {...stats,manaRegen:(stats.manaRegen??0)+bonus};
 },
 deathTerms(match,killer,victim){const definition=ability(match,3),values=victim.skillState?.nativeIntegers,credit=values?.[definition.creditFlagKey]===1,buyback=values?.[definition.buybackFlagKey]===1;if(!credit&&!buyback)return null;return {creditSourceId:credit?globalCaster(match)?.id??0:0,respawnPreScaleAddMs:credit?definition.respawnPreScaleAddMs:0,buybackBlockedForDeath:buyback};},
 onLearn(match,hero,slot){if(slot===1||slot===2)syncAuras(match);if(slot!==1||hero.skills[1]!==1||hero.illusion||hero.isIllusion)return;const current=state(hero),entry={serial:++current.sequence,nextUs:now(match)+ability(match,1).periodUs};current.auraTimers.push(entry);retainScriptUnit(match,hero.id,refToken(hero,"aura",entry.serial,"source"));},
 onCast(match,hero,order,rank){if(order.arg===0)pulse(match,hero);else if(order.arg===3)scythe(match,hero,match.units.get(order.target),rank);},
 onUnitDeath(match,killer,victim){for(const owner of owners(match)){const current=owner.skillState?.necrolyte;if(!current)continue;for(const entry of current.sadists)if(!entry.complete&&entry.source===victim.id)sadistTick(match,owner,entry,now(match),true);current.sadists=current.sadists.filter(value=>!value.complete);}const sadist=ability(match,2),scythe=ability(match,3);if(killer&&hasUnitAbility(match,killer,sadist.buff.id))startSadist(match,killer,victim);else if(victim.skillState?.nativeIntegers?.[scythe.creditFlagKey]===1)startSadist(match,globalCaster(match),victim);},
 onTick(match,hero){if(owners(match)[0]===hero)syncAuras(match);runTimers(match,hero);},
 aiOrder(match,hero,target){if(dead(hero)||isPaused(match,hero)||isHexed(match,hero)||hero.skillState?.channel||!target||!match.visibleTo(hero.team,target))return null;if(hero.skills[3]&&target.hp*2<=target.maxHp&&match.canCast(hero,3,target)&&within(hero,target,match.rank(hero,3).castRange))return {actor:hero.actor??hero.team,type:"cast",arg:3,target:target.id};if(hero.skills[0]&&match.canCast(hero,0)&&within(hero,target,ability(match,0).scriptRadius))return {actor:hero.actor??hero.team,type:"cast",arg:0};return null;},
 visuals(match,hero){return auraVisuals(match,hero).concat((hero.skillState?.necrolyte?.effects??[]).filter(value=>value.untilUs>match.frame*50000).map(entry=>{const target=match.units.get(entry.target),art=entry.art;return {kind:target&&!dead(target)?"attachment":"ground",key:`necrolyte:${hero.id}:${entry.serial}`,source:hero.id,target:target&&!dead(target)?target.id:0,skill:entry.slot,model:art.model,attachment:art.attachment,sequence:art.sequence,loop:false,begin:Math.floor(entry.beginUs/50000),until:Math.ceil(entry.untilUs/50000),x:target?.x??entry.x,y:target?.y??entry.y,height:0,allowDead:true};}));},
};
