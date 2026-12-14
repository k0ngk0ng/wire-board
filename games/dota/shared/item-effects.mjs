import {canCollectItem,collectItem,noteItemUse,combinedItem,mayLeave}from "./inventory-orders.mjs";
import {townPortalTarget}from "./town-portal.mjs";
import {canTradeAtShop}from "./items.mjs";
import {buybackPawn}from "./buyback.mjs";
import {itemFamily}from "./item-events.mjs";
import {summonItems}from "./summon-items.mjs";
import {distance,fixed}from "./navigation.mjs";
import {ticks,worldPoint,baseUnit}from "./combat-rules.mjs";
import {applyStun,isPaused,isHexed}from "./status.mjs";
import {broadcastHeroKits}from "./hero-kits/registry.mjs";
import {hasUnitAbility,isLocustUnit}from "./spell-protection.mjs";
import {transportPoint}from "./unit-position.mjs";
import {powerupDefinition}from "./powerups.mjs";
import {runeItems}from "./rune-items.mjs";
import {bearAllowsItem,bearPickupAllowed,isSpiritBear}from "./bear-inventory.mjs";

export function recordPlayerDamage(match,source,hero,amount,options){
 if(options.skipDamageClock)return;
 const clock=match.data.abilities[match.data.heroes.broodmother.abilities[1]];
 if(amount<=clock.minimumDamage*100||hasUnitAbility(match,hero,clock.damageException))return;
 const owner=source.ownerActor??source.actor;
 if(Number.isSafeInteger(owner)&&match.hero(owner)||match.blueprint(source).id===clock.neutralException)
  hero.lastPlayerDamageAtMs=(match.frame-match.started)*50;
}

export function itemDamageLocked(match,hero,active){
 return Boolean(active.playerDamageLockMs&&hero.lastPlayerDamageAtMs!==undefined&&(match.frame-match.started)*50<hero.lastPlayerDamageAtMs+active.playerDamageLockMs);
}

function blinkPoint(match,hero,active,point){
 const limit=active.maximumDistance*fixed;
 const dx=point.x*fixed-hero.x,dy=point.y*fixed-hero.y;
 const length=Math.ceil(Math.hypot(dx,dy));
 const x=length>limit?hero.x+Math.trunc(dx*limit/length):point.x*fixed;
 const y=length>limit?hero.y+Math.trunc(dy*limit/length):point.y*fixed;
 return transportPoint(match,hero,x,y,{maxDistanceFixed:limit});
}

export function itemTarget(match,hero,active,order){
 const groundItem=active.allowGroundItem&&order.type==="useTarget"&&match.drops.find(value=>value.id===order.target);
 const target=groundItem?hero:order.type==="useTarget"?match.units.get(order.target):null;
 let point=order.type==="usePoint"?{x:order.x,y:order.y}:null;
 const alive=target&&target.hp>0&&!isLocustUnit(match,target);
 const ally=alive&&target.team===hero.team&&target.kind!=="structure";
 const enemy=alive&&target.team!==hero.team&&target.kind!=="structure"&&match.visibleTo(hero.team,target);
 let valid=false,aim=groundItem||target;
 if(active.target==="self"){valid=order.type==="use";aim=null;}
 if(active.target==="anyUnit")valid=Boolean(alive&&!target.hidden&&(target.team===hero.team||match.visibleTo(hero.team,target)));
 if(active.target==="unit")valid=Boolean(enemy);
 if(active.target==="ally")valid=Boolean(ally||order.type==="use"&&active.type==="regenerate");
 if(active.target==="point")valid=Boolean(point)&&!itemDamageLocked(match,hero,active);
 if(active.target==="pointOrAlly")valid=Boolean(point||(ally&&target!==hero&&target.inventory?.some(e=>!e)));
 if(active.target==="treeOrAlly")valid=Boolean(point&&active.family||ally&&target!==hero&&target.inventory?.some(e=>!e));
 if(active.target==="alliedBuildingOrPoint"){
  aim=townPortalTarget(match,hero,active,order);
  valid=Boolean(aim);
  if(valid){
   if(!point)point={x:Math.round(aim.x/fixed),y:Math.round(aim.y/fixed)};
   return {valid:itemFamily(active).canUse(match,hero,aim,active,order),target:aim,point,aim,range:active.castRange};
  }
 }
 if(!aim&&point)aim=worldPoint(point.x,point.y);
 if(valid&&active.family){
  const family=itemFamily(active);
  valid=Boolean(family&&family.canUse?.(match,hero,target??hero,active,order)!==false);
  if(valid&&point)aim=family.aim?.(match,hero,active,order)??aim;
 }
 const range=active.contactRange&&target&&target!==hero?(hero.radius??0)+(target.radius??0):active.castRange??0;
 return {valid,target:target??hero,point,aim,range};
}

export function inventoryOrder(match,hero,order,immediate=false){
 const now=(match.frame-match.started)*50,slot=order.arg;
 if(isSpiritBear(hero)&&(!["use","usePoint","useTarget"].includes(order.type)||!bearAllowsItem(match,hero,hero.inventory?.[slot]?.id)))return false;
 if(order.type==="buy"||order.type==="sell"){
  if(order.type==="sell"&&!mayLeave(match,hero,hero.inventory[slot]))return false;
  const id=match.itemIds[slot];
  const range=order.type==="sell"?match.data.economyRules.pawnRange:match.data.economyRules.purchaseRange;
  const shop=match.shops.find(s=>(!order.target||s.orderId===order.target)&&canTradeAtShop(hero,s)&&(order.type==="sell"||s.stock.includes(id))&&(order.target&&order.type==="buy"||distance(s,hero)<=range));
  if(!shop)return false;
  const remote=order.type==="buy"&&distance(shop,hero)>range;
  const receiver=remote?{...hero,inventory:Array(6).fill(null)}:hero;
  const context={shopId:shop.id,nowMs:now,inRange:true};
  const result=order.type==="buy"?match.itemRules.buy(receiver,id,context):match.itemRules.sell(hero,slot,context);
  if(!result.ok){hero.itemError=result.reason;return false;}
  if(order.type==="sell")buybackPawn(match,hero);
  if(remote){
   hero.gold=receiver.gold;
   const playerId=hero.sourcePlayerId??hero.playerColor;
   const origin=match.data.economyRules.remotePurchase.initialDestinations.find(d=>d.sourcePlayerId===playerId).xy;
   for(const item of receiver.inventory)if(item)match.drops.push({id:match.nextId++,owner:hero.id,itemId:item.id,charges:item.charges,...worldPoint(...origin)});
  }
  match.syncInventory(hero);match.updateVitals(hero,order.type==="buy");
  for(const event of result.events){
   if(event.type==="item-combine")combinedItem(match,hero,event);
   else match.emit(order.type,{source:hero.id,...event});
  }
  return true;
 }
 if(hero.skillState?.itemMuteUntil>match.frame)return false;
 const entry=hero.inventory[slot];if(!entry)return false;
 const item=match.data.itemCatalog[entry.id],active=item.active;
 if(!active||active.automatic||active.unavailable||isPaused(match,hero)||isHexed(match,hero)||hero.stunUntil>match.frame||match.isSleeping(hero)||match.tauntTarget(hero,order))return false;
 const targeting=itemTarget(match,hero,active,order);
 if(!targeting.valid)return false;
 if(hero.mana<(active.manaCostHundredths??0)||(hero.itemCooldowns[item.cooldownGroup]??0)>now)return false;
 const {target,point,aim,range}=targeting;
 const landing=active.type==="blink"?blinkPoint(match,hero,active,point):null;
 if(active.type==="blink"&&!landing)return false;
 if(aim&&range>0&&active.type!=="blink"&&distance(hero,aim)>range){
  if(immediate)return false;
  match.clearOrder(hero);hero.order={type:"useItem",itemId:entry.id,input:{...order}};
  match.chase(hero,aim,range);return true;
 }
 const ability=active.abilityId??item.abilities?.[0]??"";
 const result=match.itemRules.use(hero,slot,{nowMs:now,targetId:order.type==="useTarget"?target.id:null,point,validTarget:true,beforeUse:()=>match.beginSpellCast(hero,{ability,slot,itemId:entry.id,target:target.id,kind:"item"})});
 if(!result.ok){hero.itemError=result.reason;return false;}
 noteItemUse(match,hero,entry);
 if(!active.preserveMotion)match.clearMotion(hero);
 match.syncInventory(hero);
 for(const event of result.events){
  hero.mana-=event.effect?.manaCostHundredths??0;
  if(event.type==="item-use")broadcastHeroKits(match,"onSpellEffect",hero,{ability,slot,itemId:event.itemId,target:target.id,kind:"item"});
  if(active.family)itemFamily(active).use(match,hero,target,event);
  else applyItemEffect(match,hero,target,event.effect,landing??event.point,event.itemId);
  const {effect,...record}=event;
  match.emit("item",{source:hero.id,target:target.id,paths:active.managesVisuals?[]:active.effects??[],...record,effect:active.family?{type:effect.type,abilityId:ability}:effect});
 }
 match.endSpellCast(hero,"completed");
 return true;
}

export function stepInventoryOrder(match,hero){
 const order=hero.order;
 if(order.type==="pickup"){
  const drop=match.drops.find(d=>d.id===order.target);
  if(!drop||isSpiritBear(hero)&&!bearPickupAllowed(match,hero,order.target)||summonItems.isCourier(hero)&&!summonItems.pickupAllowed(match,hero,order.target)){match.clearOrder(hero);return;}
  const powerup=powerupDefinition(match,drop.itemId);
  if(powerup?!runeItems.canPickup(match,hero,drop):!canCollectItem(match,hero,drop)){match.clearOrder(hero);return;}
  const reach=match.data.inventoryOrders.pickupRange;
  if((drop.x-hero.x)**2+(drop.y-hero.y)**2>(reach*fixed)**2){match.chase(hero,drop,reach-1);return;}
  if(powerup){match.clearOrder(hero);runeItems.consume(match,hero,drop,context=>{match.emit("pickup",{source:hero.id,itemId:context.itemId});broadcastHeroKits(match,"onItemPickup",hero,context);});return;}
  if(!collectItem(match,hero,drop))match.clearOrder(hero);
  return;
 }
 const input=order.input,entry=hero.inventory[input.arg],active=entry&&match.data.itemCatalog[entry.id].active;
 if(entry?.id!==order.itemId||!active||hero.skillState?.itemMuteUntil>match.frame){match.clearOrder(hero);return;}
 const targeting=itemTarget(match,hero,active,input);
 if(!targeting.valid){match.clearOrder(hero);return;}
 if(targeting.aim&&!match.chase(hero,targeting.aim,targeting.range))return;
 if(!inventoryOrder(match,hero,input,true))match.clearOrder(hero);
}

function applyItemEffect(match,hero,target,e,point,itemId){
 switch(e.type){
 case "restore":case "chargedRestore":
  target.hp=Math.min(target.maxHp,target.hp+(e.hpHundredths??0));target.mana=Math.min(target.maxMana,target.mana+(e.manaHundredths??0));break;
 case "regenerate":case "regeneratePercent":case "tango":{
  if(e.type==="tango"&&target!==hero){
   const slot=target.inventory.indexOf(null);
   if(slot>=0){target.inventory[slot]=match.itemRules.newEntry("I0Q6",(match.frame-match.started)*50);target.inventory[slot].charges=1;match.syncInventory(target);}
   break;
  }
  const duration=e.durationMs??e.tickMs*e.ticks;
  const total=e.hpHundredths??Math.round(100*e.hpNumerator/(e.hpDenominator??1)*(e.ticks??1));
  const hpPerSecond=Math.round(total*1000/duration),manaPerSecond=Math.round((e.manaHundredths??0)*1000/duration);
  const nativeBuff=e.type==="regenerate"?match.data.unitBuffs?.regeneration[hpPerSecond+"/"+manaPerSecond]:null;
  target.itemRegeneration={source:hero.id,begin:match.frame,until:match.frame+ticks(duration),next:match.frame+20,
   hpPerSecond,manaPerSecond,breakOnDamage:e.type==="regenerate",...(nativeBuff?{nativeBuff}:{})};
  break;
 }
 case "restoreArea":
  for(const ally of match.units.values())if(ally.team===hero.team&&ally.hp>0&&distance(hero,ally)<=e.radius)ally.mana=Math.min(ally.maxMana,ally.mana+(e.manaHundredths??0));break;
 case "damage":match.damage(hero,target,e.damageHundredths,e.damageType);break;
 case "stun":applyStun(match,target,e.durationMs);break;
 case "hex":
  match.clearOrder(target);target.stunUntil=Math.max(target.stunUntil,match.frame+ticks(e.durationMs));
  target.hexUntil=target.stunUntil;break;
 case "blink":match.forcePosition(hero,point.x,point.y);break;
 case "smoke":
  for(const ally of match.players)if(ally&&ally.hp>0&&ally.team===hero.team&&distance(hero,ally)<=e.radius)ally.smokeUntil=match.frame+ticks(e.durationMs);break;
 case "ward":case "courier":{
  if(e.type==="ward"&&target!==hero&&!point){
   const slot=target.inventory.indexOf(null);
   if(slot>=0){target.inventory[slot]=match.itemRules.newEntry(itemId,(match.frame-match.started)*50);target.inventory[slot].charges=1;match.syncInventory(target);}
   break;
  }
  const id=e.unitId??e.nativeUnitId,def=match.data.summonedUnits[id];if(!def)break;
  const origin=point?[point.x,point.y]:[Math.round(hero.x/fixed),Math.round(hero.y/fixed)];
  const unit=baseUnit(match.nextId++,"summoned",hero.team,id,origin,def.hp,def);
  unit.owner=hero.id;unit.radius=def.collision;unit.expires=e.durationMs?match.frame+ticks(e.durationMs):0;
  match.units.set(unit.id,unit);break;
 }
 case "reveal":
  match.reveals.push({...worldPoint(point?.x??hero.x/fixed,point?.y??hero.y/fixed),team:hero.team,radius:e.radius,until:match.frame+ticks(e.durationMs)});break;
 }
}

export function updateItemEffects(match,hero){
 const effect=hero.itemRegeneration;
 if(!effect)return;
 if(hero.hp>0&&effect.until>=match.frame&&effect.next<=match.frame){
  hero.hp=Math.min(hero.maxHp,hero.hp+effect.hpPerSecond);hero.mana=Math.min(hero.maxMana,hero.mana+effect.manaPerSecond);effect.next+=20;
 }
 if(hero.hp<=0||effect.until<=match.frame)delete hero.itemRegeneration;
}
