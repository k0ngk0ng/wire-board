import {fixed} from "../navigation.mjs";
import {ticks,worldPoint} from "../simulation-units.mjs";
import {hasUnitAbility,isLocustUnit,isOrganicUnit,isMagicImmune,captureSpellBlock} from "../spell-protection.mjs";
import {isHexed,isPaused} from "../status.mjs";
import {isSilenced} from "../silence.mjs";
import {setAbilityCooldown} from "../cooldowns.mjs";

const now=match=>match.frame*50000;
const skill=(match,slot)=>match.data.abilities[match.data.heroes.arcWarden.abilities[slot]];
const alive=unit=>Boolean(unit&&unit.hp>0&&!unit.removed);
const squared=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const within=(a,b,radius)=>squared(a,b)<=(radius*fixed)**2;
const typeId=(match,unit)=>match.blueprint(unit).type??match.blueprint(unit).id??unit.key;
const structure=(match,unit)=>unit.kind==="structure"||match.blueprint(unit).targetTypes?.includes("structure")||match.blueprint(unit).unitTypes?.includes("structure");

function state(hero){
 hero.skillState??={};
 return hero.skillState.arcWarden??={serial:0,fluxes:[],fields:[],sparks:[],doubles:[],effects:[]};
}

function ability(unit,id,active){
 unit.nativeAbilities??=[];
 if(active){
  if(!unit.nativeAbilities.includes(id))unit.nativeAbilities.push(id);
 }else unit.nativeAbilities=unit.nativeAbilities.filter(value=>value!==id);
}

function buff(unit,id,active){
 unit.skillState??={};
 unit.skillState.buffs??=[];
 if(active){
  if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
 }else unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}

function eligible(match,unit,definition){
 if(!alive(unit)||isLocustUnit(match,unit)||hasUnitAbility(match,unit,definition.excludedMarker))return false;
 const model=match.blueprint(unit);
 return !(unit.ancient||model.unitTypes?.includes("ancient"))||definition.allowedAncientTypes.includes(model.type??model.id);
}

function canFlux(match,source,target){
 return alive(target)&&source.team!==target.team&&!target.invulnerable&&!isMagicImmune(match,target)&&
  !isLocustUnit(match,target)&&!structure(match,target)&&isOrganicUnit(match,target)&&match.visibleTo(source.team,target);
}

function effect(match,hero,source,point,slot,art,persistent=false,attachment=art.attachment){
 const current=state(hero),id=++current.serial;
 const stand=Object.keys(art.nativeSequences).find(key=>key.startsWith("stand"));
 current.effects.push({id,slot,source:source.id,target:point.id??0,x:point.x,y:point.y,model:art.model,attachment,sequence:art.sequence,
  begin:match.frame,until:persistent?null:match.frame+ticks(art.modelDurationMs),stand:persistent?stand??"":"",
  standAt:match.frame+ticks(art.nativeSequences.birth?.durationMs??0),deathFrames:ticks(art.nativeSequences.death?.durationMs??0)});
 return id;
}

function release(match,hero,id){
 const entry=state(hero).effects.find(value=>value.id===id);
 if(!entry||entry.until!==null)return;
 entry.until=match.frame+entry.deathFrames;
 entry.stand="";
 entry.sequence="death";
 entry.begin=match.frame;
}

function visual(match,hero,entry){
 const target=match.units.get(entry.target),hold=entry.stand&&match.frame>=entry.standAt;
 const sequence=hold?entry.stand:entry.sequence;
 return {kind:target?"attachment":"ground",key:"arcWarden:"+hero.id+":"+entry.id+":"+sequence,source:match.units.has(entry.source)?entry.source:hero.id,
  target:target?.id??0,x:entry.x,y:entry.y,skill:entry.slot,model:entry.model,attachment:entry.attachment,sequence,loop:Boolean(hold),
  begin:hold?entry.standAt:entry.begin,until:entry.until,allowDead:true};
}

function removeFlux(target,debuff){
 for(const id of [debuff.book,debuff.ability])ability(target,id,false);
 buff(target,debuff.buff.id,false);
 target.skillState.slows=(target.skillState.slows??[]).filter(value=>value.buff!==debuff.buff.id);
}

function endFlux(match,hero,entry){
 if(entry.done)return;
 entry.done=true;
 const target=match.units.get(entry.target),definition=skill(match,0);
 if(target){
  for(const debuff of definition.debuffs)removeFlux(target,debuff);
  ability(target,definition.debuffs[0].art,false);
 }
 release(match,hero,entry.effect);
}

function fluxTick(match,hero,entry,due){
 const target=match.units.get(entry.target),source=match.units.get(entry.source),definition=skill(match,0);
 if(entry.done||!alive(target)||entry.evaluation>definition.oldLimit||isMagicImmune(match,target)){endFlux(match,hero,entry);return;}
 entry.evaluation++;
 const debuff=definition.debuffs[entry.second?1:0];
 let isolated=true;
 for(const other of match.units.values()){
  if(other===target||other.team===hero.team||!within(other,target,definition.radius)||!eligible(match,other,definition)||structure(match,other))continue;
  isolated=false;
  break;
 }
 if(!isolated){
  if(hasUnitAbility(match,target,debuff.book))removeFlux(target,debuff);
  if(!definition.debuffs.some(value=>hasUnitAbility(match,target,value.book)))ability(target,debuff.art,false);
  return;
 }
 if(!hasUnitAbility(match,target,debuff.book)){
  for(const id of [debuff.book,debuff.ability,debuff.art])ability(target,id,true);
  buff(target,debuff.buff.id,true);
  target.skillState.slows??=[];
  target.skillState.slows.push({source:entry.source,ability:debuff.ability,buff:debuff.buff.id,stackGroup:debuff.buff.id,
   moveBasisPoints:debuff.moveBasisPoints,until:entry.until});
 }
 if(entry.evaluation%definition.pulseEvery===0){
  const rank=source?.skills[0]??entry.rank,raw=definition.levels[rank-1].tickHundredths;
  const amount=match.damage(source??hero,target,raw,"magic",definition.damageProfile);
  match.emit("arcFlux",{source:entry.source,target:target.id,skill:0,rank,sourceAtUs:due,raw,amount});
 }
}

function startFlux(match,hero,source,target){
 if(captureSpellBlock(match,source,target,0))return;
 const definition=skill(match,0);
 const entry={source:source.id,rank:source.skills[0],target:target.id,second:typeId(match,source)===definition.clone,done:false,evaluation:0,
  nextUs:now(match)+definition.periodUs,until:match.frame+Math.ceil((definition.oldLimit+1)*definition.periodUs/50000),
  effect:effect(match,hero,source,target,0,definition.effect,true)};
 state(hero).fluxes.push(entry);
 if(definition.explicitFirst)fluxTick(match,hero,entry,now(match));
}

function updateFlux(match,hero,entry){
 const definition=skill(match,0);
 while(!entry.done&&entry.nextUs<=now(match)){
  fluxTick(match,hero,entry,entry.nextUs);
  entry.nextUs+=definition.periodUs;
 }
 return !entry.done;
}

function inField(match,hero,unit,entry,definition){
 if(unit.team!==hero.team||!eligible(match,unit,definition)||definition.excludedTypes.includes(typeId(match,unit)))return false;
 if(structure(match,unit))return within(unit,entry,definition.buildingRadius);
 return (unit.kind==="hero"||match.blueprint(unit).unitTypes?.includes("hero"))&&within(unit,entry,definition.heroRadius);
}

function leaveField(unit,definition){
 if(!unit?.skillState)return;
 for(const id of definition.removals)ability(unit,id,false);
 for(const rank of definition.levels)ability(unit,rank.speed,false);
 ability(unit,definition.evasion,false);
 unit.skillState.speedBonuses=(unit.skillState.speedBonuses??[]).filter(bonus=>!definition.removals.includes(bonus.stackGroup));
 unit.skillState.evasionBonuses=(unit.skillState.evasionBonuses??[]).filter(bonus=>!definition.removals.includes(bonus.stackGroup));
}

function enterField(match,unit,entry,definition,rank){
 if(hasUnitAbility(match,unit,rank.book))return;
 for(const id of [rank.book,rank.speed,definition.evasion])ability(unit,id,true);
 unit.skillState??={};
 unit.skillState.speedBonuses??=[];
 unit.skillState.evasionBonuses??=[];
 const until=Math.ceil((entry.untilUs+definition.periodUs)/50000);
 unit.skillState.speedBonuses.push({source:entry.source,ability:rank.speed,stackGroup:rank.book,until,attackBasisPoints:rank.speedBasisPoints});
 unit.skillState.evasionBonuses.push({source:entry.source,ability:definition.evasion,stackGroup:rank.book,until,evasionBasisPoints:definition.evasionBasisPoints});
}

function startField(match,hero,source,point,rank){
 const definition=skill(match,1);
 state(hero).fields.push({source:source.id,rank:rank.rank,...point,nextUs:now(match)+definition.periodUs,untilUs:now(match)+rank.durationUs,
  occupants:[],effect:effect(match,hero,source,point,1,definition.effect,true)});
}

function updateField(match,hero,entry){
 const definition=skill(match,1);
 while(entry.nextUs<=now(match)){
  const due=entry.nextUs;
  entry.nextUs+=definition.periodUs;
  if(due>entry.untilUs){
   for(const id of entry.occupants)leaveField(match.units.get(id),definition);
   release(match,hero,entry.effect);
   return false;
  }
  const source=match.units.get(entry.source),rank=definition.levels[(source?.skills[1]??entry.rank)-1];
  const members=[...match.units.values()].filter(unit=>inField(match,hero,unit,entry,definition));
  const ids=members.map(unit=>unit.id);
  for(const id of entry.occupants)if(!ids.includes(id))leaveField(match.units.get(id),definition);
  for(const unit of members)enterField(match,unit,entry,definition,rank);
  entry.occupants=ids;
 }
 return true;
}

function setSequence(match,unit,definition,index){
 unit.animationOverride={sequence:definition.sequences[index],begin:match.frame,loop:index!==0,until:Number.MAX_SAFE_INTEGER};
}

function startSpark(match,hero,source,point,rank){
 const definition=skill(match,2),unit=match.spawnSummoned(source,match.data.summonedUnits[definition.unit],[point.x/fixed,point.y/fixed],{ability:definition.id,controllable:false});
 unit.facing=Math.round(1.5*Math.PI*1000);
 unit.pathingDisabled=true;
 unit.idleAggro=false;
 unit.skillState??={};
 setSequence(match,unit,definition,0);
 state(hero).sparks.push({unit:unit.id,rank:rank.rank,nextUs:now(match)+definition.armUs,target:0,phase:"birth",polls:0});
}

function endSpark(match,entry){
 const unit=match.units.get(entry.unit);
 entry.done=true;
 if(alive(unit))match.killNoReward(null,unit,"spark-wraith");
 return false;
}

function acquire(match,unit,definition){
 let nearest=null;
 for(const target of match.units.values()){
  if(target.team===unit.team||!within(unit,target,definition.radius)||!eligible(match,target,definition)||structure(match,target)||isMagicImmune(match,target))continue;
  if(!nearest||squared(unit,target)<squared(unit,nearest))nearest=target;
 }
 return nearest;
}

function updateSpark(match,entry){
 const unit=match.units.get(entry.unit),definition=skill(match,2);
 if(entry.done||!alive(unit))return false;
 while(entry.nextUs<=now(match)){
  const due=entry.nextUs;
  if(entry.phase==="birth"){
   entry.phase="wait";
   entry.nextUs+=definition.pollUs;
   setSequence(match,unit,definition,1);
  }else if(entry.phase==="wait"){
   if(++entry.polls*definition.pollUs>definition.waitUs)return endSpark(match,entry);
   const target=acquire(match,unit,definition);
   if(!target){entry.nextUs+=definition.pollUs;continue;}
   entry.target=target.id;
   entry.phase="flight";
   entry.nextUs+=definition.flightUs;
   setSequence(match,unit,definition,2);
   unit.skillState.nativeOpacityByte=definition.opacity;
   match.emit("arcAcquire",{source:unit.id,target:target.id,sourceAtUs:due,skill:2});
  }else{
   const target=match.units.get(entry.target);
   if(!alive(target))return endSpark(match,entry);
   entry.nextUs+=definition.flightUs;
   const angle=Math.atan2(target.y-unit.y,target.x-unit.x);
   unit.x+=Math.round(definition.step*fixed*Math.cos(angle));
   unit.y+=Math.round(definition.step*fixed*Math.sin(angle));
   unit.facing=Math.round(angle*1000);
   match.vision.updated=-1;
   if(squared(unit,target)>=(definition.arrival*fixed)**2)continue;
   entry.done=true;
   const raw=definition.levels[entry.rank-1].damageHundredths;
   const amount=match.damage(unit,target,raw,"magic",definition.damageProfile);
   match.emit("arcSpark",{source:unit.id,target:target.id,skill:2,sourceAtUs:due,rank:entry.rank,raw,amount});
   return endSpark(match,entry);
  }
 }
 return true;
}

function updateSight(match,unit){
 if(unit.key!=="arcWarden"&&!unit.skillState?.arcWardenDouble)return;
 const base=match.blueprint(unit).trueSightRadius??0;
 const original=unit.skillState.arcWardenSight?.previous??unit.trueSightRadius??base;
 let radius=0;
 for(const item of unit.inventory){
  if(!item)continue;
  for(const passive of Object.values(match.data.itemCatalog[item.id]?.nativeAbilities??{})){
   if(passive.code==="Adet")radius=Math.max(radius,Number(passive.Rng1));
  }
 }
 if(radius>0){
  unit.skillState.arcWardenSight={previous:original,granted:Math.max(original,radius)};
  unit.trueSightRadius=unit.skillState.arcWardenSight.granted;
 }else if(unit.skillState.arcWardenSight){
  if(unit.trueSightRadius===unit.skillState.arcWardenSight.granted)unit.trueSightRadius=original;
  delete unit.skillState.arcWardenSight;
 }
}

function copyInventory(match,hero,unit,definition){
 const elapsed=(match.frame-match.started)*50,metadata=unit.skillState.arcWardenDouble;
 unit.inventory=[];
 unit.itemCooldowns={};
 unit.bag=[];
 for(let slot=0;slot<definition.slots;slot++){
  const entry=hero.inventory[slot];
  if(!entry||definition.excludedItems.includes(entry.id)){
   unit.inventory.push(null);
   metadata.placeholders.push(slot);
   continue;
  }
  const copy=match.itemRules.newEntry(entry.id,elapsed);
  if(entry.charges>0)copy.charges=entry.charges;
  unit.inventory.push(copy);
  if(definition.nonDroppingItems.includes(copy.id))metadata.noDrop.push(slot);
 }
 match.syncInventory(unit);
}

function startDouble(match,hero,rank){
 const current=state(hero),definition=skill(match,3);
 const point=[hero.x/fixed,hero.y/fixed];
 const dummy=match.spawnSummoned(hero,match.data.summonedUnits[definition.dummy],point,{ability:definition.id,controllable:false,durationMs:definition.dummyMs,timedLifeBuff:definition.dummyBuff});
 dummy.idleAggro=false;
 const unit=match.spawnSummoned(hero,match.data.summonedUnits[definition.unit],point,{ability:definition.id,controllable:true});
 const token="arcWarden:"+hero.id+":double:"+unit.id;
 const metadata={placeholders:[],placeholderType:definition.placeholders[hero.team],noDrop:[],xpSuspended:true,cast:null};
 Object.assign(unit,{level:hero.level,properName:hero.properName,skills:[...hero.skills.slice(0,3),0],attributeRank:hero.attributeRank,points:0,xp:0,gold:0,
  cooldowns:[0,0,0,0],skillState:{arcWardenDouble:metadata},nativeAbilities:[],removedNativeAbilities:[definition.removed],hero:true});
 for(const [index,id]of match.data.heroes.arcWarden.abilities.slice(0,3).entries())if(unit.skills[index])ability(unit,id,true);
 copyInventory(match,hero,unit,definition);
 const stats=match.stats(unit);
 hero.hp=Math.max(1,Math.floor(hero.hp*rank.remainingBasisPoints/10000));
 hero.mana=Math.floor(hero.mana*rank.remainingBasisPoints/10000);
 unit.maxHp=stats.hp;
 unit.maxMana=stats.mana;
 unit.hp=Math.min(unit.maxHp,hero.hp);
 unit.mana=Math.min(unit.maxMana,hero.mana);
 effect(match,hero,hero,unit,3,definition.effect);
 effect(match,hero,hero,{x:dummy.x,y:dummy.y},3,definition.summonedEffect);
 current.doubles.push({unit:unit.id,token,nextUs:now(match)+definition.periodUs,evaluation:0,removeUs:null});
 if(definition.addToSelection)match.emit("selectUnit",{source:hero.id,target:unit.id,skill:3,rank:rank.rank,audienceActor:hero.actor,additive:true});
}

function finishDouble(match,hero,entry){
 if(entry.removeUs!==null)return;
 const unit=match.units.get(entry.unit),definition=skill(match,3);
 entry.removeUs=now(match)+definition.removeUs;
 if(!unit)return;
 match.retainScriptUnit(unit.id,entry.token,Math.ceil(entry.removeUs/50000));
 if(alive(unit))match.killNoReward(null,unit,"tempest-double");
 unit.controllable=false;
 unit.hidden=true;
 unit.skillState.arcWardenDouble.cast=null;
 for(const record of match.corpses??[])if(record.source===unit.id)record.hidden=true;
 effect(match,hero,hero,{x:unit.x,y:definition.expiryUsesXTwice?unit.x:unit.y},3,definition.expireEffect);
}

function itemMode(active){
 if(active.target==="self")return "none";
 if(active.target==="point")return "point";
 if(active.target==="pointOrAlly"||active.target==="alliedBuildingOrPoint"||active.target==="treeOrAlly")return "unit-or-point";
 return "unit";
}

function ownedAbilities(match,hero,unit){
 if(!alive(unit)||!unit.controllable||unit.ownerHeroId!==hero.id||unit.ownerActor!==hero.actor||unit.team!==hero.team||!unit.skillState?.arcWardenDouble)return [];
 const commands=[];
 for(let slot=0;slot<3;slot++){
  const definition=skill(match,slot),rank=unit.skills[slot];
  if(!rank||!hasUnitAbility(match,unit,definition.id))continue;
  commands.push({command:slot,abilityId:definition.id,target:definition.target,rank,until:unit.cooldowns[slot]});
 }
 for(const [itemSlot,entry]of unit.inventory.entries()){
  const item=entry&&match.data.itemCatalog[entry.id];
  if(!item?.active||item.active.automatic)continue;
  const elapsed=unit.itemCooldowns[item.cooldownGroup]??0;
  commands.push({command:8+itemSlot,itemId:entry.id,itemSlot,target:itemMode(item.active),until:elapsed?match.started+ticks(elapsed):0});
 }
 return commands;
}

function modeAllowed(mode,operation){
 if(mode==="none")return operation.type==="unitAbilityOrder";
 if(operation.type==="unitAbilityTarget")return mode==="unit"||mode==="unit-or-point";
 if(operation.type==="unitAbilityPoint")return mode==="point"||mode==="unit-or-point";
 return false;
}

function cloneReady(match,unit,slot,target){
 if(!alive(unit)||isPaused(match,unit)||isHexed(match,unit)||isSilenced(match,unit)||unit.stunUntil>match.frame||match.isSleeping(unit))return false;
 const level=skill(match,slot).levels[unit.skills[slot]-1];
 return Boolean(level&&unit.mana>=level.mana*100&&unit.cooldowns[slot]<=match.frame&&(slot!==0||canFlux(match,unit,target)));
}

function startOwned(match,hero,unit,command,op){
 const descriptor=ownedAbilities(match,hero,unit).find(entry=>entry.command===command);
 if(!descriptor||!op||!modeAllowed(descriptor.target,op)||op.unit!==unit.id||op.actor!==hero.actor||descriptor.until>match.frame)return false;
 if(op.type==="unitAbilityPoint"&&![op.x,op.y].every(value=>Number.isSafeInteger(value)&&value>=-8192&&value<=8191))return false;
 if(descriptor.itemId){
  const type=op.type==="unitAbilityOrder"?"use":op.type==="unitAbilityTarget"?"useTarget":"usePoint";
  const order={type,actor:op.actor,arg:descriptor.itemSlot,target:op.target??0,x:op.x??0,y:op.y??0};
  return match.ownedInventoryOrder(unit,order);
 }
 const target=match.units.get(op.target);
 if(!cloneReady(match,unit,command,target)||match.tauntTarget(unit,op))return false;
 match.clearOrder(unit);
 unit.idleAggro=false;
 const entry={slot:command,target:op.target??0,x:op.x??0,y:op.y??0,at:null};
 unit.skillState.arcWardenDouble.cast=entry;
 unit.order={type:"ownedSpell",arg:command,target:entry.target,x:entry.x,y:entry.y};
 return true;
}

function castAbility(match,hero,source,slot,order,rank){
 if(slot===0)startFlux(match,hero,source,match.units.get(order.target));
 if(slot===1)startField(match,hero,source,worldPoint(order.x,order.y),rank);
 if(slot===2)startSpark(match,hero,source,worldPoint(order.x,order.y),rank);
 if(slot===3&&hero===source)startDouble(match,hero,rank);
}

function updateOwnedCast(match,hero,unit){
 const metadata=unit.skillState.arcWardenDouble,entry=metadata.cast;
 if(!entry)return;
 const target=match.units.get(entry.target),slot=entry.slot,definition=skill(match,slot);
 if(unit.order?.type!=="ownedSpell"||!cloneReady(match,unit,slot,target)||entry.at!==null&&!unit.skillState.spellCast){
  if(unit.order?.type==="ownedSpell"){match.clearOrder(unit,"invalidated");unit.idleAggro=true;}
  if(unit.animationOverride?.ability===definition.id)delete unit.animationOverride;
  metadata.cast=null;
  return;
 }
 const rank=definition.levels[unit.skills[slot]-1];
 if(entry.at===null){
  const aim=target??worldPoint(entry.x,entry.y);
  if(!match.chase(unit,aim,rank.castRange))return;
  entry.at=match.frame+ticks(match.blueprint(unit).castPointMs+(rank.castTimeMs??0));
  unit.route=[];
  unit.cursor=0;
  unit.facing=Math.round(Math.atan2(aim.y-unit.y,aim.x-unit.x)*1000);
  match.beginSpellCast(unit,{kind:"hero",slot,ability:definition.id,target:entry.target});
  unit.animationOverride={ability:definition.id,sequence:definition.animation,begin:match.frame,until:entry.at,loop:false};
 }
 if(entry.at>match.frame)return;
 metadata.cast=null;
 delete unit.animationOverride;
 match.clearMotion(unit);
 unit.idleAggro=true;
 unit.mana-=rank.mana*100;
 setAbilityCooldown(unit,slot,match.frame,match.frame+ticks(rank.cooldownMs));
 match.emit("cast",{source:unit.id,target:entry.target,skill:slot,ability:definition.id,x:entry.x,y:entry.y});
 match.notifySpellEffect(unit,{kind:"hero",slot,ability:definition.id,target:entry.target});
 castAbility(match,hero,unit,slot,entry,rank);
 match.endSpellCast(unit,"completed");
}

function updateDouble(match,hero,entry){
 const unit=match.units.get(entry.unit),definition=skill(match,3);
 if(!unit)return false;
 if(entry.removeUs!==null){
  if(now(match)<entry.removeUs)return true;
  match.releaseScriptUnit(unit.id,entry.token);
  match.units.delete(unit.id);
  match.unitBodies.invalidate();
  return false;
 }
 while(entry.nextUs<=now(match)){
  entry.nextUs+=definition.periodUs;
  if(++entry.evaluation===definition.ticks||!alive(unit)){finishDouble(match,hero,entry);return true;}
  unit.points=0;
 }
 updateOwnedCast(match,hero,unit);
 return true;
}

function aim(slot,target){
 return {type:"groundCast",arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
}

function doubleOrder(match,hero,target){
 for(const entry of hero.skillState?.arcWarden?.doubles??[]){
  const unit=match.units.get(entry.unit);
  if(!alive(unit)||unit.windup||unit.skillState.arcWardenDouble.cast)continue;
  for(const command of match.ownedAbilities(hero.actor,unit.id)){
   const slot=command.command;
   if(slot>2||!cloneReady(match,unit,slot,target))continue;
   const level=skill(match,slot).levels[command.rank-1];
   if(slot===0&&target.kind==="hero"&&within(unit,target,level.castRange))return {type:"unitAbilityTarget",unit:unit.id,arg:0,target:target.id};
   if(slot===1&&within(unit,target,600))return {type:"unitAbilityPoint",unit:unit.id,arg:1,x:Math.round(unit.x/fixed),y:Math.round(unit.y/fixed)};
   if(slot===2&&within(unit,target,level.castRange))return {type:"unitAbilityPoint",unit:unit.id,arg:2,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  }
 }
 return null;
}

export const arcWardenKit={
 target(slot){return slot===0?"unit":slot===3?"none":"point";},
 canCast(match,hero,slot,target){return slot===0?canFlux(match,hero,target):!target;},
 onCast(match,hero,order,rank){castAbility(match,hero,hero,order.arg,order,rank);},
 onInventorySync:updateSight,
 ownedAbilities,
 ownedAbility(match,hero,unit){return ownedAbilities(match,hero,unit)[0]??null;},
 canOwnedTarget(match,hero,unit,descriptor,target){
  if(descriptor?.itemId||descriptor?.target!=="unit")return;
  if(descriptor.command!==0||descriptor.abilityId!==skill(match,0).id||!target||match.units.get(target.id)!==target)return false;
  return ownedAbilities(match,hero,unit).some(row=>row.command===0)&&cloneReady(match,unit,0,target);
 },
 ownedOrderBusy(match,hero,unit){return Boolean(unit?.order?.type==="ownedSpell"&&unit.ownerHeroId===hero.id&&unit.skillState?.arcWardenDouble?.cast);},
 onOwnedAbilityOrder:startOwned,
 modifyUnitStats(match,hero,unit,stats){
  if(unit.kind!=="summoned"||unit.ownerHeroId!==hero.id)return stats;
  if(unit.skillState?.arcWardenDouble)return match.stats({...unit,kind:"hero",key:hero.key,actor:hero.actor});
  const definition=skill(match,2);
  if(unit.key!==definition.unit)return stats;
  return {...stats,speed:Math.round(definition.step*1000000/definition.flightUs)};
 },
 modifySummonDamage(match,hero,source,target,amount,type){
  return type==="magic"&&target.skillState?.arcWardenDouble?Math.floor(amount*75/100):amount;
 },
 onUnitDeath(match,killer,victim){
  for(const hero of match.players){
   const current=hero?.skillState?.arcWarden;
   if(!current)continue;
   for(const entry of current.fluxes)if(entry.target===victim.id)endFlux(match,hero,entry);
   for(const entry of current.sparks)if(!entry.done&&entry.target===victim.id)endSpark(match,entry);
   for(const entry of current.doubles)if(entry.unit===victim.id)finishDouble(match,hero,entry);
  }
 },
 onTick(match,hero){
  const current=hero.skillState?.arcWarden;
  if(!current)return;
  if(current.doubles.length)current.doubles=current.doubles.filter(entry=>updateDouble(match,hero,entry));
  if(current.fluxes.length)current.fluxes=current.fluxes.filter(entry=>updateFlux(match,hero,entry));
  if(current.fields.length)current.fields=current.fields.filter(entry=>updateField(match,hero,entry));
  if(current.sparks.length)current.sparks=current.sparks.filter(entry=>updateSpark(match,entry));
  if(current.effects.length)current.effects=current.effects.filter(entry=>{
   const target=match.units.get(entry.target);
   if(target){entry.x=target.x;entry.y=target.y;}
   return entry.until===null||entry.until>match.frame;
  });
 },
 visuals(match,hero){return (hero.skillState?.arcWarden?.effects??[]).filter(entry=>entry.until===null||entry.until>match.frame).map(entry=>visual(match,hero,entry));},
 aiOrder(match,hero,target){
  if(!alive(target)||!match.visibleTo(hero.team,target))return null;
  if(target.kind==="hero"){
   if(match.canCast(hero,3)&&within(hero,target,700))return {type:"cast",arg:3};
   if(match.canCast(hero,0,target)&&within(hero,target,match.rank(hero,0).castRange))return {type:"cast",arg:0,target:target.id};
  }
  if(match.canCast(hero,1)&&within(hero,target,650))return aim(1,hero);
  if(match.canCast(hero,2)&&within(hero,target,match.rank(hero,2).castRange))return aim(2,target);
  return doubleOrder(match,hero,target);
 },
};
