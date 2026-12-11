import {fixed}from "./navigation.mjs";
import {hasUnitAbility,isLocustUnit}from "./spell-protection.mjs";

const supportedRoars=new Set(["AIrr","A0DL"]);
function now(match){return match.frame*50000;}
function actor(unit){return unit?.ownerActor??unit?.actor;}
function validActor(value){return Number.isSafeInteger(value)&&value>=0&&value<10;}
function within(a,b,radius){const dx=a.x-b.x,dy=a.y-b.y,limit=radius*fixed;return dx*dx+dy*dy<=limit*limit;}
function addBuff(unit,id){unit.skillState??={};unit.skillState.buffs??=[];if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);}
function removeBuff(unit,id){for(const current of [unit,unit.skillState])if(current)for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"]){const values=current[key];if(Array.isArray(values))current[key]=values.filter(value=>value!==id);else if(values&&typeof values==="object")delete values[id];}}
function activeRoar(match,unit){const current=unit?.skillState?.nativeRoar;return current&&unit.hp>0&&current.untilUs>now(match)&&hasUnitAbility(match,unit,current.buff)?current:null;}
function effectFor(match,unit,entry){return unit.skillState?.powerupEffects?.find(value=>value.serial===entry.effect);}
function releaseEffect(match,unit,entry){const effect=effectFor(match,unit,entry);if(!effect||effect.releaseUs!==null)return;effect.releaseUs=now(match);effect.untilUs=effect.releaseUs+(effect.art.nativeSequences.death?.durationMs??0)*1000;}
function endRoar(match,unit,reason){const current=unit.skillState?.nativeRoar;if(!current)return false;removeBuff(unit,current.buff);releaseEffect(match,unit,current);unit.skillState.nativeRoar=null;match.emit("nativeRoarEnd",{source:current.source,target:unit.id,ability:current.ability,buff:current.buff,reason,atUs:now(match)});return true;}
function targetFor(match,source,target,definition,rank){
 if(!target||target.hp<=0||isLocustUnit(match,target)||target.invulnerable)return false;const types=definition.targetTypes;
 if(types.length===1&&types[0]==="self")return target.id===source.id;
 if(types.includes("hero")&&target.kind!=="hero")return false;
 if(types.includes("player")&&actor(target)!==actor(source))return false;
 if(types.includes("self")&&target.id===source.id)return true;
 return within(source,target,rank.aoe);
}
function snapshotWeapon(match,unit,rank){
 const definition=match.blueprint(unit),dice=definition.attackDice;if(!dice||unit.kind!=="hero")return null;const attributes=match.stats(unit),primary=attributes[definition.primary],base=dice.base+primary;
 if(![base,dice.count,dice.sides,rank.damageBasisPoints].every(Number.isSafeInteger)||base<0||dice.count<0||dice.sides<0||rank.damageBasisPoints%10000!==0)return null;
 const factor=rank.damageBasisPoints/10000,meanNumerator=base*2+dice.count*(dice.sides+1),twiceProduct=meanNumerator*factor;if(factor<1||factor>4||meanNumerator<1||!Number.isSafeInteger(twiceProduct)||twiceProduct>8388607)return null;
 const damageBonus=unit.illusion||unit.isIllusion?0:Math.floor((twiceProduct+1)/2);return {base,count:dice.count,sides:dice.sides,weaponIndex:0,meanNumerator,damageBonus};
}
function beginEffect(match,source,unit,definition){
 const art=definition.buff.effect;if(!art?.model)return 0;unit.skillState.powerupEffects??=[];unit.skillState.powerupEffectSequence=(unit.skillState.powerupEffectSequence??0)+1;const serial=unit.skillState.powerupEffectSequence;unit.skillState.powerupEffects.push({serial,source:source.id,art,beginUs:now(match),releaseUs:null,untilUs:Number.MAX_SAFE_INTEGER});match.emit("skillEffect",{source:source.id,target:unit.id,model:art.model,attachment:art.attachment,sequence:art.sequence,persistent:true,phase:"nativeRoar",x:Math.round(unit.x/fixed),y:Math.round(unit.y/fixed)});return serial;
}

export function powerupDefinition(match,id){return match.data.powerups?.items?.[id]??null;}

export function canPickupPowerup(match,unit,drop){
 const definition=powerupDefinition(match,drop?.itemId);if(!definition?.implemented||!definition.powerup||!definition.usable||!definition.perishable||!unit||unit.hp<=0||unit.illusion||unit.isIllusion||match.units.get(unit.id)!==unit||!validActor(actor(unit))||!Number.isSafeInteger(drop?.id)||drop.powerupCollector!==undefined)return false;
 return Object.values(match.data.powerups.inventoryAbilities).some(value=>value.canGetItemsExplicit&&value.canUseItemsExplicit&&hasUnitAbility(match,unit,value.id));
}

export function nativeRoarDamageBonus(match,unit){const current=activeRoar(match,unit);if(!current)return 0;if(!Number.isSafeInteger(current.damageBonus)||current.damageBonus<0)throw Error("Native Roar cache must use nonnegative integer damage");return current.damageBonus;}

export function getNativeRoar(match,unit){const current=activeRoar(match,unit);return current?Object.freeze({ability:current.ability,nativeRank:current.nativeRank,buff:current.buff,source:current.source,damageBasisPoints:current.damageBasisPoints,damageBonus:current.damageBonus,beginUs:current.beginUs,untilUs:current.untilUs}):null;}

export function removeNativeRoar(match,unit,buffId){const current=unit?.skillState?.nativeRoar;return current?.buff===buffId?endRoar(match,unit,"ability-remove"):false;}

export function castNativeRoar(match,request){
 const source=request?.source,definition=match.data.powerups?.abilities?.[request?.ability],nativeRank=request?.nativeRank,atUs=now(match);
 if(!source||source.hp<=0||!validActor(actor(source))||!Number.isSafeInteger(source.id)||!Number.isSafeInteger(source.x)||!Number.isSafeInteger(source.y)||!supportedRoars.has(request.ability)||definition?.nativeFields.code!=="Aroa"||!Number.isSafeInteger(nativeRank)||nativeRank<1||nativeRank>definition.levels.length||request.targetMode!=="none"||request.sourceAtUs!==undefined&&(!Number.isSafeInteger(request.sourceAtUs)||request.sourceAtUs<0||request.sourceAtUs>atUs))return {ok:false,targets:[],reason:"invalid-native-roar-request"};
 const rank=definition.levels[nativeRank-1],targets=[...match.units.values()].filter(unit=>targetFor(match,source,unit,definition,rank)).sort((a,b)=>a.id-b.id),snapshots=targets.map(unit=>snapshotWeapon(match,unit,rank));if(snapshots.some(value=>!value))return {ok:false,targets:[],reason:"unverified-native-roar-weapon-domain"};
 for(let index=0;index<targets.length;index++){
  const unit=targets[index],weaponSnapshot=snapshots[index],old=activeRoar(match,unit),untilUs=Math.max(old?.untilUs??0,atUs+(unit.kind==="hero"?rank.heroDurationMs:rank.durationMs)*1000),sameAlias=old?.buff===definition.buff.id;unit.skillState??={};let effect=old?.effect??0;
  if(unit.skillState.nativeRoar&&!old)endRoar(match,unit,"stale-before-refresh");
  if(old&&!sameAlias){removeBuff(unit,old.buff);releaseEffect(match,unit,old);effect=0;}if(!sameAlias||!effect)effect=beginEffect(match,source,unit,definition);addBuff(unit,definition.buff.id);
  unit.skillState.nativeRoar={ability:definition.id,nativeRank,buff:definition.buff.id,source:source.id,sourceOwnerActor:actor(source),damageBasisPoints:rank.damageBasisPoints,damageBonus:weaponSnapshot.damageBonus,weaponSnapshot,beginUs:sameAlias?old.beginUs:atUs,untilUs,effect};match.emit("nativeRoarApply",{source:source.id,target:unit.id,ability:definition.id,nativeRank,buff:definition.buff.id,damageBonus:weaponSnapshot.damageBonus,atUs,sourceAtUs:request.sourceAtUs??atUs,untilUs,refreshed:Boolean(old)});
 }
 return {ok:true,targets:targets.map(unit=>unit.id),ability:definition.id,nativeRank};
}

export function consumePowerup(match,unit,drop,onPickup){
 if(typeof onPickup!=="function"||!canPickupPowerup(match,unit,drop)||!match.drops.includes(drop))return {ok:false,reason:"powerup-pickup-rejected"};const definition=powerupDefinition(match,drop.itemId),context=Object.freeze({itemId:drop.itemId,dropId:drop.id});drop.powerupCollector=unit.id;
 for(const ability of definition.abilityIds){const result=castNativeRoar(match,{source:unit,ability,nativeRank:1,targetMode:"none",sourceAtUs:now(match)});if(!result.ok){delete drop.powerupCollector;return result;}}
 try{onPickup(context);}finally{match.drops=match.drops.filter(value=>value!==drop);updatePowerups(match);}return {ok:true,context};
}

export function updatePowerups(match){
 const atUs=now(match);for(const unit of match.units.values()){
  const current=unit.skillState?.nativeRoar;if(current&&!activeRoar(match,unit))endRoar(match,unit,unit.hp<=0?"death":current.untilUs<=atUs?"expiry":"buff-remove");
  if(unit.skillState?.powerupEffects)unit.skillState.powerupEffects=unit.skillState.powerupEffects.filter(value=>value.untilUs>atUs);
 }
}

export function powerupVisuals(match){
 const atUs=now(match),result=[];for(const unit of match.units.values())for(const effect of unit.skillState?.powerupEffects??[]){
  if(effect.untilUs<=atUs)continue;const art=effect.art,birthUs=(art.nativeSequences.birth?.durationMs??0)*1000,standing=effect.releaseUs===null&&art.nativeSequences.stand&&atUs>=effect.beginUs+birthUs,sequence=effect.releaseUs!==null?"death":standing?"stand":art.sequence,beginUs=effect.releaseUs??(standing?effect.beginUs+birthUs:effect.beginUs);result.push({kind:"attachment",key:`powerup:${unit.id}:${effect.serial}:${sequence}`,source:unit.id,caster:effect.source,target:unit.id,nativeOwnerActor:actor(unit),nativePlayerColor:unit.playerColor,model:art.model,attachment:art.attachment,sequence,loop:Boolean(standing),x:unit.x,y:unit.y,height:0,begin:Math.ceil(beginUs/50000),until:effect.untilUs===Number.MAX_SAFE_INTEGER?null:Math.ceil(effect.untilUs/50000),elapsedMs:Math.max(0,Math.floor((atUs-beginUs)/1000)),allowDead:true});
 }return result;
}
