import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {isOrganicUnit,hasUnitAbility,isMagicImmune,captureSpellBlock}from "../spell-protection.mjs";

function state(hero){hero.skillState??={};return hero.skillState.viper??={sequence:0,autocast:false,toxinDamage:0,toxinResets:[],skinRegistered:false,skinDamageDepth:0,skins:[],poisons:[],strikes:[],effects:[]};}
function ability(match,slot){return match.data.abilities[match.data.heroes.viper.abilities[slot]];}
function owners(match){return match.players.filter(hero=>hero?.key==="viper");}
function within(a,b,radius,strict=false){const dx=a.x-b.x,dy=a.y-b.y,limit=radius*fixed;return strict?dx*dx+dy*dy<limit*limit:dx*dx+dy*dy<=limit*limit;}
function organicVictim(match,hero,target){return Boolean(target&&target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!target.invulnerable&&isOrganicUnit(match,target)&&!hasUnitAbility(match,target,"Aloc"));}
function poisonVictim(match,hero,target){return organicVictim(match,hero,target)&&!isMagicImmune(match,target);}
function addBuff(unit,id){unit.skillState??={};unit.skillState.buffs??=[];if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);}
function removeBuff(unit,id){for(const current of [unit,unit.skillState])if(current)for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"]){const values=current[key];if(Array.isArray(values))current[key]=values.filter(value=>value!==id);else if(values&&typeof values==="object")delete values[id];}}
function setNativeInteger(unit,key,value){unit.skillState??={};unit.skillState.nativeIntegers??={};unit.skillState.nativeIntegers[key]=value;}
function setExpiry(unit,key,value){unit.skillState??={};unit.skillState.nativeExpiryFrames??={};unit.skillState.nativeExpiryFrames[key]=value;}
function expiry(unit,key){return unit.skillState?.nativeExpiryFrames?.[key]??0;}
function unitType(match,unit){return match.blueprint(unit).id??unit.key;}
function cleanupAfter(next,deadline,period){return next>deadline?next:next+(Math.floor((deadline-next)/period)+1)*period;}

function effect(match,hero,target,slot,art,until){
 if(!art?.model)return 0;const current=state(hero),entry={serial:++current.sequence,target:target.id,x:target.x,y:target.y,slot,art,begin:match.frame,until,sustained:true,releaseAt:null};current.effects.push(entry);match.emit("skillEffect",{source:hero.id,target:target.id,skill:slot,model:art.model,attachment:art.attachment,sequence:art.sequence,durationMs:(until-match.frame)*50,persistent:true,phase:"viperOriginal",x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});return entry.serial;
}
function releaseEffect(match,hero,serial){const entry=state(hero).effects.find(value=>value.serial===serial);if(!entry||entry.releaseAt!==null)return;entry.releaseAt=match.frame;entry.until=match.frame+ticks(entry.art.nativeSequences.death?.durationMs??0);}
function extendEffect(hero,serial,until){const entry=state(hero).effects.find(value=>value.serial===serial&&value.releaseAt===null);if(entry)entry.until=until;}
function slow(hero,target,definition,rank,until){target.skillState??={};target.skillState.slows??=[];target.skillState.slows=target.skillState.slows.filter(value=>value.buff!==definition.buff.id);target.skillState.slows.push({source:hero.id,ability:definition.id,buff:definition.buff.id,stackGroup:definition.buff.id,until,moveBasisPoints:rank.moveSlowBasisPoints,attackBasisPoints:rank.attackSlowBasisPoints});addBuff(target,definition.buff.id);}
function clearSlow(target,buff){if(target.skillState?.slows)target.skillState.slows=target.skillState.slows.filter(value=>value.buff!==buff);removeBuff(target,buff);}

function damageBits(match,hero,amount){
 const current=state(hero),definition=ability(match,1);current.toxinDamage=amount;for(const bit of definition.damageBits)if(amount&bit.damage)addBuff(hero,bit.id);else removeBuff(hero,bit.id);
}
function captureToxin(match,hero,target){
 if(!target||!hero.skills[1])return;const definition=ability(match,1),rank=definition.levels[hero.skills[1]-1];let factor=1;for(const threshold of definition.thresholdPercentages){if(target.hp*100>target.maxHp*threshold)break;factor*=2;}const divisor=target.kind==="hero"?4:4*definition.nonHeroDivisor,amount=Math.trunc(rank.baseDamageQuarters*factor/divisor);damageBits(match,hero,amount);setNativeInteger(hero,definition.guardNativeKey,1);state(hero).toxinResets.push(match.frame+ticks(definition.temporaryMs));match.emit("viperNethertoxin",{source:hero.id,target:target.id,rank:rank.rank,amount,life:target.hp,maximumLife:target.maxHp,until:match.frame+ticks(definition.temporaryMs)});
}

function endPoison(match,hero,entry){if(entry.complete)return;entry.complete=true;const target=match.units.get(entry.target),definition=ability(match,0);if(target?.skillState?.viperPoison?.serial===entry.serial&&target.skillState.viperPoison.source===hero.id){delete target.skillState.viperPoison;clearSlow(target,definition.buff.id);}releaseEffect(match,hero,entry.effect);}
function applyPoison(match,hero,target,rankNumber){
 const current=state(hero),definition=ability(match,0),rank={...definition.levels[rankNumber-1]},previous=current.poisons.find(value=>!value.complete&&value.target===target.id&&target.skillState?.viperPoison?.source===hero.id&&target.skillState.viperPoison.serial===value.serial);if(previous){previous.rank=rank.rank;previous.parameters=rank;previous.next=match.frame+ticks(rank.periodMs);previous.until=match.frame+ticks(rank.durationMs);slow(hero,target,definition,rank,previous.until);extendEffect(hero,previous.effect,previous.until);return;}const entry={serial:++current.sequence,target:target.id,rank:rank.rank,parameters:rank,next:match.frame+ticks(rank.periodMs),until:match.frame+ticks(rank.durationMs),effect:0,complete:false};target.skillState??={};target.skillState.viperPoison={source:hero.id,serial:entry.serial};slow(hero,target,definition,rank,entry.until);entry.effect=effect(match,hero,target,0,definition.buff,entry.until);current.poisons.push(entry);match.emit("viperPoison",{source:hero.id,target:target.id,rank:rank.rank,until:entry.until});
}
function poisonTick(match,hero,entry){
 const target=match.units.get(entry.target),definition=ability(match,0),marker=target?.skillState?.viperPoison;if(!target||target.hp<=0||isMagicImmune(match,target)||!hasUnitAbility(match,target,definition.buff.id)||marker?.source!==hero.id||marker.serial!==entry.serial){endPoison(match,hero,entry);return;}
 while(!entry.complete&&entry.next<=match.frame&&entry.next<=entry.until){entry.next+=ticks(entry.parameters.periodMs);const amount=entry.parameters.damagePerSecondHundredths;match.damage(hero,target,amount,"magic");match.emit("viperPoisonTick",{source:hero.id,target:target.id,rank:entry.rank,amount});if(target.hp<=0)endPoison(match,hero,entry);}if(entry.until<=match.frame)endPoison(match,hero,entry);
}

function endSkin(match,hero,entry){
 if(entry.complete)return;entry.complete=true;const target=match.units.get(entry.target),definition=ability(match,2);if(target){setExpiry(target,definition.expiryNativeKey,0);for(const rank of definition.levels)removeBuff(target,rank.container);removeBuff(target,definition.effectAbility);clearSlow(target,definition.buff.id);}for(const serial of entry.effects)releaseEffect(match,hero,serial);
}
function refreshSkinVisuals(match,target,deadline){
 const definition=ability(match,2);for(const hero of owners(match))for(const entry of state(hero).skins)if(!entry.complete&&entry.target===target.id){const until=cleanupAfter(entry.next,deadline,ticks(definition.periodMs));for(const serial of entry.effects)extendEffect(hero,serial,until);for(const modifier of target.skillState?.slows??[])if(modifier.buff===definition.buff.id)modifier.until=until;}
}
function applySkin(match,hero,target){
 const current=state(hero),definition=ability(match,2),old=expiry(target,definition.expiryNativeKey),deadline=match.frame+ticks(definition.durationMs);setExpiry(target,definition.expiryNativeKey,deadline);if(old>match.frame){refreshSkinVisuals(match,target,deadline);return;}
 const rank={...definition.levels[hero.skills[2]-1]},entry={serial:++current.sequence,target:target.id,rank:rank.rank,parameters:rank,next:match.frame+ticks(definition.periodMs),effects:[],complete:false},until=cleanupAfter(entry.next,deadline,ticks(definition.periodMs));if(!definition.excludedUnitTypes.includes(unitType(match,target))){addBuff(target,rank.container);addBuff(target,definition.effectAbility);slow(hero,target,definition,rank,until);entry.effects=[effect(match,hero,target,2,definition.effect,until),effect(match,hero,target,2,definition.buff,until)];}current.skins.push(entry);match.emit("viperSkin",{source:hero.id,target:target.id,rank:rank.rank,deadline});
}
function skinTick(match,hero,entry){
 const target=match.units.get(entry.target),definition=ability(match,2);if(!target||target.hp<=0||isMagicImmune(match,target)){endSkin(match,hero,entry);return;}while(!entry.complete&&entry.next<=match.frame){const at=entry.next;entry.next+=ticks(definition.periodMs);if(expiry(target,definition.expiryNativeKey)<at){endSkin(match,hero,entry);break;}const current=state(hero),amount=entry.parameters.damagePerTickHundredths;current.skinDamageDepth++;try{match.damage(hero,target,amount,"magic",definition.nativeDamageProfile);}finally{current.skinDamageDepth--;}match.emit("viperSkinTick",{source:hero.id,target:target.id,rank:entry.rank,amount});if(target.hp<=0)endSkin(match,hero,entry);}
}

function strike(match,hero,target,rank){
 const definition=ability(match,3);for(const buff of definition.removedBuffsOnEffect)removeBuff(target,buff);const shot=launchSpellProjectile(match,hero,{arg:3,target:target.id},rank,{speed:definition.projectile.speed,homing:true,stepMs:50,impactSteps:1,disjointable:true,blocked:captureSpellBlock(match,hero,target,3)});shot.viperRank={...rank};shot.projectile={model:definition.projectile.model,speed:definition.projectile.speed,homing:definition.projectile.homing,arcBasisPoints:definition.projectile.arcBasisPoints};
}
function endStrike(match,hero,entry){if(entry.complete)return;entry.complete=true;const target=match.units.get(entry.target),definition=ability(match,3);if(target?.skillState?.viperStrike?.serial===entry.serial&&target.skillState.viperStrike.source===hero.id){delete target.skillState.viperStrike;clearSlow(target,definition.buff.id);}releaseEffect(match,hero,entry.effect);}
function strikeImpact(match,hero,target,hit){
 if(hit.blocked||!organicVictim(match,hero,target))return;const current=state(hero),definition=ability(match,3),rank={...hit.viperRank},entry={serial:++current.sequence,target:target.id,rank:rank.rank,parameters:rank,beginUs:match.frame*50000,nextSlowUs:match.frame*50000+definition.slowRecovery.periodMs*1000,untilUs:match.frame*50000+rank.durationMs*1000,next:match.frame+ticks(rank.periodMs),until:match.frame+ticks(rank.durationMs),effect:0,complete:false};target.skillState??={};target.skillState.viperStrike={source:hero.id,serial:entry.serial};slow(hero,target,definition,rank,entry.until);entry.effect=effect(match,hero,target,3,definition.buff,entry.until);current.strikes.push(entry);if(rank.initialDamageHundredths>0)match.damage(hero,target,rank.initialDamageHundredths,"magic",definition.nativeDamageProfile);match.emit("impact",{source:hero.id,target:target.id,skill:3,model:definition.projectile.model,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
}
function strikeSlow(match,hero,target,entry){
 const definition=ability(match,3),rank=entry.parameters,durationUs=rank.durationMs*1000;if(rank.decayPower!==1)throw Error("Original Viper Strike recovery requires DataD1");while(entry.nextSlowUs<=match.frame*50000&&entry.nextSlowUs<entry.untilUs){const elapsedUs=entry.nextSlowUs-entry.beginUs,remainingUs=Math.abs(elapsedUs-durationUs),moveBasisPoints=Math.floor(rank.moveSlowBasisPoints*remainingUs/durationUs),attackBasisPoints=Math.floor(rank.attackSlowBasisPoints*remainingUs/durationUs);entry.nextSlowUs+=definition.slowRecovery.periodMs*1000;for(const modifier of target.skillState.slows??[])if(modifier.buff===definition.buff.id&&modifier.source===hero.id){modifier.moveBasisPoints=moveBasisPoints;modifier.attackBasisPoints=attackBasisPoints;}}
}
function strikeTick(match,hero,entry){
 const target=match.units.get(entry.target),definition=ability(match,3),marker=target?.skillState?.viperStrike;if(!target||target.hp<=0||!hasUnitAbility(match,target,definition.buff.id)||marker?.source!==hero.id||marker.serial!==entry.serial){endStrike(match,hero,entry);return;}strikeSlow(match,hero,target,entry);while(!entry.complete&&entry.next<=match.frame&&entry.next<entry.until){entry.next+=ticks(entry.parameters.periodMs);const amount=entry.parameters.damagePerTickHundredths;match.damage(hero,target,amount,"magic",definition.nativeDamageProfile);match.emit("viperStrikeTick",{source:hero.id,target:target.id,rank:entry.rank,amount});if(target.hp<=0)endStrike(match,hero,entry);}if(entry.until<=match.frame)endStrike(match,hero,entry);
}

export const viperKit={
 target(slot){return slot===1||slot===2?"passive":"unit";},
 attackAbility(match,hero,command){return command===0?{spellStart:true}:null;},
 canCast(match,hero,slot,target){return (slot===0?poisonVictim(match,hero,target):slot===3&&organicVictim(match,hero,target))&&match.visibleTo(hero.team,target);},
 modifyRank(match,hero,slot,rank){return slot===3&&hero.inventory?.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id))?{...rank,...ability(match,3).scepter.levels[rank.rank-1],scepter:true}:rank;},
 autocastState(match,hero,command){return command===0?{enabled:Boolean(hero.skillState?.viper?.autocast)}:null;},
 onAutocastOrder(match,hero,command,enabled){if(command!==0)return false;state(hero).autocast=enabled;return true;},
 onLearn(match,hero,slot){const current=state(hero);if(slot===2&&hero.skills[2]===1&&!hero.illusion&&!hero.isIllusion)current.skinRegistered=true;},
 onSpellStart(match,caster,event){if(caster.key==="viper"&&event.ability===ability(match,0).id&&caster.skills[1])captureToxin(match,caster,match.units.get(event.target));},
 onAttackStart(match,source,target){if(source.key!=="viper"||!source.skills[1]||source.illusion||source.isIllusion||target.team===source.team||source.skillState?.nativeIntegers?.[ability(match,1).guardNativeKey]===1)return;captureToxin(match,source,target);},
 onCast(match,hero,order,rank){if(order.arg===3){const target=match.units.get(order.target);if(target)strike(match,hero,target,rank);}},
 onAttackRoll(match,hero,target,hit){
  const current=state(hero),manual=hit.attackAbility?.command===0&&hit.attackAbility.manual,rankNumber=manual?hit.attackAbility.rank:hero.skills[0],definition=ability(match,0),rank=definition.levels[rankNumber-1];if(!rank||hit.secondary||!poisonVictim(match,hero,target)||!manual&&(!current.autocast||hero.mana<rank.mana*100))return;if(!manual)hero.mana-=rank.mana*100;hit.viperPoison={rank:rankNumber,manual:Boolean(manual)};hit.projectile={model:definition.projectile.model,speed:definition.projectile.speed,homing:definition.projectile.homing,arcBasisPoints:definition.projectile.arcBasisPoints,weaponVisual:{...match.blueprint(hero).weaponVisual,arcBasisPoints:definition.projectile.arcBasisPoints}};
 },
 onAttackHit(match,hero,target,hit){if(hit.miss||hit.secondary||!hit.viperPoison||!poisonVictim(match,hero,target))return;applyPoison(match,hero,target,hit.viperPoison.rank);},
 onImpact(match,hero,target,hit){if(hit.skill===3)strikeImpact(match,hero,target,hit);},
 onDamage(match,source,target){
  if(!source||target.key!=="viper"||!state(target).skinRegistered||!target.skills[2]||owners(match).some(hero=>hero.skillState?.viper?.skinDamageDepth>0))return;const definition=ability(match,2);let attacker=source;if(hasUnitAbility(match,source,definition.proxyMarker))attacker=match.units.get(source.ownerHeroId??source.owner)??match.players.find(hero=>hero&&(hero.actor??hero.team)===(source.ownerActor??source.actor))??source;if(attacker.kind==="structure"||attacker.team===target.team||!within(target,attacker,definition.radius,definition.strictRadius)||isMagicImmune(match,attacker)||hasUnitAbility(match,target,definition.doomExclusion))return;applySkin(match,target,attacker);
 },
 modifyIncomingDamage(match,source,target,amount,type){const rank=target.skills[2];return type==="magic"&&rank?Math.floor(amount*ability(match,2).levels[rank-1].damageTakenBasisPoints/10000):amount;},
 modifyStats(match,hero,stats){const damage=hero.skillState?.viper?.toxinDamage??0;stats.min+=damage;stats.max+=damage;return stats;},
 onUnitDeath(match,killer,victim){for(const hero of owners(match)){const current=state(hero);for(const entry of current.poisons)if(entry.target===victim.id)endPoison(match,hero,entry);for(const entry of current.skins)if(entry.target===victim.id)endSkin(match,hero,entry);for(const entry of current.strikes)if(entry.target===victim.id)endStrike(match,hero,entry);}},
 onTick(match,hero){
  const current=state(hero),toxin=ability(match,1);for(const at of current.toxinResets)if(at<=match.frame){damageBits(match,hero,0);setNativeInteger(hero,toxin.guardNativeKey,2);}current.toxinResets=current.toxinResets.filter(at=>at>match.frame);for(const entry of current.poisons)poisonTick(match,hero,entry);for(const entry of current.skins)skinTick(match,hero,entry);for(const entry of current.strikes)strikeTick(match,hero,entry);current.poisons=current.poisons.filter(entry=>!entry.complete);current.skins=current.skins.filter(entry=>!entry.complete);current.strikes=current.strikes.filter(entry=>!entry.complete);for(const entry of current.effects){const target=match.units.get(entry.target);if(target){entry.x=target.x;entry.y=target.y;}}current.effects=current.effects.filter(entry=>entry.until>match.frame);
 },
 aiOrder(match,hero,target){if(!target||!match.visibleTo(hero.team,target))return null;if(hero.skills[3]&&match.canCast(hero,3,target)&&within(hero,target,match.rank(hero,3).castRange))return {actor:hero.actor??hero.team,type:"cast",arg:3,target:target.id};if(hero.skills[0]&&match.canCast(hero,0,target)&&within(hero,target,match.rank(hero,0).castRange))return {actor:hero.actor??hero.team,type:"cast",arg:0,target:target.id};return null;},
 visuals(match,hero){
  const result=[],current=hero.skillState?.viper;if(!current)return result;for(const entry of current.effects){if(entry.until<=match.frame)continue;const target=match.units.get(entry.target),ground=!target||target.hp<=0;let sequence=entry.art.sequence,begin=entry.begin,phase="initial",loop=false;if(entry.releaseAt!==null){sequence="death";begin=entry.releaseAt;phase="death";}else if(entry.sustained){const birth=ticks(entry.art.nativeSequences.birth?.durationMs??0);if(entry.art.nativeSequences.stand&&match.frame>=entry.begin+birth){sequence="stand";begin=entry.begin+birth;phase="stand";loop=true;}}result.push({kind:ground?"ground":"attachment",key:`viper:${hero.id}:effect:${entry.serial}:${phase}`,source:hero.id,target:ground?0:entry.target,skill:entry.slot,model:entry.art.model,attachment:entry.art.attachment,sequence,loop,begin,until:entry.until,x:entry.x,y:entry.y,height:0,allowDead:true});}return result;
 },
};
