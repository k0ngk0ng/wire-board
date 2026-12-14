import {attackItems}from "./attack-items.mjs";
import {disableItems}from "./disable-items.mjs";
import {mirrorItems}from "./mirror-items.mjs";
import {mobilityItems}from "./mobility-items.mjs";
import {protectionItems}from "./protection-items.mjs";
import {reactionItems}from "./reaction-items.mjs";
import {runeItems}from "./rune-items.mjs";
import {summonItems}from "./summon-items.mjs";
import {supportItems}from "./support-items.mjs";
import {townPortal}from "./town-portal.mjs";
import {utilityItems}from "./utility-items.mjs";
import {veilItems}from "./veil-items.mjs";

const modules={attack:attackItems,disable:disableItems,mirror:mirrorItems,mobility:mobilityItems,protection:protectionItems,reaction:reactionItems,rune:runeItems,summon:summonItems,support:supportItems,townPortal,utility:utilityItems,veil:veilItems};
const handlers=new Map();
for(const family of Object.values(modules)){
 for(const [name,fn]of Object.entries(family)){
  if(typeof fn!=="function")continue;
  if(!handlers.has(name))handlers.set(name,[]);
  handlers.get(name).push(fn);
 }
}

export function itemFamily(active){
 return active?.family&&Object.hasOwn(modules,active.family)?modules[active.family]:null;
}

export function itemEvent(match,name,...args){
 for(const fn of handlers.get(name)??[])fn(match,...args);
}

export function itemVisuals(match){
 const items=(handlers.get("visuals")??[]).flatMap(fn=>fn(match)??[]);
 for(const unit of match.units.values()){
  const state=unit.itemRegeneration;
  if(!state?.nativeBuff||state.until<=match.frame||unit.hp<=0)continue;
  const effect=match.data.unitBuffs?.regenerationEffects?.[state.nativeBuff];
  if(!effect)continue;
  const birthFrames=Math.ceil((effect.nativeSequences.birth?.durationMs??0)/50);
  const standing=match.frame-state.begin>=birthFrames;
  items.push({key:"regen:"+unit.id+":"+state.begin,source:state.source,target:unit.id,model:effect.model,
   attachment:effect.attachment,sequence:standing?"stand":effect.sequence,begin:state.begin+(standing?birthFrames:0),
   recoverAtAttachment:true,deathOnRemove:true});
 }
 return items;
}

export function itemStats(match,unit,stats){
 for(const fn of handlers.get("modifyStats")??[])stats=fn(match,unit,stats)??stats;
 return stats;
}

export function itemDamage(match,source,target,amount,type,options){
 for(const fn of handlers.get("modifyDamage")??[])amount=fn(match,source,target,amount,type,options)??amount;
 return amount;
}

export function itemDeathTerms(match,killer,unit){
 const terms={goldLossReduction:0,respawnReductionMs:0};
 for(const fn of handlers.get("deathTerms")??[]){
  const value=fn(match,killer,unit);
  if(value){
   terms.goldLossReduction+=value.goldLossReduction??0;
   terms.respawnReductionMs+=value.respawnReductionMs??0;
  }
 }
 return terms;
}

export function updateItemStates(match,unit){
 if(unit.kind==="hero"||unit.inventory)itemEvent(match,"onTick",unit);
 else if(unit.skillState){
  if(unit.skillState.veilItems)veilItems.onTick(match,unit);
  if(unit.skillState.attackItems)attackItems.onTick(match,unit);
 }
}

export function attackLifesteal(match,source,target,damage){
 if(!source.inventory||source.hp<=0||damage<=0||target.team===source.team||target.kind==="structure"||source.illusion||source.isIllusion)return;
 const limit=source.skillState?.lifestealOverride;
 let rate=0;
 if(limit?.until>match.frame)rate=limit.basisPoints;
 else for(const entry of source.inventory){
  if(!entry)continue;
  const effect=match.data.itemCatalog[entry.id]?.passives?.find(value=>value.type==="lifesteal");
  if(effect){rate=effect.basisPoints;break;}
 }
 if(rate>0)source.hp=Math.min(source.maxHp,source.hp+Math.floor(damage*rate/10000));
}
