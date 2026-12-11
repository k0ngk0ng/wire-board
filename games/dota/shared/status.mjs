import {ticks}from "./simulation-units.mjs";
import {hasUnitAbility}from "./spell-protection.mjs";

export function isRooted(match,target){return Boolean(target?.skillState?.roots?.some(entry=>entry.until>match.frame&&(!entry.buff||hasUnitAbility(match,target,entry.buff))));}

export function isAttackDisabled(match,target){return Boolean(target?.skillState?.roots?.some(entry=>entry.disableAttack&&entry.until>match.frame&&(!entry.buff||hasUnitAbility(match,target,entry.buff))));}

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
