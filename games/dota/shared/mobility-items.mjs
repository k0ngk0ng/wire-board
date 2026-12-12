import {fixed}from "./navigation.mjs";
import {ticks,worldPoint}from "./simulation-units.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune,isWardUnit}from "./spell-protection.mjs";

const active=(match,itemId)=>match.data.itemCatalog[itemId]?.active;
const time=match=>match.frame*50;
const distanceSquared=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const flagged=(unit,key)=>(unit.skillState?.nativeIntegers?.[key]??unit.nativeIntegers?.[key])===1;
const rawType=(match,unit)=>match.blueprint(unit).type??match.blueprint(unit).id??unit.key;

function state(unit){
 unit.skillState??={};
 return unit.skillState.mobilityItems??={serial:0,effects:[],forces:[],rings:[],markers:[]};
}

function marker(unit,key,value){
 unit.skillState??={};
 unit.skillState.nativeIntegers??={};
 unit.skillState.nativeIntegers[key]=value;
}

function removeBuff(unit,id){
 if(unit.skillState?.buffs?.includes(id))unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
 if(unit.nativeBuffs?.includes(id))unit.nativeBuffs=unit.nativeBuffs.filter(value=>value!==id);
 if(unit.buffs?.includes(id))unit.buffs=unit.buffs.filter(value=>value!==id);
}

function addEffect(match,source,id,name,point,target=0,duration=0){
 const current=state(source),art=active(match,id)[name];
 current.effects.push({serial:++current.serial,id,name,x:point.x,y:point.y,target,begin:match.frame,until:match.frame+ticks(duration||art.modelDurationMs)});
}

function onInventorySync(match,unit){
 if(!unit.inventory)return;
 const entries=[];
 for(const [slot,entry]of unit.inventory.entries()){
  if(entry&&active(match,entry.id)?.type==="powerTreads")entries.push({entry,slot});
 }
 if(!entries.length){
  if(unit.skillState?.mobilityItems)delete unit.skillState.mobilityItems.treads;
  return;
 }
 const current=state(unit);
 entries.sort((a,b)=>a.entry.acquiredAtMs-b.entry.acquiredAtMs||Number(b.slot===current.treads)-Number(a.slot===current.treads)||a.slot-b.slot);
 current.treads=entries[0].slot;
 for(const {entry,slot}of entries.slice(1)){
  unit.inventory[slot]=null;
  match.drops.push({id:match.nextId++,owner:unit.id,itemId:entry.id,charges:entry.charges,x:unit.x,y:unit.y});
  match.emit("duplicateTreads",{source:unit.id,itemId:entry.id,slot});
 }
 if(entries.length>1)unit.bag=unit.inventory.filter(Boolean).map(entry=>match.itemIds.indexOf(entry.id));
}

function switchTreads(match,unit){
 if(unit.kind!=="hero")return;
 const stats=match.stats(unit);
 if(unit.maxHp>0&&unit.hp>0)unit.hp=Math.min(stats.hp,Math.max(1,Math.round(unit.hp*stats.hp/unit.maxHp)));
 if(unit.maxMana>0)unit.mana=Math.min(stats.mana,Math.round(unit.mana*stats.mana/unit.maxMana));
 unit.maxHp=stats.hp;unit.maxMana=stats.mana;
}

function endPhase(match,unit){
 const current=unit.skillState?.mobilityItems,phase=current?.phase;
 if(!phase)return;
 const def=active(match,phase.id);
 removeBuff(unit,def.buffId);
 unit.skillState.speedBonuses=unit.skillState.speedBonuses?.filter(entry=>entry.ability!==def.abilityId)??[];
 if(phase.previous<phase.until&&unit.skillState.unitCollisionPhasingUntil===phase.until){
  if(phase.previous>match.frame)unit.skillState.unitCollisionPhasingUntil=phase.previous;
  else delete unit.skillState.unitCollisionPhasingUntil;
 }
 delete current.phase;
 match.unitBodies.invalidate();
}

function phaseBoots(match,source,id,def){
 endPhase(match,source);
 const current=state(source),previous=source.skillState.unitCollisionPhasingUntil??0,until=match.frame+ticks(def.durationMs);
 removeBuff(source,def.removeBuff);
 source.skillState.buffs??=[];
 if(!source.skillState.buffs.includes(def.buffId))source.skillState.buffs.push(def.buffId);
 source.skillState.speedBonuses??=[];
 source.skillState.speedBonuses.push({source:source.id,ability:def.abilityId,buff:def.buffId,moveBasisPoints:def.moveBasisPoints,until});
 current.phase={id,previous,until};
 source.skillState.unitCollisionPhasingUntil=Math.max(until,previous);
 match.unitBodies.invalidate();
 match.emit("skillSound",{source:source.id,target:source.id,itemId:id,key:def.soundKey,loop:false,global:false,x:Math.round(source.x/fixed),y:Math.round(source.y/fixed)});
}

function onSpellEffect(match,unit,event){
 const phase=unit?.skillState?.mobilityItems?.phase;
 if(phase&&event.ability!==active(match,phase.id).abilityId)endPhase(match,unit);
}

function destination(match,source,def,point){
 if(!point)return null;
 const origin=worldPoint(point.x,point.y);
 let tower=null,closest=null,buildingLimit=(def.structureRadius*fixed)**2,limit=(def.searchRadius*fixed)**2;
 const [markerId,excluded]=def.excludedAbilities;
 for(const unit of match.units.values()){
  if(unit.team!==source.team||unit.hp<=0||unit.kind==="hero"||unit.illusion||unit.isIllusion||unit.kind==="proxy"||unit.hidden||unit.sourcePlayerId===def.excludedPlayer)continue;
  const native=match.blueprint(unit),type=native.type??native.id??unit.key;
  if(native.unitTypes?.includes("hero")||native.movementType==="fly"||native.unitTypes?.includes("flying")||unit.flying||type===def.excludedType||isLocustUnit(match,unit))continue;
  if(hasUnitAbility(match,unit,excluded)||hasUnitAbility(match,unit,markerId)&&!def.markerExceptions.includes(type))continue;
  const gap=distanceSquared(origin,unit);
  if(unit.kind==="structure"&&(gap<buildingLimit||gap===buildingLimit&&tower&&unit.id<tower.id)){buildingLimit=gap;tower=unit;}
  if(gap<limit||gap===limit&&closest&&unit.id<closest.id){limit=gap;closest=unit;}
 }
 return tower??closest;
}

function startTravel(match,source,id,def,slot,point){
 const target=destination(match,source,def,point);
 if(!target)return;
 const current=state(source);
 if(!match.beginChannel(source,{kind:"item",itemId:id,slot,ability:def.abilityId,target:target.id,durationMs:def.channelMs,animation:"spell,channel"}))return;
 current.travel={serial:++current.serial,id,target:target.id,x:source.x,y:source.y,begin:match.frame,until:match.frame+ticks(def.channelMs),revealed:match.visibleTo(1-source.team,source)};
 marker(source,def.markerKey,1);
 target.skillState??={};target.skillState.travelCasters??=[];target.skillState.travelCasters.push(source.id);
 match.reveal(source,target,def.visionRadius,def.channelMs,{ability:def.abilityId});
 for(const ally of match.players){
  if(!ally||ally===source||ally.team!==source.team)continue;
  match.emit("minimapPing",{source:source.id,itemId:id,target:target.id,audienceActor:ally.actor,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed),durationMs:def.pingMs,color:def.pingColor,extraEffects:def.pingExtra});
  if(ally.hp>0&&distanceSquared(ally,target)<=(def.hintRadius*fixed)**2)match.emit("skillSound",{source:source.id,target:target.id,itemId:id,key:def.soundKey,audienceActor:ally.actor,global:true,loop:false});
 }
}

function onSpellEndCast(match,unit,event){
 const current=unit?.skillState?.mobilityItems,travel=current?.travel;
 if(!travel||event.itemId!==travel.id||event.ability!==active(match,travel.id).abilityId)return;
 const target=match.units.get(travel.target),def=active(match,travel.id);
 delete current.travel;
 marker(unit,def.markerKey,2);
 if(target?.skillState?.travelCasters){
  target.skillState.travelCasters=target.skillState.travelCasters.filter(id=>id!==unit.id);
  if(!target.skillState.travelCasters.length)delete target.skillState.travelCasters;
 }
 if(!event.completed||!target||target.hp<=0||unit.hp<=0)return;
 addEffect(match,unit,travel.id,"arrival",unit);
 const x=target.x+def.landingOffset*fixed,y=target.y+def.landingOffset*fixed;
 match.killTreesInSquare(x,y,def.treeRadius);
 match.forcePosition(unit,x,y);
 addEffect(match,unit,travel.id,"arrival",unit);
}

function clipped(def,x,y){
 const [left,bottom,right,top]=def.bounds;
 return {x:Math.min(right,Math.max(left,Math.round(x))),y:Math.min(top,Math.max(bottom,Math.round(y)))};
}

function startForce(match,source,target,id,def){
 const current=state(source),angle=target.facing/1000,dx=Math.cos(angle),dy=Math.sin(angle);
 let end;
 for(let i=0;i<=def.lastBackoff;i++){
  const reach=(def.distance-i*def.backoffStep)*fixed;
  end=clipped(def,target.x+dx*reach,target.y+dy*reach);
  if(!def.regions.some(([left,bottom,right,top])=>end.x>=left&&end.x<=right&&end.y>=bottom&&end.y<=top))break;
 }
 const distance=Math.sqrt(distanceSquared(end,target));
 marker(target,def.markerKey,1);
 current.markers.push({target:target.id,key:def.markerKey,until:match.frame+ticks(def.markerMs)});
 current.forces.push({id,target:target.id,dx:Math.round(distance*dx),dy:Math.round(distance*dy),next:time(match)+def.periodMs,step:0});
}

function stepForce(match,source,force){
 const target=match.units.get(force.target),def=active(match,force.id);
 if(!target||target.hp<=0)return false;
 while(force.next<=time(match)){
  force.step++;
  force.next+=def.periodMs;
  if(force.step===def.cleanupEvaluation||flagged(target,def.stopKey))return false;
  const shift=amount=>Math.round(amount*force.step/def.steps)-Math.round(amount*(force.step-1)/def.steps);
  const point=clipped(def,target.x+shift(force.dx),target.y+shift(force.dy));
  addEffect(match,source,force.id,"trail",point);
  if(def.blockKeys.some(key=>flagged(target,key))||def.blockBuffs.some(buff=>hasUnitAbility(match,target,buff)))continue;
  match.killTreesInSquare(point.x,point.y,def.treeRadius);
  match.forcePosition(target,point.x,point.y);
 }
 return true;
}

function sacrifice(match,unit,id,def){
 const current=state(unit);
 unit.hp=Math.max(def.minimumHpHundredths,unit.hp-def.hpCostHundredths);
 const requested=unit.mana+def.manaHundredths;
 unit.mana=Math.min(unit.maxMana,requested);
 current.rings.push({id,mana:unit.mana,maxMana:unit.maxMana,overflow:requested-unit.mana,spent:0,count:0,next:time(match)+def.periodMs});
 addEffect(match,unit,id,"spark",unit,unit.id,def.sparkMs);
}

function stepRing(match,unit,ring){
 if(unit.hp<=0)return false;
 const def=active(match,ring.id);
 while(ring.next<=time(match)){
  ring.count++;
  ring.next+=def.periodMs;
  if(ring.count===def.evaluations){
   if(ring.spent<def.manaHundredths)unit.mana=Math.max(0,Math.min(unit.maxMana,unit.mana-(def.manaHundredths-ring.spent-ring.overflow)));
   return false;
  }
  const delta=ring.maxMana>0?Math.round(ring.mana*unit.maxMana/ring.maxMana)-unit.mana:0;
  ring.mana=unit.mana;ring.maxMana=unit.maxMana;
  if(delta<=0)continue;
  ring.spent+=delta;
  if(ring.overflow<=0)continue;
  const refund=delta>ring.overflow?ring.overflow:ring.overflow>unit.maxMana-unit.mana?unit.maxMana-unit.mana:delta;
  unit.mana=Math.min(unit.maxMana,unit.mana+refund);
  ring.overflow-=refund;
 }
 return true;
}

function canUse(match,source,target,def,order){
 if(def.type==="powerTreads")return rawType(match,source)!==def.excludedType;
 if(def.type==="bootsOfTravel")return Boolean(order?.type==="usePoint"&&destination(match,source,def,order));
 if(def.type!=="forceStaff")return true;
 if(!target||target.hp<=0||target.hidden||target.invulnerable||target.kind==="structure"||target.kind==="proxy"||isLocustUnit(match,target)||isWardUnit(match,target))return false;
 const native=match.blueprint(target);
 if((native.type??native.id)===def.excludedType||target.kind==="roshan"||target.flying||native.movementType==="fly"||native.targetTypes?.includes("air")&&!native.targetTypes.includes("ground"))return false;
 if(target.team!==source.team)return match.visibleTo(source.team,target)&&!isMagicImmune(match,target);
 const actor=target.ownerActor??target.actor;
 return !(target.disableHelp||target.skillState?.disableHelp||target.skillState?.nativePlayerBooleans?.[def.disableHelpKey]||match.playerNativeBooleans?.[actor]?.[def.disableHelpKey]||Number.isSafeInteger(actor)&&match.isHelpDisabled?.(actor));
}

function use(match,source,target,event){
 const {itemId:id,effect:def}=event;
 switch(def.type){
 case "powerTreads":switchTreads(match,source);break;
 case "phaseBoots":phaseBoots(match,source,id,def);break;
 case "bootsOfTravel":startTravel(match,source,id,def,event.slot,event.point);break;
 case "forceStaff":startForce(match,source,target,id,def);break;
 case "soulRing":sacrifice(match,source,id,def);break;
 default:return false;
 }
 return true;
}

function onDeath(match,killer,unit){
 for(const id of unit.skillState?.travelCasters??[]){
  const source=match.units.get(id);
  if(source?.skillState?.mobilityItems?.travel?.target===unit.id)match.endChannel(source,"destination-death");
 }
 const current=unit.skillState?.mobilityItems;
 if(!current)return;
 endPhase(match,unit);
 if(current.travel)match.endChannel(unit,"death");
 current.rings=[];
 current.effects=current.effects.filter(row=>row.target!==unit.id);
}

function onTick(match,unit){
 const current=unit.skillState?.mobilityItems;
 if(!current)return;
 const phase=current.phase;
 if(phase&&(phase.until<=match.frame||unit.hp<=0||!hasUnitAbility(match,unit,active(match,phase.id).buffId)))endPhase(match,unit);
 if(current.travel&&!match.units.get(current.travel.target)?.hp)match.endChannel(unit,"destination-death");
 if(current.forces.length)current.forces=current.forces.filter(force=>stepForce(match,unit,force));
 if(current.rings.length)current.rings=current.rings.filter(ring=>stepRing(match,unit,ring));
 if(current.effects.length)current.effects=current.effects.filter(entry=>entry.until>match.frame);
 if(current.markers.length)current.markers=current.markers.filter(entry=>{
  if(entry.until>match.frame)return true;
  const target=match.units.get(entry.target);
  if(target)marker(target,entry.key,2);
  return false;
 });
 if(current.treads===undefined&&!current.phase&&!current.travel&&!current.markers.length&&!current.forces.length&&!current.effects.length&&!current.rings.length)delete unit.skillState.mobilityItems;
}

function visuals(match){
 const rows=[];
 for(const source of match.units.values()){
  const current=source.skillState?.mobilityItems;
  if(!current)continue;
  const prefix="mobility:"+source.id+":";
  for(const entry of current.effects){
   if(entry.until<=match.frame)continue;
   const art=active(match,entry.id)[entry.name];
   rows.push({kind:entry.target?"attachment":"ground",source:source.id,itemId:entry.id,key:prefix+entry.serial,model:art.model,attachment:art.attachment,sequence:art.sequence,loop:entry.target!==0,deathOnRemove:Boolean(art.nativeSequences.death),begin:entry.begin,until:entry.until,target:entry.target,x:entry.x,y:entry.y,height:0});
  }
  const travel=current.travel;
  if(!travel)continue;
  const def=active(match,travel.id),splat=def.ubersplat,token=prefix+travel.serial+":";
  const fade=Math.min(1,(match.frame-travel.begin)*50000/Math.max(1,splat.birthUs));
  const color=[...splat.createColor];color[3]=Math.round(color[3]*fade);
  rows.push({kind:"ubersplat",source:source.id,key:token+"splat",itemId:travel.id,x:travel.x,y:travel.y,ubersplat:splat.id,createdAtUs:travel.begin*50000,createColor:color,forcePaused:splat.forcePaused,noBirthTime:splat.noBirthTime,renderAlways:splat.renderAlways&&travel.revealed,finishedAtUs:null});
  for(const [name,target]of [["portal",source.id],["caster",source.id],["portal",travel.target]]){
   const art=def[name],standAt=travel.begin+ticks(art.nativeSequences.birth?.durationMs??0),loop=Boolean(art.nativeSequences.stand&&match.frame>=standAt);
   const sequence=loop?"stand":art.sequence;
   rows.push({kind:"attachment",source:source.id,itemId:travel.id,target,key:token+name+":"+target+":"+sequence,model:art.model,attachment:art.attachment,sequence,begin:loop?standAt:travel.begin,until:travel.until,loop,deathOnRemove:loop&&Boolean(art.nativeSequences.death)});
  }
 }
 return rows;
}

export const mobilityItems={canUse,use,onTick,onDeath,onInventorySync,onSpellEffect,onSpellEndCast,visuals};
