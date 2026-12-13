import {actionsForKey,keyLabel}from "../../../web/src/controllers/input.ts";
import layout from "../controls.json" with {type:"json"};
import {abilityAvailable,abilityRank,spellCommands,spellTarget}from "../shared/ability-commands.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {canLearnAttributes}from "../shared/attribute-bonus.mjs";
import {abilityButtonVisible}from "./ability-buttons.mjs";

const defaults={keyboard:Object.fromEntries(layout.actions.map(({id,keys})=>[id,keys?.[0]??""]))};

export function mappedAction(bindings,code){
 return actionsForKey(bindings??defaults,code)[0]??null;
}

export function boundKeys(bindings,action){
 const profile=bindings??defaults;
 return [profile.keyboard[action],...profile.keyboardAlt?.[action]??[]].filter(Boolean);
}

export function keySuffix(bindings,action,original){
 const labels=boundKeys(bindings,action).map(keyLabel);
 if(!labels.length&&original)labels.push(original);
 return labels.length?" ("+labels.join(" / ")+")":"";
}

function skillCell(match,hero,{command,abilityId}){
 if(!abilityRank(match,hero,command)||!abilityAvailable(match,hero,command))return -1;
 const ability=match.data.abilities[abilityId];
 const button=heroKit(hero.key)?.abilityPresentation?.(match,hero,command)?.button??ability.button;
 if(!abilityButtonVisible({button})||ability.kind==="passive"||spellTarget(match,hero,command)==="passive")return -1;
 return button[0]+button[1]*4;
}

export function visibleSkill(match,hero,descriptor){
 return skillCell(match,hero,descriptor)>=0;
}

export function skillActions(match,hero,commands=spellCommands(match,hero)){
 const slots=[0,1,2,3],extra=[];
 for(const descriptor of commands){
  const {command,rankSlot}=descriptor;
  if(command<5)continue;
  const cell=skillCell(match,hero,descriptor);
  if(cell<0)continue;
  const button=match.data.abilities[commands[rankSlot].abilityId].button;
  if(button&&cell===button[0]+button[1]*4&&!abilityAvailable(match,hero,rankSlot)){
   slots[rankSlot]=command;
  }else extra.push({command,cell});
 }
 extra.sort((a,b)=>a.cell-b.cell||a.command-b.command);
 return slots.concat(extra.slice(0,2).map(entry=>entry.command));
}

export function canLearnSkill(match,hero,slot){
 if(!hero||hero.hp<=0||hero.points<=0)return false;
 if(slot===4)return canLearnAttributes(match,hero);
 const id=match.data.heroes[hero.key].abilities[slot],ability=match.data.abilities[id],rank=hero.skills[slot];
 return Boolean(ability&&rank<ability.levels.length&&hero.level>=ability.minHeroLevel+rank*ability.levelSkip);
}

export function nativeSkill(match,hero,bindings,key,learning){
 const commands=spellCommands(match,hero);
 const slots=skillActions(match,hero,commands);
 for(const descriptor of commands){
  const {command,abilityId}=descriptor;
  if(learning&&command>=4)continue;
  const ability=match.data.abilities[abilityId];
  const hotkey=learning?ability.researchHotkey??ability.hotkey:ability.hotkey;
  if(!hotkey||hotkey.toLowerCase()!==key)continue;
  const index=learning?command:slots.indexOf(command);
  if(index>=0&&boundKeys(bindings,"skill"+(index+1)).length)continue;
  if(learning||visibleSkill(match,hero,descriptor))return command;
 }
 return -1;
}
