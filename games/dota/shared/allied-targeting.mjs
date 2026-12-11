import {hasUnitAbility}from "./spell-protection.mjs";

export function alliedAttackAllowed(match,source,target,explicit=false){
 const profile=match.data.combatFeedback?.alliedTargeting;
 if(!profile||!explicit||!source||!target||source.team!==target.team||source.id===target.id||!Number.isSafeInteger(target.hp)||!Number.isSafeInteger(target.maxHp)||target.hp<=0||target.maxHp<=0)return false;
 const definition=match.blueprint(target),type=definition.type??definition.id??target.key,types=definition.unitTypes??[],structure=target.kind==="structure"||types.includes("structure"),hero=target.kind==="hero"||types.includes("hero"),marker=profile.attackerNativeInteger;
 if(profile.unrestrictedTargetTypes.includes(type)||source.nativeIntegers?.[marker.key]===marker.value||source.skillState?.nativeIntegers?.[marker.key]===marker.value)return true;
 const life=BigInt(target.hp)*BigInt(profile.healthNumerator),below=percent=>life<BigInt(target.maxHp)*BigInt(percent);
 if(structure&&!profile.structure.excludedTypes.includes(type)&&below(profile.structure.belowPercent))return true;
 if(below(profile.debuff.belowPercent)&&profile.debuff.buffs.some(id=>hasUnitAbility(match,target,id)))return true;
 return !hero&&(!structure||profile.nonHero.allowedStructureTypes.includes(type))&&below(profile.nonHero.belowPercent);
}
