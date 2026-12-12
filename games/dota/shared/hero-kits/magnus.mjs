import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {applyStun}from "../status.mjs";
import {isMagicImmune,isLocustUnit,isOrganicUnit,hasUnitAbility}from "../spell-protection.mjs";

const frameUs=50000;
const directionScale=65536;
const now=match=>match.frame*frameUs;
const ability=(match,slot)=>match.data.abilities[match.data.heroes.magnus.abilities[slot]];
const ordered=match=>[...match.units.values()].sort((a,b)=>a.id-b.id);
const squared=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const within=(a,b,radius)=>squared(a,b)<=(radius*fixed)**2;
const ground=(match,target)=>!match.blueprint(target).targetTypes?.includes("air")||match.blueprint(target).targetTypes?.includes("ground");
const heroType=(match,unit)=>unit.kind==="hero"||unit.illusion||unit.isIllusion||match.blueprint(unit).unitTypes?.includes("hero");

function state(hero){
 hero.skillState??={};
 return hero.skillState.magnus??={serial:0,empowered:[],waves:[],skewer:null,slows:[],markers:[],effects:[]};
}

function direction(from,to){
 const angle=Math.atan2(to.y-from.y,to.x-from.x);
 return {dx:Math.round(Math.cos(angle)*directionScale),dy:Math.round(Math.sin(angle)*directionScale),facing:Math.round(angle*1000)};
}

function shift(point,vector,amount){
 return {x:point.x+Math.round(vector.dx*amount/directionScale),y:point.y+Math.round(vector.dy*amount/directionScale)};
}

function nativeLevel(unit,id,level){
 unit.skillState??={};unit.skillState.nativeAbilityLevels??={};
 unit.skillState.nativeAbilityLevels[id]=level;
 unit.nativeAbilities=(unit.nativeAbilities??[]).filter(value=>value!==id);
 if(level)unit.nativeAbilities.push(id);
}

function buff(unit,id,enabled){
 unit.skillState??={};unit.skillState.buffs=(unit.skillState.buffs??[]).filter(value=>value!==id);
 if(enabled)unit.skillState.buffs.push(id);
}

function scriptTarget(match,hero,unit){
 const definition=ability(match,2);
 if(unit.team===hero.team||unit.hp<=0||unit.kind==="structure"||isLocustUnit(match,unit)||hasUnitAbility(match,unit,definition.excludedMarker))return false;
 const row=match.blueprint(unit);
 return !(unit.ancient||row.unitTypes?.includes("ancient"))||definition.ancientExceptions.includes(row.id);
}

function magicTarget(match,hero,unit){
 return unit.hp>0&&unit.team!==hero.team&&unit.kind!=="structure"&&!unit.invulnerable&&!isLocustUnit(match,unit)&&ground(match,unit)&&isOrganicUnit(match,unit);
}

function effect(match,hero,slot,kind,point,target=0,sequence){
 const current=state(hero),art=ability(match,slot)[kind];
 const clip=sequence??art.sequence;
 current.effects.push({serial:++current.serial,slot,kind,x:point.x,y:point.y,target,sequence:clip,begin:match.frame,until:match.frame+ticks(art.nativeSequences[clip].durationMs)});
}

function shockwave(match,hero,order,level){
 const current=state(hero),aim=worldPoint(order.x,order.y),vector=direction(hero,aim);
 hero.facing=vector.facing;
 current.waves.push({serial:++current.serial,x:hero.x,y:hero.y,...vector,rank:level.rank,front:0,budget:level.damageCapHundredths,hit:[],begin:match.frame,releaseAt:0,until:0});
}

function stepWave(match,hero,wave){
 if(wave.releaseAt)return;
 const definition=ability(match,0),level=definition.levels[wave.rank-1],limit=level.distance*fixed;
 const previous=wave.front;
 wave.front=Math.min(limit,previous+Math.round(definition.speed*fixed*frameUs/1000000));
 for(const unit of ordered(match)){
  if(!wave.budget||wave.hit.includes(unit.id)||!magicTarget(match,hero,unit)||isMagicImmune(match,unit))continue;
  const dot=(unit.x-wave.x)*wave.dx+(unit.y-wave.y)*wave.dy;
  const along=Math.max(previous,Math.min(wave.front,Math.round(dot/directionScale)));
  const radius=level.aoe*fixed+Math.round((level.finalRadius-level.aoe)*fixed*along/limit);
  if(squared(unit,shift(wave,wave,along))>radius*radius)continue;
  wave.hit.push(unit.id);
  const raw=Math.min(level.damageHundredths,wave.budget);
  wave.budget-=raw;
  const amount=match.damage(hero,unit,raw,"magic",{attackType:"ATTACK_TYPE_NORMAL"});
  match.emit("magnusShockwaveHit",{source:hero.id,target:unit.id,skill:0,rank:wave.rank,amount,x:unit.x,y:unit.y});
 }
 if(wave.front===limit||!wave.budget){
  wave.releaseAt=match.frame;wave.until=match.frame+ticks(definition.projectile.nativeSequences.death.durationMs);
 }
}

function endEmpower(match,hero,entry){
 if(entry.removed)return;
 entry.removed=true;
 const target=match.units.get(entry.target);
 if(!target)return;
 const definition=ability(match,1),level=definition.levels[entry.rank-1];
 for(const rank of definition.levels)nativeLevel(target,rank.book,0);
 nativeLevel(target,level.cleave,0);nativeLevel(target,level.bonus,0);
 buff(target,definition.buff.id,false);buff(target,level.bonusBuff,false);
 target.skillState.attackPercentBonuses=(target.skillState.attackPercentBonuses??[]).filter(row=>row.ability!==definition.id||row.source!==hero.id);
 match.emit("magnusEmpowerEnd",{source:hero.id,target:target.id,skill:1});
}

function empower(match,hero,order,level){
 const target=match.units.get(order.target);
 if(!target)return;
 const current=state(hero),definition=ability(match,1);
 for(const entry of current.empowered)if(entry.target===target.id)endEmpower(match,hero,entry);
 current.empowered=current.empowered.filter(entry=>!entry.removed);
 const entry={serial:++current.serial,target:target.id,rank:level.rank,begin:match.frame,until:match.frame+ticks(level.durationMs),poll:match.frame+ticks(definition.pollMs)};
 current.empowered.push(entry);
 nativeLevel(target,level.book,1);nativeLevel(target,level.cleave,1);nativeLevel(target,level.bonus,1);
 buff(target,definition.buff.id,true);buff(target,level.bonusBuff,true);
 target.skillState.attackPercentBonuses??=[];
 target.skillState.attackPercentBonuses.push({source:hero.id,ability:definition.id,stackGroup:definition.id,damageBasisPoints:level.bonusBasisPoints,until:entry.until});
 match.emit("magnusEmpower",{source:hero.id,target:target.id,skill:1,rank:level.rank,book:level.book,until:entry.until});
 match.emit("skillSound",{source:hero.id,target:target.id,skill:1,key:definition.sound,loop:false,global:false,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
}

function cleave(match,hero,source,target,hit){
 const entry=hero.skillState?.magnus?.empowered.find(value=>!value.removed&&value.target===source.id);
 if(!entry||hit.miss||target.kind==="structure"||source.team===target.team||match.stats(source).projectile>0)return;
 const definition=ability(match,1),level=definition.levels[entry.rank-1];
 for(const unit of ordered(match)){
  if(unit===target||unit.hp<=0||unit.team===source.team||unit.kind==="structure"||unit.invulnerable||!within(target,unit,level.cleaveRadius)||!ground(match,unit)||isLocustUnit(match,unit))continue;
  const amount=match.damage(source,unit,Math.floor(hit.amount*level.cleaveBasisPoints/10000),"cleave");
  effect(match,hero,1,"effect",unit,unit.id);
  match.emit("magnusEmpowerCleave",{source:source.id,owner:hero.id,target:unit.id,skill:1,amount,rawAttack:hit.amount});
 }
}

function clip(definition,point){
 const [left,bottom,right,top]=definition.bounds;
 return {x:Math.min(right,Math.max(left,point.x)),y:Math.min(top,Math.max(bottom,point.y))};
}

function outside(definition,point){
 return !definition.regions.some(([left,bottom,right,top])=>point.x>=left&&point.x<=right&&point.y>=bottom&&point.y<=top);
}

function recover(match,unit,definition){
 if(outside(definition,unit))return;
 for(let n=1;n<=definition.searchCount;n++){
  const step=n*definition.searchStep*fixed;
  for(const dx of [step,-step])for(const dy of [step,-step]){
   const next={x:unit.x+dx,y:unit.y+dy};
   if(!outside(definition,next))continue;
   const point=clip(definition,next);
   match.forcePosition(unit,point.x,point.y);
   return;
  }
 }
}

function relocate(match,unit,point){
 if(unit.hp<=0){match.forcePosition(unit,point.x,point.y);return;}
 if(unit.order||unit.windup||unit.skillState?.channel||unit.skillState?.spellCast||unit.teleport)match.clearOrder(unit,"skewer");
 unit.x=point.x;unit.y=point.y;unit.route=[];unit.cursor=0;unit.target=0;
 match.unitBodies.invalidate();match.vision.updated=-1;match.vision.cached=null;
}

function beginSkewer(match,hero,order,level){
 const definition=ability(match,2),current=state(hero),point=clip(definition,worldPoint(order.x,order.y));
 const maximum=level.maximumDistance*fixed;
 const destination=squared(hero,point)>maximum*maximum?clip(definition,shift(hero,direction(hero,point),maximum)):point;
 const vector=direction(hero,destination),distance=Math.sqrt(squared(hero,destination));
 current.skewer={serial:++current.serial,rank:level.rank,x:hero.x,y:hero.y,...vector,begin:match.frame,steps:0,limit:Math.trunc(distance/(definition.step*fixed)),passengers:[],nextUs:now(match)+definition.periodUs};
 hero.facing=vector.facing;hero.pathingDisabled=true;hero.idleAggro=false;
 hero.animationOverride={magnus:true,sequence:definition.flightAnimation,loop:true,begin:match.frame,until:Number.MAX_SAFE_INTEGER};
 match.unitBodies.invalidate();
 match.emit("magnusSkewer",{source:hero.id,skill:2,rank:level.rank,limit:current.skewer.limit});
}

function capture(match,hero,entry,unit,atUs){
 const definition=ability(match,2),current=state(hero);
 entry.passengers.push(unit.id);unit.pathingDisabled=true;
 unit.skillState??={};unit.skillState.nativeIntegers??={};
 unit.skillState.nativeIntegers[definition.markerKey]=1;
 current.markers.push({target:unit.id,untilUs:atUs+definition.markerMs*1000});
 match.retainScriptUnit(unit.id,"magnus:"+hero.id+":"+entry.serial);
 match.emit("magnusSkewerCatch",{source:hero.id,target:unit.id,skill:2,step:entry.steps,atUs});
}

function endSlow(match,hero,entry){
 if(entry.removed)return;
 entry.removed=true;
 const unit=match.units.get(entry.target),definition=ability(match,2);
 if(!unit)return;
 nativeLevel(unit,definition.slowBook,0);nativeLevel(unit,definition.slowAbility,0);
 buff(unit,definition.slowBuff.id,false);
 unit.skillState.slows=(unit.skillState.slows??[]).filter(value=>value.source!==hero.id||value.ability!==definition.id);
}

function deliver(match,hero,entry,unit,atUs){
 const current=state(hero),definition=ability(match,2),level=definition.levels[entry.rank-1];
 recover(match,unit,definition);
 unit.pathingDisabled=false;
 if(unit.hp>0){
  for(const slow of current.slows)if(slow.target===unit.id)endSlow(match,hero,slow);
  const until=match.frame+ticks(definition.slowMs);
  current.slows.push({target:unit.id,until});
  nativeLevel(unit,definition.slowBook,1);nativeLevel(unit,definition.slowAbility,1);
  buff(unit,definition.slowBuff.id,true);
  unit.skillState.slows??=[];
  unit.skillState.slows.push({source:hero.id,ability:definition.id,buff:definition.slowBuff.id,stackGroup:definition.id,moveBasisPoints:definition.slowBasisPoints,attackBasisPoints:0,until});
  effect(match,hero,2,"blood",unit,unit.id);
  const amount=match.damage(hero,unit,level.damageHundredths,"magic",definition.damageProfile);
  match.emit("magnusSkewerHit",{source:hero.id,target:unit.id,skill:2,rank:entry.rank,amount,until,atUs});
 }
 match.killTreesInSquare(unit.x,unit.y,definition.passengerTrees);
 match.releaseScriptUnit(unit.id,"magnus:"+hero.id+":"+entry.serial);
}

function endSkewer(match,hero,entry,atUs){
 const current=state(hero),definition=ability(match,2);
 current.skewer=null;
 if(hero.animationOverride?.magnus)delete hero.animationOverride;
 hero.pathingDisabled=false;
 if(hero.hp>0)hero.idleAggro=true;
 const passengers=entry.passengers.map(id=>match.units.get(id)).filter(Boolean);
 for(const unit of passengers)deliver(match,hero,entry,unit,atUs);
 const first=passengers.find(unit=>unit.hp>0);
 if(hero.hp>0&&first)hero.order={type:"attack",target:first.id};
 match.killTreesInSquare(entry.x,entry.y,definition.finalTrees);
 recover(match,hero,definition);match.unitBodies.invalidate();
 match.emit("magnusSkewerEnd",{source:hero.id,skill:2,reason:hero.hp>0?"completed":"death",steps:entry.steps,x:entry.x,y:entry.y,passengers:entry.passengers,atUs});
}

function skewerStep(match,hero,entry,atUs){
 const definition=ability(match,2),point=clip(definition,shift(entry,entry,definition.step*fixed));
 entry.nextUs+=definition.periodUs;entry.steps++;
 entry.x=point.x;entry.y=point.y;hero.facing=entry.facing;
 relocate(match,hero,point);
 if(entry.steps%definition.boulderEvery===0)effect(match,hero,2,"boulder",point,0,"death");
 if(entry.steps===2&&hero.animationOverride?.magnus)hero.animationOverride.begin=match.frame;
 if(entry.passengers.length<definition.limit){
  const unit=ordered(match).find(value=>!entry.passengers.includes(value.id)&&within(point,value,definition.radius)&&heroType(match,value)&&scriptTarget(match,hero,value)&&!isMagicImmune(match,value));
  if(unit)capture(match,hero,entry,unit,atUs);
 }
 for(const id of entry.passengers){
  const unit=match.units.get(id);
  if(unit)relocate(match,unit,point);
 }
 if(entry.steps%definition.treesEvery===0)match.killTreesInSquare(point.x,point.y,definition.treeRadius);
 if(hero.hp<=0||entry.steps>entry.limit)endSkewer(match,hero,entry,atUs);
}

function reversePolarity(match,hero,level){
 const definition=ability(match,3),stomp=definition.stomp;
 const dummy=match.spawnSummoned(hero,definition.proxy,[hero.x/fixed,hero.y/fixed],{ability:definition.id,controllable:false});
 dummy.idleAggro=false;dummy.skillState??={};dummy.skillState.nativeAbilityLevels={[stomp.ability]:level.rank};
 const angle=hero.facing/1000,cos=Math.cos(angle),sin=Math.sin(angle),pulled=[],hits=[];
 const draw=()=>definition.offset*fixed+match.random(definition.minimum*fixed,definition.maximum*fixed);
 for(const unit of ordered(match)){
  if(!within(hero,unit,definition.radius)||!scriptTarget(match,hero,unit))continue;
  const x=hero.x+Math.round(cos*draw()),y=hero.y+Math.round(sin*draw());
  if(match.transport(unit,x,y))pulled.push(unit.id);
 }
 match.unitBodies.invalidate();match.vision.updated=-1;match.vision.cached=null;
 effect(match,hero,3,"effect",hero);
 for(const unit of ordered(match)){
  if(!within(dummy,unit,level.aoe)||!magicTarget(match,hero,unit)||isMagicImmune(match,unit)&&Number(stomp.nativeFields.reqLevel)<=1)continue;
  const duration=heroType(match,unit)?level.stunMs:level.unitStunMs;
  applyStun(match,unit,duration,stomp.buff.id);
  const amount=match.damage(dummy,unit,level.damageHundredths,"magic",{attackType:"ATTACK_TYPE_NORMAL",creditHero:hero.id});
  hits.push({target:unit.id,amount,duration});
 }
 match.emit("magnusReversePolarity",{source:hero.id,skill:3,rank:level.rank,proxy:dummy.id,pulled,hits});
}

function update(match,hero,current){
 const time=now(match),skewer=ability(match,2),empower=ability(match,1);
 while(current.skewer&&current.skewer.nextUs<=time)skewerStep(match,hero,current.skewer,current.skewer.nextUs);
 for(const wave of current.waves)stepWave(match,hero,wave);
 for(const entry of current.empowered){
  const unit=match.units.get(entry.target);
  if(!unit||unit.hp<=0||entry.until<=match.frame)endEmpower(match,hero,entry);
  else if(entry.poll<=match.frame){
   entry.poll+=ticks(empower.pollMs);
   if(!hasUnitAbility(match,unit,empower.buff.id))endEmpower(match,hero,entry);
  }
 }
 for(const entry of current.slows)if(entry.until<=match.frame)endSlow(match,hero,entry);
 for(const entry of current.markers)if(entry.untilUs<=time){
  const unit=match.units.get(entry.target);
  if(unit?.skillState?.nativeIntegers)unit.skillState.nativeIntegers[skewer.markerKey]=2;
 }
 current.waves=current.waves.filter(entry=>!entry.releaseAt||entry.until>match.frame);
 current.empowered=current.empowered.filter(entry=>!entry.removed);
 current.slows=current.slows.filter(entry=>!entry.removed);
 current.markers=current.markers.filter(entry=>entry.untilUs>time);
 current.effects=current.effects.filter(entry=>entry.until>match.frame);
}

function visuals(match,hero){
 const current=hero.skillState?.magnus,rows=[];
 if(!current)return rows;
 const key="magnus:"+hero.id+":";
 for(const wave of current.waves){
  const point=shift(wave,wave,wave.front),art=ability(match,0).projectile,done=wave.releaseAt>0;
  rows.push({kind:"projectile",key:key+"wave:"+wave.serial+":"+done,source:hero.id,target:0,skill:0,model:art.model,sequence:done?"death":"stand",loop:!done,begin:wave.releaseAt||wave.begin,until:wave.until||null,x:point.x,y:point.y,height:0,facingMilliRadians:wave.facing,allowDead:true});
 }
 for(const entry of current.empowered){
  const unit=match.units.get(entry.target),definition=ability(match,1);
  if(entry.removed||!unit||!hasUnitAbility(match,unit,definition.buff.id))continue;
  for(const attachment of definition.attachments)rows.push({kind:"attachment",key:key+"empower:"+entry.serial+":"+attachment,source:hero.id,target:unit.id,skill:1,model:definition.buff.model,sequence:"stand",attachment,loop:true,begin:entry.begin,until:entry.until,deathOnRemove:true});
 }
 if(current.skewer){
  const entry=current.skewer,art=ability(match,2).tusk;
  rows.push({kind:"attachment",key:key+"tusk:"+entry.serial,source:hero.id,target:hero.id,skill:2,model:art.model,sequence:"stand",attachment:art.attachment,loop:true,begin:entry.begin,until:null,deathOnRemove:true});
 }
 for(const entry of current.effects){
  const art=ability(match,entry.slot)[entry.kind];
  rows.push({kind:entry.target?"attachment":"ground",key:key+"effect:"+entry.serial,source:hero.id,target:entry.target,skill:entry.slot,model:art.model,sequence:entry.sequence,attachment:art.attachment,loop:false,begin:entry.begin,until:entry.until,x:entry.x,y:entry.y,height:0});
 }
 return rows;
}

export const magnusKit={
 target(slot){return ["point","unit","point","none"][slot];},
 canCast(match,hero,slot,target){
  if(hero.skillState?.magnus?.skewer)return false;
  if(slot!==1)return [0,2,3].includes(slot);
  return Boolean(target&&target.hp>0&&target.kind!=="structure"&&!target.invulnerable&&(target.team===hero.team||target.team<0)&&!isMagicImmune(match,target)&&!isLocustUnit(match,target)&&match.visibleTo(hero.team,target));
 },
 onCast(match,hero,order,level){
  if(order.arg===0)shockwave(match,hero,order,level);
  if(order.arg===1)empower(match,hero,order,level);
  if(order.arg===2)beginSkewer(match,hero,order,level);
  if(order.arg===3)reversePolarity(match,hero,level);
 },
 onAllyAttackHit:cleave,
 onUnitDeath(match,killer,target){
  for(const hero of match.players){
   const current=hero?.skillState?.magnus;
   if(!current)continue;
   if(hero===target&&current.skewer)skewerStep(match,hero,current.skewer,now(match));
   for(const entry of current.empowered)if(entry.target===target.id)endEmpower(match,hero,entry);
   for(const entry of current.slows)if(entry.target===target.id)endSlow(match,hero,entry);
  }
 },
 onTick(match,hero){if(hero.skillState?.magnus)update(match,hero,hero.skillState.magnus);},
 presentation(match,hero){return {timeScaleMilli:hero.skillState?.magnus?.skewer?ability(match,2).speedMilli:1000};},
 aiOrder(match,hero,target){
  if(!target||target.team===hero.team||target.kind==="structure"||!match.visibleTo(hero.team,target))return null;
  if(match.canCast(hero,3)&&within(hero,target,ability(match,3).radius))return {type:"cast",actor:hero.actor,arg:3};
  for(const slot of [0,2]){
   if(!match.canCast(hero,slot))continue;
   const level=match.rank(hero,slot);
   if(within(hero,target,level.maximumDistance??level.castRange))return {type:"groundCast",actor:hero.actor,arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  }
  if(match.canCast(hero,1,hero)&&!hasUnitAbility(match,hero,ability(match,1).buff.id))return {type:"cast",actor:hero.actor,arg:1,target:hero.id};
  return null;
 },
 visuals,
};
