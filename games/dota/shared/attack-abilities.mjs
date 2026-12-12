import {heroKit,broadcastHeroKits}from "./hero-kits/registry.mjs";
import {abilityCommand,abilityRank,spellSource}from "./ability-commands.mjs";
import {ticks}from "./simulation-units.mjs";
import {setAbilityCooldown}from "./cooldowns.mjs";

export function stepAttackAbility(match,source,order){
 const descriptor=heroKit(source.key)?.attackAbility?.(match,source,order.arg);if(!descriptor)return false;
 const target=match.units.get(order.target),command=abilityCommand(match,source,order.arg);
 if(!command||!match.canCast(source,order.arg,target)||!match.canAttack(source,target,true)){match.clearOrder(source,"invalidated");return true;}
 const stats=match.stats(source),rank=match.rank(source,order.arg),resolved=spellSource(match,source,order.arg,rank),range=rank.castRange??stats.range;
 match.attack(source,target,{...stats,range},{command:order.arg,ability:resolved.ability.id,rank:abilityRank(match,source,order.arg),nativeRank:resolved.nativeRank,range,manual:true,costPaid:false,spellStart:Boolean(descriptor.spellStart),spellEffect:descriptor.spellEffect===true});return true;
}

export function beginAttackAbility(match,source,target,context){
 if(context?.spellStart)match.beginSpellCast(source,{ability:context.ability,slot:context.command,target:target.id,kind:"hero",attackAbility:true,nativeRank:context.nativeRank});
}

export function releaseAttackAbility(match,source,target,context){
 const command=abilityCommand(match,source,context.command);if(!command){match.clearOrder(source,"invalidated");return null;}
 const rank=match.rank(source,context.command,context.rank),resolved=spellSource(match,source,context.command,rank),cost=(rank.mana??0)*100;
 if(resolved.ability.id!==context.ability||context.nativeRank!==undefined&&resolved.nativeRank!==context.nativeRank||!match.canCast(source,context.command,target)||source.mana<cost){match.clearOrder(source,"invalidated");return null;}
 source.mana-=cost;setAbilityCooldown(source,command.cooldownSlot,match.frame,match.frame+ticks(rank.cooldownMs??0));match.clearMotion(source);
 match.emit("cast",{source:source.id,target:target.id,skill:context.command,attackAbility:true,...(rank.nativeAbility!==undefined||rank.nativeRank!==undefined?{ability:resolved.ability.id,nativeRank:resolved.nativeRank}:{})});
 if(context.spellEffect===true)broadcastHeroKits(match,"onSpellEffect",source,{ability:resolved.ability.id,slot:context.command,target:target.id,kind:"hero",attackAbility:true,nativeRank:resolved.nativeRank});return {...context,nativeRank:resolved.nativeRank,costPaid:true};
}
