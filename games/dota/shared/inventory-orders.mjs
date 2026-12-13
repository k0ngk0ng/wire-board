import {fixed}from "./navigation.mjs";
import {worldPoint}from "./simulation-units.mjs";
import {itemCooldownWindow,setItemCooldown}from "./cooldowns.mjs";
import {activeBattle}from "./opening.mjs";
import {isHexed,isPaused}from "./status.mjs";
import {isSpiritBear,bearAllowsItem}from "./bear-inventory.mjs";
import {controlledUnit}from "./summoned-units.mjs";
import {summonItems}from "./summon-items.mjs";
import {inventoryOperationTypes,ownedAbilityTypes}from "./movement.mjs";
import {broadcastHeroKits}from "./hero-kits/registry.mjs";
import {buybackPawn}from "./buyback.mjs";
import {canTradeAtShop}from "./items.mjs";

const validSlot=value=>Number.isSafeInteger(value)&&value>=0&&value<6;
const coordinate=value=>Number.isSafeInteger(value)&&value>=-8192&&value<=8191;
const nativeId=entry=>entry?.originalId??entry?.id;
const ownerId=unit=>unit.ownerHeroId??unit.id;
const usableOrders=new Set(["use","usePoint","useTarget"]);
const catalogs=new WeakMap();

export function inventoryCatalog(data){
 const rules=data.inventoryOrders;
 if(!rules)return data.itemCatalog;
 if(catalogs.has(data))return catalogs.get(data);
 const catalog={...data.itemCatalog};
 for(const [id,profile] of Object.entries(rules.profiles)){
  const form=rules.shared[profile.sharedId],source=data.itemCatalog[id];
  if(!form||!source||catalog[form.id])continue;
  const enabled=form.abilities.length>0;
  catalog[form.id]={...source,...form,originalId:id,icon:form.icon??source.icon,
   effects:enabled?source.effects:{},passives:enabled?source.passives:[],nativeAbilities:enabled?source.nativeAbilities:{},
   active:form.usable?source.active:undefined};
 }
 catalogs.set(data,catalog);
 return catalog;
}

export function inventoryActor(match,actor,id){
 if(!Number.isSafeInteger(id)||id<1||id>0xffffffff||!Number.isSafeInteger(actor)||actor<0||actor>=match.players.length)return null;
 const hero=match.hero(actor),unit=match.units.get(id);
 if(!hero||!unit||unit.hp<=0||unit.hidden||unit.illusion||unit.isIllusion||!match.itemRules.validHero(unit))return null;
 if(unit===hero)return unit;
 if(controlledUnit(match,actor,id)!==unit||!isSpiritBear(unit)&&!summonItems.isCourier(unit))return null;
 return unit;
}

export function inventoryArgument(match,unit,slot,destination=0){
 const index=match.itemIds.indexOf(nativeId(unit.inventory?.[slot]));
 if(index<0||index>=1023||!validSlot(slot)||!validSlot(destination))return 0;
 return (index+1)*64+slot*8+destination;
}

function groupWindow(match,unit,id){
 const group=match.data.itemCatalog[id].cooldownGroup;
 const untilMs=unit.itemCooldowns?.[group]??0;
 if(untilMs<=(match.frame-match.started)*50)return null;
 return {group,...(itemCooldownWindow(unit,group)??{beginMs:0,untilMs})};
}

function restoreWindow(match,unit,window){
 if(!window||window.untilMs<=Math.max((match.frame-match.started)*50,unit.itemCooldowns?.[window.group]??0))return;
 setItemCooldown(unit,window.group,window.beginMs,window.untilMs);
}

function validReceiver(match,source,target,id){
 if(!target||target===source||target.team!==source.team||target.hidden||target.hp<=0)return false;
 if(inventoryActor(match,target.actor??target.ownerActor,target.id)!==target)return false;
 return allowedItem(match,target,id);
}

function allowedItem(match,unit,id){
 if(isSpiritBear(unit))return bearAllowsItem(match,unit,id);
 if(summonItems.isCourier(unit))return summonItems.cargoAllowed(match,unit,id);
 return Boolean(match.data.itemCatalog[id]);
}

function forHolder(match,unit,item,owner){
 const rules=match.data.inventoryOrders;
 const incoming={...item,id:nativeId(item)};
 delete incoming.originalId;
 delete incoming.owner;
 const profile=rules.profiles[incoming.id];
 const player=owner&&match.players.find(p=>p?.id===owner);
 if(player&&owner!==ownerId(unit)){
  incoming.owner=owner;
  const rapier=match.data.rapier;
  if(rapier&&incoming.id===rapier.original.inventoryId&&player.team!==unit.team){
   incoming.id=rapier.captured.inventoryId;
   return incoming;
  }
  if(profile?.permanent&&profile.sharedId){
   incoming.originalId=incoming.id;
   incoming.id=profile.sharedId;
  }
 }else if(unit.kind==="hero"&&rules.scepterIds.includes(incoming.id)){
  incoming.id=rules.scepterByUnit[match.data.heroes[unit.key].id]??rules.scepterBase;
 }
 return incoming;
}

function incomingPlan(match,unit,item,owner){
 const original=nativeId(item);
 if(!allowedItem(match,unit,original))return null;
 const rule=match.data.inventoryOrders.profiles[original];
 const entry=forHolder(match,unit,item,owner);
 const inventory=unit.inventory.map(value=>value?{...value}:null);
 let slot=rule?.stackable?inventory.findIndex(value=>value?.id===entry.id&&(rule.crossOwnerStack||value.owner===entry.owner)):-1;
 if(slot>=0){
  const charges=inventory[slot].charges+entry.charges;
  if(!Number.isSafeInteger(charges))return null;
  inventory[slot].charges=charges;
 }else{
  slot=inventory.indexOf(null);
  if(slot<0)slot=6;
  inventory[slot]=entry;
 }
 const result=match.itemRules.combinations(inventory,(match.frame-match.started)*50);
 if(!result.ok||inventory[6])return null;
 return {slot,inventory:inventory.slice(0,6),events:result.events};
}

function applyPlan(match,unit,plan,window){
 unit.inventory=plan.inventory;
 restoreWindow(match,unit,window);
 synchronize(match,unit);
 for(const event of plan.events)combinedItem(match,unit,event);
}

export function combinedItem(match,unit,event){
 match.emit("combine",{source:unit.id,...event});
 const definition=match.data.rapier;
 if(!definition)return;
 const art=definition.combineArt;
 match.emit("skillEffect",{source:unit.id,target:unit.id,model:art.model,attachment:art.attachment,sequence:art.sequence});
 if(event.result===definition.original.inventoryId)match.emit("itemAnnouncement",{source:ownerId(unit),team:unit.team,message:definition.message});
}

function synchronize(match,unit){
 const hp=unit.hp,mana=unit.mana,maxHp=unit.maxHp,maxMana=unit.maxMana;
 match.syncInventory(unit);
 if(summonItems.isCourier(unit))return;
 if(unit.kind==="hero")match.updateVitals(unit,false);
 if(hp>0&&maxHp>0&&unit.maxHp!==maxHp)unit.hp=Math.max(1,Math.min(unit.maxHp,Math.floor(hp*unit.maxHp/maxHp)));
 if(maxMana>0&&unit.maxMana!==maxMana)unit.mana=Math.max(0,Math.min(unit.maxMana,Math.floor(mana*unit.maxMana/maxMana)));
}

function fromDrop(match,drop){
 if(!match.data.itemCatalog[drop.itemId])return null;
 const item=drop.entry?{...drop.entry}:match.itemRules.newEntry(drop.itemId,(match.frame-match.started)*50);
 item.charges=drop.charges??item.charges;
 return item;
}

export function canCollectItem(match,unit,drop){
 if(!drop||!unit.inventory||!allowedItem(match,unit,drop.itemId))return false;
 if(unit.inventory.includes(null))return true;
 const entry=fromDrop(match,drop);
 return Boolean(entry&&incomingPlan(match,unit,entry,drop.owner));
}

export function collectItem(match,unit,drop){
 const entry=fromDrop(match,drop);
 const plan=entry&&incomingPlan(match,unit,entry,drop.owner);
 if(!plan)return false;
 match.drops=match.drops.filter(value=>value!==drop);
 match.clearOrder(unit);
 applyPlan(match,unit,plan,drop.cooldown);
 match.emit("pickup",{source:unit.id,itemId:drop.itemId});
 broadcastHeroKits(match,"onItemPickup",unit,Object.freeze({itemId:drop.itemId,dropId:drop.id}));
 return true;
}

export function noteItemUse(match,unit,item){
 const seconds=match.data.inventoryOrders?.profiles[nativeId(item)]?.lockSeconds;
 if(!seconds||!unit.inventory.includes(item)||match.blueprint(unit)?.id===match.data.inventoryOrders.lockExemptUnit)return;
 const sinceStart=match.frame-match.started;
 item.dropUntil=match.started+(Math.floor(sinceStart/20)+seconds)*20;
}

export function mayLeave(match,unit,entry){
 if(!entry||entry.dropUntil>match.frame||!match.data.itemCatalog[entry.id].droppable)return false;
 if(unit.kind==="hero"&&entry.id===match.data.inventoryOrders.scepterBase){
  const mapped=match.data.inventoryOrders.scepterByUnit[match.data.heroes[unit.key].id];
  if(mapped&&match.data.itemCatalog[mapped]?.droppable===false)return false;
 }
 return true;
}

function request(match,op){
 if(!inventoryOperationTypes.has(op?.type)||!activeBattle(match)||!Number.isSafeInteger(op.arg)||op.arg<64||op.arg>65535)return null;
 const unit=inventoryActor(match,op.actor,op.unit);
 if(!unit)return null;
 const slot=(op.arg>>3)&7,destination=op.arg&7,entry=unit.inventory[slot];
 if(!entry||!validSlot(slot)||!validSlot(destination)||inventoryArgument(match,unit,slot,destination)!==op.arg)return null;
 if(op.type==="unitSwapItem"){
  const other=unit.inventory[destination];
  return slot!==destination&&(!other||mayLeave(match,unit,other))?{unit,slot,destination}:null;
 }
 if(destination!==0)return null;
 const rules=match.data.inventoryOrders;
 if(op.type==="unitSellItem"){
  const shop=match.shops.find(value=>value.orderId===op.target);
  if(!canTradeAtShop(unit,shop)||unit.kind!=="hero"||!mayLeave(match,unit,entry)||!match.data.itemCatalog[entry.id].pawnable)return null;
  return {unit,slot,target:shop,range:rules.pawnRange};
 }
 if(!mayLeave(match,unit,entry))return null;
 if(op.type==="unitGiveItem"){
  const target=match.units.get(op.target);
  if(!validReceiver(match,unit,target,nativeId(entry)))return null;
  if(!target.inventory.includes(null))return null;
  return {unit,slot,target,range:rules.giveRange};
 }
 if(!coordinate(op.x)||!coordinate(op.y))return null;
 return {unit,slot,target:worldPoint(op.x,op.y),range:rules.dropRange};
}

export function validInventoryOrder(match,op){return Boolean(request(match,op));}

export function dropRapiers(match,unit){
 const rapier=match.data.rapier;
 if(!rapier||!unit.inventory||unit.illusion||unit.isIllusion||unit.skillState?.arcWardenDouble)return;
 if(unit.kind!=="hero"&&!isSpiritBear(unit)&&!summonItems.isCourier(unit))return;
 let changed=false;
 for(const [index,entry]of unit.inventory.entries()){
  const itemId=nativeId(entry);
  if(itemId!==rapier.original.inventoryId&&itemId!==rapier.captured.inventoryId)continue;
  const drop={id:match.nextId++,itemId,owner:entry.owner??ownerId(unit),x:unit.x,y:unit.y,charges:entry.charges};
  unit.inventory[index]=null;
  match.drops.push(drop);
  match.emit("inventoryDrop",{source:unit.id,target:drop.id,itemId,slot:index,death:true});
  changed=true;
 }
 if(changed)match.syncInventory(unit);
}

function shiftSlot(value,from,to){
 return value===from?to:value===to?from:value;
}

function moveReference(op,from,to){
 if(!op)return;
 if(usableOrders.has(op.type))op.arg=shiftSlot(op.arg,from,to);
 if(ownedAbilityTypes.has(op.type)&&op.arg>=8&&op.arg<14)op.arg=8+shiftSlot(op.arg-8,from,to);
 if(inventoryOperationTypes.has(op.type)){
  const slot=(op.arg>>3)&7;
  op.arg+=(shiftSlot(slot,from,to)-slot)*8;
 }
}

function swap(match,unit,slot,destination){
 const bag=unit.inventory;
 [bag[slot],bag[destination]]=[bag[destination],bag[slot]];
 for(const index of [slot,destination]){
  const rune=bag[index]?.storedRune;
  if(rune&&rune.owner===unit.id)rune.slot=index;
 }
 const delivery=unit.skillState?.itemCourier?.delivery;
 if(delivery)delivery.slot=shiftSlot(delivery.slot,slot,destination);
 moveReference(unit.order?.input,slot,destination);
 for(const order of unit.skillState?.orderQueue??[])moveReference(order,slot,destination);
 match.syncInventory(unit);
 match.emit("inventorySwap",{source:unit.id,slot,destination});
}

export function beginInventoryOrder(match,op){
 const desired=request(match,op);
 if(!desired)return false;
 const {unit,slot,destination}=desired;
 if(op.type==="unitSwapItem"){
  swap(match,unit,slot,destination);
  return true;
 }
 if(isPaused(match,unit)||isHexed(match,unit)||match.isSleeping(unit)||unit.stunUntil>match.frame||match.tauntTarget(unit,op))return false;
 match.clearOrder(unit);
 const {type,actor,arg,target=0,x=0,y=0}=op;
 unit.order={type,actor,arg,unit:unit.id,target,x,y,acquiredAtMs:unit.inventory[slot].acquiredAtMs};
 return true;
}

export function giveInventoryItem(match,unit,slot,target){
 const entry=unit.inventory[slot];
 if(!mayLeave(match,unit,entry)||!validReceiver(match,unit,target,nativeId(entry))||!target.inventory.includes(null))return -1;
 const plan=incomingPlan(match,target,entry,entry.owner??ownerId(unit));
 if(!plan)return -1;
 const window=groupWindow(match,unit,entry.id);
 unit.inventory[slot]=null;
 synchronize(match,unit);
 applyPlan(match,target,plan,window);
 return plan.slot;
}

export function dropInventoryItem(match,unit,slot,target){
 const entry=unit.inventory[slot];
 if(!mayLeave(match,unit,entry))return false;
 const item={...entry,id:nativeId(entry)};
 delete item.originalId;
 delete item.owner;
 const drop={id:match.nextId++,owner:entry.owner??ownerId(unit),itemId:item.id,charges:item.charges,entry:item,x:target.x,y:target.y};
 const window=groupWindow(match,unit,entry.id);
 if(window)drop.cooldown=window;
 unit.inventory[slot]=null;
 match.drops.push(drop);
 synchronize(match,unit);
 match.emit("inventoryDrop",{source:unit.id,target:drop.id,itemId:item.id,slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 return true;
}

export function stepInventoryTransfer(match,unit){
 const op=unit.order,current=request(match,op);
 if(!current||current.unit!==unit||isHexed(match,unit)||match.tauntTarget(unit,op)){
  match.clearOrder(unit);
  return;
 }
 const {slot,target,range}=current,entry=unit.inventory[slot];
 if(entry.acquiredAtMs!==op.acquiredAtMs){match.clearOrder(unit);return;}
 const dx=unit.x-target.x,dy=unit.y-target.y;
 if(dx*dx+dy*dy>(range*fixed)**2){
  match.chase(unit,target,range-1);
  return;
 }
 match.clearOrder(unit);
 if(op.type==="unitSellItem"){
  const result=match.itemRules.sell(unit,slot,{nowMs:(match.frame-match.started)*50,shopId:target.id,inRange:true});
  if(!result.ok)return;
  buybackPawn(match,unit);
  synchronize(match,unit);
  for(const event of result.events)match.emit("sell",{source:unit.id,...event});
  return;
 }
 if(op.type==="unitGiveItem"){
  const destination=giveInventoryItem(match,unit,slot,target);
  if(destination>=0)match.emit("inventoryGive",{source:unit.id,target:target.id,slot,itemId:nativeId(entry),destination});
  return;
 }
 dropInventoryItem(match,unit,slot,target);
}
