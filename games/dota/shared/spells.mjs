import {fixed}from "./navigation.mjs";
import {stepSvenBolt}from "./hero-kits/sven-bolt.mjs";
import {ticks}from "./simulation-units.mjs";
import {heroKit,broadcastHeroKits}from "./hero-kits/registry.mjs";
import {abilityCommand,spellSource}from "./ability-commands.mjs";
import {setAbilityCooldown}from "./cooldowns.mjs";

export function castSpell(match,source,order){
 const slot=order.arg,target=match.resolveCastTarget(order.target),allowed=match.canCast(source,slot,target,order.rankData);
 if(!allowed){match.clearOrder(source,"invalidated");return;}
 match.clearMotion(source);
 const command=abilityCommand(match,source,slot),rank=order.rankData??match.rank(source,slot),resolved=spellSource(match,source,slot,rank),ability=resolved.ability,native=rank.nativeAbility!==undefined||rank.nativeRank!==undefined,identity=native?{nativeRank:resolved.nativeRank}:{};
 source.mana-=(rank.mana??0)*100;setAbilityCooldown(source,command.cooldownSlot,match.frame,match.frame+ticks(rank.cooldownMs??0));
 source.action=ability.animation===""?source.action:ability.animation??"spell";source.actionAt=match.frame;source.castSkill=slot;
 const aimTarget=target?.itemId!==undefined?{target:0,itemTarget:target.id}:{target:target?.id??0};
 match.emit("cast",{source:source.id,...aimTarget,skill:slot,x:order.x,y:order.y,...(native?{ability:ability.id,...identity}:{})});
 broadcastHeroKits(match,"onSpellEffect",source,{ability:ability.id,slot,...aimTarget,kind:"hero",...identity});
 heroKit(source.key)?.onCast?.(match,source,order,rank);
 if(!source.skillState?.channel&&!(source.skillState?.spellCast?.backswingUntil>match.frame))match.endSpellCast(source,"completed");
}

export function spellImpact(match,source,target,hit){
 heroKit(source.key)?.onImpact?.(match,source,target,hit,hit.rankData??match.rank(source,hit.skill,hit.rank));
}

export function updateSpells(match){
 for(const effect of match.effects){
  if(!effect.homing||effect.begin===match.frame)continue;
  const target=match.units.get(effect.target);
  if(!target||effect.disjointable&&target.hp<=0){effect.at=match.frame;continue;}
  effect.travelMs+=50;effect.at=match.frame+1;
  const period=effect.stepMs??35,step=Math.max(1,Math.round((effect.speed??1000)*period*fixed/1000));
  while(effect.travelMs>=period){
   effect.travelMs-=period;
   if(effect.ability==="A190")stepSvenBolt(match,match.units.get(effect.source),target,effect);
   const dx=target.x-effect.x,dy=target.y-effect.y,d=Math.round(Math.hypot(dx,dy));
   if(d<=step*(effect.impactSteps??2)){effect.x=target.x;effect.y=target.y;effect.at=match.frame;break;}
   effect.x+=Math.round(dx*step/d);effect.y+=Math.round(dy*step/d);
   if(period===50&&effect.impactSteps===1)effect.at=match.frame+Math.ceil((d-step)/step);
  }
 }
}
