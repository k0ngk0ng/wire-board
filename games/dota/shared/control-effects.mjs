import {heroKit}from "./hero-kits/registry.mjs";
import {hasUnitAbility}from "./spell-protection.mjs";

function removeValues(unit,key,predicate){
 const value=unit[key];
 if(Array.isArray(value))unit[key]=value.filter(entry=>!predicate(entry));
 else if(value&&typeof value==="object")for(const id of Object.keys(value))if(predicate(id))delete value[id];
}

export function isSleeping(match,unit){
 return Boolean(unit&&(unit.sleepUntil>match.frame||unit.skillState?.sleeps?.some(entry=>entry.until>match.frame)||hasUnitAbility(match,unit,"Bslp")));
}

export function wakeUp(match,unit){
 if(!unit)return false;
 const sleeping=isSleeping(match,unit),buffs=new Set(["Bslp",...(unit.skillState?.sleeps??[]).map(entry=>entry.buff).filter(Boolean)]);
 unit.sleepUntil=0;
 for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"])removeValues(unit,key,id=>buffs.has(id));
 if(unit.skillState){unit.skillState.sleeps=[];removeValues(unit.skillState,"buffs",id=>buffs.has(id));}
 return sleeping;
}

export function forceAttack(match,unit,target){
 if(!unit||!target||unit===target||unit.hp<=0||target.hp<=0)return false;
 if(unit.order?.type==="attack"&&unit.order.target===target.id)return true;
 match.clearOrder(unit);unit.order={type:"attack",target:target.id};return true;
}

export function tauntTarget(match,unit,op){
 if(!unit||["learn","buy","sell"].includes(op?.type))return null;
 for(const entry of [...(unit.skillState?.taunts??[])].reverse()){
  const source=match.units.get(entry.source);
  if(entry.until<=match.frame||!source||source.hp<=0)continue;
  if(heroKit(source.key)?.tauntOrderOverride?.(match,source,unit,op,entry)===false)continue;
  return source;
 }
 return null;
}

function purgeBuffs(unit){
 const nativeBuff=id=>typeof id==="string"&&id.startsWith("B");
 for(const key of ["buffs","nativeBuffs"])if(unit[key])unit[key]=Array.isArray(unit[key])?[]:{};
 for(const key of ["abilities","nativeAbilities"])removeValues(unit,key,nativeBuff);
 for(const key of ["stunUntil","stunBuffUntil","slowUntil","attackSlowUntil","sleepUntil"])if(key in unit)unit[key]=0;
 for(const key of ["stunBuff","sleepBuff"])delete unit[key];
 const current=unit.skillState;if(!current)return;
 if(current.buffs)current.buffs=Array.isArray(current.buffs)?[]:{};
 if(current.sleeps)current.sleeps=[];
 for(const key of ["slows","armorBonuses","attackBonuses","attackPercentBonuses","speedBonuses","taunts","disarms","silences"])if(current[key])current[key]=current[key].filter(entry=>!entry.buff&&!nativeBuff(entry.stackGroup));
}

export function executeUnit(match,source,target,options={}){
 if(!source||!target||target.hp<=0)return false;
 if(options.purge)purgeBuffs(target);
 const removed=new Set(options.removeAbilities??[]);
 if(removed.size)target.removedNativeAbilities=[...new Set([...(target.removedNativeAbilities??[]),...removed])];
 for(const key of ["abilities","nativeAbilities","buffs","nativeBuffs"])removeValues(target,key,id=>removed.has(id));
 if(target.skillState)removeValues(target.skillState,"buffs",id=>removed.has(id));
 const profile=options.nativeDamageProfile??{},damage=profile.damage??100000000;
 match.damage(source,target,damage*100,"physical",{attackType:profile.attackType??"ATTACK_TYPE_MELEE",damageType:profile.damageType??"DAMAGE_TYPE_NORMAL",attack:profile.attack??true,ranged:profile.ranged??false});
 return true;
}
