import {heroKit}from "./hero-kits/registry.mjs";

function integer(value,minimum,maximum){return Number.isSafeInteger(value)&&value>=minimum&&value<=maximum;}

export function spellCommands(match,hero){
 const definition=match.data.heroes[hero?.key];if(!definition)return [];
 const commands=definition.abilities.map((abilityId,command)=>({command,abilityId,rankSlot:command,cooldownSlot:command})),used=new Set(commands.map(value=>value.command));
 for(const value of definition.auxiliaryAbilities??[]){
  if(!value||!integer(value.command,5,65535)||!integer(value.rankSlot,0,3)||!integer(value.cooldownSlot,0,31)||typeof value.abilityId!=="string"||!match.data.abilities[value.abilityId]||used.has(value.command))throw Error("Invalid auxiliary ability command mapping or slot");
  used.add(value.command);commands.push({command:value.command,abilityId:value.abilityId,rankSlot:value.rankSlot,cooldownSlot:value.cooldownSlot});
 }
 return commands;
}

export function abilityCommand(match,hero,command){return spellCommands(match,hero).find(value=>value.command===command)??null;}

export function spellTarget(match,hero,command){
 const descriptor=abilityCommand(match,hero,command);if(!descriptor)return null;const definition=match.data.abilities[descriptor.abilityId],native=heroKit(hero.key)?.target(command);
 return command>=5?definition.target??native:native??definition.target;
}
