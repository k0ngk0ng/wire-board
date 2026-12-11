import {ticks}from "./simulation-units.mjs";
import {hasUnitAbility,isMagicImmune}from "./spell-protection.mjs";

function activeDisarm(match,target,entry){return target.hp>0&&entry.until>match.frame&&(!entry.buff||hasUnitAbility(match,target,entry.buff));}
function attackBit(match,target){const type=match.blueprint(target).weaponType;return type==="normal"?1:type?2:0;}
function removeBuff(target,buff){for(const owner of [target,target.skillState])if(owner)for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"]){const values=owner[key];if(Array.isArray(values))owner[key]=values.filter(value=>value!==buff);else if(values&&typeof values==="object")delete values[buff];}}

export function isDisarmed(match,target){const bit=target?attackBit(match,target):0;return Boolean(target?.hp>0&&bit&&target.skillState?.disarms?.some(entry=>activeDisarm(match,target,entry)&&(entry.attackPreventionFlags&bit)));}

function interruptPhysicalWindup(match,target){
 const windup=target.windup;if(windup?.type!=="attack"||!isDisarmed(match,target))return;target.windup=null;target.action="stand";target.actionAt=match.frame;if(windup.attackAbility?.manual)match.endSpellCast(target,"disarm");
}

export function applyDisarm(match,target,durationMs,buff="",options={}){
 const until=match.frame+ticks(durationMs);if(!options||typeof options!=="object"||Array.isArray(options))return false;const source=options.source??0,ability=options.ability??buff,flags=options.attackPreventionFlags??3;
 if(!target||target.hp<=0||target.invulnerable&&!options.allowInvulnerable||isMagicImmune(match,target)&&!options.allowMagicImmune||!Number.isSafeInteger(durationMs)||durationMs<=0||!Number.isSafeInteger(until)||typeof buff!=="string"||typeof ability!=="string"||!Number.isSafeInteger(source)||source<0||!Number.isSafeInteger(flags)||flags<0||flags>3||options.allowInvulnerable!==undefined&&typeof options.allowInvulnerable!=="boolean"||options.allowMagicImmune!==undefined&&typeof options.allowMagicImmune!=="boolean")return false;
 target.skillState??={};target.skillState.disarms??=[];target.skillState.buffs??=[];target.skillState.disarms=target.skillState.disarms.filter(entry=>activeDisarm(match,target,entry)&&(entry.source!==source||entry.ability!==ability||entry.buff!==buff));if(buff&&!target.skillState.buffs.includes(buff))target.skillState.buffs.push(buff);target.skillState.disarms.push({source,ability,buff,until,attackPreventionFlags:flags});interruptPhysicalWindup(match,target);return true;
}

export function updateDisarms(match){
 for(const target of match.units.values()){
  const previous=target.skillState?.disarms;if(!previous?.length)continue;const active=previous.filter(entry=>activeDisarm(match,target,entry));target.skillState.disarms=active;const buffs=new Set(active.map(entry=>entry.buff));for(const entry of previous)if(entry.buff&&!buffs.has(entry.buff))removeBuff(target,entry.buff);if(active.length)interruptPhysicalWindup(match,target);
 }
}
