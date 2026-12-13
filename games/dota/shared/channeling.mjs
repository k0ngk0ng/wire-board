import {ticks}from "./simulation-units.mjs";
import {broadcastHeroKits}from "./hero-kits/registry.mjs";

function notifyEnd(match,unit,record,reason){
 const context={...record,reason,completed:reason==="completed"},{kind,...fields}=context;match.emit("spellEndCast",{source:unit.id,...fields,spellKind:kind});broadcastHeroKits(match,"onSpellEndCast",unit,context);return true;
}

export function beginSpellCast(match,unit,context){
 endChannel(match,unit,"order");endSpellCast(match,unit,"order");unit.skillState??={};unit.skillState.spellCast={...context,begin:match.frame,until:context.until??match.frame};broadcastHeroKits(match,"onSpellStart",unit,context);
}

export function endSpellCast(match,unit,reason="completed"){
 const record=unit.skillState?.spellCast;if(!record)return false;delete unit.skillState.spellCast;return notifyEnd(match,unit,record,reason);
}

export function beginChannel(match,unit,options){
 if(!unit||unit.hp<=0||!Number.isSafeInteger(options.durationMs)||options.durationMs<1)return false;
 endChannel(match,unit,"order");const accepted=unit.skillState?.spellCast??{};unit.skillState??={};delete unit.skillState.spellCast;
 const record={kind:"hero",...accepted,...options,begin:match.frame,until:match.frame+ticks(options.durationMs)},animation=options.animation??match.data.abilities[record.ability]?.animation??unit.action;unit.skillState.channel=record;match.clearMotion(unit);unit.action=animation&&!["stand","walk","attack"].includes(animation)?animation:"spell";unit.actionAt=match.frame;unit.castSkill=record.slot;const {kind,...fields}=record;match.emit("channelStart",{source:unit.id,...fields,spellKind:kind});return true;
}

export function endChannel(match,unit,reason="order"){
 const record=unit.skillState?.channel;if(!record)return false;delete unit.skillState.channel;unit.action="stand";unit.actionAt=match.frame;return notifyEnd(match,unit,record,reason);
}

export function updateChannels(match){
 for(const unit of match.units.values()){
  const active=unit.skillState?.channel??unit.skillState?.spellCast;if(!active)continue;
  if(unit.hp<=0)match.clearOrder(unit,"death");
  else if(unit.stunUntil>match.frame||match.isSleeping(unit))match.clearOrder(unit,"stun");
  else if(unit.skillState.channel?.until<=match.frame)endChannel(match,unit,"completed");
  else if(active.backswingUntil<=match.frame)endSpellCast(match,unit,"completed");
 }
}
