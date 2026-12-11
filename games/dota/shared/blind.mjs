import {ticks}from "./simulation-units.mjs";
import {hasUnitAbility,isMagicImmune}from "./spell-protection.mjs";

export const blindProfile=Object.freeze({supportedMissBasisPoints:Object.freeze([0,10000]),additionalRandomDraws:0,nativeRuntimeObserved:false,nativeRandomConsumerVerified:false,nativeNeverMissPriorityVerified:false,nativeOverlapPriorityVerified:false,nativeDataBStoredVerified:true,releasePhase:"after-existing-high-ground-before-evasion",existingMiss:"preserved",neverMiss:"existing-bypass-preserved-native-priority-pending",sameGroup:"latest-application",independentGroups:"maximum-supported-full-chance",nativeEngineSha256:"6d21bd9a0f9fbc8446f455c9e89ac994fed68174426fe608fcb9baefd4dec53c"});

function entries(target){return Array.isArray(target?.skillState?.blinds)?target.skillState.blinds:[];}
function activeBlind(match,target,entry){return target.hp>0&&Number.isSafeInteger(entry.until)&&entry.until>match.frame&&blindProfile.supportedMissBasisPoints.includes(entry.missBasisPoints)&&(!entry.buff||hasUnitAbility(match,target,entry.buff));}
function addBuff(target,buff){if(!buff)return;target.skillState.buffs??=[];const values=target.skillState.buffs;if(Array.isArray(values)){if(!values.includes(buff))values.push(buff);}else values[buff]=1;}
function removeBuff(target,buff){for(const owner of [target,target.skillState])if(owner)for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"]){const values=owner[key];if(Array.isArray(values))owner[key]=values.filter(value=>value!==buff);else if(values&&typeof values==="object")delete values[buff];}}
function removeUnusedBuffs(target,previous,current){const buffs=new Set(current.map(entry=>entry.buff));for(const entry of previous)if(entry.buff&&!buffs.has(entry.buff))removeBuff(target,entry.buff);}

export function blindMissBasisPoints(match,attacker){
 if(!attacker||attacker.hp<=0)return 0;let chance=0;for(const entry of entries(attacker))if(activeBlind(match,attacker,entry))chance=Math.max(chance,entry.missBasisPoints);return chance;
}

export function isBlinded(match,target){return blindMissBasisPoints(match,target)>0;}

export function rollBlind(match,attacker,hit={}){
 if(hit?.miss||hit?.neverMiss)return false;return blindMissBasisPoints(match,attacker)===10000;
}

export function applyBlind(match,target,durationMs,buff="",options={}){
 if(!options||typeof options!=="object"||Array.isArray(options)||!target||target.hp<=0||!Number.isSafeInteger(match.frame)||match.frame<0||!Number.isSafeInteger(durationMs)||durationMs<=0||typeof buff!=="string")return false;
 const source=options.source??0,ability=options.ability??buff,missBasisPoints=options.missBasisPoints??10000,stackGroup=options.stackGroup??buff,until=match.frame+ticks(durationMs);
 if(!Number.isSafeInteger(source)||source<0||typeof ability!=="string"||typeof stackGroup!=="string"||!blindProfile.supportedMissBasisPoints.includes(missBasisPoints)||!Number.isSafeInteger(until)||!Number.isSafeInteger(until*50)||options.allowInvulnerable!==undefined&&typeof options.allowInvulnerable!=="boolean"||options.allowMagicImmune!==undefined&&typeof options.allowMagicImmune!=="boolean"||target.invulnerable&&!options.allowInvulnerable||isMagicImmune(match,target)&&!options.allowMagicImmune)return false;
 const previous=entries(target),current=previous.filter(entry=>activeBlind(match,target,entry)&&entry.stackGroup!==stackGroup);current.push({source,ability,buff,stackGroup,missBasisPoints,until});target.skillState??={};target.skillState.blinds=current;removeUnusedBuffs(target,previous,current);addBuff(target,buff);return true;
}

export function updateBlinds(match){
 for(const target of match.units.values()){const previous=entries(target);if(!previous.length)continue;const current=previous.filter(entry=>activeBlind(match,target,entry));target.skillState.blinds=current;removeUnusedBuffs(target,previous,current);}
}
