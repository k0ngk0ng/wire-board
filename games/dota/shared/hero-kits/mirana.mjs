import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {applyStun,isHexed,isPaused,setFlyHeight}from "../status.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune,nativeTargetClassAllowed}from "../spell-protection.mjs";

const key="mirana";
const frameUs=50000;
const origin={x:0,y:0};
const pointOrders=new Set(["move","attackMove","patrol","groundCast","usePoint"]);
const targetOrders=new Set(["attack","pickup","useTarget"]);
const directOrders=new Set(["hold","stop","cast","use","abilityOrder"]);

function state(hero){
 hero.skillState??={};
 return hero.skillState.mirana??={serial:0,stars:[],arrows:[],leap:null,auras:[],shadow:null,effects:[],lastOrder:null,nextOrderCheck:0,shots:0,heroHits:0};
}

function ability(match,slot){return match.data.abilities[match.data.heroes[key].abilities[slot]];}
function squared(a,b){const x=a.x-b.x,y=a.y-b.y;return x*x+y*y;}
function within(a,b,radius){return squared(a,b)<=(radius*fixed)**2;}
function isHero(match,unit){return unit.kind==="hero"||match.blueprint(unit).unitTypes?.includes("hero");}
function structure(match,unit){return unit.kind==="structure"||match.blueprint(unit).unitTypes?.includes("structure");}
function units(match){return [...match.units.values()].sort((a,b)=>a.id-b.id);}
function direction(angle,distance){
 const length=distance*fixed;
 return {x:Math.round(length*Math.cos(angle)),y:Math.round(length*Math.sin(angle))};
}
function clip(point,bounds){
 return {x:Math.max(bounds[0]*fixed,Math.min(bounds[2]*fixed,point.x)),y:Math.max(bounds[1]*fixed,Math.min(bounds[3]*fixed,point.y))};
}
function nextPoint(point,delta,bounds){return clip({x:point.x+delta.x,y:point.y+delta.y},bounds);}

function setLevel(unit,id,rank){
 unit.skillState??={};unit.skillState.nativeAbilityLevels??={};unit.nativeAbilities??=[];
 if(rank){
  unit.skillState.nativeAbilityLevels[id]=rank;
  if(!unit.nativeAbilities.includes(id))unit.nativeAbilities.push(id);
 }else{
  delete unit.skillState.nativeAbilityLevels[id];
  unit.nativeAbilities=unit.nativeAbilities.filter(value=>value!==id);
 }
}

function effect(match,hero,target,slot,art,durationMs,sequence=art.sequence){
 const current=state(hero);
 const until=match.frame+ticks(durationMs??art.nativeSequences[sequence].durationMs);
 current.effects.push({serial:++current.serial,target:target.id,slot,model:art.model,attachment:art.attachment,sequence,begin:match.frame,until,x:target.x,y:target.y});
}

function starEnemies(match,hero,definition,radius){
 return units(match).filter(unit=>unit.hp>0&&unit.team!==hero.team&&within(hero,unit,radius)&&!unit.hidden&&!structure(match,unit)&&!isLocustUnit(match,unit)&&!hasUnitAbility(match,unit,definition.excludedMarker)&&match.visibleTo(hero.team,unit));
}

function pickSecond(match,hero,definition){
 const eligible=starEnemies(match,hero,definition,definition.secondRadius);
 return eligible.length?eligible[match.random(0,eligible.length-1)].id:0;
}

function starfall(match,hero){
 const definition=ability(match,0);
 const targets=starEnemies(match,hero,definition,definition.scanRadius).filter(unit=>within(hero,unit,definition.radius));
 for(const target of targets)effect(match,hero,target,0,definition.targetArt);
 effect(match,hero,hero,0,definition.caster,definition.retargetMs);
 const first=match.frame+ticks(definition.firstMs),second=match.frame+ticks(definition.retargetMs);
 state(hero).stars.push({targets:targets.map(unit=>unit.id),target:pickSecond(match,hero,definition),first,second,final:second+ticks(definition.secondDelayMs)});
}

function starHit(match,hero,definition,id,wave){
 const target=match.units.get(id),rank=definition.levels[hero.skills[0]-1];
 if(!target||target.hp<=0||!rank)return;
 const rawHundredths=wave===1?rank.damageHundredths:rank.secondDamageHundredths;
 const amount=match.damage(hero,target,rawHundredths,"magic",definition.damageProfile);
 match.emit("miranaStarfallHit",{source:hero.id,target:id,skill:0,wave,rank:rank.rank,rawHundredths,amount});
}

function updateStars(match,hero,entry){
 const definition=ability(match,0);
 if(match.frame===entry.first)for(const id of entry.targets)starHit(match,hero,definition,id,1);
 if(match.frame===entry.second){
  if(!(match.units.get(entry.target)?.hp>0))entry.target=pickSecond(match,hero,definition);
  const target=match.units.get(entry.target);
  if(definition.caster.nativeSequences.death)effect(match,hero,hero,0,definition.caster,null,"death");
  if(target)effect(match,hero,target,0,definition.targetArt);
  match.emit("miranaSecondStar",{source:hero.id,target:entry.target,skill:0});
 }
 if(match.frame<entry.final)return true;
 starHit(match,hero,definition,entry.target,2);
 return false;
}

function updateArrowSight(match,hero,entry,definition){
 const proxy=definition.proxy,live=!entry.deathUs;
 const existing=match.reveals.find(value=>value.proxy===entry.id&&value.ability===definition.id);
 if(live){
  const row=existing??{source:hero.id,team:hero.team,ability:definition.id,proxy:entry.id,from:entry.begin,fly:proxy.movementType==="fly"};
  Object.assign(row,{x:entry.x,y:entry.y,until:match.frame+2,radius:proxy.sight[match.isNight()?"night":"day"]});
  if(!existing)match.reveals.push(row);
 }else if(existing)match.reveals=match.reveals.filter(value=>value!==existing);
 match.vision.update(match,true);
}

function launchArrow(match,hero,order){
 const definition=ability(match,1),start=clip(hero,definition.bounds);
 const angle=Math.atan2(order.y*fixed-start.y,order.x*fixed-start.x);
 const entry={id:match.nextId++,start,...start,begin:match.frame,delta:direction(angle,definition.step),destination:nextPoint(start,direction(angle,definition.distance),definition.bounds),facing:Math.round(angle*1000),nextUs:match.frame*frameUs+definition.periodUs,evaluations:0,deathUs:0};
 const current=state(hero);
 current.arrows.push(entry);
 current.shots++;
 updateArrowSight(match,hero,entry,definition);
 match.emit("miranaArrowLaunch",{source:hero.id,skill:1,proxy:entry.id,shots:current.shots});
}

function firstContact(match,hero,entry,definition){
 let chosen;
 for(const target of match.units.values()){
  if(target.hp<=definition.minLifeHundredths||target.team===hero.team||target.hidden||!within(entry,target,definition.radius)||structure(match,target)||isLocustUnit(match,target))continue;
  if(definition.excludedMarkers.some(id=>hasUnitAbility(match,target,id)))continue;
  if(!chosen||target.id<chosen.id)chosen=target;
 }
 return chosen;
}

function arrowHit(match,hero,target,entry,before,definition,atUs){
 const stun=definition.stun,rank=definition.levels[hero.skills[1]-1];
 const distanceSquared=squared(before,entry.start);
 let tier=0;
 while(tier<definition.maxLevel&&distanceSquared>=((tier+1)*definition.distancePerLevel*fixed)**2)tier++;
 const nativeRank=Math.max(1,tier);
 const proxy=match.spawnSummoned(target,stun.proxy,[before.x/fixed,before.y/fixed],{ability:stun.id});
 proxy.idleAggro=false;
 setLevel(proxy,stun.id,nativeRank);
 const duration=(isHero(match,target)?stun.heroMs:stun.unitMs)[nativeRank-1];
 const accepted=!isMagicImmune(match,target)&&nativeTargetClassAllowed(match,target,stun,nativeRank);
 const stunMs=accepted&&applyStun(match,target,duration,stun.buff.id)?duration:0;
 if(isHero(match,target))state(hero).heroHits++;
 const rawHundredths=rank.damageHundredths+(tier-1)*definition.bonusHundredths;
 const amount=match.damage(hero,target,rawHundredths,"magic",definition.damageProfile);
 match.emit("miranaArrowHit",{source:hero.id,target:target.id,skill:1,proxy:proxy.id,arrow:entry.id,ownerActor:proxy.ownerActor,rank:rank.rank,tier,nativeRank,rawHundredths,amount,stunMs,heroHits:state(hero).heroHits,atUs});
}

function updateArrow(match,hero,entry){
 const definition=ability(match,1),time=match.frame*frameUs;
 if(entry.deathUs)return time<entry.deathUs+definition.proxy.deathMs*1000;
 while(entry.nextUs<=time){
  const atUs=entry.nextUs,before={x:entry.x,y:entry.y};
  entry.nextUs+=definition.periodUs;
  entry.evaluations++;
  Object.assign(entry,nextPoint(entry,entry.delta,definition.bounds));
  const target=firstContact(match,hero,entry,definition);
  if(target)arrowHit(match,hero,target,entry,before,definition,atUs);
  if(target||squared(entry,entry.destination)<definition.endSquared*fixed*fixed){
   entry.deathUs=atUs;
   match.emit("miranaArrowEnd",{source:hero.id,target:target?.id??0,skill:1,proxy:entry.id,x:entry.x,y:entry.y,evaluations:entry.evaluations,atUs});
   break;
  }
 }
 updateArrowSight(match,hero,entry,definition);
 return true;
}

function aura(match,hero,rank,definition){
 const current=state(hero),bonus=definition.bonus;
 for(const unit of units(match)){
  if(unit.team!==hero.team||unit.hidden||!isHero(match,unit)||!within(hero,unit,definition.radius))continue;
  const proxy=match.spawnSummoned(unit,bonus.proxy,[0,0],{ability:bonus.id,durationMs:definition.durationMs,timedLifeBuff:definition.timedLifeBuff});
  proxy.idleAggro=false;
  setLevel(proxy,bonus.id,rank.rank);
  current.auras.push({proxy:proxy.id,actor:proxy.ownerActor,rank:rank.rank,begin:match.frame,until:proxy.expires,targets:[]});
 }
 updateAuras(match,hero);
}

function updateAuras(match,hero){
 const current=state(hero),definition=ability(match,2),bonus=definition.bonus,buff=bonus.buff.id;
 const applied=new Set();
 for(const entry of current.auras){
  const proxy=match.units.get(entry.proxy),rank=definition.levels[entry.rank-1];
  const previous=entry.targets;
  entry.targets=[];
  if(entry.until>match.frame&&proxy?.hp>0){
   for(const target of match.units.values()){
    if(target.hp<=0||target.hidden||target.team!==hero.team||(target.ownerActor??target.actor)!==entry.actor||!isHero(match,target)||applied.has(target.id))continue;
    applied.add(target.id);entry.targets.push(target.id);
    if(previous.includes(target.id))continue;
    target.skillState??={};target.skillState.buffs??=[];target.skillState.speedBonuses??=[];
    if(!target.skillState.buffs.includes(buff))target.skillState.buffs.push(buff);
    target.skillState.speedBonuses.push({source:entry.proxy,ability:bonus.id,buff,until:entry.until,moveBasisPoints:rank.moveBasisPoints,attackBasisPoints:rank.attackBasisPoints});
   }
  }
  for(const id of previous)if(!entry.targets.includes(id)){
   const target=match.units.get(id);
   if(!target)continue;
   target.skillState.speedBonuses=target.skillState.speedBonuses.filter(value=>value.source!==entry.proxy||value.ability!==bonus.id);
   if(!target.skillState.speedBonuses.some(value=>value.buff===buff))target.skillState.buffs=target.skillState.buffs.filter(id=>id!==buff);
  }
 }
 current.auras=current.auras.filter(entry=>entry.until>match.frame&&match.units.get(entry.proxy)?.hp>0);
}

function startLeap(match,hero,rank){
 const definition=ability(match,2),current=state(hero),angle=hero.facing/1000;
 const end=nextPoint(hero,direction(angle,rank.distance),definition.bounds);
 const distance=Math.round(Math.sqrt(squared(hero,end)));
 aura(match,hero,rank,definition);
 match.emit("skillSound",{source:hero.id,skill:2,key:"miranaLeap",x:Math.round(hero.x/fixed),y:Math.round(hero.y/fixed)});
 if(distance<=definition.minimumDistance*fixed)return;
 const step=definition.step*fixed,maximum=Math.ceil(distance/step)+1;
 const until=match.frame+Math.ceil(maximum*definition.periodUs/frameUs);
 current.leap={distance,remaining:distance,delta:direction(angle,definition.step),facing:hero.facing,nextUs:match.frame*frameUs+definition.periodUs,steps:0};
 hero.pathingDisabled=true;hero.idleAggro=false;
 hero.animationOverride={sequence:definition.sequence,begin:match.frame,until};
 match.unitBodies.invalidate();
 match.emit("miranaLeap",{source:hero.id,skill:2,rank:rank.rank,distance,fromX:hero.x,fromY:hero.y});
}

function land(match,hero,entry,atUs){
 const current=state(hero),order=current.lastOrder;
 current.leap=null;
 hero.pathingDisabled=false;hero.idleAggro=true;
 delete hero.animationOverride;
 setFlyHeight(match,hero,0);
 match.unitBodies.invalidate();
 match.clearMotion(hero);
 match.emit("miranaLanded",{source:hero.id,skill:2,x:hero.x,y:hero.y,atUs,steps:entry.steps});
 if(hero.hp>0&&order)match.executeCommand({actor:hero.actor,...order});
}

function updateLeap(match,hero,entry){
 const definition=ability(match,2);
 while(entry.nextUs<=match.frame*frameUs){
  const atUs=entry.nextUs;
  entry.nextUs+=definition.periodUs;
  const covered=entry.distance-entry.remaining;
  const heightNumerator=Math.min(covered,entry.remaining)*definition.height*2;
  setFlyHeight(match,hero,Math.max(0,heightNumerator)/entry.distance);
  Object.assign(hero,nextPoint(hero,entry.delta,definition.bounds));
  hero.facing=entry.facing;
  entry.steps++;entry.remaining-=definition.step*fixed;
  if(covered!==0&&heightNumerator<entry.distance){land(match,hero,entry,atUs);break;}
 }
}

function rememberOrder(match,hero,op){
 if(!hero.skills[2]||op.type==="cast"&&op.arg===2)return;
 const current=state(hero),point=pointOrders.has(op.type);
 if(!point&&!directOrders.has(op.type)&&!targetOrders.has(op.type))return;
 if(isPaused(match,hero)||isHexed(match,hero))return;
 if(point){
  const distance=ability(match,2).resumeDistance;
  if(current.leap||!within(hero,{x:op.x*fixed,y:op.y*fixed},distance)){
   current.lastOrder={type:op.type,x:op.x,y:op.y,arg:op.arg??0};
  }else current.lastOrder=null;
 }else current.lastOrder=null;
 if(current.leap)return true;
}

function shadow(match,hero,rank){
 const current=state(hero),definition=ability(match,3),id=definition.invisibility.id;
 const until=match.frame+ticks(definition.durationMs),fade=ticks(rank.fadeMs);
 const members=[];
 for(const target of units(match)){
  if(target.team!==hero.team||target.hidden||!isHero(match,target)||!within(origin,target,definition.radius))continue;
  setLevel(target,id,rank.rank);
  target.skillState.invisibility??=[];
  target.skillState.invisibility=target.skillState.invisibility.filter(entry=>entry.ability!==id);
  target.skillState.invisibility.push({source:hero.id,ability:id,enabled:false,until,fade,ready:match.frame+fade});
  members.push(target.id);
  effect(match,hero,target,3,definition.effect);
 }
 current.shadow={until,members};
 match.emit("miranaShadow",{source:hero.id,skill:3,rank:rank.rank,until,members});
}

function revealMember(match,unit){
 const entry=unit.skillState?.invisibility?.find(value=>value.ability===ability(match,3).invisibility.id);
 if(!entry)return;
 entry.enabled=false;
 entry.ready=match.frame+entry.fade;
}

function updateShadow(match,hero,entry){
 const id=ability(match,3).invisibility.id;
 for(const targetId of entry.members){
  const target=match.units.get(targetId);
  if(!target)continue;
  const active=target.skillState?.invisibility?.find(value=>value.ability===id&&value.source===hero.id);
  if(match.frame>=entry.until){
   setLevel(target,id,0);
   if(active)target.skillState.invisibility=target.skillState.invisibility.filter(value=>value!==active);
  }else if(active){
   if(target.hp<=0)active.ready=match.frame+active.fade;
   active.enabled=target.hp>0&&active.ready<=match.frame&&hasUnitAbility(match,target,id);
  }
 }
 if(match.frame>=entry.until)state(hero).shadow=null;
}

function tick(match,hero){
 const current=hero.skillState?.mirana;
 if(!current)return;
 if(current.stars.length)current.stars=current.stars.filter(entry=>updateStars(match,hero,entry));
 if(current.arrows.length)current.arrows=current.arrows.filter(entry=>updateArrow(match,hero,entry));
 if(current.auras.length)updateAuras(match,hero);
 if(current.nextOrderCheck&&current.nextOrderCheck<=match.frame){
  const definition=ability(match,2),order=current.lastOrder;
  current.nextOrderCheck+=ticks(definition.orderPeriodMs);
  if(order&&squared(hero,{x:order.x*fixed,y:order.y*fixed})<(definition.completeDistance*fixed)**2)current.lastOrder=null;
 }
 if(current.leap)updateLeap(match,hero,current.leap);
 if(current.shadow)updateShadow(match,hero,current.shadow);
 if(current.effects.length)current.effects=current.effects.filter(entry=>entry.until>match.frame);
}

function visuals(match,hero){
 const current=hero.skillState?.mirana,rows=[];
 if(!current)return rows;
 const prefix="mirana:"+hero.id+":";
 for(const entry of current.effects){
  const target=match.units.get(entry.target),ground=!(target?.hp>0);
  rows.push({key:prefix+"effect:"+entry.serial,kind:ground?"ground":"attachment",source:hero.id,target:ground?0:entry.target,skill:entry.slot,model:entry.model,attachment:entry.attachment,sequence:entry.sequence,begin:entry.begin,until:entry.until,loop:false,x:entry.x,y:entry.y});
 }
 const time=match.frame*frameUs;
 for(const entry of current.arrows){
  const proxy=ability(match,1).proxy,sequences=proxy.nativeSequences;
  const born=entry.begin*frameUs,stand=born+sequences.birth.durationMs*1000;
  const sequence=entry.deathUs?"death":time<stand?"birth":"stand";
  const beginUs=entry.deathUs||(sequence==="birth"?born:stand);
  if(sequence==="death"&&time>=entry.deathUs+sequences.death.durationMs*1000)continue;
  rows.push({key:prefix+"arrow:"+entry.id+":"+sequence,kind:"projectile",source:hero.id,target:0,skill:1,model:proxy.model,sequence,loop:sequence==="stand",x:entry.x,y:entry.y,height:Math.round(proxy.defaultFlyHeightFixed/fixed),scale:Number(proxy.modelScale),vertexColor:proxy.vertexColor,facingMilliRadians:entry.facing,begin:Math.floor(beginUs/frameUs),elapsedMs:Math.floor((time-beginUs)/1000)});
 }
 for(const entry of current.auras){
  const buff=ability(match,2).bonus.buff;
  for(const id of entry.targets)rows.push({key:prefix+"aura:"+entry.proxy+":"+id,kind:"attachment",source:hero.id,target:id,skill:2,model:buff.model,attachment:buff.attachment,sequence:buff.sequence,begin:entry.begin,until:entry.until,loop:true,deathOnRemove:true});
 }
 return rows;
}

export const miranaKit={
 target(slot){return slot===1?"point":"none";},
 canCast(match,hero,slot){return slot>=0&&slot<4&&!hero.skillState?.mirana?.leap;},
 onLearn(match,hero,slot){
  if(slot===2&&hero.skills[2]===1)state(hero).nextOrderCheck=match.frame+ticks(ability(match,2).orderPeriodMs);
 },
 controlOrder:rememberOrder,
 onAttackStart:revealMember,
 onSpellStart:revealMember,
 onCast(match,hero,order,rank){
  if(order.arg===0)starfall(match,hero);
  if(order.arg===1)launchArrow(match,hero,order);
  if(order.arg===2)startLeap(match,hero,rank);
  if(order.arg===3)shadow(match,hero,rank);
 },
 onUnitDeath(match,killer,target){
  revealMember(match,target);
  const current=target.skillState?.mirana;
  if(!current)return;
  current.lastOrder=null;
  if(current.leap)land(match,target,current.leap,match.frame*frameUs);
 },
 onTick:tick,
 visuals,
 aiOrder(match,hero,target){
  if(!target||hero.hp<=0||isHexed(match,hero)||isPaused(match,hero)||!match.visibleTo(hero.team,target)||hero.skillState?.mirana?.leap)return null;
  const actor=hero.actor,enemy=!structure(match,target),dx=target.x-hero.x,dy=target.y-hero.y;
  if(hero.hp*3<hero.maxHp&&match.canCast(hero,3))return {type:"cast",actor,arg:3};
  if(enemy&&within(hero,target,ability(match,0).radius)&&match.canCast(hero,0))return {type:"cast",actor,arg:0};
  if(enemy&&within(hero,target,ability(match,1).distance)&&match.canCast(hero,1))return {type:"groundCast",actor,arg:1,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  if(match.canCast(hero,2)){
   const rank=match.rank(hero,2),delta=direction(hero.facing/1000,rank.distance);
   if(!within(hero,target,match.stats(hero).range)&&within(hero,target,rank.distance+match.stats(hero).range)&&dx*delta.x+dy*delta.y>0&&within(nextPoint(hero,delta,ability(match,2).bounds),target,match.stats(hero).range))return {type:"cast",actor,arg:2};
  }
  return null;
 },
};
