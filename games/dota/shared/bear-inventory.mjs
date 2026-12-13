import {fixed}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {slowModifiers,slowedSpeed,speedModifiers}from "./skill-modifiers.mjs";
import {syncNativeEvasion}from "./evasion.mjs";
import {powerupDefinition}from "./powerups.mjs";

function rules(match){return match.data.abilities?.A0A5?.inventory;}

export function isSpiritBear(unit){
 return Boolean(unit?.kind==="summoned"&&unit.skillState?.spiritBear?.rank);
}

export function spiritBearFor(match,actor){
 if(!Number.isSafeInteger(actor)||actor<0||actor>=match.players.length)return null;
 const hero=match.hero(actor);
 if(hero?.key!=="loneDruid")return null;
 const unit=match.units.get(hero.skillState?.loneDruid?.bearId);
 return isSpiritBear(unit)&&unit.hp>0&&unit.controllable&&unit.team===hero.team&&unit.ownerActor===actor&&unit.ownerHeroId===hero.id?unit:null;
}

export function bearAllowsItem(match,unit,itemId){
 const definition=rules(match);
 return Boolean(definition&&isSpiritBear(unit)&&spiritBearFor(match,unit.ownerActor)===unit&&Object.hasOwn(match.data.itemCatalog,itemId)&&!powerupDefinition(match,itemId)&&!definition.excludedItems.includes(itemId));
}

export function bearPickupAllowed(match,unit,targetId){
 if(!Number.isSafeInteger(targetId)||targetId<=0||!isSpiritBear(unit)||!unit.inventory?.includes(null))return false;
 const drop=match.drops.find(value=>value.id===targetId);
 return Boolean(drop&&bearAllowsItem(match,unit,drop.itemId));
}

const targets={self:"none",point:"point",unit:"unit",anyUnit:"unit",ally:"unit",treeOrAlly:"unit-or-point",pointOrAlly:"unit-or-point",alliedBuildingOrPoint:"unit-or-point"};

export function bearItemCommands(match,unit){
 if(!isSpiritBear(unit)||spiritBearFor(match,unit.ownerActor)!==unit||!match.itemRules.validHero(unit))return [];
 const commands=[];
 for(const [itemSlot,entry] of unit.inventory.entries()){
  if(!entry||!bearAllowsItem(match,unit,entry.id))continue;
  const item=match.data.itemCatalog[entry.id],active=item.active,target=targets[active?.target];
  if(!item.usable||!active||active.automatic||!target)continue;
  const untilMs=unit.itemCooldowns[item.cooldownGroup]??0;
  commands.push({command:8+itemSlot,itemId:entry.id,itemSlot,target,until:untilMs>0?match.started+ticks(untilMs):0});
 }
 return commands;
}

export function syncBearInventory(match,unit){
 if(!isSpiritBear(unit)||!match.itemRules.validHero(unit)||unit.inventory.some(entry=>entry&&!bearAllowsItem(match,unit,entry.id)))return false;
 const definition=rules(match),bear=unit.skillState.spiritBear;
 let sight=unit.definition.trueSightRadius??0;
 for(const entry of unit.inventory){
  if(!entry)continue;
  if(entry.id===definition.transform.from)entry.id=definition.transform.to;
  const item=match.data.itemCatalog[entry.id];
  for(const ability of Object.values(item.nativeAbilities??{}))if(ability.code==="Adet")sight=Math.max(sight,Number(ability.Rng1??0));
 }
 unit.trueSightRadius=sight;
 unit.bag=unit.inventory.filter(Boolean).map(entry=>match.itemIds.indexOf(entry.id));
 const effects=match.itemRules.effects(unit);
 const lifeDelta=((effects.hp??0)-(bear.effects?.hp??0))*100,manaDelta=((effects.mana??0)-(bear.effects?.mana??0))*100;
 unit.maxHp+=lifeDelta;
 unit.maxMana+=manaDelta;
 if(unit.hp>0)unit.hp=Math.max(1,Math.min(unit.maxHp,unit.hp+lifeDelta));
 unit.mana=Math.max(0,Math.min(unit.maxMana,unit.mana+manaDelta));
 bear.effects=effects;
 syncNativeEvasion(match,unit);
 return true;
}

export function initializeBearInventory(match,hero,bear){
 const state=hero.skillState.loneDruid,stored=state.storage;
 bear.inventory=stored?.slots??Array(rules(match).slots).fill(null);
 bear.itemCooldowns=stored?.cooldowns??{};
 bear.skillState.itemCooldowns=stored?.windows??{};
 bear.gold=0;
 state.storage=null;
 if(!syncBearInventory(match,bear))throw Error("Spirit Bear inventory restoration failed");
}

export function storeBearInventory(match,hero,bear){
 const definition=rules(match),state=hero.skillState.loneDruid;
 const slots=Array(definition.slots).fill(null),radius=definition.deathHalfSize*fixed;
 for(const [index,entry] of bear.inventory.entries()){
  if(!entry)continue;
  if(definition.dropItems.includes(entry.id)){
   match.drops.push({id:match.nextId++,itemId:entry.id,charges:entry.charges,x:bear.x,y:bear.y});
  }else slots[index]=entry;
 }
 const acquired=new Set();
 for(const drop of match.drops){
  const slot=slots.indexOf(null);
  if(slot<0)break;
  if(!match.data.itemCatalog[drop.itemId]||powerupDefinition(match,drop.itemId)||definition.excludedItems.includes(drop.itemId)||definition.dropItems.includes(drop.itemId)||Math.abs(drop.x-bear.x)>radius||Math.abs(drop.y-bear.y)>radius)continue;
  const entry=match.itemRules.newEntry(drop.itemId,(match.frame-match.started)*50);
  entry.charges=drop.charges??entry.charges;
  slots[slot]=entry;
  acquired.add(drop.id);
 }
 if(acquired.size)match.drops=match.drops.filter(drop=>!acquired.has(drop.id));
 state.storage={slots,cooldowns:bear.itemCooldowns,windows:bear.skillState.itemCooldowns??{}};
 bear.inventory=Array(definition.slots).fill(null);
 bear.itemCooldowns={};
 bear.skillState.itemCooldowns={};
 bear.bag=[];
}

export function bearInventoryStats(match,bear,stats){
 const bonuses=bear.skillState?.spiritBear?.effects;
 if(!bonuses)return stats;
 const definition=bear.definition,positive=speedModifiers(bear,match.frame),negative=slowModifiers(bear,match.frame);
 if(bonuses.moveSpeed){
  const speed=definition.moveSpeed+bonuses.moveSpeed;
  stats.speed=slowedSpeed(Math.round(speed*(10000+positive.move+(bear.warcryUntil>match.frame?match.data.abilities.A2IS.levels[0].moveSpeedBasisPoints:0))/10000),negative);
 }
 if(bonuses.attackSpeedBasisPoints){
  const speed=Math.max(2000,10000+positive.attack-negative.attack+bonuses.attackSpeedBasisPoints);
  stats.interval=Math.max(2,ticks(Math.round(definition.attackTimeMs*10000/speed)));
  stats.windup=Math.max(1,ticks(Math.round(definition.attackPointMs*10000/speed)));
 }
 stats.hp=bear.maxHp;
 stats.mana=bear.maxMana;
 stats.min+=bonuses.damage??0;
 stats.max+=bonuses.damage??0;
 stats.armor100+=(bonuses.armor??0)*100;
 stats.hpRegen+=bonuses.hpRegenHundredths??0;
 stats.manaRegen=Math.round(stats.manaRegen*(10000+(bonuses.manaRegenBasisPoints??0))/10000);
 return stats;
}
