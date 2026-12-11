import {ticks}from "./simulation-units.mjs";
import {hasUnitAbility}from "./spell-protection.mjs";
import {fixed}from "./navigation.mjs";
import {isDisarmed}from "./disarm.mjs";

function activeBuff(match,target,entry){return entry.until>match.frame&&(!entry.buff||hasUnitAbility(match,target,entry.buff));}

export function isPaused(match,target){return Boolean(target?.skillState?.pauses?.length);}

export function applyPause(match,target,options={}){
 if(!target)return false;const token=options.token??`${options.source??0}:${options.ability??"native"}`;if(typeof token!=="string"||!token)return false;target.skillState??={};target.skillState.pauses??=[];
 if(!target.skillState.pauses.some(entry=>entry.token===token))target.skillState.pauses.push({source:options.source??0,ability:options.ability??"",token});return true;
}

export function removePause(match,target,token){const entries=target?.skillState?.pauses;if(!entries)return false;const previous=entries.length;target.skillState.pauses=entries.filter(entry=>entry.token!==token);return target.skillState.pauses.length!==previous;}

export function setFlyHeight(match,target,heightWorld){const value=Math.round(heightWorld*fixed);if(!target||!Number.isSafeInteger(value))throw Error("Fly height must quantize to a safe fixed256 integer");target.skillState??={};target.skillState.nativeFlyHeightFixed=value;return value;}

export function defaultFlyHeight(match,target){const definition=match.blueprint(target);return Number.isSafeInteger(definition.defaultFlyHeightFixed)?definition.defaultFlyHeightFixed/fixed:definition.defaultFlyHeight??0;}

export function hexForm(match,target){return target?.skillState?.hexes?.filter(entry=>activeBuff(match,target,entry)).at(-1)?.form??null;}

export function isHexed(match,target){return hexForm(match,target)!==null;}

export function applyHex(match,target,durationMs,buff,options={}){
 if(!target||target.hp<=0||target.invulnerable||!Number.isSafeInteger(durationMs)||durationMs<=0||!options.form?.model||!Number.isSafeInteger(options.form.moveSpeed))return false;
 target.skillState??={};target.skillState.hexes??=[];target.skillState.buffs??=[];target.skillState.hexes=target.skillState.hexes.filter(entry=>activeBuff(match,target,entry)&&entry.buff!==buff);
 target.skillState.hexes.push({source:options.source??0,ability:options.ability??buff,buff,until:match.frame+ticks(durationMs),form:options.form});if(buff&&!target.skillState.buffs.includes(buff))target.skillState.buffs.push(buff);match.clearOrder(target,"hex");return true;
}

export function isRooted(match,target){return Boolean(target?.skillState?.roots?.some(entry=>entry.until>match.frame&&(!entry.buff||hasUnitAbility(match,target,entry.buff))));}

export function isAttackDisabled(match,target){return isPaused(match,target)||isHexed(match,target)||isDisarmed(match,target)||Boolean(target?.skillState?.roots?.some(entry=>entry.disableAttack&&entry.until>match.frame&&(!entry.buff||hasUnitAbility(match,target,entry.buff))));}

export function applyRoot(match,target,durationMs,buff="B017",options={}){
 if(!target||target.hp<=0||target.invulnerable||!Number.isSafeInteger(durationMs)||durationMs<=0)return false;
 target.skillState??={};target.skillState.roots??=[];target.skillState.buffs??=[];
 const source=options.source??0,ability=options.ability??buff;target.skillState.roots=target.skillState.roots.filter(entry=>entry.until>match.frame&&(!entry.buff||hasUnitAbility(match,target,entry.buff))&&(entry.source!==source||entry.ability!==ability));if(buff&&!target.skillState.buffs.includes(buff))target.skillState.buffs.push(buff);
 target.skillState.roots.push({source,ability,buff,until:match.frame+ticks(durationMs),disableAttack:options.disableAttack??true});
 if(target.windup?.type==="attack"&&isAttackDisabled(match,target)){target.windup=null;target.action="stand";target.actionAt=match.frame;}return true;
}

export function applyStun(match,target,durationMs,buff="BPSE"){
 if(!target||target.hp<=0||target.invulnerable||durationMs<=0)return false;
 const casting=target.skillState?.channel||target.skillState?.spellCast||target.windup&&target.windup.type!=="attack"||["cast","groundCast","useItem"].includes(target.order?.type)||target.teleport;
 if(casting)match.clearOrder(target,"stun");
 target.windup=null;
 delete target.teleport;
 target.action="stand";
 target.actionAt=match.frame;
 target.stunUntil=Math.max(target.stunUntil,match.frame+ticks(durationMs));
 target.stunBuffUntil=Math.max(target.stunBuffUntil??0,match.frame+ticks(durationMs));
 target.stunBuff=buff;
 return true;
}
