import {fixed} from "../navigation.mjs";
import {ticks,worldPoint} from "../simulation-units.mjs";
import {applyStun,applyPause,removePause} from "../status.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit} from "../spell-protection.mjs";
import {launchSpellProjectile} from "../spell-projectiles.mjs";
import {stoneSkinDamage} from "../native-damage.mjs";

const now=match=>match.frame*50000;
const skill=(match,slot)=>match.data.abilities[match.data.heroes.clockwerk.abilities[slot]];
const upgraded=(match,hero)=>hero.inventory.some(item=>item&&skill(match,3).scepter.itemIds.includes(item.id));
const alive=unit=>Boolean(unit&&unit.hp>0&&!unit.removed);
const squared=(first,other)=>(first.x-other.x)**2+(first.y-other.y)**2;
const within=(a,b,radius)=>squared(a,b)<=(radius*fixed)**2;
const squareDistance=(a,b)=>Math.max(Math.abs(a.x-b.x),Math.abs(a.y-b.y));
const inside=(a,b,d)=>squareDistance(a,b)<=d*fixed;
const rawType=(match,unit)=>match.blueprint(unit).type??match.blueprint(unit).id??unit.key;
const integer=(unit,key)=>unit.skillState?.nativeIntegers?.[key]??unit.nativeIntegers?.[key]??0;

function state(hero){
 hero.skillState??={};
 return hero.skillState.clockwerk??={serial:0,batteries:[],rings:[],shocks:[],flashes:[],flares:[],hooks:[],effects:[]};
}

function setInteger(unit,key,value){
 unit.skillState??={};
 unit.skillState.nativeIntegers??={};
 unit.skillState.nativeIntegers[key]=value;
}

function eligible(match,unit,definition,allowAncient=false){
 if(!alive(unit)||unit.kind==="structure"||isLocustUnit(match,unit)||hasUnitAbility(match,unit,definition.excludedMarker))return false;
 const type=match.blueprint(unit);
 if(type.targetTypes?.includes("structure")||type.unitTypes?.includes("structure"))return false;
 return allowAncient||!(unit.ancient||type.unitTypes?.includes("ancient"))||definition.allowedAncientTypes.includes(type.type??type.id);
}

function randomTarget(match,candidates){
 if(!candidates.length)return null;
 candidates.sort((a,b)=>a.id-b.id);
 return candidates[match.random(0,candidates.length-1)];
}

function bounded(match,x,y,margin){
 const [left,bottom,right,top]=match.data.globalEntry.rect.boundsFixed256;
 return {x:Math.max(left+margin*fixed,Math.min(right-margin*fixed,x)),y:Math.max(bottom+margin*fixed,Math.min(top-margin*fixed,y))};
}

function basis(source,point){
 const angle=Math.atan2(point.y-source.y,point.x-source.x);
 return {cos:Math.round(Math.cos(angle)*1000000),sin:Math.round(Math.sin(angle)*1000000),facing:Math.round(angle*1000)};
}

function effect(match,hero,slot,point,art,attachment=art.attachment,durationMs=art.modelDurationMs){
 const current=state(hero);
 current.effects.push({id:++current.serial,slot,target:point.id??0,x:point.x,y:point.y,model:art.model,attachment,
  sequence:art.sequence,begin:match.frame,until:match.frame+ticks(durationMs)});
}

function visual(match,hero,entry){
 const unit=match.units.get(entry.target);
 return {kind:unit?"attachment":"ground",key:"clockwerk:"+hero.id+":"+entry.id,source:hero.id,target:unit?.id??0,
  x:entry.x,y:entry.y,skill:entry.slot,model:entry.model,attachment:entry.attachment,sequence:entry.sequence,loop:false,
  begin:entry.begin,until:entry.until,allowDead:true};
}

function spawn(match,hero,key,point,ability){
 const original=match.data.summonedUnits[key];
 const unit=match.spawnSummoned(hero,original,[point.x/fixed,point.y/fixed],{ability,controllable:false});
 if(key!==skill(match,1).unit)delete unit.definition;
 unit.idleAggro=false;
 unit.skillState??={};
 return unit;
}

function proxy(match,hero,definition,point,rank){
 const id=definition.bolt.ability;
 const unit=spawn(match,hero,definition.bolt.proxy,point,id);
 if(rank){unit.nativeAbilities=[id];unit.skillState.nativeAbilityLevels={[id]:rank.rank};}
 return unit;
}

function boltHit(match,hero,slot,proxy,target,level,due){
 const definition=skill(match,slot),marker=definition.bolt.buff;
 if(!proxy||!alive(target)||target.invulnerable||!isOrganicUnit(match,target)||isMagicImmune(match,target))return;
 const durationMs=target.kind==="hero"?level.stunMs:level.unitStunMs;
 if(applyStun(match,target,durationMs,marker.id)&&!match.data.statuses[marker.id])effect(match,hero,slot,target,marker,marker.attachment,durationMs);
 const raw=level.damageHundredths;
 const amount=match.damage(proxy,target,raw,"magic",{origin:"script",attack:false,ranged:true,attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_MAGIC"});
 match.emit(slot===0?"clockBatteryHit":"clockHookHit",{source:hero.id,carrier:proxy.id,target:target.id,skill:slot,rank:level.rank,sourceAtUs:due,raw,amount});
}

function pulse(match,hero,entry,due){
 const definition=skill(match,0),rank=definition.levels[hero.skills[0]-1];
 const candidates=[];
 for(const unit of match.units.values())if(unit.team!==hero.team&&within(hero,unit,definition.radius)&&eligible(match,unit,definition)&&
  !isMagicImmune(match,unit)&&match.visibleTo(hero.team,unit))candidates.push(unit);
 const target=randomTarget(match,candidates),carrier=proxy(match,hero,definition,hero,target?rank:null);
 effect(match,hero,0,hero,definition.effect);
 match.emit("clockBattery",{source:hero.id,carrier:carrier.id,target:target?.id??0,skill:0,rank:rank.rank,evaluation:entry.evaluation,sourceAtUs:due});
 if(!target||target.invulnerable||!isOrganicUnit(match,target))return;
 const art=definition.projectile;
 const shot=launchSpellProjectile(match,hero,{arg:0,target:target.id},rank,{speed:art.speed,homing:art.homing,disjointable:true,amount:rank.damageHundredths});
 shot.carrier=carrier.id;
 shot.projectile={model:art.model,speed:art.speed,arcBasisPoints:art.arcBasisPoints};
}

function startBattery(match,hero){
 const definition=skill(match,0),entry={evaluation:0,nextUs:now(match)+definition.periodUs};
 state(hero).batteries.push(entry);
 if(definition.explicitFirst)pulse(match,hero,entry,now(match));
}

function updateBattery(match,hero,entry){
 if(!alive(hero))return false;
 const definition=skill(match,0);
 while(entry.nextUs<=now(match)){
  if(++entry.evaluation>definition.lastEvaluation)return false;
  pulse(match,hero,entry,entry.nextUs);
  entry.nextUs+=definition.periodUs;
 }
 return true;
}

function buildRing(match,hero,entry){
 const definition=skill(match,1),rank=definition.levels[hero.skills[1]-1];
 entry.x=hero.x;
 entry.y=hero.y;
 entry.rank=rank.rank;
 entry.units=[];
 entry.seen=false;
 entry.untilUs=entry.nextUs+rank.durationUs;
 entry.nextUs+=definition.periodUs;
 for(const [dx,dy]of definition.offsets){
  const point={x:Math.max(-8192*fixed,Math.min(8192*fixed-1,entry.x+dx*fixed)),y:Math.max(-8192*fixed,Math.min(8192*fixed-1,entry.y+dy*fixed))};
  const unit=spawn(match,hero,definition.unit,point,definition.id);
  unit.hp=rank.hp*100;
  unit.magicImmune=true;
  unit.ancient=true;
  unit.mechanical=true;
  unit.animationOverride={sequence:"stand",loop:true,begin:match.frame,until:Math.ceil((entry.untilUs+definition.periodUs)/50000)};
  const footprint=match.destructibles.createTemporary(definition.footprint,{x:unit.x,y:unit.y,source:unit.id,
   durationMs:(rank.durationUs+definition.periodUs)/1000,facingMilliDegrees:0,variation:0,scaleBasisPoints:10000});
  unit.skillState.cogFootprint=footprint;
  entry.units.push({id:unit.id,x:unit.x,y:unit.y});
  if(match.visibleTo(1-hero.team,unit))entry.seen=true;
 }
 for(const target of match.players){
  if(target&&target.team!==hero.team&&inside(target,entry,definition.trapHalfWidth)&&eligible(match,target,definition)){
   target.x=entry.x;
   target.y=entry.y;
  }
 }
 match.unitBodies.invalidate();
 match.vision.updated=-1;
}

function clearFootprint(match,unit){
 const id=unit?.skillState?.cogFootprint;
 if(!id)return;
 match.destructibles.removeTemporary(id);
 delete unit.skillState.cogFootprint;
}

function clearRing(match,hero,entry){
 const definition=skill(match,1);
 for(const point of entry.units){
  const unit=match.units.get(point.id);
  clearFootprint(match,unit);
  const burst=spawn(match,hero,definition.deathUnit,point,definition.id);
  match.killNoReward(null,burst,"cog-removal");
  match.units.delete(point.id);
 }
 match.unitBodies.invalidate();
 match.vision.updated=-1;
 if(entry.seen)state(hero).flashes.push({x:entry.x,y:entry.y,atUs:entry.nextUs+definition.visionDelayUs});
}

function startShock(match,hero,target,entry,when){
 const definition=skill(match,1);
 let closest=entry.units[0];
 for(const point of entry.units)if(squared(target,point)<squared(target,closest))closest=point;
 const unit=match.units.get(closest.id);
 if(!alive(unit)||integer(unit,definition.spentKey)===1)return;
 setInteger(unit,definition.spentKey,1);
 unit.definition.vertexColor=definition.spentColor.slice(0,3);
 unit.skillState.nativeOpacityByte=definition.spentColor[3];
 const dx=target.x-entry.x,dy=target.y-entry.y;
 const horizontal=Math.abs(dx)>=Math.abs(dy);
 const x=horizontal?Math.sign(dx):0,y=horizontal?0:Math.sign(dy);
 effect(match,hero,1,target,definition.effect);
 setInteger(target,definition.shockKey,1);
 const gap=definition.pushThreshold*fixed-Math.round(Math.hypot(dx,dy));
 if(gap>0){target.x+=x*gap;target.y+=y*gap;match.unitBodies.invalidate();}
 state(hero).shocks.push({target:target.id,rank:entry.rank,x,y,nextUs:when+definition.pushPeriodUs,moves:0});
}

function updateRing(match,hero,entry){
 const definition=skill(match,1);
 if(!entry.units&&entry.nextUs<=now(match))buildRing(match,hero,entry);
 while(entry.nextUs<=now(match)){
  if(entry.nextUs>entry.untilUs){clearRing(match,hero,entry);return false;}
  const due=entry.nextUs;
  entry.nextUs+=definition.periodUs;
  for(const unit of match.units.values()){
   if(unit.team===hero.team||unit.hp<=0||!unit.mana||!inside(unit,entry,definition.outerHalfWidth)||inside(unit,entry,definition.halfWidth)||
    integer(unit,definition.shockKey)===1||!eligible(match,unit,definition)||isMagicImmune(match,unit))continue;
   startShock(match,hero,unit,entry,due);
  }
 }
 return true;
}

function updateShock(match,hero,entry){
 const definition=skill(match,1),target=match.units.get(entry.target);
 if(!target)return false;
 while(entry.nextUs<=now(match)){
  const due=entry.nextUs;
  entry.nextUs+=definition.pushPeriodUs;
  if(++entry.moves>definition.moves){
   setInteger(target,definition.shockKey,2);
   const raw=definition.levels[entry.rank-1].shockHundredths;
   const amount=match.damage(hero,target,raw,"magic",definition.damageProfile),mana=Math.min(target.mana,raw);
   target.mana-=mana;
   match.destructibles.killSquare(target.x,target.y,definition.finishRadius);
   match.emit("clockShock",{source:hero.id,target:target.id,skill:1,rank:entry.rank,amount,raw,mana,sourceAtUs:due});
   return false;
  }
  effect(match,hero,1,{x:target.x,y:target.y},definition.effect,"origin");
  match.destructibles.killSquare(target.x,target.y,definition.clearRadius);
  if(integer(target,definition.fixedKey)!==1){
   match.transport(target,target.x+entry.x*definition.step*fixed,target.y+entry.y*definition.step*fixed);
   match.unitBodies.invalidate();
  }
 }
 return true;
}

function flash(match,hero,entry){
 if(entry.atUs>now(match))return true;
 const definition=skill(match,1),source=match.players.find(unit=>unit&&unit.team!==hero.team);
 if(source)match.reveal(source,entry,definition.visionRadius,definition.visionMs,{ability:definition.id,fly:false});
 return false;
}

function startFlare(match,hero,order){
 const definition=skill(match,2),start=bounded(match,hero.x,hero.y,definition.margin);
 const point=bounded(match,order.x*fixed,order.y*fixed,definition.margin),angle=basis(start,point);
 const unit=spawn(match,hero,definition.unit,start,definition.id);
 unit.facing=angle.facing;
 unit.pathingDisabled=true;
 unit.invulnerable=true;
 state(hero).flares.push({unit:unit.id,point,...angle,nextUs:now(match)+definition.periodUs});
}

function updateFlare(match,hero,entry){
 const definition=skill(match,2),unit=match.units.get(entry.unit);
 if(!alive(unit))return false;
 while(entry.nextUs<=now(match)){
  const due=entry.nextUs;
  entry.nextUs+=definition.periodUs;
  const x=unit.x+Math.round(entry.cos*definition.step*fixed/1000000),y=unit.y+Math.round(entry.sin*definition.step*fixed/1000000);
  Object.assign(unit,bounded(match,x,y,definition.margin));
  if(!within(unit,entry.point,definition.arrival))continue;
  const rank=definition.levels[hero.skills[2]-1];
  match.killNoReward(null,unit,"rocket-flare");
  for(const victim of match.units.values()){
   if(victim.team===hero.team||!within(victim,unit,definition.radius)||!eligible(match,victim,definition)||definition.excludedTypes.includes(rawType(match,victim)))continue;
   match.damage(hero,victim,rank.damageHundredths,"magic",definition.damageProfile);
  }
  for(const [dx,dy]of definition.offsets)effect(match,hero,2,{x:unit.x+dx*fixed,y:unit.y+dy*fixed},definition.effect);
  match.reveal(hero,unit,definition.visionRadius,definition.visionMs,{ability:definition.id,fly:false});
  match.emit("clockFlare",{source:hero.id,skill:2,x:unit.x,y:unit.y,rank:rank.rank,sourceAtUs:due});
  return false;
 }
 match.vision.updated=-1;
 return true;
}

function startHook(match,hero,order,rank){
 const current=state(hero),id=++current.serial,definition=skill(match,3);
 const angle=basis(hero,worldPoint(order.x,order.y));
 const entry={...angle,id,beginUs:now(match),maximum:rank.maximum,step:0,segments:[],mode:"out",target:0,victims:[],token:"clockwerk:"+hero.id+":"+id};
 current.hooks.push(entry);
 match.beginChannel(hero,{ability:rank.nativeAbility??definition.id,slot:3,target:0,durationMs:definition.followThroughMs,animation:definition.animation});
}

function extendHook(match,hero,entry,due){
 const definition=skill(match,3),distance=entry.step*definition.step*fixed;
 const point={x:hero.x+Math.round(entry.cos*distance/1000000),y:hero.y+Math.round(entry.sin*distance/1000000)};
 const radius=entry.step===1?definition.firstRadius:definition.radius;
 const candidates=[];
 for(const unit of match.units.values())if(unit!==hero&&within(unit,point,radius)&&eligible(match,unit,definition,true)&&
   !hasUnitAbility(match,unit,definition.excludedHook))candidates.push(unit);
 const target=randomTarget(match,candidates);
 const head=target||entry.step<=entry.maximum&&entry.step>=entry.maximum-2;
 const unit=spawn(match,hero,head?definition.head:definition.link,point,definition.id);
 unit.facing=entry.facing;
 unit.pathingDisabled=true;
 entry.segments.push({...point,id:unit.id});
 if(!target&&entry.step<=entry.maximum)return;
 entry.mode="back";
 entry.target=target?.id??0;
 if(target&&target.team!==hero.team)applyPause(match,target,{source:hero.id,ability:definition.id,token:entry.token});
 match.emit("clockLatch",{source:hero.id,target:entry.target,step:entry.step,sourceAtUs:due,skill:3});
}

function reelHook(match,hero,entry,due){
 const definition=skill(match,3),point=entry.target?entry.segments.shift():entry.segments.pop();
 match.units.delete(point.id);
 if(entry.target){
  hero.x=point.x;
  hero.y=point.y;
  const radius=entry.segments.length?definition.collideRadius:definition.lastRadius;
  for(const victim of match.units.values()){
   if(victim.team===hero.team||!within(victim,hero,radius)||entry.victims.includes(victim.id)||!eligible(match,victim,definition)||
    hasUnitAbility(match,victim,definition.excludedHook))continue;
   entry.victims.push(victim.id);
   const level=definition.levels[hero.skills[3]-1];
   const carrier=proxy(match,hero,definition,victim,level);
   boltHit(match,hero,3,carrier,victim,level,due);
  }
 }
 match.unitBodies.invalidate();
 match.vision.updated=-1;
 if(entry.segments.length)return true;
 const target=match.units.get(entry.target);
 if(target)removePause(match,target,entry.token);
 match.destructibles.killSquare(hero.x,hero.y,definition.clearRadius);
 match.emit("clockHookEnd",{source:hero.id,target:entry.target,sourceAtUs:due,skill:3});
 return false;
}

function updateHook(match,hero,entry){
 const stepUs=skill(match,3).strokeUs;
 while((entry.step+1)*stepUs<=(now(match)-entry.beginUs)*entry.maximum){
  const due=entry.beginUs+Math.ceil(++entry.step*stepUs/entry.maximum);
  if(entry.mode==="out")extendHook(match,hero,entry,due);
  else if(!reelHook(match,hero,entry,due))return false;
 }
 return true;
}

export const clockwerkKit={
 target(slot){return slot<2?"none":"point";},
 canCast(match,hero,slot,target){return !target&&slot>=0&&slot<4;},
 modifyRank(match,hero,slot,rank){
  if(slot!==3||!rank.rank||!upgraded(match,hero))return rank;
  const id=skill(match,3).scepter.ability;
  return {...rank,...match.data.abilities[id].levels[rank.rank-1],nativeAbility:id,nativeRank:rank.rank};
 },
 abilityPresentation(match,hero,slot){
  if(slot!==3||!upgraded(match,hero))return;
  const version=match.data.abilities[skill(match,3).scepter.ability];
  return {name:skill(match,3).name,description:version.description,icon:version.icon};
 },
 modifyUnitStats(match,hero,unit,stats){
  if(unit.ownerHeroId===hero.id&&unit.key===skill(match,2).unit){
   const definition=skill(match,2);
   return {...stats,speed:Math.round(definition.step*1000000/definition.periodUs)};
  }
  if(unit===hero){
   const moving=hero.skillState?.clockwerk?.hooks.find(entry=>entry.target);
   if(moving)return {...stats,speed:Math.round(skill(match,3).step*moving.maximum*1000000/skill(match,3).strokeUs)};
  }
  return stats;
 },
 modifySummonDamage(match,hero,source,target,amount,type,options){
  const definition=skill(match,1);
  if(target.key!==definition.unit||amount<=0||type!=="physical"||options.damageType&&options.damageType!=="DAMAGE_TYPE_NORMAL")return amount;
  return stoneSkinDamage(amount,definition.block.reduction,definition.block.minimum);
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)startBattery(match,hero);
  if(order.arg===1)state(hero).rings.push({nextUs:now(match)+skill(match,1).placementUs,units:null});
  if(order.arg===2)startFlare(match,hero,order);
  if(order.arg===3)startHook(match,hero,order,rank);
 },
 onImpact(match,hero,target,hit){
  if(hit.skill!==0||!alive(target))return;
  const definition=skill(match,0),carrier=match.units.get(hit.carrier);
  boltHit(match,hero,0,carrier,target,definition.levels[hit.rank-1],now(match));
  effect(match,hero,0,target,definition.projectile);
 },
 onUnitDeath(match,killer,victim){
  if(victim.skillState?.clockwerk)victim.skillState.clockwerk.batteries=[];
  clearFootprint(match,victim);
 },
 onTick(match,hero){
  const current=hero.skillState?.clockwerk;
  if(!current)return;
  if(current.batteries.length)current.batteries=current.batteries.filter(entry=>updateBattery(match,hero,entry));
  if(current.rings.length)current.rings=current.rings.filter(entry=>updateRing(match,hero,entry));
  if(current.shocks.length)current.shocks=current.shocks.filter(entry=>updateShock(match,hero,entry));
  if(current.flashes.length)current.flashes=current.flashes.filter(entry=>flash(match,hero,entry));
  if(current.flares.length)current.flares=current.flares.filter(entry=>updateFlare(match,hero,entry));
  if(current.hooks.length)current.hooks=current.hooks.filter(entry=>updateHook(match,hero,entry));
  if(current.effects.length)current.effects=current.effects.filter(entry=>{
   const target=match.units.get(entry.target);
   if(target){entry.x=target.x;entry.y=target.y;}
   return entry.until>match.frame;
  });
 },
 visuals(match,hero){return (hero.skillState?.clockwerk?.effects??[]).filter(entry=>entry.until>match.frame).map(entry=>visual(match,hero,entry));},
 aiOrder(match,hero,target){
  if(!alive(target)||target.kind==="structure"||!match.visibleTo(hero.team,target)||hero.skillState?.clockwerk?.hooks.length)return null;
  const point=arg=>({type:"groundCast",arg,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
  if(target.kind==="hero"&&match.canCast(hero,1)&&inside(hero,target,skill(match,1).trapHalfWidth))return {type:"cast",arg:1};
  if(match.canCast(hero,0)&&within(hero,target,skill(match,0).radius))return {type:"cast",arg:0};
  if(target.kind==="hero"&&!within(hero,target,400)&&match.canCast(hero,3)&&within(hero,target,match.rank(hero,3).castRange))return point(3);
  if(match.canCast(hero,2))return point(2);
  return null;
 },
};
