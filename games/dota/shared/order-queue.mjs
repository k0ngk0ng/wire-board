import {activeBattle}from "./opening.mjs";
import {queuedOperationTypes,ownedAbilityTypes,inventoryOperationTypes}from "./movement.mjs";
import {inventoryActor,validInventoryOrder}from "./inventory-orders.mjs";
import {ownedUnitCommands,controlledUnit}from "./summoned-units.mjs";
import {abilityCommand}from "./ability-commands.mjs";
import {heroKit}from "./hero-kits/registry.mjs";
import {isPaused}from "./status.mjs";
import {fixed}from "./navigation.mjs";

export const orderQueueLimit=64;
const pointCommands=new Set(["move","attackMove","patrol","groundCast","usePoint","unitMove"]),targetCommands=new Set(["attack","cast","pickup","useTarget","unitAttack"]);
const bounded=(value,min,max)=>Number.isSafeInteger(value)&&value>=min&&value<=max;

function orderUnit(match,operation){
 if(inventoryOperationTypes.has(operation.type))return inventoryActor(match,operation.actor,operation.unit);
 if(ownedUnitCommands.has(operation.type))return controlledUnit(match,operation.actor,operation.unit);
 const hero=match.hero(operation.actor);
 const control=hero&&heroKit(hero.key)?.orderQueueUnit?.(match,hero,operation);
 return control===undefined?hero:control;
}
function entries(unit){return Array.isArray(unit?.skillState?.orderQueue)?unit.skillState.orderQueue:[];}
function structuralOrder(match,operation){
 if(inventoryOperationTypes.has(operation.type))return validInventoryOrder(match,operation);
 if(ownedAbilityTypes.has(operation.type)||operation.type==="unitPickup")return match.validOwnedOrder(operation);
 if(pointCommands.has(operation.type)&&(!bounded(operation.x,-8192,8191)||!bounded(operation.y,-8192,8191)))return false;
 if(targetCommands.has(operation.type)&&!bounded(operation.target??0,0,0xffffffff))return false;
 if(["use","useTarget","usePoint"].includes(operation.type)&&!bounded(operation.arg,0,5))return false;
 if(["cast","groundCast","abilityOrder"].includes(operation.type)){const descriptor=abilityCommand(match,match.hero(operation.actor),operation.arg);if(!bounded(operation.arg,0,65535)||!descriptor||Boolean(descriptor.immediateOrder)!==(operation.type==="abilityOrder"))return false;}
 return true;
}
function capture(operation){const entry={type:operation.type,actor:operation.actor};for(const field of ["arg","target","x","y","unit"])if(operation[field]!==undefined)entry[field]=operation[field];return entry;}
function complete(match,unit){
 if(unit.windup||unit.skillState?.channel||unit.skillState?.spellCast||unit.teleport)return false;
 if(unit.kind==="summoned"){
  const owner=match.hero(unit.ownerActor);
  if(owner&&(match.itemOrderBusy?.(owner,unit)||heroKit(owner.key)?.ownedOrderBusy?.(match,owner,unit)))return false;
 }
 const order=unit.order;if(!order||order.type==="hold")return true;
 if(order.type==="move")return unit.cursor>=unit.route.length;
 if(order.type==="attack"){const target=match.units.get(order.target);return !target||target.hp<=0;}
 if(order.type==="attackMove"||order.type==="patrol"){const x=unit.x-order.x*fixed,y=unit.y-order.y*fixed,reach=48*fixed;return x*x+y*y<=reach*reach||unit.cursor>=unit.route.length;}
 return false;
}

export function queuedOrders(unit){return entries(unit).map(entry=>({...entry}));}
export function clearQueuedOrders(unit){if(Array.isArray(unit?.skillState?.orderQueue))unit.skillState.orderQueue=[];}
export function validQueueFlag(operation){return (operation.queue===undefined||typeof operation.queue==="boolean")&&(operation.queue!==true||queuedOperationTypes.has(operation.type));}

export function dispatchOrder(match,operation,execute){
 if(!validQueueFlag(operation))return false;
 if(!queuedOperationTypes.has(operation.type))return execute(operation);
 const unit=orderUnit(match,operation);
 if(operation.queue===true){
  if(!unit||unit.hp<=0||!activeBattle(match)||!structuralOrder(match,operation)||entries(unit).length>=orderQueueLimit)return false;
  unit.skillState??={};unit.skillState.orderQueue=[...entries(unit),capture(operation)];return true;
 }
 const accepted=execute(operation);if(accepted&&unit)clearQueuedOrders(unit);return accepted;
}

export function advanceOrderQueue(match,unit,execute){
 if(!entries(unit).length)return false;
 if(unit.hp<=0){clearQueuedOrders(unit);return false;}
 const next=entries(unit)[0];
 if(orderUnit(match,next)!==unit){clearQueuedOrders(unit);return false;}
 if(next.type==="abilityOrder"){
  const hero=match.hero(next.actor);
  if(isPaused(match,hero)&&heroKit(hero.key)?.orderWhilePaused?.(match,hero,next.arg)!==true)return false;
  if(unit!==hero&&isPaused(match,unit))return false;
 }else if(isPaused(match,unit))return false;
 if(unit.stunUntil>match.frame||match.isSleeping(unit)||!complete(match,unit))return false;
 const [operation,...remaining]=entries(unit);unit.skillState.orderQueue=remaining;match.clearOrder(unit,"completed");
 match.emit("queuedOrderStart",{source:unit.id,type:operation.type});const accepted=execute(operation);if(!accepted)match.emit("queuedOrderRejected",{source:unit.id,type:operation.type});return accepted;
}
