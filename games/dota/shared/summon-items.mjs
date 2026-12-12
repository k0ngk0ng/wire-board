import {fixed}from "./navigation.mjs";
import {ticks,worldPoint}from "./simulation-units.mjs";
import {isLocustUnit,isMagicImmune,isOrganicUnit,hasUnitAbility,captureSpellBlock}from "./spell-protection.mjs";
import {isPaused,isHexed}from "./status.mjs";
import {isSilenced}from "./silence.mjs";
import {clearQueuedOrders}from "./order-queue.mjs";
import {setAbilityCooldown}from "./cooldowns.mjs";

const kinds=new Set(["midas","dominate","necronomicon","courier"]);
const active=(match,id)=>match.data.itemCatalog[id]?.active;
const alive=unit=>Boolean(unit&&unit.hp>0&&!unit.removed);
const squared=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const within=(a,b,radius)=>squared(a,b)<=(radius*fixed)**2;
const owner=(match,unit)=>unit?.kind==="hero"?unit:match.hero(unit?.ownerActor);
const isCourier=unit=>Boolean(unit?.kind==="summoned"&&unit.skillState?.itemCourier);
const bookUnit=unit=>unit?.skillState?.necronomicon;

function state(hero){
 hero.skillState??={};
 return hero.skillState.summonItems??={sequence:0,flights:[],effects:[],books:[],couriers:[],burns:[]};
}

function canUse(match,source,target,definition,order){
 if(!kinds.has(definition?.type))return true;
 if(!alive(source)||!owner(match,source)||isCourier(source))return false;
 if(definition.target==="self")return order.type==="use"&&source===target;
 if(order.type!=="useTarget"||!alive(target)||target.team===source.team||target.invulnerable||["hero","structure","roshan"].includes(target.kind))return false;
 if(target.ancient||target.illusion||target.isIllusion||target.skillState?.meepoClone||isLocustUnit(match,target)||!isOrganicUnit(match,target)||isMagicImmune(match,target)||!match.visibleTo(source.team,target))return false;
 const original=match.blueprint(target);
 return !definition.excludedTypes.includes(original.id)&&!original.unitTypes?.includes("ancient")&&!original.unitTypes?.includes("hero");
}

function detachCamp(match,unit){
 if(unit.kind!=="neutral")return;
 const record=match.neutrals.state.units.find(value=>value.token===unit.token&&value.id===unit.id);
 if(record){record.alive=false;record.hp=0;}
}

function marker(unit,code){
 unit.skillState??={};
 unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(code))unit.skillState.buffs.push(code);
}

function removeMarker(unit,code){
 if(unit?.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==code);
}

function effect(match,hero,source,target,itemId,field="art",ground=false){
 const current=state(hero),art=field.split(".").reduce((value,key)=>value[key],active(match,itemId));
 current.effects.push({serial:++current.sequence,itemId,field,source:source.id,target:ground?0:target.id,x:target.x,y:target.y,begin:match.frame,until:match.frame+ticks(art.modelDurationMs)});
}

function goldText(match,recipient,source,target,kind,definition,amount){
 recipient.gold+=amount;
 match.emit(kind,{source:source.id,target:target.id,textTarget:target.id,amount,text:"+"+String(amount),audienceActor:recipient.actor,recipient:recipient.id,floatingText:definition.floatingText});
}

function startMidas(match,hero,source,target,event){
 const definition=event.effect,current=state(hero),distance=Math.max(1,Math.round(Math.sqrt(squared(source,target))));
 const original=match.blueprint(target);
 const experience=target.level?definition.experienceByLevel[Math.min(target.level,definition.experienceByLevel.length)-1]:original.experience;
 current.flights.push({serial:++current.sequence,itemId:event.itemId,source:source.id,target:target.id,x:source.x,y:source.y,distance,experience:experience??0,begin:match.frame,complete:false});
}

function awardMidas(match,hero,entry,target,scripted){
 if(entry.complete)return;
 entry.complete=true;
 const definition=active(match,entry.itemId),source=match.units.get(entry.source);
 if(!source)return;
 const experience=Math.floor(entry.experience*definition.experienceBasisPoints/10000);
 if(source.kind==="hero")match.giveExperience(source,experience);
 goldText(match,hero,source,target,"midasGold",definition,definition.gold);
 effect(match,hero,source,target,entry.itemId,"art",true);
 if(scripted){
  detachCamp(match,target);
  match.killNoReward(null,target,"hand-of-midas");
 }
}

function stepMidas(match,hero,entry){
 if(entry.complete||match.frame<=entry.begin)return;
 const target=match.units.get(entry.target),definition=active(match,entry.itemId);
 if(!alive(target)||target.invulnerable){entry.complete=true;return;}
 const dx=target.x-entry.x,dy=target.y-entry.y,length=Math.round(Math.sqrt(dx*dx+dy*dy));
 const step=Math.max(1,Math.round(definition.projectile.speed*fixed/20));
 if(length<=step){
  marker(target,definition.marker);
  awardMidas(match,hero,entry,target,true);
  return;
 }
 entry.x+=Math.round(dx*step/length);
 entry.y+=Math.round(dy*step/length);
 entry.facing=Math.round(Math.atan2(dy,dx)*1000);
}

function dominate(match,hero,source,target,event){
 const definition=event.effect;
 for(const unit of match.units.values()){
  if(unit.ownerActor!==hero.actor||!alive(unit)||unit.skillState?.nativeIntegers?.[definition.markerKey]!==1)continue;
  match.killNoReward(null,unit,"dominate-replaced");
  break;
 }
 const original=structuredClone(match.blueprint(target));
 detachCamp(match,target);
 match.clearOrder(target);
 clearQueuedOrders(target);
 if(!hasUnitAbility(match,target,definition.nativeAbilities.at(-1))){
  original.hp+=definition.bonusLife;
  target.maxHp+=definition.bonusLife*100;
  target.hp=Math.min(target.maxHp,target.hp+definition.bonusLife*100);
 }
 original.nativeAbilityIds=[...new Set([...(original.nativeAbilityIds??[]),...definition.nativeAbilities])];
 Object.assign(target,{kind:"summoned",team:hero.team,ownerHeroId:hero.id,owner:hero.id,ownerActor:hero.actor,playerColor:hero.playerColor,ability:definition.abilityId,definition:original,controllable:true,bornAt:match.frame,order:{type:"hold"},idleAggro:true,mana:target.maxMana});
 marker(target,definition.lifeBuff);
 target.skillState.nativeIntegers??={};
 target.skillState.nativeIntegers[definition.markerKey]=1;
 target.skillState.nativePermanentAbilities??={};
 target.skillState.nativePermanentAbilities[definition.nativeAbilities.at(-1)]=true;
 match.unitBodies.invalidate();
 match.vision.update(match,true);
 effect(match,hero,source,target,event.itemId);
 match.emit("dominate",{source:source.id,target:target.id,itemId:event.itemId,ownerActor:hero.actor});
}

function clearAura(match,archer,entry){
 const target=match.units.get(entry.target);
 if(!target?.skillState)return;
 target.skillState.speedBonuses=(target.skillState.speedBonuses??[]).filter(value=>value.source!==archer.id||value.buff!==entry.buff);
 if(!target.skillState.speedBonuses.some(value=>value.buff===entry.buff))removeMarker(target,entry.buff);
}

function syncAura(match,archer){
 const record=bookUnit(archer),definition=active(match,record.itemId),aura=definition.aura;
 const allowed=target=>alive(archer)&&alive(target)&&target.team===archer.team&&target.kind!=="structure"&&within(archer,target,aura.radius)&&!isLocustUnit(match,target);
 record.aura=record.aura.filter(entry=>{
  const target=match.units.get(entry.target);
  if(allowed(target)&&hasUnitAbility(match,target,aura.buff))return true;
  clearAura(match,archer,entry);
  return false;
 });
 if(!alive(archer))return;
 for(const target of match.units.values()){
  if(!allowed(target)||record.aura.some(value=>value.target===target.id))continue;
  marker(target,aura.buff);
  target.skillState.speedBonuses??=[];
  target.skillState.speedBonuses.push({source:archer.id,ability:aura.ability,stackGroup:aura.buff,buff:aura.buff,moveBasisPoints:aura.moveBasisPoints,attackBasisPoints:aura.attackBasisPoints,until:Number.MAX_SAFE_INTEGER});
  record.aura.push({target:target.id,buff:aura.buff,begin:match.frame});
 }
}

function summonBook(match,hero,source,event){
 const definition=event.effect,current=state(hero),sourceType=[...match.blueprint(source).id].reduce((value,letter)=>value*256+letter.charCodeAt(0),0);
 for(const id of current.books){
  const unit=match.units.get(id);
  if(alive(unit)&&unit.ownerActor===hero.actor&&unit.skillState.nativeIntegers?.[definition.sourceTypeKey]===sourceType)match.killNoReward(null,unit,"necronomicon-replaced");
 }
 const angle=source.facing/1000;
 const xy=[source.x/fixed+Math.cos(angle)*definition.spawnOffsetDistance,source.y/fixed+Math.sin(angle)*definition.spawnOffsetDistance];
 for(const role of ["archer","warrior"]){
  const unit=match.spawnSummoned(hero,match.data.summonedUnits[definition[role]],xy,{ability:definition.abilityId,controllable:true,durationMs:definition.lifeMs,timedLifeBuff:definition.lifeBuff});
  unit.facing=source.facing;
  unit.order=null;
  unit.skillState.nativeIntegers??={};
  unit.skillState.nativeIntegers[definition.sourceTypeKey]=sourceType;
  unit.skillState.necronomicon={role,itemId:event.itemId,aura:[],cast:null};
  unit.cooldowns=[0];
  current.books.push(unit.id);
  effect(match,hero,source,unit,event.itemId);
  match.emit("necronomiconSummon",{source:source.id,target:unit.id,itemId:event.itemId,role,rank:definition.rank,unitType:unit.key});
 }
}

function feedback(match,source,target,hit){
 const record=bookUnit(source);
 if(record?.role!=="warrior"||!alive(target)||source.team===target.team||hit.miss||hit.secondary||hit.necronomiconFeedback||target.kind==="structure"||target.mana<=0||isMagicImmune(match,target))return;
 const definition=active(match,record.itemId).feedback;
 if(!hasUnitAbility(match,source,definition.ability))return;
 const mana=Math.min(definition.amount*100,target.mana),extra=Math.floor(mana*definition.factorBasisPoints/10000);
 target.mana-=mana;
 hit.necronomiconFeedback=mana;
 hit.amount+=extra;
 effect(match,owner(match,source),source,target,record.itemId,"feedback.art");
 match.emit("necronomiconFeedback",{source:source.id,target:target.id,itemId:record.itemId,mana,bonusHundredths:extra});
}

function lastWill(match,killer,unit,record){
 if(!alive(killer)||killer.team===unit.team||killer.kind==="structure")return;
 const definition=active(match,record.itemId);
 const victim=killer.kind!=="hero"&&hasUnitAbility(match,killer,definition.proxyMarker)?owner(match,killer):killer;
 if(!alive(victim))return;
 const amount=match.damage(unit,victim,definition.lastWill*100,"magic",{attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_FIRE",attack:true,ranged:true});
 match.emit("necronomiconLastWill",{source:unit.id,target:victim.id,itemId:record.itemId,amount});
}

function burnTarget(match,unit,target){
 return alive(target)&&target.team!==unit.team&&!target.invulnerable&&target.kind!=="structure"&&!isLocustUnit(match,target)&&!isMagicImmune(match,target)&&target.maxMana>0&&match.visibleTo(unit.team,target);
}

function stepBurnOrder(match,hero,unit){
 const record=bookUnit(unit),order=record.cast;
 if(!order)return;
 const target=match.units.get(order.target),definition=active(match,record.itemId),burn=definition.burn;
 const rank=match.data.abilities[burn.ability].levels[0];
 if(unit.order?.summonItem!==order.serial||!burnTarget(match,unit,target)||!ready(match,unit)){
  record.cast=null;
  if(unit.order?.summonItem===order.serial)match.clearOrder(unit,"invalidated");
  return;
 }
 if(!order.at){
  if(!within(unit,target,rank.castRange)){
   if(unit.cursor>=unit.route.length||unit.nextPath<=match.frame){match.go(unit,Math.round(target.x/fixed),Math.round(target.y/fixed));unit.nextPath=match.frame+ticks(250);}
   return;
  }
  unit.route=[];
  unit.cursor=0;
  unit.facing=Math.round(Math.atan2(target.y-unit.y,target.x-unit.x)*1000);
  unit.action="spell";
  unit.actionAt=match.frame;
  order.at=match.frame+ticks(burn.castPointMs);
  match.beginSpellCast(unit,{ability:burn.ability,slot:0,target:target.id,kind:"summoned"});
  return;
 }
 if(match.frame<order.at)return;
 record.cast=null;
 match.clearMotion(unit);
 unit.idleAggro=order.idleAggro;
 setAbilityCooldown(unit,0,match.frame,match.frame+ticks(rank.cooldownMs));
 match.notifySpellEffect(unit,{ability:burn.ability,slot:0,target:target.id,kind:"summoned",nativeRank:1});
 if(!captureSpellBlock(match,unit,target,0))state(hero).burns.push({serial:order.serial,itemId:record.itemId,source:unit.id,target:target.id,begin:match.frame,at:match.frame+ticks(burn.delayMs),until:match.frame+ticks(burn.lineMs),done:false});
 match.endSpellCast(unit,"completed");
}

function resolveBurn(match,hero,entry){
 if(entry.done||entry.at>match.frame)return;
 entry.done=true;
 const source=match.units.get(entry.source),target=match.units.get(entry.target),definition=active(match,entry.itemId).burn;
 if(!source||!alive(target)||target.invulnerable||isMagicImmune(match,target))return;
 const mana=Math.min(definition.amount*100,target.mana);
 target.mana-=mana;
 const amount=match.damage(source,target,mana,"magic",{attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_MAGIC",attack:false,ranged:true});
 effect(match,hero,source,target,entry.itemId,"burn.art");
 match.emit("necronomiconManaBurn",{source:entry.source,target:entry.target,itemId:entry.itemId,mana,amount});
}

function courierDefinition(match,unit){
 return active(match,unit.skillState.itemCourier.itemId);
}

function faction(team){return team===0?"sentinel":"scourge";}

function chooseCourier(match,team,definition){
 const choices=definition.unitPools[faction(team)];
 return choices[match.random(0,choices.length-1)];
}

function bodyFor(match,key){
 const original=match.data.summonedUnits[key];
 return {...original,attackMin:0,attackMax:0,range:0,bountyMin:0,bountyMax:0,experience:0};
}

function protect(match,unit){
 const definition=courierDefinition(match,unit),base=worldPoint(...definition.fountains[unit.team]);
 unit.invulnerable=squared(unit,base)<(definition.invulnerableRadius*fixed)**2;
 if(unit.invulnerable)marker(unit,"Avul");else removeMarker(unit,"Avul");
}

function summonCourier(match,hero,source,event){
 const definition=event.effect,key=chooseCourier(match,hero.team,definition),angle=source.facing/1000;
 const xy=[source.x/fixed+Math.cos(angle)*definition.spawnOffsetDistance,source.y/fixed+Math.sin(angle)*definition.spawnOffsetDistance];
 const unit=match.spawnSummoned(hero,bodyFor(match,key),xy,{ability:definition.abilityId,controllable:true});
 Object.assign(unit,{facing:source.facing,inventory:Array(6).fill(null),itemCooldowns:{},bag:[],gold:0,idleAggro:false,magicImmune:true,cooldowns:Array(5).fill(0)});
 unit.skillState??={};
 unit.skillState.itemCourier={itemId:event.itemId,nextCheck:match.frame+ticks(definition.checkMs),change:null,reviveAt:0,returned:false,burstUntil:0,delivery:null,teamPaid:false};
 state(hero).couriers.push(unit.id);
 match.retainScriptUnit(unit.id,"courier:"+hero.id+":"+unit.id);
 protect(match,unit);
 match.emit("courierHired",{source:source.id,target:unit.id,itemId:event.itemId,unitType:key,flying:definition.flying});
}

function pickupAllowed(match,unit,targetId){
 if(!isCourier(unit)||!unit.controllable||!alive(unit)||!unit.inventory.includes(null)||!Number.isSafeInteger(targetId)||targetId<=0)return false;
 const drop=match.drops.find(value=>value.id===targetId);
 if(!drop||!match.data.itemCatalog[drop.itemId]||match.data.powerups?.items?.[drop.itemId])return false;
 const definition=courierDefinition(match,unit);
 return !definition.excludedItems.includes(drop.itemId)&&!(drop.itemId===definition.upgradeItem&&(definition.flying||unit.skillState.itemCourier.change));
}

function syncInventory(match,unit){
 if(!isCourier(unit))return false;
 const current=unit.skillState.itemCourier,definition=courierDefinition(match,unit);
 unit.bag=unit.inventory.filter(Boolean).map(entry=>match.itemIds.indexOf(entry.id));
 if(!definition.flying&&!current.change&&alive(unit)&&unit.inventory.some(value=>value?.id===definition.upgradeItem)){
  current.change={upgrade:true,stage:0,at:match.frame+ticks(definition.upgradeStageMs)};
 }
 return true;
}

function changeModel(match,unit,definition){
 const first=match.random(1,10),second=match.random(1,10);
 if(definition.flying||!Object.values(definition.unitPools).some(values=>values.includes(unit.key)))return definition.transforms[unit.key];
 if(second<3)return definition.randomTransforms[1];
 if(first===1)return definition.randomTransforms[0];
 return definition.transforms[unit.key];
}

function advanceTransformation(match,unit){
 const record=unit.skillState.itemCourier,change=record.change;
 if(!change||match.frame<change.at)return;
 const definition=courierDefinition(match,unit);
 if(change.stage===0){
  if(change.upgrade){
   const index=unit.inventory.findIndex(value=>value?.id===definition.upgradeItem);
   if(index<0){record.change=null;return;}
   unit.inventory[index]=null;
   change.type=chooseCourier(match,unit.team,active(match,"I01D"));
   syncInventory(match,unit);
  }else change.type=changeModel(match,unit,definition);
 }else if(change.stage===1){
  const body=bodyFor(match,change.type),old=unit.maxHp;
  unit.key=change.type;
  unit.definition=structuredClone(body);
  unit.maxHp=body.hp*100;
  unit.hp=Math.min(unit.maxHp,Math.max(1,Math.round(unit.hp*unit.maxHp/old)));
  unit.radius=body.collision;
  if(change.upgrade){
   record.itemId="I01D";
   unit.ability=active(match,record.itemId).abilityId;
  }
  match.unitBodies.invalidate();
  match.vision.update(match,true);
 }else{
  if(change.upgrade)unit.skillState.nativeFlyHeightFixed=definition.flyHeight*fixed;
  record.change=null;
  syncInventory(match,unit);
  match.emit("courierTransform",{source:unit.id,target:unit.id,unitType:unit.key,upgrade:change.upgrade});
  return;
 }
 change.stage++;
 change.at+=ticks(definition.upgradeStageMs);
}

function dropCargo(match,hero,unit){
 const definition=courierDefinition(match,unit),[left,bottom,right,top]=definition.dropAreas[hero.team];
 const atBase=unit.x>=left*fixed&&unit.x<=right*fixed&&unit.y>=bottom*fixed&&unit.y<=top*fixed;
 const destination=match.data.economyRules.remotePurchase.initialDestinations.find(entry=>entry.sourcePlayerId===(hero.sourcePlayerId??hero.playerColor));
 const point=atBase&&destination?worldPoint(...destination.xy):{x:unit.x,y:unit.y};
 for(const [slot,entry]of unit.inventory.entries()){
  if(!entry||definition.excludedItems.includes(entry.id)||match.data.itemCatalog[entry.id]?.droppable===false)continue;
  match.drops.push({id:match.nextId++,owner:hero.id,itemId:entry.id,charges:entry.charges,x:point.x,y:point.y});
  unit.inventory[slot]=null;
 }
 syncInventory(match,unit);
}

function deliveryTarget(match,unit,target){
 return alive(target)&&target.team===unit.team&&target.kind==="hero"&&match.units.get(target.id)===target&&target.inventory?.includes(null);
}

function deliver(match,unit){
 const current=unit.skillState.itemCourier,order=current.delivery;
 if(!order)return;
 const target=match.units.get(order.target),entry=unit.inventory[order.slot];
 if(unit.order?.summonItem!==order.serial||entry?.id!==order.itemId||!deliveryTarget(match,unit,target)){
  if(unit.order?.summonItem===order.serial)match.clearOrder(unit,"invalidated");
  current.delivery=null;
  return;
 }
 if(!within(unit,target,150)){
  if(unit.cursor>=unit.route.length||unit.nextPath<=match.frame){match.go(unit,Math.round(target.x/fixed),Math.round(target.y/fixed));unit.nextPath=match.frame+ticks(250);}
  return;
 }
 const slot=target.inventory.indexOf(null);
 target.inventory[slot]=entry;
 unit.inventory[order.slot]=null;
 current.delivery=null;
 match.clearOrder(unit);
 match.itemRules.combine(target,(match.frame-match.started)*50);
 match.syncInventory(target);
 match.updateVitals(target);
 syncInventory(match,unit);
 match.emit("courierDelivered",{source:unit.id,target:target.id,itemId:entry.id,slot});
}

function courierOrder(match,hero,unit,descriptor,target){
 const record=unit.skillState.itemCourier,definition=courierDefinition(match,unit);
 if(descriptor.itemId){
  if(!deliveryTarget(match,unit,target))return false;
  const serial=++state(hero).sequence;
  match.clearOrder(unit);
  unit.order={type:"hold",summonItem:serial};
  record.delivery={slot:descriptor.itemSlot,target:target.id,itemId:descriptor.itemId,serial};
  deliver(match,unit);
  return true;
 }
 const command=descriptor.command,ability=match.data.abilities[descriptor.abilityId];
 if(command===2&&record.change)return false;
 if(command===0||command===3){
  const [x,y]=(command===0?definition.home:definition.secretShops)[unit.team];
  match.clearOrder(unit);
  unit.order={type:"move",x,y};
  match.go(unit,x,y);
 }else if(command===1)dropCargo(match,hero,unit);
 else if(command===2)record.change={upgrade:false,stage:0,at:match.frame+ticks(definition.upgradeStageMs)};
 else if(command===4&&definition.flying){
  record.burstUntil=match.frame+ticks(definition.burstMs);
  marker(unit,definition.burstBuff);
 }else return false;
 setAbilityCooldown(unit,command,match.frame,match.frame+ticks(ability.levels[0].cooldownMs));
 match.emit("courierOrder",{source:unit.id,ability:descriptor.abilityId,command});
 return true;
}

function courierDeath(match,unit){
 const definition=courierDefinition(match,unit),record=unit.skillState.itemCourier;
 record.burstUntil=0;
 record.delivery=null;
 record.change=null;
 record.reviveAt=match.frame+ticks(definition.reviveMs);
 record.returned=false;
 unit.invulnerable=false;
 removeMarker(unit,definition.burstBuff);
 removeMarker(unit,"Avul");
 const paid=[...match.units.values()].some(value=>value!==unit&&value.team===unit.team&&value.skillState?.itemCourier?.teamPaid&&value.skillState.itemCourier.reviveAt>match.frame);
 record.teamPaid=!paid;
 if(!paid)for(const player of match.players)if(player&&player.team!==unit.team)goldText(match,player,unit,player,"courierGold",definition,definition.teamGold);
 match.emit("courierDeath",{source:unit.id,itemId:record.itemId,reviveAt:record.reviveAt,teamGold:paid?0:definition.teamGold});
}

function updateCourier(match,unit){
 const record=unit.skillState.itemCourier,definition=courierDefinition(match,unit);
 if(!alive(unit)){
  if(!record.reviveAt)return;
  if(!record.returned&&match.frame>=record.reviveAt-ticks(definition.returnBeforeReviveMs)){
   const [x,y]=definition.home[unit.team];
   match.forcePosition(unit,x*fixed,y*fixed);
   record.returned=true;
  }
  if(match.frame<record.reviveAt)return;
  record.reviveAt=0;
  record.teamPaid=false;
  Object.assign(unit,{hp:unit.maxHp,mana:unit.maxMana,deathNotified:false,idleAggro:false,order:{type:"hold"},stunUntil:0});
  record.nextCheck=match.frame;
  syncInventory(match,unit);
  match.unitBodies.invalidate();
  match.emit("courierRevived",{source:unit.id,itemId:record.itemId});
 }
 if(record.nextCheck<=match.frame){
  record.nextCheck=match.frame+ticks(definition.checkMs);
  protect(match,unit);
 }
 if(record.burstUntil&&record.burstUntil<=match.frame){record.burstUntil=0;removeMarker(unit,definition.burstBuff);}
 if(record.change)advanceTransformation(match,unit);
 if(record.delivery)deliver(match,unit);
}

function ready(match,unit){
 return alive(unit)&&unit.controllable&&!isPaused(match,unit)&&!isHexed(match,unit)&&!isSilenced(match,unit)&&unit.stunUntil<=match.frame&&!match.isSleeping(unit);
}

function ownedAbilities(match,hero,unit){
 if(!hero||match.hero(hero.actor)!==hero||!alive(unit)||match.units.get(unit.id)!==unit||unit.ownerActor!==hero.actor||unit.ownerHeroId!==hero.id||!unit.controllable||unit.team!==hero.team)return [];
 const record=bookUnit(unit);
 if(record?.role==="archer"){
  const abilityId=active(match,record.itemId).burn.ability;
  return [{command:0,abilityId,target:"unit",rank:1,until:unit.cooldowns[0]}];
 }
 if(!isCourier(unit))return [];
 const commands=courierDefinition(match,unit).commands.map((abilityId,command)=>({command,abilityId,target:"none",rank:1,until:unit.cooldowns[command]}));
 for(const [itemSlot,entry]of unit.inventory.entries()){
  if(!entry||entry.id===courierDefinition(match,unit).upgradeItem||match.data.itemCatalog[entry.id]?.droppable===false)continue;
  commands.push({command:8+itemSlot,itemId:entry.id,itemSlot,target:"unit",until:0});
 }
 return commands;
}

function canOwnedTarget(match,hero,unit,descriptor,target){
 if(!isCourier(unit)&&!bookUnit(unit))return;
 if(!descriptor||!target||match.units.get(target.id)!==target||!ready(match,unit))return false;
 const canonical=ownedAbilities(match,hero,unit).find(value=>value.command===descriptor.command);
 if(!canonical||canonical.until>match.frame||canonical.target!=="unit"||canonical.itemId!==descriptor.itemId||canonical.abilityId!==descriptor.abilityId)return false;
 return isCourier(unit)?deliveryTarget(match,unit,target):burnTarget(match,unit,target);
}

function ownedOrderBusy(match,hero,unit){
 if(!unit||unit.ownerHeroId!==hero?.id)return false;
 const pending=bookUnit(unit)?.cast??unit.skillState?.itemCourier?.delivery;
 return Boolean(pending&&pending.serial===unit.order?.summonItem);
}

function onOwnedAbilityOrder(match,hero,unit,command,op){
 if(!isCourier(unit)&&!bookUnit(unit))return false;
 const descriptor=ownedAbilities(match,hero,unit).find(value=>value.command===command);
 if(!descriptor||descriptor.until>match.frame||!ready(match,unit)||match.tauntTarget(unit,op))return false;
 const target=match.units.get(op?.target);
 if(descriptor.target==="unit"&&(!canOwnedTarget(match,hero,unit,descriptor,target)||op.type!=="unitAbilityTarget"))return false;
 if(descriptor.target==="none"&&op?.type!=="unitAbilityOrder")return false;
 if(isCourier(unit))return courierOrder(match,hero,unit,descriptor,target);
 const serial=++state(hero).sequence;
 match.clearOrder(unit);
 unit.order={type:"hold",summonItem:serial};
 bookUnit(unit).cast={serial,target:target.id,at:0,idleAggro:unit.idleAggro};
 unit.idleAggro=false;
 stepBurnOrder(match,hero,unit);
 return true;
}

function modifyStats(match,unit,stats){
 if(!isCourier(unit))return stats;
 const record=unit.skillState.itemCourier;
 return {...stats,min:0,max:0,range:0,projectile:0,hp:unit.maxHp,mana:unit.maxMana,speed:record.burstUntil>match.frame?courierDefinition(match,unit).burstSpeed:stats.speed};
}

function modifyDamage(match,source,target,amount){
 if(!isCourier(target)||!source)return amount;
 const definition=courierDefinition(match,target),weapon=match.blueprint(source);
 if(!definition.flying||weapon.weaponType!=="normal")return amount;
 return amount+Math.floor(amount*definition.extraMeleeBasisPoints/10000);
}

function use(match,source,target,event){
 const definition=event.effect;
 if(!kinds.has(definition?.type))return false;
 const hero=owner(match,source);
 if(!hero)return false;
 if(definition.type==="midas")startMidas(match,hero,source,target,event);
 else if(definition.type==="dominate")dominate(match,hero,source,target,event);
 else if(definition.type==="necronomicon")summonBook(match,hero,source,event);
 else if(definition.type==="courier")summonCourier(match,hero,source,event);
 return true;
}

function onDeath(match,killer,unit){
 if(isCourier(unit))courierDeath(match,unit);
 const record=bookUnit(unit);
 if(record?.role==="warrior")lastWill(match,killer,unit,record);
 if(record?.role==="archer"){record.cast=null;syncAura(match,unit);}
 for(const hero of match.players){
  const current=hero?.skillState?.summonItems;
  if(!current?.flights.length)continue;
  for(const entry of current.flights)if(!entry.complete&&entry.target===unit.id){
   if(entry.source===killer?.id)awardMidas(match,hero,entry,unit,false);
   else entry.complete=true;
  }
 }
}

function onTick(match,hero){
 const current=hero?.skillState?.summonItems;
 if(!current)return;
 for(const entry of current.flights)stepMidas(match,hero,entry);
 for(const id of current.couriers){
  const unit=match.units.get(id);
  if(isCourier(unit))updateCourier(match,unit);
 }
 for(const id of current.books){
  const unit=match.units.get(id);
  if(!alive(unit)||bookUnit(unit)?.role!=="archer")continue;
  syncAura(match,unit);
  if(bookUnit(unit).cast)stepBurnOrder(match,hero,unit);
 }
 for(const entry of current.burns)resolveBurn(match,hero,entry);
 if(current.books.length)current.books=current.books.filter(id=>alive(match.units.get(id)));
 if(current.flights.length)current.flights=current.flights.filter(entry=>!entry.complete);
 if(current.effects.length)current.effects=current.effects.filter(entry=>entry.until>match.frame);
 if(current.burns.length)current.burns=current.burns.filter(entry=>entry.until>match.frame);
}

function visual(source,target,itemId,art,serial,begin,until,loop=false,point=null){
 return {kind:point?"ground":"attachment",source,target:point?0:target,itemId,skill:0,model:art.model,attachment:art.attachment,sequence:loop&&art.nativeSequences.stand?"stand":art.sequence,loop,deathOnRemove:Boolean(loop&&art.nativeSequences.death),begin,until,x:point?.x,y:point?.y,key:["itemSummon",source,serial,target,begin].join(":")};
}

function visuals(match){
 const result=[];
 for(const hero of match.players){
  const current=hero?.skillState?.summonItems;
  if(!current)continue;
  for(const entry of current.flights){
   const target=match.units.get(entry.target);
   if(entry.complete||!alive(target))continue;
   const projectile=active(match,entry.itemId).projectile;
   const remaining=Math.min(entry.distance,Math.round(Math.sqrt(squared(entry,target))));
   const height=60+Math.round(4*remaining*(entry.distance-remaining)*projectile.arcBasisPoints/(10000*entry.distance*fixed));
   result.push({kind:"projectile",key:["midas",hero.id,entry.serial].join(":"),source:entry.source,target:0,itemId:entry.itemId,skill:0,model:projectile.model,sequence:"stand",loop:true,deathOnRemove:true,begin:entry.begin,until:null,x:entry.x,y:entry.y,height,facingMilliRadians:entry.facing??0});
  }
  for(const entry of current.effects){
   const art=entry.field.split(".").reduce((value,key)=>value[key],active(match,entry.itemId));
   result.push(visual(entry.source,entry.target,entry.itemId,art,entry.serial,entry.begin,entry.until,false,entry.target?null:entry));
  }
  for(const entry of current.burns){
   const source=match.units.get(entry.source),target=match.units.get(entry.target);
   if(!source||!target)continue;
   const settings=active(match,entry.itemId).burn.lightning;
   result.push({kind:"lightning",key:["manaBurn",hero.id,entry.serial].join(":"),source:source.id,target:target.id,itemId:entry.itemId,skill:0,type:settings.type,texture:settings.texture,settings,x:source.x,y:source.y,tx:target.x,ty:target.y,sourceHeight:match.blueprint(source).weaponVisual.launchZ,targetHeight:match.blueprint(target).weaponVisual.impactZ,begin:entry.begin,until:entry.until});
  }
  for(const id of current.books){
   const unit=match.units.get(id),record=bookUnit(unit);
   if(!alive(unit)||!record)continue;
   const sight=match.blueprint(unit).trueSightEffect;
   if(sight)result.push(visual(id,id,record.itemId,sight,"trueSight",unit.bornAt,unit.expires,true));
   if(record.role!=="archer")continue;
   const aura=active(match,record.itemId).aura;
   result.push(visual(id,id,record.itemId,aura.casterArt,"caster",unit.bornAt,unit.expires,true));
   for(const entry of record.aura)result.push(visual(id,entry.target,record.itemId,aura.art,"aura",entry.begin,unit.expires,true));
  }
  for(const id of current.couriers){
   const unit=match.units.get(id),record=unit?.skillState?.itemCourier;
   if(!alive(unit)||!record||record.burstUntil<=match.frame)continue;
   const definition=courierDefinition(match,unit);
   result.push(visual(id,id,record.itemId,definition.burstArt,"burst",record.burstUntil-ticks(definition.burstMs),record.burstUntil,true));
  }
 }
 return result;
}

export const summonItems={canUse,use,onDeath,onTick,modifyStats,modifyDamage,onBeforeAttackDamage:feedback,visuals,ownedAbilities,canOwnedTarget,onOwnedAbilityOrder,ownedOrderBusy,pickupAllowed,syncInventory,isCourier};
