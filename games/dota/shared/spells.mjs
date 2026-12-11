import {fixed}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {heroKit,broadcastHeroKits}from "./hero-kits/registry.mjs";
import {abilityCommand}from "./ability-commands.mjs";

export function castSpell(match,source,order){
 const slot=order.arg,target=match.units.get(order.target),allowed=match.canCast(source,slot,target);
 if(!allowed){match.clearOrder(source,"invalidated");return;}
 match.clearMotion(source);
 const command=abilityCommand(match,source,slot),rank=match.rank(source,slot),ability=match.data.abilities[command.abilityId];
 source.mana-=(rank.mana??0)*100;source.cooldowns[command.cooldownSlot]=match.frame+ticks(rank.cooldownMs??0);
 source.action=ability.animation??"spell";source.actionAt=match.frame;source.castSkill=slot;
 match.emit("cast",{source:source.id,target:target?.id??0,skill:slot,x:order.x,y:order.y});
 broadcastHeroKits(match,"onSpellEffect",source,{ability:ability.id,slot,target:target?.id??0,kind:"hero"});
 heroKit(source.key)?.onCast?.(match,source,order,rank);
 if(!source.skillState?.channel)match.endSpellCast(source,"completed");
}

export function spellImpact(match,source,target,hit){
 heroKit(source.key)?.onImpact?.(match,source,target,hit,match.rank(source,hit.skill,hit.rank));
}

export function updateSpells(match){
 for(const effect of match.effects){
  if(!effect.homing||effect.begin===match.frame)continue;
  const target=match.units.get(effect.target);
  if(!target){effect.at=match.frame;continue;}
  effect.travelMs+=50;effect.at=match.frame+1;
  const period=effect.stepMs??35,step=Math.max(1,Math.round((effect.speed??1000)*period*fixed/1000));
  while(effect.travelMs>=period){
   effect.travelMs-=period;
   const dx=target.x-effect.x,dy=target.y-effect.y,d=Math.round(Math.hypot(dx,dy));
   if(d<=step*(effect.impactSteps??2)){effect.x=target.x;effect.y=target.y;effect.at=match.frame;break;}
   effect.x+=Math.round(dx*step/d);effect.y+=Math.round(dy*step/d);
  }
 }
}
