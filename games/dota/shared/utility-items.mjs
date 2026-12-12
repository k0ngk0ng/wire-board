import {fixed}from "./navigation.mjs";
import {ticks,worldPoint}from "./simulation-units.mjs";
import {hasUnitAbility,isLocustUnit,isOrganicUnit}from "./spell-protection.mjs";

const bladeId=id=>id==="I0HR"||id==="I0HP";
const active=(match,id)=>match.data.itemCatalog[id]?.active;
const distance2=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;

function state(unit){
 unit.skillState??={};
 return unit.skillState.utilityItems??={bladeSlot:null,tango:null,effects:[]};
}

function treeAt(match,point){
 const forest=match.destructibles;
 if(!forest?.catalog)return null;
 const x=Math.floor((point.x/fixed+8192)/32),y=Math.floor((point.y/fixed+8192)/32);
 if(x<0||x>=512||y<0||y>=512)return null;
 const cell=y*512+x;
 let selected=null;
 const consider=(entry,temporary)=>{
  if(!entry||temporary&&!entry.tree||!forest.data.killTreeTypes.includes(entry.type)||!forest.alive(entry.id))return;
  const offset=distance2(entry,point);
  if(!selected||offset<selected.offset||offset===selected.offset&&entry.id<selected.id)selected={id:entry.id,offset,entry};
 };
 for(const [id]of forest.catalog.cells.get(cell)??[])consider(forest.catalog.entries.get(id),false);
 for(const id of forest.temporaryCells.get(cell)?.keys()??[])consider(forest.temporary.get(id),true);
 return selected;
}

function wardAt(match,source,point,def){
 let ward=null,nearest=Infinity;
 for(const unit of match.units.values()){
  if(unit.hp<=0||unit.team===source.team||unit.hidden||unit.invulnerable||unit.kind!=="summoned")continue;
  const gap=distance2(unit,point);
  if(gap>(Math.max(32,unit.radius??0)*fixed)**2||gap>nearest)continue;
  if(!def.wards.includes(match.blueprint(unit).id??unit.key)||!match.visibleTo(source.team,unit)||isLocustUnit(match,unit))continue;
  if(!ward||gap<nearest||unit.id<ward.id){ward=unit;nearest=gap;}
 }
 return ward;
}

function resolvePoint(match,source,def,coords){
 const point=worldPoint(coords.x,coords.y);
 const ward=def.type==="quellingBlade"?wardAt(match,source,point,def):null;
 if(ward)return {ward};
 const tree=treeAt(match,point);
 return tree?{tree}:null;
}

function canUse(match,source,target,def,order){
 if(def.unavailable)return false;
 if(order.type==="usePoint")return Boolean(resolvePoint(match,source,def,order));
 return Boolean(order.type==="useTarget"&&def.target==="treeOrAlly"&&target&&target!==source&&target.hp>0&&target.team===source.team&&target.kind==="hero"&&!target.hidden&&!isLocustUnit(match,target)&&target.inventory?.includes(null));
}

function aim(match,source,def,order){
 const selection=resolvePoint(match,source,def,order);
 if(!selection)return null;
 if(selection.ward)return {x:selection.ward.x,y:selection.ward.y};
 const width=32*fixed;
 let nearest=null,limit=Infinity;
 for(const [index,flags]of selection.tree.entry.cells){
  if(!(flags&2))continue;
  const left=(index%512)*width-8192*fixed,bottom=Math.floor(index/512)*width-8192*fixed;
  const edge={x:Math.max(left,Math.min(source.x,left+width)),y:Math.max(bottom,Math.min(source.y,bottom+width))};
  const gap=distance2(source,edge);
  if(gap<limit){nearest=edge;limit=gap;}
 }
 return nearest??{x:selection.tree.entry.x,y:selection.tree.entry.y};
}

function bladeForm(match,unit,definition){
 return unit.kind!=="hero"||match.blueprint(unit).weaponType==="normal"?definition.meleeId:definition.rangedId;
}

function preserveCharges(match,unit){
 const current=unit.skillState?.utilityItems;
 if(!current?.pendingStick)return;
 const rule=match.data.itemCatalog.I0GC.chargeListener;
 const held=unit.inventory.find(entry=>entry?.id===rule.wandId||entry?.id===rule.stickId);
 if(held?.id===rule.stickId&&held.acquiredAtMs===current.pendingStick.acquiredAtMs)return;
 const saved=unit.skillState.nativeIntegers?.[rule.chargeKey]??0;
 if(held?.id===rule.wandId&&!held.charges&&saved>0&&!unit.skillState.nativeBooleans?.[rule.transferKey]&&held.acquiredAtMs===(match.frame-match.started)*50){
  held.charges=saved;
  unit.skillState.nativeBooleans??={};
  unit.skillState.nativeBooleans[rule.transferKey]=true;
 }
 delete current.pendingStick;
}

function onInventorySync(match,unit){
 if(!unit.inventory)return;
 preserveCharges(match,unit);
 const slots=[];
 for(const [index,entry]of unit.inventory.entries())if(bladeId(entry?.id))slots.push(index);
 if(!slots.length){
  if(unit.skillState?.utilityItems)unit.skillState.utilityItems.bladeSlot=null;
  return;
 }
 const def=active(match,"I0HR");
 if(!def?.meleeId)return;
 const restricted=match.blueprint(unit).id===def.restrictedHero;
 slots.sort((a,b)=>unit.inventory[a].acquiredAtMs-unit.inventory[b].acquiredAtMs||a-b);
 const current=state(unit);
 current.bladeSlot=restricted?null:slots.shift();
 if(!restricted)unit.inventory[current.bladeSlot].id=bladeForm(match,unit,def);
 for(const slot of slots){
  const entry=unit.inventory[slot];
  unit.inventory[slot]=null;
  match.drops.push({id:match.nextId++,owner:unit.id,itemId:entry.id,charges:entry.charges,x:unit.x,y:unit.y});
  match.emit("quellingDropped",{source:unit.id,itemId:entry.id,slot,reason:restricted?"hero":"duplicate"});
 }
}

function onAttackRoll(match,source,target,hit){
 const slot=source.skillState?.utilityItems?.bladeSlot;
 if(slot==null||hit.secondary||source.team===target.team||target.hp<=0||target.kind==="hero"||target.kind==="structure")return;
 const id=source.inventory?.[slot]?.id;
 if(!bladeId(id))return;
 const def=active(match,id),unit=match.blueprint(target);
 if(!unit.targetTypes?.includes("ground")||unit.unitTypes?.includes("hero")||!isOrganicUnit(match,target))return;
 const raw=hit.amount;
 hit.amount=Math.floor(raw*def.attackBasisPoints/10000);
 hit.quellingBlade={itemId:id,raw,amount:hit.amount};
}

function onAttackHit(match,source,target,hit){
 if(hit.quellingBlade)match.emit("itemQuellingBonus",{source:source.id,target:target.id,...hit.quellingBlade});
}

function clearTango(match,source,current){
 if(!current.tango)return;
 const def=active(match,current.tango.itemId);
 source.skillState.buffs=source.skillState.buffs.filter(id=>id!==def.aura&&id!==def.buff);
 current.tango=null;
}

function heal(match,source,current){
 const tango=current.tango,def=active(match,tango.itemId);
 if(!tango.remaining||source.hp<=0){clearTango(match,source,current);return;}
 const amount=Math.max(0,Math.min(source.maxHp-source.hp,def.tickHundredths));
 source.hp+=amount;
 tango.remaining--;tango.next=match.frame+ticks(def.tickMs);
 match.emit("tangoHeal",{source:source.id,target:source.id,itemId:tango.itemId,amount,remaining:tango.remaining});
}

function startTango(match,source,current,itemId,def){
 if(current.tango)return;
 current.tango={itemId,next:match.frame+ticks(def.tickMs),remaining:def.ticks};
 source.skillState.buffs??=[];
 for(const id of [def.aura,def.buff])if(!source.skillState.buffs.includes(id))source.skillState.buffs.push(id);
 if(def.immediateEvaluation)heal(match,source,current);
}

function energyCharge(match,source,event){
 const rule=match.data.itemCatalog.I0GC?.chargeListener;
 if(!rule||!source||!event?.ability)return;
 if(event.ability===active(match,rule.stickId).abilityId){
  if(source.skillState?.nativeIntegers)source.skillState.nativeIntegers[rule.chargeKey]=0;
  if(source.skillState?.utilityItems)delete source.skillState.utilityItems.pendingStick;
 }
 if(rule.excluded.includes(event.ability)||hasUnitAbility(match,source,rule.marker)||match.blueprint(source).id===rule.excludedSource)return;
 for(const holder of match.players){
  if(!holder||holder.hp<=0||holder.team===source.team||distance2(holder,source)>(rule.radius*fixed)**2)continue;
  const entry=holder.inventory.find(value=>value?.id===rule.stickId||value?.id===rule.wandId);
  if(!entry||hasUnitAbility(match,holder,rule.marker)||!match.visibleTo(holder.team,source))continue;
  const definition=match.blueprint(holder);
  if((holder.ancient||definition.unitTypes?.includes("ancient"))&&!rule.allowedAncients.includes(definition.id))continue;
  const limit=match.data.itemCatalog[entry.id].chargeListener.limit;
  entry.charges=Math.min(limit,entry.charges+1);
  holder.skillState.nativeIntegers??={};
  holder.skillState.nativeIntegers[rule.chargeKey]=entry.charges;
  const current=state(holder);
  if(entry.id===rule.stickId&&!holder.inventory.some(value=>value?.id===rule.wandId))current.pendingStick={acquiredAtMs:entry.acquiredAtMs};
  match.emit("itemEnergyCharge",{source:source.id,target:holder.id,itemId:entry.id,ability:event.ability,charges:entry.charges});
  current.effects.push({itemId:entry.id,charge:match.eventId,begin:match.frame,until:match.frame+ticks(rule.art.modelDurationMs)});
 }
}

function onSpellEffect(match,source,event){
 energyCharge(match,source,event);
 const tango=source.skillState?.utilityItems?.tango;
 if(!tango)return;
 const def=active(match,tango.itemId);
 if(event.ability===def.refreshAbility)tango.remaining=def.ticks;
}

function use(match,source,target,event){
 const def=event.effect,id=event.itemId;
 if(def.unavailable)return false;
 if(!event.point){
  const slot=target.inventory.indexOf(null);
  if(def.target!=="treeOrAlly"||slot<0)return false;
  target.inventory[slot]=match.itemRules.newEntry(def.sharedId,event.atMs);
  match.syncInventory(target);
  match.emit("tangoShared",{source:source.id,target:target.id,itemId:def.sharedId,slot});
  return true;
 }
 const selection=resolvePoint(match,source,def,event.point);
 if(!selection)return false;
 const {ward,tree}=selection;
 if(ward){
  const amount=match.damage(source,ward,def.wardDamageHundredths,"physical",def.wardProfile);
  match.emit("quellingWard",{source:source.id,target:ward.id,itemId:id,amount});
  return true;
 }
 if(!match.destructibles.killTree(tree.id,{source:source.id}))return false;
 const current=state(source);
 current.effects.push({itemId:id,tree:tree.id,begin:match.frame,until:match.frame+ticks(def.art.modelDurationMs)});
 if(def.type==="tango")startTango(match,source,current,id,def);
 return true;
}

function onTick(match,unit){
 const current=unit.skillState?.utilityItems;
 if(!current)return;
 if(current.bladeSlot!=null){
  const entry=unit.inventory?.[current.bladeSlot];
  if(!bladeId(entry?.id))current.bladeSlot=null;
  else{
   const form=bladeForm(match,unit,active(match,entry.id));
   if(entry.id!==form){
    entry.id=form;
    unit.bag=unit.inventory.filter(Boolean).map(value=>match.itemIds.indexOf(value.id));
   }
  }
 }
 if(current.tango&&current.tango.next<=match.frame)heal(match,unit,current);
 if(current.effects.length)current.effects=current.effects.filter(effect=>effect.until>match.frame);
 if(!current.effects.length&&!current.tango&&current.bladeSlot==null&&!current.pendingStick)delete unit.skillState.utilityItems;
}

function onDeath(match,killer,unit){
 const current=unit.skillState?.utilityItems;
 if(!current)return;
 clearTango(match,unit,current);current.effects=[];
}

function visuals(match){
 const rows=[];
 for(const source of match.units.values()){
  for(const effect of source.skillState?.utilityItems?.effects??[]){
   if(effect.until<=match.frame||source.hp<=0)continue;
   const art=effect.charge?match.data.itemCatalog.I0GC.chargeListener.art:active(match,effect.itemId).art;
   const key=effect.charge?"energy-charge:"+effect.charge:"eat-tree:"+source.id+":"+effect.tree+":"+effect.begin;
   rows.push({key,kind:"attachment",source:source.id,target:source.id,skill:0,itemId:effect.itemId,model:art.model,attachment:art.attachment,begin:effect.begin,until:effect.until,sequence:art.sequence,loop:false,deathOnRemove:Boolean(art.nativeSequences.death)});
  }
 }
 return rows;
}

export const utilityItems={canUse,aim,use,onInventorySync,onAttackRoll,onAttackHit,onTick,onDeath,onSpellEffect,visuals};
