import {ticks}from "./simulation-units.mjs";
import {hasUnitAbility,isMagicImmune}from "./spell-protection.mjs";

function activeSilence(match,target,entry){return target.hp>0&&entry.until>match.frame&&(!entry.buff||hasUnitAbility(match,target,entry.buff));}

function interruptHeroSpells(match,target){
 const current=target.skillState?.channel??target.skillState?.spellCast,windup=target.windup;
 if(current?.kind==="hero"||["cast","groundCast"].includes(windup?.type)||windup?.attackAbility?.manual)match.clearOrder(target,"silence");
}

export function isSilenced(match,target){return Boolean(target?.hp>0&&target.skillState?.silences?.some(entry=>activeSilence(match,target,entry)));}

export function applySilence(match,target,durationMs,buff="",options={}){
 const until=match.frame+ticks(durationMs);
 if(!options||typeof options!=="object"||Array.isArray(options)||!target||target.hp<=0||target.invulnerable&&!options.allowInvulnerable||options.allowMagicImmune===false&&isMagicImmune(match,target)||!Number.isSafeInteger(durationMs)||durationMs<=0||!Number.isSafeInteger(until)||typeof buff!=="string"||!Number.isSafeInteger(options.source??0)||options.allowInvulnerable!==undefined&&typeof options.allowInvulnerable!=="boolean"||options.allowMagicImmune!==undefined&&typeof options.allowMagicImmune!=="boolean")return false;
 const source=options.source??0,ability=options.ability??buff;target.skillState??={};target.skillState.silences??=[];target.skillState.buffs??=[];
 target.skillState.silences=target.skillState.silences.filter(entry=>activeSilence(match,target,entry)&&(entry.source!==source||entry.ability!==ability||entry.buff!==buff));
 if(buff&&!target.skillState.buffs.includes(buff))target.skillState.buffs.push(buff);
 target.skillState.silences.push({source,ability,buff,until,interruptSpells:Boolean(options.interruptSpells)});
 if(options.interruptSpells)interruptHeroSpells(match,target);return true;
}

export function updateSilences(match){
 for(const target of match.units.values()){
  const previous=target.skillState?.silences;if(!previous?.length)continue;
  const active=previous.filter(entry=>activeSilence(match,target,entry));target.skillState.silences=active;
  const buffs=new Set(active.map(entry=>entry.buff));for(const entry of previous)if(entry.buff&&!buffs.has(entry.buff))target.skillState.buffs=target.skillState.buffs.filter(buff=>buff!==entry.buff);
  if(active.some(entry=>entry.interruptSpells))interruptHeroSpells(match,target);
 }
}
