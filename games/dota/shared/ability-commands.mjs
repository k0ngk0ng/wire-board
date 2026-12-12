import {heroKit}from "./hero-kits/registry.mjs";

function integer(value,minimum,maximum){return Number.isSafeInteger(value)&&value>=minimum&&value<=maximum;}

export function spellCommands(match,hero){
 const definition=match.data.heroes[hero?.key];if(!definition)return [];
 const commands=definition.abilities.map((abilityId,command)=>({command,abilityId,rankSlot:command,cooldownSlot:command})),used=new Set(commands.map(value=>value.command));
 const declared=definition.auxiliaryAbilities??[];
 const auxiliary=heroKit(hero.key)?.auxiliaryCommands?.(match,hero,declared)??declared;
 if(!Array.isArray(auxiliary))throw Error("Invalid auxiliary ability command mapping");
 for(const value of auxiliary){
  if(!value||!integer(value.command,5,65535)||!integer(value.rankSlot,0,3)||!integer(value.cooldownSlot,0,31)||typeof value.abilityId!=="string"||!match.data.abilities[value.abilityId]||used.has(value.command))throw Error("Invalid auxiliary ability command mapping or slot");
  const hasFixedRank=Object.hasOwn(value,"fixedRank");if(hasFixedRank&&!integer(value.fixedRank,1,match.data.abilities[value.abilityId].levels.length))throw Error("Invalid fixed auxiliary ability rank");
  const flags={};for(const name of ["immediateOrder","usableWhileSleeping"])if(Object.hasOwn(value,name)){if(value[name]!==true||name==="usableWhileSleeping"&&value.immediateOrder!==true)throw Error("Invalid immediate ability order or sleep mapping");flags[name]=true;}
  used.add(value.command);commands.push({command:value.command,abilityId:value.abilityId,rankSlot:value.rankSlot,cooldownSlot:value.cooldownSlot,...(hasFixedRank?{fixedRank:value.fixedRank}:{}),...flags});
 }
 return commands;
}

export function abilityCommand(match,hero,command){return spellCommands(match,hero).find(value=>value.command===command)??null;}

export function abilityRank(match,hero,command,capturedRank){const descriptor=abilityCommand(match,hero,command);return descriptor?capturedRank??descriptor.fixedRank??hero.skills?.[descriptor.rankSlot]??0:0;}

export function abilityAvailable(match,hero,command){return Boolean(abilityCommand(match,hero,command)&&(heroKit(hero.key)?.abilityAvailable?.(match,hero,command)??true));}

export function autocastState(match,hero,command){const value=abilityCommand(match,hero,command)?heroKit(hero.key)?.autocastState?.(match,hero,command):null;return typeof value?.enabled==="boolean"?{enabled:value.enabled}:null;}

export function spellSource(match,hero,command,rank=match.rank(hero,command)){
 const descriptor=abilityCommand(match,hero,command);if(!descriptor)throw Error("Unknown spell source command");const base=match.data.abilities[descriptor.abilityId],id=Object.hasOwn(rank,"nativeAbility")?rank.nativeAbility:descriptor.abilityId,ability=typeof id==="string"?match.data.abilities[id]??base.variants?.find(value=>value.id===id):null,nativeRank=Object.hasOwn(rank,"nativeRank")?rank.nativeRank:rank.rank??abilityRank(match,hero,command);
 if(!ability||!integer(nativeRank,1,ability.levels.length))throw Error("Invalid native spell source or rank");return {ability,nativeRank};
}

export function spellTarget(match,hero,command){
 const descriptor=abilityCommand(match,hero,command);if(!descriptor)return null;const definition=match.data.abilities[descriptor.abilityId],native=heroKit(hero.key)?.target(command,match,hero);
 return command>=5?definition.target??native:native??definition.target;
}
