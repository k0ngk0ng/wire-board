import {boundKeys,mappedAction,skillActions}from "./command-keys.mjs";
import {keyLabel}from "../../../web/src/controllers/input.ts";
import {abilityRank,spellCommands}from "../shared/ability-commands.mjs";
import {attributeAbility}from "../shared/attribute-bonus.mjs";

const commands={move:"CmdMove",stop:"CmdStop",hold:"CmdHoldPos",attack:"CmdAttack",patrol:"CmdPatrol",skills:"CmdSelectSkill",cancel:"CmdCancel",back:"CmdCancel"};
const read=(values,rank)=>Array.isArray(values)?values[Math.min(Math.max(0,rank-1),values.length-1)]:values;
const goldText=text=>"|cfffed312"+text+"|r";

export function tipRuns(text){
 const runs=[];
 let color=null,index=0;
 const push=value=>{if(value)runs.push({text:value,color});};
 for(const match of String(text??"").matchAll(/\|(?:c([0-9a-f]{8})|r|n|\|)/gi)){
  push(text.slice(index,match.index));
  if(match[1])color="#"+match[1].slice(2).toLowerCase();
  else if(match[0].toLowerCase()==="|r")color=null;
  else push(match[0]==="||"?"|":"\n");
  index=match.index+match[0].length;
 }
 if(text)push(text.slice(index));
 return runs;
}

function hotkeyTitle(text,hotkey,keys,bindings){
 const native=hotkey?.toUpperCase(),label=[...new Set(keys.map(keyLabel))].join(" / ");
 if(!label&&(!native||!mappedAction(bindings,"Key"+native)))return text;
 if(label===native)return text;
 if(native){
  for(const token of text.matchAll(/(\[|\()(?:\|c(?:ffffcc00|fffed312)([a-z])\|r|([a-z]))(\]|\))/gi)){
   const [whole,open,colored,plain,close]=token;
   if((colored??plain).toUpperCase()!==native||open+close!=="[]"&&open+close!=="()")continue;
   const before=text.slice(0,token.index),after=text.slice(token.index+whole.length);
   if(!label)return before.trimEnd().replace(/\s*-$/,"")+after;
   return before+open+goldText(label)+close+after;
  }
 }
 const heading=text.replace(/\|c(?:ffffcc00|fffed312)([a-z])\|r/gi,(whole,letter)=>letter.toUpperCase()===native?letter:whole);
 return label?heading.trimEnd()+" ("+goldText(label)+")":heading;
}

function requirement(labels,unit,ability,rank){
 const level=(ability.minHeroLevel??1)+(rank-1)*(ability.levelSkip??2);
 if(unit.level>=level)return "";
 return labels.requires+"|r"+labels.levelFormat.replace("%s",labels.requiredLevel).replace("%d",String(level));
}

function sameTitle(name,title){
 if(!name||!title)return false;
 const plain=tipRuns(title).map(run=>run.text).join("");
 return name===plain||name===plain.replace(/\s*(?:-\s*)?(?:\([a-z]\)|\[[a-z]\])\s*$/i,"");
}

function withAutocast(body,profile,rank,enabled){
 if(typeof enabled!=="boolean")return body;
 const notice=read(enabled?profile?.unUbertip:profile?.unTip,rank);
 return notice&&!body?.includes(notice)?[body,notice].filter(Boolean).join("|n|n"):body;
}

function skillTip(match,context,entry,learning,command){
 const {unit,bindings}=context;
 const data=match.data,profiles=data.commandTips.abilities;
 const attribute=command===4;
 const choices=attribute?[]:spellCommands(match,unit);
 const descriptor=choices.find(value=>value.command===command);
 const ability=attribute?attributeAbility(match,unit):data.abilities[descriptor?.abilityId];
 if(!ability)return null;
 const index=attribute?-1:learning?command:skillActions(match,unit,choices).indexOf(command);
 const keys=index<0?[]:boundKeys(bindings,"skill"+(index+1));
 const learned=attribute?unit.attributeRank??0:abilityRank(match,unit,command);
 const limit=attribute?ability.levels:ability.levels.length;
 const rank=Math.max(1,Math.min(limit,learned+Number(learning)));
 const profile=profiles[ability.id]??{};
 if(learning){
  const title=(profile.researchTip||entry.name||ability.name).replace(/%[du]/g,String(rank));
  return {heading:hotkeyTitle(title,profile.researchHotkey??ability.researchHotkey??ability.hotkey,keys,bindings),requirements:requirement(data.tooltipFrame.labels,unit,ability,rank),
   body:profile.researchUbertip||ability.description,rank};
 }
 const level=!attribute&&learned?match.rank(unit,command):null;
 const alternate=ability.runtimeAbilities?.[unit.charges]??level?.nativeAbility;
 const used=profiles[alternate]??profile;
 const variant=data.abilities[alternate]??ability.variants?.find(value=>value.id===alternate);
 const variantRank=level?.nativeRank??entry.level??rank;
 const reverse=read(used.unTip,variantRank);
 const toggled=!entry.autocast&&(entry.active||sameTitle(entry.displayName,reverse));
 const title=(toggled?reverse:null)||read(used.tip,variantRank)||ability.name;
 let body=(toggled?read(used.unUbertip,variantRank):null)||read(used.ubertip,variantRank)||ability.description;
 if(!attribute&&entry.description&&entry.description!==ability.description&&entry.description!==variant?.description)body=entry.description;
 body=withAutocast(body,used,variantRank,entry.autocast?.enabled);
 const original=(toggled?used.unHotkey:null)??used.hotkey??profile.hotkey??ability.hotkey;
 const changed=entry.displayName&&entry.displayName!==ability.name&&entry.displayName!==variant?.name&&!sameTitle(entry.displayName,title);
 const display=changed?entry.displayName:title;
 const heading=entry.passive||attribute?display:hotkeyTitle(display,original,keys,bindings);
 return {heading,body,rank,mana:level?.mana??read(used.mana,variantRank),cooldownMs:level?.cooldownMs??read(used.cooldownMs,variantRank)};
}

function inventoryTip(match,context,slot){
 const {unit,object,bindings}=context;
 const entry=unit?.inventory?.[slot];
 if(!entry)return null;
 const data=match.data,item=data.itemCatalog[entry.id],labels=data.tooltipFrame.labels;
 const profile=data.commandTips.items[entry.originalId??entry.id];
 if(context.readOnly)return {heading:item.name,body:profile?.ubertip??item.description};
 const keys=boundKeys(bindings,"item"+(slot+1));
 const title=entry.originalId?item.name:profile?.tip||item.name;
 const digit=keys.length===1&&/^Numpad([0-9])$/.exec(keys[0]);
 const heading=digit?labels.itemNameHotkey.replace("%s",title).replace("%u",digit[1]):hotkeyTitle(title,null,keys);
 const pawnable=item.pawnable&&item.droppable&&!(entry.dropUntil>match.frame);
 const instructions=[];
 if(!object?.shop&&item.usable&&item.active&&!item.active.automatic)instructions.push(labels.itemUse);
 if(pawnable)instructions.push(labels.itemPawn);
 const quantity=item.perishable&&item.initialCharges>0?entry.charges:1;
 const divisor=item.perishable&&item.initialCharges>0?item.initialCharges:1;
 const gold=object?.shop&&pawnable?Math.floor(item.nativeCost*data.economyRules.pawnBasisPoints*quantity/(10000*divisor)):null;
 return {heading,body:profile?.ubertip??item.description,requirements:instructions.join("|n"),mana:item.active?.manaCostHundredths?Math.floor(item.active.manaCostHundredths/100):0,gold};
}

export function commandTip(match,context,entry){
 const {action,name,description}=entry;
 const data=match.data,tips=data.commandTips,unit=context.unit;
 if(!tips||!action)return null;
 if(entry.tip)return entry.tip;
 if(action.startsWith("item-"))return inventoryTip(match,context,Number(action.slice(5)));
 if(action.startsWith("pick-")){
  const profile=tips.heroes[action.slice(5)];
  return {heading:profile?.tip||name,body:profile?.ubertip,gold:profile?.cost};
 }
 if(action.startsWith("buy-")){
  const id=action.slice(4),offer=context.object?.shop?.offers.find(value=>value.itemId===id);
  const profile=tips.shops[offer?.proxyId]??tips.items[id];
  return {heading:profile?.tip||name,body:profile?.ubertip,gold:offer?.cost};
 }
 if(action.startsWith("learn-"))return skillTip(match,context,entry,true,Number(action.slice(6)));
 if(action.startsWith("cast-"))return skillTip(match,context,entry,false,Number(action.slice(5)));
 if(action==="attribute-bonus")return skillTip(match,context,entry,false,4);
 if(action.startsWith("unit-cast-")){
  const command=Number(action.slice(10)),spec=match.ownedAbilities(context.actor,unit.id).find(value=>value.command===command);
  const profile=tips.abilities[spec?.abilityId],rank=spec?.rank??unit.skillState?.nativeAbilityLevels?.[spec?.abilityId]??1;
  const body=withAutocast(read(profile?.ubertip,rank)??description,profile,rank,spec?.autocast??entry.autocast?.enabled);
  return {heading:read(profile?.tip,rank)||name,body,mana:read(profile?.mana,rank)};
 }
 const cmd=tips.commands[commands[action]];
 return {heading:cmd?.tip||name,body:cmd?.ubertip??description,gold:entry.gold};
}
