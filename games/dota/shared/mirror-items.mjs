import {fixed}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {applyPause,removePause}from "./status.mjs";
import {hasUnitAbility,isLocustUnit,isWardUnit}from "./spell-protection.mjs";
import {heroIllusionDamage,heroIllusionDefinition}from "./hero-illusions.mjs";
import {reveal}from "./unit-position.mjs";

const meleeId="I09F",rangedId="I0MU";
const manta=id=>id===meleeId||id===rangedId;
const active=(match,id)=>match.data.itemCatalog[id]?.active;
const alive=unit=>Boolean(unit&&unit.hp>0);
const isImage=unit=>Boolean(unit.illusion||unit.isIllusion);
const isRanged=(match,unit)=>match.data.attackRules.rangedWeaponTypes.includes(match.blueprint(unit).weaponType);

function state(unit){
 unit.skillState??={};
 return unit.skillState.mirrorItems??={serial:0,flashes:[],split:null,shield:null,gate:null,aura:false};
}

function add(unit,id){
 unit.skillState??={};unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}

function remove(unit,id){
 for(const source of [unit,unit.skillState]){
  if(!source)continue;
  for(const key of ["buffs","nativeBuffs"]){
   if(Array.isArray(source[key]))source[key]=source[key].filter(value=>value!==id);
  }
 }
}

function onInventorySync(match,unit){
 if(!unit.inventory||isImage(unit))return;
 const profile=active(match,meleeId);
 if(!profile?.aura)return;
 const present=unit.inventory.some(entry=>manta(entry?.id)),current=unit.skillState?.mirrorItems;
 if(!present&&!current?.aura)return;
 const record=state(unit),aura=profile.aura;
 if(present){
  const def=match.blueprint(unit);
  const wanted=profile.rangedTypes.includes(def.id)||unit.kind==="hero"&&isRanged(match,unit)?rangedId:meleeId;
  for(const item of unit.inventory)if(manta(item?.id))item.id=wanted;
  record.variant=wanted;
 }
 if(record.aura===present)return;
 record.aura=present;
 unit.skillState.speedBonuses=(unit.skillState.speedBonuses??[]).filter(entry=>!entry.mirrorItemAura);
 if(present)unit.skillState.speedBonuses.push({source:unit.id,ability:aura.ability,mirrorItemAura:true,stackGroup:aura.ability,
  moveBasisPoints:aura.moveBasisPoints,attackBasisPoints:aura.attackBasisPoints,until:Number.MAX_SAFE_INTEGER});
}

function definition(match,itemId,runeType){
 const base=active(match,itemId);
 return runeType?base.illusionRune[runeType]:base;
}

function effect(match,source,itemId,runeType,part,point,attachment=false,from=null){
 const current=state(source),art=definition(match,itemId,runeType)[part];
 const duration=from?Math.ceil(Math.hypot(point.x-from.x,point.y-from.y)*1000/(fixed*art.speed)):art.modelDurationMs;
 current.flashes.push({serial:++current.serial,itemId,runeType,part,x:point.x,y:point.y,target:attachment?point.id:0,
  begin:match.frame,until:match.frame+Math.max(1,ticks(duration)),...(from?{fromX:from.x,fromY:from.y}:null)});
}

function imagePoint(match,target,profile,index){
 const guest={...target,id:match.nextId,hidden:false,pathingDisabled:false};
 for(let radius=target.radius*2+24;radius<=profile.radius;radius+=32){
  for(let turn=0;turn<12;turn++){
   const angle=target.facing/1000+Math.PI/2+2*Math.PI*(index/profile.images+turn/12);
   const x=target.x+Math.round(radius*fixed*Math.cos(angle)),y=target.y+Math.round(radius*fixed*Math.sin(angle));
   if(match.unitBodies.standable(guest,x,y))return [x/fixed,y/fixed];
  }
 }
 return [target.x/fixed,target.y/fixed];
}

function spawnImages(match,source,target,itemId,runeType=null){
 const profile=definition(match,itemId,runeType),native=match.blueprint(target);
 const hero=target.kind==="hero"||Boolean(native.unitTypes?.includes("hero"));
 const blueprint=heroIllusionDefinition(match,target,profile);
 if(!hero)blueprint.unitTypes=[...(native.unitTypes??[])];
 const durationMs=hero?profile.durationMs:profile.unitDurationMs;
 for(let index=0;index<profile.images;index++){
  const point=imagePoint(match,target,profile,index);
  const copy=match.spawnSummoned(source,blueprint,point,{ability:profile.abilityId,controllable:true,durationMs,timedLifeBuff:profile.buff});
  Object.assign(copy,{illusion:true,level:target.level,properName:target.properName,facing:target.facing,
   hp:target.hp,maxHp:target.maxHp,mana:target.mana,maxMana:target.maxMana});
  copy.skillState.mirrorItemImage={itemId,runeType,source:source.id,target:target.id,hero,incomingBasisPoints:profile.incomingBasisPoints};
  if(profile.missile)effect(match,source,itemId,runeType,"missile",copy,false,source);
  effect(match,source,itemId,runeType,"targetArt",copy,true);
  match.emit("mirrorItemImage",{source:source.id,target:target.id,image:copy.id,itemId:runeType?active(match,itemId).illusionRune.id:itemId,
   ability:profile.abilityId,until:copy.expires});
 }
}

function clearNegative(unit){
 for(const key of ["slows","blinds","silences","disarms","spellDamageModifiers"]){
  const entries=unit.skillState?.[key];
  if(!entries)continue;
  unit.skillState[key]=entries.filter(entry=>{
   if(!entry.buff||entry.dispellable===false||entry.positive===true)return true;
   remove(unit,entry.buff);
   return false;
  });
 }
}

function split(match,unit,event){
 const current=state(unit),profile=event.effect;
 const token="mirrorItems:"+unit.id+":"+(++current.serial);
 current.split={itemId:event.itemId,token,until:match.frame+ticks(profile.splitMs),
  hidden:Boolean(unit.hidden),invulnerable:Boolean(unit.invulnerable),pathing:Boolean(unit.pathingDisabled)};
 current.gate={key:profile.gateKey,until:match.frame+ticks(profile.gateMs)};
 unit.skillState.nativeIntegers??={};unit.skillState.nativeIntegers[profile.gateKey]=1;
 if(profile.shieldMarkers.some(id=>hasUnitAbility(match,unit,id))){
  unit.skillState.nativeBooleans??={};unit.skillState.nativeBooleans[profile.shieldKey]=true;
  current.shield={itemId:event.itemId,until:match.frame+ticks(profile.shieldMs)};
 }
 clearNegative(unit);
 match.disjoint(unit);
 reveal(match,unit,unit,match.sight(unit),profile.splitMs,{fly:false,ability:profile.abilityId});
 unit.hidden=true;unit.invulnerable=true;unit.pathingDisabled=true;
 applyPause(match,unit,{source:unit.id,ability:profile.abilityId,token});
 match.unitBodies.invalidate();match.vision.updated=-1;
 effect(match,unit,event.itemId,null,"caster",unit);
}

function endSplit(match,unit,current){
 const entry=current.split;
 current.split=null;
 unit.hidden=entry.hidden;unit.invulnerable=entry.invulnerable;unit.pathingDisabled=entry.pathing;
 removePause(match,unit,entry.token);
 match.unitBodies.invalidate();match.vision.updated=-1;
 if(alive(unit))spawnImages(match,unit,unit,entry.itemId);
}

function canUse(match,source,target,profile,order){
 if(!alive(source)||isImage(source)||source.skillState?.mirrorItems?.split)return false;
 if(profile.kind==="manta")return order.type==="use"&&source===target;
 if(profile.kind!=="wand"||order.type!=="useTarget"||!alive(target)||target.team===source.team||target.invulnerable||target.hidden||target.kind==="structure")return false;
 const unit=match.blueprint(target);
 return !target.ancient&&!unit.unitTypes?.includes("ancient")&&!unit.targetTypes?.includes("structure")&&!isLocustUnit(match,target)&&!isWardUnit(match,target)&&match.visibleTo(source.team,target);
}

function use(match,source,target,event){
 if(event.effect?.type!=="mirror")return false;
 if(event.effect.kind==="manta")split(match,source,event);
 else if(event.effect.kind==="wand")spawnImages(match,source,target,event.itemId);
 else return false;
 return true;
}

function illusionRune(match,unit,rune){
 const profile=active(match,meleeId)?.illusionRune;
 if(!profile||rune?.id!==profile.id||!alive(unit)||isImage(unit)||match.units.get(unit.id)!==unit||!Number.isSafeInteger(unit.ownerActor??unit.actor))return false;
 spawnImages(match,unit,unit,meleeId,isRanged(match,unit)?"ranged":"melee");
 return true;
}

function onTick(match,unit){
 const current=unit.skillState?.mirrorItems;
 if(!current)return;
 if(current.aura){
  const expected=active(match,meleeId).rangedTypes.includes(match.blueprint(unit).id)||unit.kind==="hero"&&isRanged(match,unit)?rangedId:meleeId;
  if(current.variant!==expected)match.syncInventory(unit);
 }
 if(current.gate?.until<=match.frame){
  unit.skillState.nativeIntegers[current.gate.key]=2;
  current.gate=null;
 }
 if(current.shield?.until<=match.frame){
  const profile=active(match,current.shield.itemId);
  if(alive(unit)&&hasUnitAbility(match,unit,"AInv")&&!profile.shieldMarkers.some(id=>hasUnitAbility(match,unit,id)))add(unit,profile.shieldBuff);
  unit.skillState.nativeBooleans[profile.shieldKey]=false;
  current.shield=null;
 }
 if(current.split?.until<=match.frame)endSplit(match,unit,current);
 if(current.flashes.length)current.flashes=current.flashes.filter(entry=>entry.until>match.frame);
}

function onDeath(match,killer,unit){
 const current=unit.skillState?.mirrorItems;
 if(current?.split)endSplit(match,unit,current);
 const image=unit.skillState?.mirrorItemImage;
 if(!image)return;
 const source=match.units.get(image.source)??match.units.get(unit.ownerHeroId);
 if(source)effect(match,source,image.itemId,image.runeType,"death",unit);
}

function modifyDamage(match,source,target,amount,type){
 const image=target.skillState?.mirrorItemImage;
 if(!image||!target.illusion)return amount;
 return image.hero?heroIllusionDamage(amount,type,image.incomingBasisPoints):Math.floor(amount*image.incomingBasisPoints/10000);
}

function visuals(match){
 const rows=[];
 for(const source of match.units.values()){
  const current=source.skillState?.mirrorItems;
  if(!current)continue;
  for(const entry of current.flashes){
   const art=definition(match,entry.itemId,entry.runeType)[entry.part];
   const target=match.units.get(entry.target),flight=entry.fromX!==undefined;
   if(entry.target&&!alive(target))continue;
   const elapsed=match.frame-entry.begin,duration=entry.until-entry.begin;
   const x=flight?entry.fromX+Math.round((entry.x-entry.fromX)*elapsed/duration):target?.x??entry.x;
   const y=flight?entry.fromY+Math.round((entry.y-entry.fromY)*elapsed/duration):target?.y??entry.y;
   rows.push({kind:flight?"projectile":target?"attachment":"ground",source:source.id,target:entry.target,itemId:entry.itemId,
    key:"mirrorItems:"+source.id+":"+entry.serial,x,y,begin:entry.begin,until:entry.until,model:art.model,
    sequence:art.sequence,attachment:art.attachment,loop:false,
    ...(flight?{height:50,facingMilliRadians:Math.round(Math.atan2(entry.y-entry.fromY,entry.x-entry.fromX)*1000)}:null)});
  }
 }
 return rows;
}

export const mirrorItems={canUse,use,illusionRune,onInventorySync,onTick,onDeath,modifyDamage,visuals};
