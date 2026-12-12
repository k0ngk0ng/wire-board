import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {applyPause,removePause,applyStun,isPaused,isHexed}from "../status.mjs";
import {isSleeping}from "../control-effects.mjs";
import {canIssueAbilityOrder}from "../ability-orders.mjs";
import {isSilenced}from "../silence.mjs";
import {hasUnitAbility,isMagicImmune,isOrganicUnit,isLocustUnit,captureSpellBlock}from "../spell-protection.mjs";
import {changeNativeAttributes}from "../native-attributes.mjs";

function state(hero){hero.skillState??={};return hero.skillState.pudge??={sequence:0,hooks:[],pathingTimers:[],markerTimers:[],heapTimers:[],bites:[],effects:[],selfDeaths:[],rot:{active:false,nextUs:0,begin:0},statistics:{hits:0,total:0,storedHits:0,storedTotal:0}};}
function ability(match,slot){return match.data.abilities[match.data.heroes.pudge.abilities[slot>=5?1:slot]];}
function owners(match){return match.players.filter(value=>value?.key==="pudge");}
function now(match){return match.frame*50000;}
function rawType(match,unit){return unit?match.blueprint(unit).id??unit.key:"";}
function heroClass(match,unit){return Boolean(unit&&(unit.kind==="hero"||ability(match,2).heroUnitIds?.includes(rawType(match,unit))));}
function classified(match,unit,type){return Boolean(unit&&(unit[type]||unit.kind===type||match.blueprint(unit).unitTypes?.includes(type)));}
function within(a,b,radius){const dx=a.x-b.x,dy=a.y-b.y,limit=radius*fixed;return dx*dx+dy*dy<=limit*limit;}
function addValue(unit,key,id){unit[key]??=[];if(Array.isArray(unit[key])){if(!unit[key].includes(id))unit[key].push(id);}else unit[key][id]=true;}
function addBuff(unit,id){unit.skillState??={};addValue(unit.skillState,"buffs",id);}
function removeValue(unit,id){for(const object of [unit,unit.skillState])if(object)for(const key of ["abilities","nativeAbilities","buffs","nativeBuffs"]){const values=object[key];if(Array.isArray(values))object[key]=values.filter(value=>value!==id);else if(values&&typeof values==="object")delete values[id];}}
function integerState(unit){unit.skillState??={};return unit.skillState.nativeIntegers??={};}
function upgraded(match,hero){return hero.inventory?.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id))??false;}
function invalidate(match){match.unitBodies?.invalidate();if(match.vision){match.vision.updated=-1;match.vision.cached=null;}}
function originalEffect(match,hero,target,slot,art,durationMs=null){
 if(!art?.model)return 0;const current=state(hero),entry={serial:++current.sequence,target:target.id,x:target.x,y:target.y,slot,art,begin:match.frame,until:match.frame+ticks(durationMs??art.modelDurationMs),sustained:durationMs!==null,releaseAt:null};current.effects.push(entry);match.emit("skillEffect",{source:hero.id,target:target.id,skill:slot,model:art.model,attachment:art.attachment,sequence:art.sequence,persistent:true,durationMs:durationMs??art.modelDurationMs});return entry.serial;
}
function releaseEffect(match,hero,serial){const entry=state(hero).effects.find(value=>value.serial===serial);if(!entry||entry.releaseAt!==null)return;entry.releaseAt=match.frame;entry.until=match.frame+ticks(entry.art.nativeSequences.death?.durationMs??0);}
function spawn(match,owner,definition,point,durationMs=0,abilityId=""){
 const unit=match.spawnSummoned(owner,definition,[point.x/fixed,point.y/fixed],{controllable:false,durationMs,ability:abilityId});unit.idleAggro=false;unit.order={type:"hold"};unit.skillState??={};return unit;
}
function hookReady(match){return [match.forcePosition,match.retainScriptUnit,match.releaseScriptUnit].every(value=>typeof value==="function");}
function hookAim(match,hero,target){
 if(!target)return true;
 const types=match.blueprint(target).targetTypes;
 return target.id!==hero.id&&target.hp>0&&!classified(match,target,"structure")&&!classified(match,target,"ancient")&&!isLocustUnit(match,target)&&!types?.includes("air")&&match.visibleTo(hero.team,target);
}
function hookCandidate(match,hero,unit){const definition=ability(match,0);return unit!==hero&&unit.hp>0&&!classified(match,unit,"structure")&&!hasUnitAbility(match,unit,definition.excludedMarker)&&!hasUnitAbility(match,unit,definition.excludedHookMarker)&&(!classified(match,unit,"ancient")||definition.ancientExceptions.includes(rawType(match,unit)));}
function removeLink(match,hero,entry,link){match.units.delete(link.id);invalidate(match);match.emit("pudgeHookLinkRemoved",{source:hero.id,target:link.id,skill:0,serial:entry.serial,removal:"RemoveUnit"});}
function hookReturn(match,hero,entry,atUs){
 const definition=ability(match,0),link=entry.segments.pop(),target=match.units.get(entry.target);if(link){if(target&&!match.forcePosition(target,link.x,link.y))throw Error("Pudge Hook forcePosition rejected a stored native center");removeLink(match,hero,entry,link);}entry.nextUs=atUs+definition.returnUs;if(entry.segments.length)return;entry.complete=true;
 if(target&&definition.pathingRegions.some(rect=>target.x>=rect[0]&&target.y>=rect[1]&&target.x<=rect[2]&&target.y<=rect[3])){const token=entry.token+":pathing",resetAtUs=atUs+definition.pathingResetUs,untilFrame=Math.ceil(resetAtUs/50000)+1;if(!Number.isSafeInteger(untilFrame)||!match.retainScriptUnit(target.id,token,untilFrame))throw Error("Pudge B41 requires its independent native unit reference");target.pathingDisabled=true;state(hero).pathingTimers.push({target:target.id,token,atUs:resetAtUs,untilFrame,complete:false});}if(entry.target)match.releaseScriptUnit(entry.target,entry.token);
 match.emit("pudgeHookEnd",{source:hero.id,target:entry.target,skill:0,serial:entry.serial,sourceAtUs:atUs});
}
function hookHit(match,hero,entry,target,atUs){
 const definition=ability(match,0),current=state(hero);entry.mode="return";entry.target=target.id;entry.nextUs=atUs+definition.returnUs;match.releaseScriptUnit(hero.id,entry.sourceToken);if(!match.retainScriptUnit(target.id,entry.token))throw Error("Pudge Hook requires a retained native unit reference");if(target.team===hero.team)return;
 if(heroClass(match,target)){current.statistics.storedHits=current.statistics.hits;current.statistics.hits++;integerState(hero)[definition.hitMarker.key]=definition.hitMarker.value;current.markerTimers.push({atUs:atUs+definition.hitMarker.durationUs,complete:false});}
 current.statistics.total++;current.statistics.storedTotal=current.statistics.total;const bolt=spawn(match,target,definition.stun.proxy,target,definition.impactProxyDurationMs,definition.stun.ability);addValue(bolt,"nativeAbilities",definition.stun.ability);spawn(match,hero,definition.visionProxy,target,definition.impactProxyDurationMs);
 if(target.hp>0&&!target.invulnerable&&!isMagicImmune(match,target)&&isOrganicUnit(match,target))applyStun(match,target,definition.stun.durationMs,definition.stun.buff.id);
 const amount=match.damage(hero,target,entry.rank*definition.levels[0].damageHundredths,"pure",definition.nativeDamageProfile);originalEffect(match,hero,target,0,definition.blood);match.emit("pudgeHookHit",{source:hero.id,target:target.id,skill:0,serial:entry.serial,rank:entry.rank,amount,sourceAtUs:atUs});
}
function hookOutward(match,hero,entry,atUs){
 const definition=ability(match,0);if(entry.segments.length>=entry.maximumSegments){entry.mode="return";entry.nextUs=atUs+definition.returnUs;state(hero).statistics.total++;match.releaseScriptUnit(hero.id,entry.sourceToken);return;}
 const count=entry.segments.length+1,distance=count*definition.stepDistance*fixed,point={x:hero.x+Math.round(distance*entry.directionX/1000000),y:hero.y+Math.round(distance*entry.directionY/1000000)},unit=spawn(match,hero,definition.chain,point);unit.facing=entry.facing;entry.segments.push({id:unit.id,x:unit.x,y:unit.y});entry.nextUs=atUs+definition.outwardUs;let chosen=null,considered=0;
 for(const target of [...match.units.values()].sort((a,b)=>a.id-b.id))if(hookCandidate(match,hero,target)&&within(point,target,definition.radius)){considered++;if(match.random(1,considered)===1)chosen=target;}
 if(chosen)hookHit(match,hero,entry,chosen,atUs);
}
function meatHook(match,hero,order,rank){
 if(!hookReady(match))return false;const target=match.units.get(order.target),point=target??{x:order.x*fixed,y:order.y*fixed},angle=Math.atan2(point.y-hero.y,point.x-hero.x),current=state(hero),serial=++current.sequence,entry={serial,rank:rank.rank,maximumSegments:rank.maximumSegments,directionX:Math.round(Math.cos(angle)*1000000),directionY:Math.round(Math.sin(angle)*1000000),facing:Math.round(angle*1000),segments:[],target:0,mode:"outward",nextUs:now(match)+ability(match,0).outwardUs,token:`pudge:hook:${hero.id}:${serial}:target`,sourceToken:`pudge:hook:${hero.id}:${serial}:source`,complete:false};if(!match.retainScriptUnit(hero.id,entry.sourceToken))return false;
 const definition=ability(match,0);
 match.beginChannel(hero,{ability:definition.id,slot:0,target:target?.id??0,durationMs:definition.followThroughMs,animation:definition.animation});
 current.hooks.push(entry);return true;
}
function clearRotAura(match,hero){const definition=ability(match,1);for(const unit of match.units.values())if(unit.skillState?.slows){unit.skillState.slows=unit.skillState.slows.filter(value=>value.source!==hero.id||value.ability!==definition.slow.ability);if(!unit.skillState.slows.some(value=>value.buff===definition.slow.buff.id))removeValue(unit,definition.slow.buff.id);}}
function toggleRot(match,hero,enabled){
 const current=state(hero),definition=ability(match,1);if(current.rot.active===enabled)return false;current.rot.active=enabled;current.rot.begin=match.frame;current.rot.nextUs=enabled?now(match)+definition.periodUs:0;if(enabled){addValue(hero,"nativeAbilities",definition.slow.ability);for(const buff of definition.nativeBuffs)addBuff(hero,buff.id);}else{removeValue(hero,definition.slow.ability);for(const buff of definition.nativeBuffs)removeValue(hero,buff.id);clearRotAura(match,hero);}match.emit("pudgeRotOrder",{source:hero.id,skill:1,order:enabled?definition.orders.on:definition.orders.off,enabled});return true;
}
function rotAura(match,hero){
 const definition=ability(match,1);clearRotAura(match,hero);if(!state(hero).rot.active)return;for(const target of match.units.values())if(target.hp>0&&target.team!==hero.team&&!classified(match,target,"structure")&&!isLocustUnit(match,target)&&within(hero,target,definition.slow.radius)){target.skillState??={};target.skillState.slows??=[];target.skillState.slows.push({source:hero.id,ability:definition.slow.ability,buff:definition.slow.buff.id,stackGroup:definition.slow.buff.id,moveBasisPoints:-definition.slow.moveBasisPoints,until:match.frame+1});addBuff(target,definition.slow.buff.id);}
}
function rotPulse(match,hero,atUs){
 const definition=ability(match,1),rank=definition.levels[hero.skills[1]-1];if(!rank)return;const targets=[...match.units.values()].filter(target=>target.hp>0&&(target===hero||target.team!==hero.team)&&!classified(match,target,"structure")&&!isLocustUnit(match,target)&&!match.blueprint(target).targetTypes?.includes("air")&&isOrganicUnit(match,target)&&within(hero,target,definition.radius)).sort((a,b)=>a.id-b.id);
 for(const target of targets){const amount=match.damage(hero,target,rank.damagePerTickHundredths,"magic");match.emit("pudgeRotDamage",{source:hero.id,target:target.id,skill:1,rank:rank.rank,amount,sourceAtUs:atUs});}
}
function selfDeath(match,hero){
 const definition=ability(match,1).selfDeath,current=state(hero),proxy=spawn(match,hero,definition.proxy,hero,definition.durationUs/1000);proxy.facing=hero.facing;proxy.skillState.nativeTimeScaleMilli=Math.floor(definition.timeScaleBasisPoints/10);originalEffect(match,hero,proxy,1,definition.blood);for(const key of definition.sounds)match.emit("skillSound",{source:hero.id,target:hero.id,skill:1,key,loop:false,global:false,x:Math.round(hero.x/fixed),y:Math.round(hero.y/fixed),height:definition.soundHeight,volumePercent:definition.soundVolumePercent});current.selfDeaths.push({serial:++current.sequence,nextUs:now(match)+definition.hidePeriodUs,evaluations:0,hidden:false,complete:false});
}
function recordHeap(match,killer,victim){
 const definition=ability(match,2);if(!heroClass(match,victim)||victim.illusion||definition.excludedDeadTypes.includes(rawType(match,victim)))return;const collected=new Set();for(const candidate of match.units.values())if(rawType(match,candidate)==="U00F"&&!candidate.illusion&&candidate.team!==victim.team&&within(candidate,victim,definition.radius))collected.add(candidate.id);if(rawType(match,killer)==="U00F")collected.add(killer.id);for(const id of collected)if(id!==victim.id){const unit=match.units.get(id)??killer;if(!unit)continue;const integers=integerState(unit);integers[definition.counterKey]=(integers[definition.counterKey]??0)+1;}
}
function heapGrant(match,hero,atUs){
 const definition=ability(match,2),integers=integerState(hero),desired=Math.floor((integers[definition.counterKey]??0)*(definition.factorNumeratorBase+definition.factorNumeratorPerRank*hero.skills[2])/definition.factorDenominator),granted=integers[definition.grantedKey]??0;if(desired<=granted)return;const delta=desired-granted,dead=hero.hp<=0;if(!changeNativeAttributes(hero,{STR:delta}))throw Error("Pudge Flesh Heap permanent strength storage rejected an integer grant");match.updateVitals(hero);if(dead)hero.hp=0;integers[definition.grantedKey]=desired;const text=definition.text;match.emit("floatingText",{source:hero.id,target:hero.id,textTarget:hero.id,text:`+${delta} ${text.label}`,floatingText:{fontSizeMillionths:text.fontMillionths,height:text.height,colorRgba:text.rgba,velocityMillionths:text.velocityMillionths,lifetimeMs:text.lifespanUs/1000,fadeMs:text.fadeUs/1000,visibility:"source-visible-to-local-or-observer"}});match.emit("pudgeHeapGrant",{source:hero.id,skill:2,delta,granted:desired,sourceAtUs:atUs,nativeSetterObserved:false});
}
function endBite(match,hero,entry,reason){
 if(entry.complete)return;entry.complete=true;const target=match.units.get(entry.target),definition=ability(match,3);if(target){removePause(match,target,entry.token);removeValue(target,definition.buff.id);}removeValue(hero,definition.buff.id);for(const serial of entry.effects)releaseEffect(match,hero,serial);match.emit("pudgeDismemberEnd",{source:hero.id,target:entry.target,skill:3,serial:entry.serial,reason});
}
function nativeBiteDamage(match,hero,entry,throughUs){
 const definition=ability(match,3);while(!entry.complete&&!entry.scepter&&entry.nextDamageUs<=throughUs&&entry.nextDamageUs<entry.untilUs){const atUs=entry.nextDamageUs;entry.nextDamageUs+=definition.nativePeriodUs;const target=match.units.get(entry.target);if(!target||target.hp<=0){endBite(match,hero,entry,"target");return;}const amount=match.damage(hero,target,entry.damagePerPulseHundredths,"magic",definition.nativeDamageProfile);match.emit("pudgeDismemberDamage",{source:hero.id,target:target.id,skill:3,serial:entry.serial,amount,raw:entry.damagePerPulseHundredths,sourceAtUs:atUs});}
}
function upgradedBiteEvaluation(match,hero,entry,event,atUs){
 if(entry.complete)return;entry.evaluations++;const definition=ability(match,3),upgrade=definition.scepter;if(event){if(event.type==="death"||event.ability===upgrade.ability)endBite(match,hero,entry,event.reason??event.type);return;}
 if(entry.evaluations>upgrade.watchdogEvaluationExclusive){endBite(match,hero,entry,"source-watchdog");match.clearOrder(hero,"source-watchdog");return;}if(entry.rank<=0)return;entry.pulses++;const target=match.units.get(entry.target);if(!target||entry.pulses>=(heroClass(match,target)?upgrade.heroPulseExclusive:upgrade.unitPulseExclusive))return;const raw=upgrade.flatBaseHundredths+upgrade.flatPerRankHundredths*entry.rank+Math.floor(match.stats(hero).STR*100*upgrade.strengthBasisPoints/10000),before=hero.hp;hero.hp=Math.min(hero.maxHp,hero.hp+raw);const amount=match.damage(hero,target,raw,"magic",definition.scriptDamageProfile);match.emit("pudgeDismemberScepterDamage",{source:hero.id,target:target.id,skill:3,serial:entry.serial,rank:entry.rank,raw,amount,healedHundredths:hero.hp-before,evaluations:entry.evaluations,sourceAtUs:atUs});
}
function dismember(match,hero,target,rank){
 if(!target||captureSpellBlock(match,hero,target,3))return;const definition=ability(match,3),current=state(hero),duration=heroClass(match,target)?rank.durationMs:rank.unitDurationMs,id=rank.nativeAbility??definition.id;match.clearOrder(target,"stun");if(!match.beginChannel(hero,{ability:id,slot:3,target:target.id,durationMs:duration}))return;const serial=++current.sequence,entry={serial,rank:rank.rank,target:target.id,token:`pudge:dismember:${hero.id}:${serial}`,scepter:Boolean(rank.scepter),untilUs:now(match)+duration*1000,nextDamageUs:now(match)+definition.nativeFirstDamageUs,nextScriptUs:now(match)+definition.scepter.scriptPeriodUs,damagePerPulseHundredths:rank.damagePerPulseHundredths??0,evaluations:0,pulses:0,effects:[],complete:false};current.bites.push(entry);applyPause(match,target,{source:hero.id,ability:id,token:entry.token});addBuff(hero,definition.buff.id);addBuff(target,definition.buff.id);hero.action=definition.animation;entry.effects.push(originalEffect(match,hero,target,3,definition.buff,duration),originalEffect(match,hero,target,3,definition.targetEffect,duration),originalEffect(match,hero,hero,3,definition.specialEffect,duration));match.emit("skillSound",{source:hero.id,target:hero.id,skill:3,key:definition.sound,loop:false,global:false,x:Math.round(hero.x/fixed),y:Math.round(hero.y/fixed)});if(entry.scepter)upgradedBiteEvaluation(match,hero,entry,null,now(match));
}

function rotAiOrder(match,hero,target){
 if(!hero.skills[1]||isHexed(match,hero)||isPaused(match,hero)||isSleeping(match,hero)||isSilenced(match,hero))return null;
 const active=Boolean(hero.skillState?.pudge?.rot.active),definition=ability(match,1),damage=definition.levels[hero.skills[1]-1].damagePerTickHundredths;
 const nearby=target&&target.hp>0&&target.team!==hero.team&&!target.invulnerable&&!classified(match,target,"structure")&&!isLocustUnit(match,target)&&match.visibleTo(hero.team,target)&&within(hero,target,definition.radius);
 const desired=Boolean(nearby&&hero.hp>damage*3&&hero.hp*5>=hero.maxHp);
 if(active===desired)return null;
 return {actor:hero.actor??hero.ownerActor,type:"abilityOrder",arg:desired?5:6};
}

export const pudgeKit={
 target(slot){return slot===0?"unit-or-point":slot===2?"passive":slot===3?"unit":"none";},
 canCast(match,hero,slot,target){if(slot===0)return hookReady(match)&&hookAim(match,hero,target);if(slot===1||slot>=5)return false;if(slot!==3||!target||target.hp<=0||target.team===hero.team||target.invulnerable||classified(match,target,"structure")||!isOrganicUnit(match,target)||isLocustUnit(match,target)||!match.visibleTo(hero.team,target))return false;return ability(match,3).magicImmuneTargetsAllowed||!isMagicImmune(match,target);},
 modifyRank(match,hero,slot,rank){if(!rank)return rank;if(slot===3&&upgraded(match,hero)){const upgrade=ability(match,3).scepter;return {...rank,...upgrade.levels[rank.rank-1],scepter:true,nativeAbility:upgrade.ability,nativeRank:rank.rank};}return rank;},
 abilityAvailable(match,hero,command){if(command===1)return false;if(command===5||command===6){const active=Boolean(hero.skillState?.pudge?.rot.active);return command===5?!active:active;}return true;},
 abilityPresentation(match,hero,command){return command===6?ability(match,1).off:null;},
 onAbilityOrder(match,hero,command){if(![5,6].includes(command)||hero.hp<=0||!hero.skills[1]||!this.abilityAvailable(match,hero,command))return false;return toggleRot(match,hero,command===5);},
 onCast(match,hero,order,rank){if(order.arg===0)meatHook(match,hero,order,rank);else if(order.arg===3)dismember(match,hero,match.units.get(order.target),rank);},
 onLearn(match,hero,slot){if(slot===2&&hero.skills[2]===1&&!hero.illusion)state(hero).heapTimers.push({nextUs:now(match)+ability(match,2).periodUs});},
 modifyIncomingDamage(match,source,target,amount,type){const rank=target.skills?.[2]??0;return type==="magic"&&rank>0?Math.floor(amount*ability(match,2).levels[rank-1].damageTakenBasisPoints/10000):amount;},
 onSpellEndCast(match,caster,event){
  for(const hero of owners(match))if(hero.id===caster.id)for(const entry of state(hero).bites)if(!entry.complete){if(entry.scepter)upgradedBiteEvaluation(match,hero,entry,{type:"endcast",ability:event.ability,reason:event.reason},now(match));else if(event.ability===ability(match,3).id){if(event.completed)nativeBiteDamage(match,hero,entry,Math.min(now(match),entry.untilUs));endBite(match,hero,entry,event.reason??"endcast");}}
 },
 onUnitDeath(match,killer,victim){
  recordHeap(match,killer,victim);if(rawType(match,victim)==="U00F"){if(victim.skillState?.pudge?.rot.active)toggleRot(match,victim,false);if(killer===victim)selfDeath(match,victim);}for(const hero of owners(match))for(const entry of state(hero).bites)if(!entry.complete&&(entry.target===victim.id||hero.id===victim.id)){if(entry.scepter)upgradedBiteEvaluation(match,hero,entry,{type:"death",reason:"death"},now(match));else endBite(match,hero,entry,"death");match.endChannel(hero,"target-death");}
 },
 onTick(match,hero){
  const current=state(hero),atUs=now(match);for(const entry of current.hooks){while(!entry.complete&&entry.nextUs<=atUs){const due=entry.nextUs;if(entry.mode==="outward")hookOutward(match,hero,entry,due);else hookReturn(match,hero,entry,due);}}current.hooks=current.hooks.filter(value=>!value.complete);
  for(const timer of current.pathingTimers)if(timer.atUs<=atUs){const target=match.units.get(timer.target);if(target)target.pathingDisabled=false;match.releaseScriptUnit(timer.target,timer.token);timer.complete=true;}current.pathingTimers=current.pathingTimers.filter(value=>!value.complete);
  for(const timer of current.markerTimers)if(timer.atUs<=atUs){integerState(hero)[ability(match,0).hitMarker.key]=ability(match,0).hitMarker.resetValue;timer.complete=true;}current.markerTimers=current.markerTimers.filter(value=>!value.complete);
  if(current.rot.active&&(hero.hp<=0||hero.skills[1]<=0))toggleRot(match,hero,false);if(current.rot.active){rotAura(match,hero);while(current.rot.active&&current.rot.nextUs<=atUs){const due=current.rot.nextUs;current.rot.nextUs+=ability(match,1).periodUs;rotPulse(match,hero,due);}}
  for(const timer of current.heapTimers)while(timer.nextUs<=atUs){const due=timer.nextUs;timer.nextUs+=ability(match,2).periodUs;heapGrant(match,hero,due);}
  for(const entry of current.bites){const target=match.units.get(entry.target);if(entry.complete)continue;if(hero.hp<=0||!target||target.hp<=0||!hasUnitAbility(match,target,ability(match,3).buff.id)){endBite(match,hero,entry,"target-or-buff");match.endChannel(hero,"target-or-buff");continue;}nativeBiteDamage(match,hero,entry,atUs);while(entry.scepter&&!entry.complete&&entry.nextScriptUs<=atUs){const due=entry.nextScriptUs;entry.nextScriptUs+=ability(match,3).scepter.scriptPeriodUs;upgradedBiteEvaluation(match,hero,entry,null,due);}}current.bites=current.bites.filter(value=>!value.complete);
  for(const entry of current.selfDeaths){if(entry.hidden&&hero.hp>0){hero.hidden=false;entry.hidden=false;entry.revived=true;invalidate(match);}while(!entry.complete&&entry.nextUs<=atUs){entry.nextUs+=ability(match,1).selfDeath.hidePeriodUs;entry.evaluations++;if(entry.evaluations===1&&!entry.revived&&hero.hp<=0){hero.hidden=true;entry.hidden=true;invalidate(match);}if(entry.evaluations>ability(match,1).selfDeath.terminalEvaluationExclusive)entry.complete=true;}}current.selfDeaths=current.selfDeaths.filter(value=>!value.complete||value.hidden);
  for(const entry of current.effects){const target=match.units.get(entry.target);if(target){entry.x=target.x;entry.y=target.y;}}current.effects=current.effects.filter(value=>value.until>match.frame);
 },
 modifyUnitStats(match,hero,target,stats){const scale=target.ownerHeroId===hero.id?target.skillState?.nativeTimeScaleMilli:undefined;return Number.isSafeInteger(scale)?{...stats,timeScaleMilli:scale}:stats;},
 channelAiOrder(match,hero){
  const channel=hero.skillState?.channel;
  return channel?.slot===3?rotAiOrder(match,hero,match.units.get(channel.target)):null;
 },
 retreatAiOrder(match,hero){return canIssueAbilityOrder(match,hero,6)?{type:"abilityOrder",arg:6}:null;},
 aiOrder(match,hero,target){
  if(hero.skillState?.channel||isPaused(match,hero)||isHexed(match,hero)||isSleeping(match,hero))return null;
  const rot=rotAiOrder(match,hero,target);
  if(rot?.arg===6||!target||target.hp<=0||!match.visibleTo(hero.team,target))return rot;
  for(const slot of [3,0])if(hero.skills[slot]&&match.canCast(hero,slot,target)&&within(hero,target,match.rank(hero,slot).castRange))return {actor:hero.actor??hero.ownerActor,type:slot===0?"groundCast":"cast",arg:slot,...(slot===0?{x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)}:{target:target.id})};
  return rot;
 },
 visuals(match,hero){
  const current=hero.skillState?.pudge;if(!current)return [];const result=[];for(const entry of current.effects){if(entry.until<=match.frame)continue;const target=match.units.get(entry.target),art=entry.art;let sequence=art.sequence,begin=entry.begin,loop=false,phase="initial";if(entry.releaseAt!==null){sequence="death";begin=entry.releaseAt;phase="release";}else if(entry.sustained&&art.nativeSequences.stand&&match.frame>=entry.begin+ticks(art.nativeSequences.birth?.durationMs??0)){sequence="stand";begin=entry.begin+ticks(art.nativeSequences.birth?.durationMs??0);loop=true;phase="stand";}result.push({kind:target?"attachment":"ground",key:`pudge:${hero.id}:${entry.serial}:${phase}`,source:hero.id,target:target?.id??0,skill:entry.slot,model:art.model,attachment:art.attachment,sequence,loop,begin,until:entry.until,x:entry.x,y:entry.y,allowDead:true});}if(current.rot.active){const art=ability(match,1).nativeBuffs.find(value=>value.model);if(art)result.push({kind:"attachment",key:`pudge:${hero.id}:rot:${current.rot.begin}`,source:hero.id,target:hero.id,skill:1,model:art.model,attachment:art.attachment,sequence:art.nativeSequences.stand?"stand":art.sequence,loop:Boolean(art.nativeSequences.stand),begin:current.rot.begin,until:null});}return result;
 },
};
