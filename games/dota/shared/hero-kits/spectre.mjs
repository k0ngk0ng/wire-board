import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {isPaused}from "../status.mjs";
import {heroIllusionDamage,heroIllusionDefinition}from "../hero-illusions.mjs";
import {castSpell}from "../spells.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune}from "../spell-protection.mjs";

function ability(match,slot){
 const hero=match.data.heroes.spectre;
 return match.data.abilities[slot===5?hero.auxiliaryAbilities[0].abilityId:hero.abilities[slot]];
}
function state(hero){
 hero.skillState??={};
 return hero.skillState.spectre??={sequence:0,daggers:[],paths:[],trails:[],affected:[],phase:null,gates:[],dispersion:false,refunds:[],images:[],effects:[]};
}
function squared(a,b){return (a.x-b.x)**2+(a.y-b.y)**2;}
function within(a,b,distance){return squared(a,b)<=(distance*fixed)**2;}
function alive(unit){return Boolean(unit&&unit.hp>0&&!unit.removed);}
function classified(match,unit,type){return unit.kind===type||unit[type]||match.blueprint(unit).unitTypes?.includes(type);}
function isHero(match,unit){return classified(match,unit,"hero")||Boolean(unit.illusion&&match.data.heroes.spectre.id===unit.key);}
function integer(unit,key){return unit.skillState?.nativeIntegers?.[key]??unit.nativeIntegers?.[key]??0;}
function setInteger(unit,key,value){unit.skillState??={};unit.skillState.nativeIntegers??={};unit.skillState.nativeIntegers[key]=value;}
function addBuff(unit,id){
 unit.skillState??={};
 unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}
function removeBuff(unit,id){
 if(unit.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}
function setAbility(unit,id,rank){
 unit.skillState??={};
 unit.skillState.nativeAbilityLevels??={};
 unit.skillState.nativeAbilityLevels[id]=rank;
 unit.nativeAbilities??=[];
 if(!unit.nativeAbilities.includes(id))unit.nativeAbilities.push(id);
}
function spawn(match,hero,unitId,point,abilityId,options={}){
 const definition=match.data.summonedUnits[unitId];
 const unit=match.spawnSummoned(hero,definition,[point.x/fixed,point.y/fixed],{ability:abilityId,controllable:false,...options});
 delete unit.definition;
 unit.pathingDisabled=true;
 unit.idleAggro=false;
 return unit;
}
function effect(match,hero,slot,unit,ground=false){
 const current=state(hero),art=ability(match,slot).effect;
 const entry={serial:++current.sequence,slot,target:ground?0:unit.id,x:unit.x,y:unit.y,begin:match.frame,until:match.frame+ticks(art.modelDurationMs)};
 current.effects.push(entry);
 match.emit("skillEffect",{source:hero.id,target:entry.target,skill:slot,persistent:true,model:art.model,sequence:art.sequence,attachment:art.attachment,durationMs:art.modelDurationMs,x:Math.round(unit.x/fixed),y:Math.round(unit.y/fixed)});
}
function visuals(match,hero){
 const result=[];
 for(const entry of hero.skillState?.spectre?.effects??[]){
  if(entry.until<=match.frame)continue;
  const target=match.units.get(entry.target),ground=!alive(target),art=ability(match,entry.slot).effect;
  result.push({
   key:["spectre",hero.id,entry.serial].join(":"),kind:ground?"ground":"attachment",source:hero.id,target:ground?0:target.id,
   model:art.model,sequence:art.sequence,attachment:art.attachment,x:ground?entry.x:target.x,y:ground?entry.y:target.y,
   height:0,skill:entry.slot,begin:entry.begin,until:entry.until,allowDead:true,loop:false,
  });
 }
 return result;
}

function clamp(point,limits){
 return {x:Math.max(limits[0]*fixed,Math.min(limits[2]*fixed,point.x)),y:Math.max(limits[1]*fixed,Math.min(limits[3]*fixed,point.y))};
}
function move(point,angle,step,bounds){
 return clamp({x:point.x+Math.round(Math.cos(angle)*step*fixed),y:point.y+Math.round(Math.sin(angle)*step*fixed)},bounds);
}
function phase(match,hero,enabled){
 if(Boolean(hero.pathingDisabled)!==enabled){
  hero.pathingDisabled=enabled;
  match.unitBodies.invalidate();
  if(hero.cursor<hero.route.length){
   const [x,y]=hero.route.at(-1);
   match.go(hero,x/fixed,y/fixed);
  }
 }
 const items=ability(match,0).dropItems;
 for(const item of hero.inventory?.slice(0,6)??[])if(item&&items.includes(item.id)){
  item.dropOnDeath=!enabled;
  if(item.id===items[1])item.droppable=!enabled;
 }
}
function startDagger(match,hero,order){
 const current=state(hero),definition=ability(match,0),target=match.units.get(order.target),origin=clamp(hero,definition.mapBounds);
 const destination=target??worldPoint(order.x,order.y),angle=Math.atan2(destination.y-origin.y,destination.x-origin.x);
 const point=target?null:move(origin,angle,definition.length,definition.mapBounds);
 const missile=spawn(match,hero,definition.projectile,origin,definition.id);
 missile.facing=target?0:Math.round(angle*1000);
 const period=target?definition.periodUs.unit:definition.periodUs.point;
 missile.skillState??={};
 missile.skillState.spectreFlightSpeed=Math.round(definition.step*1000000/period);
 const entry={serial:++current.sequence,missile:missile.id,point,target:target?.id??0,period,nextUs:match.frame*50000+period,angle:Math.round(angle*1000000000),steps:0,hit:[],complete:false};
 if(target)match.retainScriptUnit(target.id,"spectre-dagger:"+missile.id);
 current.daggers.push(entry);
 current.phase={start:match.frame,next:match.frame+ticks(definition.phasePeriodMs)};
 phase(match,hero,true);
}
function shadow(match,hero,point,durationMs){
 const definition=ability(match,0),rank=hero.skills[0];
 const unit=spawn(match,hero,definition.pathUnit,point,definition.id,{durationMs,timedLifeBuff:definition.timedLifeBuff});
 setAbility(unit,definition.positive.id,rank);
 setAbility(unit,definition.negative.id,rank);
 state(hero).paths.push({id:unit.id,rank});
}
function daggerVictim(match,hero,target,definition){
 return target.team!==hero.team&&target.hp>definition.minimumLifeExclusive&&!classified(match,target,"structure")&&!hasUnitAbility(match,target,definition.excludedMarker);
}
function daggerHit(match,hero,target,entry,atUs){
 const definition=ability(match,0),rank=hero.skills[0],raw=definition.levels[rank-1].damageHundredths;
 entry.hit.push(target.id);
 const amount=match.damage(hero,target,raw,"magic",definition.damageProfile);
 if(isHero(match,target)){
  const periodUs=definition.followPeriodMs*1000;
  state(hero).trails.push({target:target.id,x:target.x,y:target.y,startUs:atUs,nextUs:atUs+periodUs,complete:false});
  match.emit("skillSound",{source:hero.id,target:target.id,skill:0,key:definition.soundKey,global:false,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed),z:0});
 }
 match.emit("spectreDaggerHit",{source:hero.id,skill:0,missile:entry.missile,target:target.id,atUs,rank,raw,amount});
}
function endDagger(match,hero,entry){
 entry.complete=true;
 if(entry.target)match.releaseScriptUnit(entry.target,"spectre-dagger:"+entry.missile);
 const missile=match.units.get(entry.missile);
 if(alive(missile))match.killNoReward(hero,missile,"spectre-dagger-arrived");
}
function stepDagger(match,hero,entry,atUs){
 const definition=ability(match,0),missile=match.units.get(entry.missile),point=entry.point??match.units.get(entry.target);
 if(!alive(missile)||!point){endDagger(match,hero,entry);return;}
 const angle=entry.target?Math.atan2(point.y-missile.y,point.x-missile.x):entry.angle/1000000000;
 const next=move(missile,angle,definition.step,definition.mapBounds);
 entry.steps++;
 if(entry.steps%2===0)shadow(match,hero,missile,definition.pathMs);
 const stalled=next.x===missile.x&&next.y===missile.y;
 Object.assign(missile,next,{facing:Math.round(angle*1000)});
 const group=[...match.units.values()].filter(unit=>within(unit,missile,definition.radius)&&!entry.hit.includes(unit.id)&&daggerVictim(match,hero,unit,definition)).sort((a,b)=>a.id-b.id);
 for(const unit of group)daggerHit(match,hero,unit,entry,atUs);
 if(stalled||squared(missile,point)<definition.arrivalSquared*fixed*fixed)endDagger(match,hero,entry);
}
function trailStep(match,hero,entry,atUs){
 const target=match.units.get(entry.target),definition=ability(match,0);
 if(target&&squared(target,entry)>definition.trailSquared*fixed*fixed){
  shadow(match,hero,target,definition.trailMs);
  entry.x=target.x;
  entry.y=target.y;
 }
 if(!target||target.hp<100||atUs-entry.startUs>definition.trailLimitMs*1000)entry.complete=true;
}
function removeAura(target,hero,aura,field){
 const active=target.skillState?.[field];
 if(active)target.skillState[field]=active.filter(value=>value.source!==hero.id||value.ability!==aura.id);
 removeBuff(target,aura.buff);
}
function updateAuras(match,hero,current,definition){
 if(!current.paths.length&&!current.affected.length)return;
 current.paths=current.paths.filter(entry=>{
  const unit=match.units.get(entry.id);
  return alive(unit)&&unit.expires>match.frame;
 });
 const applied=[];
 for(const target of match.units.values()){
  const positive=target===hero||target.illusion&&target.ownerHeroId===hero.id;
  const aura=positive?definition.positive:definition.negative,field=positive?"speedBonuses":"slows";
  let rank=0;
  if(alive(target)&&(positive||target.team!==hero.team&&!classified(match,target,"structure")&&!isLocustUnit(match,target))){
   for(const entry of current.paths)if(entry.rank>rank&&within(match.units.get(entry.id),target,aura.radius))rank=entry.rank;
  }
  if(!rank){
   if(current.affected.includes(target.id))removeAura(target,hero,aura,field);
   continue;
  }
  applied.push(target.id);
  addBuff(target,aura.buff);
  const bonuses=target.skillState[field]??=[];
  let bonus=bonuses.find(value=>value.source===hero.id&&value.ability===aura.id);
  if(!bonus){
   bonus={source:hero.id,ability:aura.id,buff:aura.buff,stackGroup:aura.buff};
   bonuses.push(bonus);
  }
  const level=definition.levels[rank-1];
  bonus.moveBasisPoints=positive?level.speedBasisPoints:level.slowBasisPoints;
  bonus.until=match.frame+2;
 }
 current.affected=applied;
}
function updateDagger(match,hero,current){
 const definition=ability(match,0),now=match.frame*50000;
 for(const entry of current.daggers)while(!entry.complete&&entry.nextUs<=now){
  const atUs=entry.nextUs;
  entry.nextUs+=entry.period;
  stepDagger(match,hero,entry,atUs);
 }
 current.daggers=current.daggers.filter(entry=>!entry.complete);
 for(const entry of current.trails)while(!entry.complete&&entry.nextUs<=now){
  const atUs=entry.nextUs;
  entry.nextUs+=definition.followPeriodMs*1000;
  trailStep(match,hero,entry,atUs);
 }
 current.trails=current.trails.filter(entry=>!entry.complete);
 updateAuras(match,hero,current,definition);
 if(current.phase&&current.phase.next<=match.frame){
  const expired=(match.frame-current.phase.start)*50>definition.phaseLimitMs;
  phase(match,hero,!expired&&hasUnitAbility(match,hero,definition.positive.buff));
  if(expired)current.phase=null;
  else current.phase.next+=ticks(definition.phasePeriodMs);
 }
}

function desolate(match,attacker,target){
 const hero=attacker.kind==="hero"?attacker:attacker.illusion?match.units.get(attacker.ownerHeroId):null;
 if(hero?.key!=="spectre"||!isHero(match,target))return;
 const definition=ability(match,1),rank=attacker===hero?hero.skills[1]:attacker.skillState?.nativeAbilityLevels?.[definition.id];
 if(!rank||integer(attacker,definition.gateKey)===1)return;
 for(const unit of match.units.values()){
  if(unit===target||unit.team!==target.team||unit.hp<=definition.minimumLifeExclusive||!within(target,unit,definition.radius))continue;
  if(!classified(match,unit,"structure")&&!hasUnitAbility(match,unit,definition.excludedMarker))return;
 }
 const raw=definition.levels[rank-1].damageHundredths,amount=match.damage(attacker,target,raw,"pure",definition.damageProfile);
 effect(match,hero,1,target);
 setInteger(attacker,definition.gateKey,1);
 state(hero).gates.push({id:attacker.id,until:match.frame+ticks(definition.gateMs)});
 match.emit("spectreDesolate",{source:attacker.id,owner:hero.id,skill:1,target:target.id,rank,raw,amount});
}
function dispersion(match,source,hero,amount){
 const current=hero.skillState?.spectre;
 if(!current?.dispersion)return;
 const definition=ability(match,2);
 const entry={amount:0};
 current.refunds.push(entry);
 if(amount<=definition.minimumExclusive||amount>=definition.maximumExclusive||hasUnitAbility(match,hero,definition.blockedBy))return;
 const portion=Math.floor(amount*definition.levels[hero.skills[2]-1].basisPoints/10000);
 if(hero.hp>100){
  const missing=hero.maxHp-hero.hp;
  if(portion<=missing)hero.hp+=portion;
  else if(portion>=hero.hp){hero.hp=hero.maxHp;entry.amount=portion-missing;}
  else entry.amount=portion;
 }
 const group=[...match.units.values()].filter(unit=>alive(unit)&&unit.team!==hero.team&&within(hero,unit,definition.radius)&&
  !classified(match,unit,"structure")&&!hasUnitAbility(match,unit,definition.excludedMarker)&&
  (!classified(match,unit,"ancient")||definition.ancientExceptions.includes(match.blueprint(unit).id))).sort((a,b)=>a.id-b.id);
 for(const target of group){
  const distance=Math.round(Math.sqrt(squared(hero,target)))-definition.distanceOffset*fixed;
  if(distance>=definition.endRange*fixed)continue;
  const raw=distance<definition.fullRange*fixed?portion:Math.floor(portion*(definition.endRange*fixed-distance)/(definition.falloff*fixed));
  const dealt=match.damage(hero,target,raw,"pure",definition.damageProfile);
  effect(match,hero,2,target);
  match.emit("spectreDispersion",{source:hero.id,target:target.id,skill:2,original:amount,portion,raw,amount:dealt});
 }
}
function refund(match,source,hero){
 const entry=hero.skillState?.spectre?.refunds.pop();
 if(entry?.amount&&hero.hp>0)hero.hp=Math.min(hero.maxHp,hero.hp+entry.amount);
}

function grantReality(match,hero){setAbility(hero,ability(match,5).id,1);}
function createImage(match,hero,target,rank,definition){
 const caster=spawn(match,hero,definition.proxy,target,definition.image);
 setAbility(caster,definition.image,rank.rank);
 const appearance=heroIllusionDefinition(match,hero,rank);
 appearance.moveSpeed=definition.speed;
 const image=match.spawnSummoned(hero,appearance,[target.x/fixed,target.y/fixed],{ability:definition.id,durationMs:rank.imageMs,timedLifeBuff:definition.buff,controllable:false});
 Object.assign(image,{hp:hero.hp,maxHp:hero.maxHp,illusion:true,pathingDisabled:true,idleAggro:false,properName:hero.properName});
 image.skillState.nativeOpacityByte=definition.initialAlpha;
 image.skillState.spectreImage={target:target.id,rank:rank.rank,incomingBasisPoints:rank.incomingBasisPoints};
 if(hero.skills[1])setAbility(image,ability(match,1).id,hero.skills[1]);
 const entry={id:image.id,target:target.id,evaluations:0,next:match.frame+ticks(definition.periodMs)};
 state(hero).images.push(entry);
 effect(match,hero,3,image,true);
 match.emit("spectreImage",{source:hero.id,skill:3,proxy:caster.id,target:target.id,id:image.id,order:definition.orderId});
}
function haunt(match,hero,rank){
 const definition=ability(match,3),[left,bottom,right,top]=match.data.globalEntry.rect.boundsFixed256;
 grantReality(match,hero);
 const group=[...match.units.values()].filter(unit=>unit.team!==hero.team&&isHero(match,unit)&&unit.x>=left&&unit.x<=right&&unit.y>=bottom&&unit.y<=top).sort((a,b)=>a.id-b.id);
 for(const target of group)createImage(match,hero,target,rank,definition);
 if(group.length)match.emit("skillSound",{source:hero.id,skill:3,key:definition.soundKey,global:true});
 match.unitBodies.invalidate();
 match.vision.update(match,true);
}
function updateImages(match,hero,current){
 const definition=ability(match,3);
 for(const entry of [...current.images]){
  const image=match.units.get(entry.id),target=match.units.get(entry.target);
  if(!alive(image))continue;
  const timer=entry.next<=match.frame;
  if(timer){
   entry.next+=ticks(definition.periodMs);
   entry.evaluations++;
  }
  if(isPaused(match,image)||!alive(target))continue;
  if(timer&&entry.evaluations===definition.attackEvaluation)image.skillState.nativeOpacityByte=definition.activeAlpha;
  if(!match.visibleTo(hero.team,target)){
   if(image.order?.type==="attack"||image.order?.type==="move")match.clearOrder(image);
   continue;
  }
  if(entry.evaluations>=definition.attackEvaluation){
   if(timer)match.forceAttack(image,target);
  }else if(image.x!==target.x||image.y!==target.y){
   image.order={type:"move",x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
   match.go(image,target.x/fixed,target.y/fixed);
  }
 }
}
function reality(match,hero,order){
 const spell=ability(match,5),haunting=ability(match,3),point=worldPoint(order.x,order.y);
 let image=null;
 for(const entry of state(hero).images){
  const unit=match.units.get(entry.id);
  if(!alive(unit)||unit.ownerHeroId!==hero.id||!hasUnitAbility(match,unit,haunting.buff))continue;
  if(!image||squared(unit,point)<squared(image,point))image=unit;
 }
 if(!image){
  const error=spell.error;
  match.emit("interfaceError",{source:hero.id,target:hero.id,skill:5,audienceActor:hero.actor,text:error.text,color:error.color,lifetimeMs:error.lifetimeMs,nativePositionHundredths:error.nativePositionHundredths});
  match.emit("skillSound",{source:hero.id,skill:5,key:error.sound,global:true,audienceActor:hero.actor});
  return;
 }
 const target=match.units.get(image.skillState.spectreImage.target),{x,y}=image;
 match.killNoReward(hero,image,"spectre-reality");
 hero.x=x;
 hero.y=y;
 match.unitBodies.invalidate();
 match.vision.update(match,true);
 match.emit("cameraPan",{source:hero.id,audienceActor:hero.actor,x:Math.round(x/fixed),y:Math.round(y/fixed),minimumDistance:spell.cameraDistance});
 if(alive(target)&&match.visibleTo(hero.team,target))match.forceAttack(hero,target);
 match.emit("spectreReality",{source:hero.id,target:target?.id??0,skill:5,image:image.id,x,y});
}
function onUnitDeath(match,killer,unit){
 for(const hero of match.players){
  const current=hero?.skillState?.spectre;
  if(!current)continue;
  current.images=current.images.filter(entry=>entry.id!==unit.id);
  for(const entry of [...current.images])if(entry.target===unit.id){
   const image=match.units.get(entry.id);
   if(alive(image))match.killNoReward(hero,image,"spectre-target-died");
  }
 }
}
function onTick(match,hero){
 const current=hero.skillState?.spectre;
 if(!current)return;
 if(current.phase||current.paths.length||current.affected.length||current.daggers.length||current.trails.length)updateDagger(match,hero,current);
 if(current.images.length)updateImages(match,hero,current);
 current.gates=current.gates.filter(entry=>{
  if(entry.until>match.frame)return true;
  const attacker=match.units.get(entry.id);
  if(attacker)setInteger(attacker,ability(match,1).gateKey,2);
  return false;
 });
 for(const entry of current.effects){
  const target=match.units.get(entry.target);
  if(target){entry.x=target.x;entry.y=target.y;}
 }
 current.effects=current.effects.filter(entry=>entry.until>match.frame);
}

export const spectreKit={
 target(slot){return ["unit-or-point","passive","passive","none",null,"point"][slot];},
 abilityAvailable(match,hero,slot){return slot!==5||hero.skills[3]>0&&hasUnitAbility(match,hero,ability(match,5).id);},
 canCast(match,hero,slot,target){
  if(slot===3||slot===5)return !target;
  if(slot!==0)return false;
  return !target||alive(target)&&isHero(match,target)&&target.team!==hero.team&&!target.invulnerable&&!isMagicImmune(match,target)&&match.visibleTo(hero.team,target);
 },
 onLearn(match,hero,slot){
  if(hero.illusion||hero.isIllusion||hero.skills[slot]!==1)return;
  if(slot===2)state(hero).dispersion=true;
  if(slot===3)grantReality(match,hero);
 },
 controlOrder(match,hero,order){
  if(order.type!=="groundCast"||order.arg!==5)return;
  if(!match.canCast(hero,5)||![order.x,order.y].every(value=>Number.isSafeInteger(value)&&value>=-8192&&value<=8191))return false;
  match.clearOrder(hero);
  match.beginSpellCast(hero,{kind:"hero",slot:5,ability:ability(match,5).id,target:0});
  castSpell(match,hero,order);
  return true;
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)startDagger(match,hero,order);
  if(order.arg===3)haunt(match,hero,rank);
  if(order.arg===5)reality(match,hero,order);
 },
 onAttackStart:desolate,
 onBeforeLifeDamage:dispersion,
 onDamage:refund,
 modifyUnitStats(match,owner,unit,stats){
  const speed=unit.skillState?.spectreFlightSpeed;
  return speed&&unit.ownerHeroId===owner.id?{...stats,speed}:stats;
 },
 modifySummonDamage(match,owner,source,target,amount,type){
  const image=target.skillState?.spectreImage;
  return image?heroIllusionDamage(amount,type,image.incomingBasisPoints):amount;
 },
 aiOrder(match,hero,target){
  if(!alive(target)||target.team===hero.team||!match.visibleTo(hero.team,target))return null;
  if(isHero(match,target)&&match.canCast(hero,5)&&!within(hero,target,match.stats(hero).range+target.radius)){
   const pair=hero.skillState?.spectre?.images.find(entry=>entry.target===target.id),image=match.units.get(pair?.id);
   if(alive(image)&&within(image,target,match.stats(hero).range+target.radius))return {actor:hero.actor,type:"groundCast",arg:5,x:Math.round(image.x/fixed),y:Math.round(image.y/fixed)};
  }
  if(isHero(match,target)&&match.canCast(hero,3))return {actor:hero.actor,type:"cast",arg:3,target:0};
  if(match.canCast(hero,0,target)&&within(hero,target,match.rank(hero,0).castRange))return {actor:hero.actor,type:"cast",arg:0,target:target.id};
  if(match.canCast(hero,0)&&within(hero,target,match.rank(hero,0).castRange)&&!classified(match,target,"structure"))return {actor:hero.actor,type:"groundCast",arg:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  return null;
 },
 onUnitDeath,
 onTick,
 visuals,
};
