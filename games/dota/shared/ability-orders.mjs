import {abilityCommand,abilityRank,abilityAvailable}from "./ability-commands.mjs";
import {heroKit}from "./hero-kits/registry.mjs";
import {isPaused,isHexed}from "./status.mjs";
import {isSleeping}from "./control-effects.mjs";
import {isSilenced}from "./silence.mjs";
import {ticks}from "./simulation-units.mjs";
import {setAbilityCooldown,clearAbilityCooldown}from "./cooldowns.mjs";

export function canIssueAbilityOrder(match,hero,command){
 const descriptor=abilityCommand(match,hero,command);
 if(!hero||hero.kind!=="hero"||hero.hp<=0||match.phase==="ended"||!descriptor?.immediateOrder||!abilityRank(match,hero,command)||!abilityAvailable(match,hero,command))return false;
 const kit=heroKit(hero.key);
 if(typeof kit?.onAbilityOrder!=="function"||isPaused(match,hero)&&kit.orderWhilePaused?.(match,hero,command)!==true)return false;
 if(isHexed(match,hero)||isSilenced(match,hero)||hero.stunUntil>match.frame||isSleeping(match,hero)&&!descriptor.usableWhileSleeping||match.tauntTarget(hero,{type:"abilityOrder",arg:command,target:0})||hero.cooldowns[descriptor.cooldownSlot]>match.frame)return false;
 const rank=match.rank(hero,command);return hero.mana>=(rank.mana??0)*100;
}

export function issueAbilityOrder(match,hero,command){
 if(!canIssueAbilityOrder(match,hero,command))return false;const descriptor=abilityCommand(match,hero,command),rank=match.rank(hero,command);if(heroKit(hero.key).onAbilityOrder(match,hero,command)!==true)return false;
 if(rank.mana)hero.mana-=rank.mana*100;if(rank.cooldownMs>0)setAbilityCooldown(hero,descriptor.cooldownSlot,match.frame,match.frame+ticks(rank.cooldownMs));else clearAbilityCooldown(hero,descriptor.cooldownSlot);return true;
}
