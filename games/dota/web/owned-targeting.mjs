import {summonItems}from "../shared/summon-items.mjs";
import {itemTarget}from "../shared/item-effects.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";

export function ownedOperation(match,unit,intent,hit,point){
 if(!unit||unit.id!==intent.unit||unit.hp<=0||!point)return null;
 const order=match.ownedAbilities(unit.ownerActor,unit.id).find(value=>value.command===intent.arg);
 if(!order||order.abilityId!==intent.abilityId||order.itemId!==intent.itemId)return null;
 const target=order.target!=="point"&&hit?.unit?match.units.get(hit.battleId):null;
 const fields={unit:unit.id,arg:order.command};
 if(target){
  const hero=match.hero(unit.ownerActor);
  const special=summonItems.canOwnedTarget(match,hero,unit,order,target);
  if(special!==undefined){if(!special)return null;}
  else if(order.itemId){
   const active=match.data.itemCatalog[order.itemId].active;
   if(!itemTarget(match,unit,active,{type:"useTarget",arg:order.itemSlot,target:target.id}).valid)return null;
  }else if(!heroKit(hero.key)?.canOwnedTarget?.(match,hero,unit,order,target))return null;
  return {type:"unitAbilityTarget",fields:{...fields,target:target.id}};
 }
 if(order.target!=="point"&&order.target!=="unit-or-point")return null;
 const x=Math.max(-8192,Math.min(8191,Math.round(point.x))),y=Math.max(-8192,Math.min(8191,Math.round(point.y)));
 if(order.itemId&&!itemTarget(match,unit,match.data.itemCatalog[order.itemId].active,{type:"usePoint",arg:order.itemSlot,x,y}).valid)return null;
 return {type:"unitAbilityPoint",fields:{...fields,x,y}};
}
