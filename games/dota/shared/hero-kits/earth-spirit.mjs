import {fixed,distance}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {applyTimedLife}from "../unit-entry.mjs";
import {applyPause,removePause,isHexed,applyStun}from "../status.mjs";
import {applySilence}from "../silence.mjs";
import {captureSpellBlock,hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit}from "../spell-protection.mjs";

const damageProfile={attack:true,ranged:true,attackType:"ATTACK_TYPE_NORMAL",damageType:"DAMAGE_TYPE_FIRE"};

function ability(match,slot){
 const hero=match.data.heroes.earthSpirit;
 return match.data.abilities[slot>=5?hero.auxiliaryAbilities[slot-5].abilityId:hero.abilities[slot]];
}

function integer(unit,key,value){
 unit.skillState??={};unit.skillState.nativeIntegers??={};unit.skillState.nativeIntegers[key]=value;
}

function flag(unit,key){
 return (unit.skillState?.nativeIntegers?.[key]??unit.nativeIntegers?.[key])===1;
}

function mark(unit,id){
 unit.skillState??={};unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}

function remove(unit,id){
 if(unit.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);
}

function charges(hero,current,definition,count){
 if(current.charges!==undefined)remove(hero,definition.variants[current.charges].id);
 current.charges=count;integer(hero,definition.chargeKey,count);
 mark(hero,definition.variants[count].id);
}

function state(match,hero){
 if(hero.skillState?.earthSpirit)return hero.skillState.earthSpirit;
 hero.skillState??={};
 const definition=ability(match,5);
 const current=hero.skillState.earthSpirit={sequence:0,stones:[],roll:null,motions:[],magnets:[],petrified:[],slows:[],silences:[],effects:[],
  chargeAt:match.frame+ticks(definition.pollMs),remaining:definition.rechargeMs};
 charges(hero,current,definition,definition.maximum);
 integer(hero,definition.countKey,0);
 return current;
}

function squared(a,b){
 const x=a.x-b.x,y=a.y-b.y;
 return x*x+y*y;
}

function within(a,b,radius){
 return squared(a,b)<=(radius*fixed)**2;
}

function project(match,origin,angle,range){
 const [left,bottom,right,top]=ability(match,0).mapBounds;
 return {x:Math.max(left*fixed,Math.min(right*fixed,origin.x+Math.round(Math.cos(angle)*range))),
  y:Math.max(bottom*fixed,Math.min(top*fixed,origin.y+Math.round(Math.sin(angle)*range)))};
}

function position(match,unit,point){
 unit.x=point.x;unit.y=point.y;
 match.unitBodies.invalidate();match.vision.updated=-1;
}

function eligible(match,hero,unit){
 if(unit.hp<=0||unit.team===hero.team||unit.kind==="structure"||unit.hidden||isLocustUnit(match,unit))return false;
 const definition=ability(match,0),native=match.blueprint(unit);
 if(hasUnitAbility(match,unit,definition.excludedMarker)||native.unitTypes?.includes("structure"))return false;
 return !unit.ancient&&!native.unitTypes?.includes("ancient")||definition.allowedAncients.includes(native.id??unit.key);
}

function rock(match,unit){
 return unit?.hp>0&&(unit.key===ability(match,5).unit||unit.key===ability(match,6).stone);
}

function nearby(match,point,radius,ordinary=false){
 for(const unit of match.units.values())if(rock(match,unit)&&(!ordinary||unit.key===ability(match,5).unit)&&within(unit,point,radius))return unit;
 return null;
}

function spawn(match,hero,slot,key,point,durationMs=0){
 const definition=ability(match,slot);
 const unit=match.spawnSummoned(hero,match.data.summonedUnits[key],[point.x/fixed,point.y/fixed],{ability:definition.id,controllable:false,durationMs,timedLifeBuff:ability(match,5).timedBuff});
 unit.idleAggro=false;unit.invulnerable=true;unit.pathingDisabled=true;unit.skillState??={};
 return unit;
}

function burst(match,current,slot,point,art){
 const sequence=art.nativeSequences.death?"death":art.sequence;
 current.effects.push({serial:++current.sequence,slot,x:point.x,y:point.y,model:art.model,sequence,begin:match.frame,until:match.frame+ticks(art.nativeSequences[sequence].durationMs)});
}

function place(match,hero,current,order){
 const definition=ability(match,5);
 if(!current.charges)return;
 const unit=spawn(match,hero,5,definition.unit,worldPoint(order.x,order.y),definition.durationMs);
 charges(hero,current,definition,current.charges-1);
 current.stones.push(unit.id);
 integer(hero,definition.countKey,current.stones.length);
 if(current.stones.length>definition.maximum)match.killNoReward(null,match.units.get(current.stones[0]),"rock-limit");
}

function recharge(match,hero,current){
 if(current.chargeAt>match.frame)return;
 const definition=ability(match,5);
 current.chargeAt+=ticks(definition.pollMs);
 if(current.charges>=definition.maximum)return;
 current.remaining-=definition.pollMs;
 if(current.remaining>0)return;
 current.remaining=definition.rechargeMs;
 charges(hero,current,definition,current.charges+1);
}

function propagation(match,hero,target){
 const marker=ability(match,3).markerKey,targets=[target];
 if(flag(target,marker)){
  for(const unit of match.units.values())if(unit!==target&&unit.kind==="hero"&&eligible(match,hero,unit)&&flag(unit,marker))targets.push(unit);
 }
 return targets;
}

function silence(match,hero,current,target,rank){
 const definition=ability(match,2);
 for(const unit of propagation(match,hero,target)){
  if(isMagicImmune(match,unit)||!isOrganicUnit(match,unit)||unit.ancient||unit.hp<=0)continue;
  const proxy=spawn(match,unit,2,definition.proxy,unit);
  mark(proxy,definition.silence);
  proxy.skillState.nativeAbilityLevels={[definition.silence]:rank.rank};
  if(applySilence(match,unit,rank.silenceMs,definition.buff.id,{source:hero.id,ability:definition.silence,interruptSpells:true,allowMagicImmune:false})){
   current.silences=current.silences.filter(entry=>entry.target!==unit.id);
   current.silences.push({target:unit.id,begin:match.frame,until:match.frame+ticks(rank.silenceMs)});
  }
 }
}

function slow(match,hero,current,target,definition){
 for(const unit of propagation(match,hero,target)){
  if(unit.hp<=0||isMagicImmune(match,unit))continue;
  const until=match.frame+ticks(definition.slowMs);
  mark(unit,definition.slowAbility);mark(unit,definition.slowBuff);
  unit.skillState.slows=(unit.skillState.slows??[]).filter(entry=>entry.ability!==definition.slowAbility);
  unit.skillState.slows.push({ability:definition.slowAbility,source:hero.id,buff:definition.slowBuff,moveBasisPoints:definition.slowBasisPoints,until});
  current.slows=current.slows.filter(entry=>entry.target!==unit.id);
  current.slows.push({target:unit.id,until});
 }
}

function moveStart(match,hero,current,order,rank){
 const slot=order.arg,definition=ability(match,slot);
 const point=worldPoint(order.x??0,order.y??0);
 const target=match.units.get(order.target)??nearby(match,point,definition.searchRadius,true);
 if(!target||slot===0&&target.team!==hero.team&&captureSpellBlock(match,hero,target,slot))return;
 const stone=rock(match,target);
 const aim=order.target||slot===2?target:point;
 const angle=aim.x===hero.x&&aim.y===hero.y?hero.facing/1000:Math.atan2(aim.y-hero.y,aim.x-hero.x);
 let goal;
 if(slot===2)goal=project(match,hero,angle,definition.offset*fixed);
 else{
  const distance=stone?definition.stoneDistance:rank.distance;
  for(let index=0;index<=23;index++){
   goal=project(match,target,angle,(distance-index*25)*fixed);
   if(!definition.blockedRects.some(([l,b,r,t])=>goal.x>=l&&goal.x<=r&&goal.y>=b&&goal.y<=t))break;
  }
 }
 target.pathingDisabled=true;
 integer(target,definition.markerKey,1);
 current.motions.push({slot,serial:++current.sequence,unit:target.id,x:target.x,y:target.y,goal,stone,hit:[],steps:0,begin:match.frame,nextMs:match.frame*50+definition.periodMs});
 match.unitBodies.invalidate();
}

function moveEnd(match,hero,entry,target){
 if(entry.done)return;
 entry.done=true;
 if(!target)return;
 const definition=ability(match,entry.slot);
 integer(target,definition.markerKey,2);
 if(target.key!==ability(match,5).unit&&!flag(target,ability(match,entry.slot===2?0:2).markerKey))target.pathingDisabled=false;
 if(entry.slot===0&&target.hp>0&&target.team!==hero.team){
  const amount=match.damage(hero,target,definition.damageHundredths,"magic",damageProfile);
  match.emit("earthSmashHit",{source:hero.id,target:target.id,skill:0,amount,primary:true});
 }
 match.unitBodies.invalidate();
}

function moveTick(match,hero,current,entry){
 const target=match.units.get(entry.unit),slot=entry.slot,definition=ability(match,slot),smash=ability(match,0);
 entry.steps++;entry.nextMs+=definition.periodMs;
 if(!target?.hp||entry.steps>200||flag(target,4306)||hasUnitAbility(match,target,smash.blockBuff)||flag(target,ability(match,slot===0?2:0).markerKey)){
  moveEnd(match,hero,entry,target);return;
 }
 const step=Math.round(definition.speed*definition.periodMs*fixed/1000),angle=Math.atan2(entry.goal.y-entry.y,entry.goal.x-entry.x);
 const next=project(match,entry,angle,step);
 const end=squared(next,entry.goal)<(slot===0?5*fixed+step:30*fixed)**2;
 const point=end?entry.goal:next;
 entry.x=point.x;entry.y=point.y;
 position(match,target,point);
 burst(match,current,slot,point,smash.effect);
 if(slot===0||!entry.stone)match.killTreesInSquare(point.x,point.y,definition.treeRadius);
 const rank=definition.levels[hero.skills[slot]-1];
 for(const unit of match.units.values()){
  if(unit===target||!within(unit,point,definition.radius)||entry.hit.includes(unit.id)||!eligible(match,hero,unit))continue;
  entry.hit.push(unit.id);
  if(slot===0){
   const amount=match.damage(hero,unit,definition.damageHundredths,"magic",damageProfile);
   if(entry.stone&&!isMagicImmune(match,unit)&&isOrganicUnit(match,unit))applyStun(match,unit,rank.stunMs,definition.stunBuff);
   match.emit("earthSmashHit",{source:hero.id,target:unit.id,skill:slot,amount,stone:entry.stone});
  }else{
   silence(match,hero,current,unit,rank);
   const amount=entry.stone?match.damage(hero,unit,rank.damageHundredths,"magic",damageProfile):0;
   match.emit("earthGripHit",{source:hero.id,target:unit.id,skill:slot,amount,stone:entry.stone});
  }
 }
 if(end)moveEnd(match,hero,entry,target);
}

function rollStart(match,hero,current,order){
 const definition=ability(match,1),proxy=spawn(match,hero,1,definition.proxy,hero);
 const angle=Math.atan2(order.y*fixed-hero.y,order.x*fixed-hero.x);
 current.roll={unit:proxy.id,begin:match.frame,angle:Math.round(angle*1000000),steps:0,boosted:false,
  x:hero.x,y:hero.y,travelled:0,nextMs:match.frame*50+definition.periodMs,hit:[],pathing:Boolean(hero.pathingDisabled)};
 hero.facing=Math.round(angle*1000);hero.pathingDisabled=true;hero.idleAggro=false;hero.action="walk";
 match.unitBodies.invalidate();
}

function rollEnd(match,hero,current,target){
 const entry=current.roll;
 if(!entry)return;
 current.roll=null;
 hero.pathingDisabled=entry.pathing;
 hero.action="stand";hero.actionAt=match.frame;
 match.killNoReward(null,match.units.get(entry.unit),"roll-end");
 if(target?.hp>0&&hero.hp>0){
  position(match,hero,project(match,target,entry.angle/1000000,ability(match,1).offset*fixed));
  match.forceAttack(hero,target);
 }
 match.unitBodies.invalidate();match.vision.updated=-1;
}

function rollTick(match,hero,current,definition){
 const entry=current.roll,proxy=match.units.get(entry.unit);
 entry.nextMs+=definition.periodMs;
 entry.steps++;
 if(!hero.hp||!proxy?.hp||hero.stunUntil>match.frame||isHexed(match,hero)||definition.stopBuffs.some(id=>hasUnitAbility(match,hero,id))||definition.stopKeys.some(key=>flag(hero,key))){
  rollEnd(match,hero,current);return;
 }
 if(entry.steps<=definition.waitSteps){
  if(hero.x!==entry.x||hero.y!==entry.y)position(match,hero,entry);
  return;
 }
 if(!entry.boosted){
  const stone=nearby(match,hero,definition.stoneRadius);
  if(stone){
   if(stone.key===ability(match,5).unit)match.killNoReward(null,stone,"roll-boost");
   entry.boosted=true;
  }
 }
 const step=Math.round(definition.speed*definition.periodMs*fixed/1000)*(entry.boosted?2:1);
 const point=project(match,entry,entry.angle/1000000,step);
 entry.travelled+=Math.round(Math.sqrt(squared(point,entry)));
 entry.x=point.x;entry.y=point.y;
 position(match,hero,point);
 proxy.x=point.x;proxy.y=point.y;
 match.killTreesInSquare(hero.x,hero.y,definition.treeRadius);
 let collided=null;
 for(const target of match.units.values()){
  if(!within(hero,target,definition.radius)||entry.hit.includes(target.id)||!eligible(match,hero,target))continue;
  entry.hit.push(target.id);
  const amount=match.damage(hero,target,definition.damageHundredths,"magic",damageProfile);
  if(target.kind==="hero"){
   collided=target;
   if(entry.boosted)slow(match,hero,current,target,definition);
  }
  match.emit("earthRollHit",{source:hero.id,target:target.id,skill:1,amount,boosted:entry.boosted});
 }
 if(collided||entry.steps>definition.lastStep||entry.travelled>(entry.boosted?definition.extendedDistance:definition.distance)*fixed)rollEnd(match,hero,current,collided);
}

function magnetize(match,hero,current,center){
 const definition=ability(match,3),stone=center.key===ability(match,5).unit;
 if(stone){
  integer(center,definition.stoneKey,1);
  applyTimedLife(match,center,definition.stoneMs,definition.timedBuff,{source:definition.id});
  center.skillState.nativeOpacityByte=100;
  center.definition.vertexColor=[0,0,0];
 }
 burst(match,current,3,center,stone?definition.stoneEffect:definition.effect);
 for(const unit of match.units.values()){
  if(!within(unit,center,stone?definition.stoneRadius:definition.radius)||!eligible(match,hero,unit))continue;
  const until=match.frame+ticks(definition.durationMs);
  const existing=current.magnets.find(value=>value.target===unit.id&&!value.done);
  if(existing){existing.until=until;continue;}
  integer(unit,definition.markerKey,1);
  current.magnets.push({target:unit.id,begin:match.frame,until,next:match.frame+ticks(definition.periodMs),steps:0});
 }
}

function magnetTick(match,hero,current,entry,definition){
 const target=match.units.get(entry.target);
 entry.steps++;entry.next+=ticks(definition.periodMs);
 if(target?.hp>0){
  if(entry.steps%definition.tickEvery===0){
   const rank=definition.levels[hero.skills[3]-1];
   const amount=match.damage(hero,target,rank.damageHundredths,"magic",damageProfile);
   match.emit("magnetizeTick",{source:hero.id,target:target.id,skill:3,amount,rank:rank.rank});
  }
  for(const unit of match.units.values()){
   if(rock(match,unit)&&within(target,unit,definition.detectRadius)&&!flag(unit,ability(match,0).markerKey)&&!flag(unit,definition.stoneKey))magnetize(match,hero,current,unit);
  }
 }
 if(!target?.hp||match.frame>entry.until){
  entry.done=true;
  if(target)integer(target,definition.markerKey,2);
 }
}

function petrify(match,hero,current,target){
 const definition=ability(match,6);
 if(!target||target.team!==hero.team&&captureSpellBlock(match,hero,target,6))return;
 const stone=spawn(match,hero,6,definition.stone,target);
 spawn(match,target,6,definition.vision,target,definition.durationMs);
 const token=`earthSpirit:${hero.id}:petrify:${++current.sequence}`;
 current.petrified.push({target:target.id,unit:stone.id,token,until:match.frame+ticks(definition.durationMs),protected:Boolean(target.invulnerable),hidden:Boolean(target.hidden)});
 target.invulnerable=true;target.hidden=true;
 applyPause(match,target,{source:hero.id,ability:definition.id,token});
 match.unitBodies.invalidate();match.vision.updated=-1;
}

function release(match,hero,current,entry){
 if(entry.done)return;
 entry.done=true;
 const target=match.units.get(entry.target),stone=match.units.get(entry.unit),definition=ability(match,6);
 if(target){
  if(stone)position(match,target,stone);
  target.hidden=entry.hidden;target.invulnerable=entry.protected;
  removePause(match,target,entry.token);
  match.emit("reselect",{source:target.id});
 }
 match.killNoReward(null,stone,"petrify-end");
 if(!target)return;
 let amount=0;
 for(const other of match.units.values()){
  if(within(target,other,definition.radius)&&eligible(match,hero,other))amount+=match.damage(hero,other,definition.damageHundredths,"magic",damageProfile);
 }
 match.emit("petrifyBurst",{source:hero.id,target:target.id,skill:6,amount});
}

function statusTick(match,current){
 const roll=ability(match,1),grip=ability(match,2);
 current.slows=current.slows.filter(entry=>{
  const target=match.units.get(entry.target);
  if(target?.hp>0&&entry.until>match.frame&&hasUnitAbility(match,target,roll.slowBuff))return true;
  if(target){
   remove(target,roll.slowAbility);remove(target,roll.slowBuff);
   target.skillState.slows=(target.skillState.slows??[]).filter(value=>value.ability!==roll.slowAbility);
  }
  return false;
 });
 current.silences=current.silences.filter(entry=>{
  const target=match.units.get(entry.target);
  return target?.hp>0&&entry.until>match.frame&&hasUnitAbility(match,target,grip.buff.id);
 });
}

function attached(match,hero,result,art,slot,token,target,begin){
 const born=begin+ticks(art.nativeSequences.birth?.durationMs??0);
 const sustained=Boolean(art.nativeSequences.stand&&match.frame>=born);
 const sequence=sustained?"stand":art.sequence;
 result.push({
  kind:"attachment",key:`earth:${hero.id}:${token}:${begin}:${sequence}`,source:hero.id,target,skill:slot,
  model:art.model,attachment:art.attachment,sequence,loop:sustained,begin:sustained?born:begin,deathOnRemove:sustained,
 });
}

function upgraded(match,hero){
 const definition=ability(match,6);
 return hero.inventory?.some(item=>item&&definition.itemIds.includes(item.id));
}

function alliedHelpDisabled(match,hero,target){
 if(!target||target.team!==hero.team)return false;
 const key=ability(match,6).disableHelpKey;
 return Boolean(target.disableHelp||target.skillState?.disableHelp||target.skillState?.nativePlayerBooleans?.[key]||match.playerNativeBooleans?.[target.actor]?.[key]);
}

function reject(match,hero,slot){
 const actor=hero.actor??hero.team;
 match.emit("interfaceError",{source:hero.id,target:hero.id,skill:slot,text:ability(match,slot).error,lifetimeMs:2000,color:[255,255,204,0],nativePositionHundredths:[50,-100],audienceActor:actor});
 match.emit("skillSound",{source:hero.id,target:hero.id,skill:slot,key:"earthSpiritError",global:true,audienceActor:actor});
 return false;
}

export const earthSpiritKit={
 target(slot){return ["unit-or-point","point","unit-or-point","none",null,"point","unit"][slot];},
 abilityAvailable(match,hero,slot){return slot!==6||Boolean(upgraded(match,hero));},
 canCast(match,hero,slot,target){
  if(slot===5)return !target&&(hero.skillState?.earthSpirit?.charges??ability(match,5).maximum)>0;
  if(slot===1)return !target&&!hero.skillState?.earthSpirit?.roll;
  if(slot===3)return !target;
  if(!target)return slot===0||slot===2;
  if(target.hp<=0||target.hidden||target.kind==="structure"||isLocustUnit(match,target)||!match.visibleTo(hero.team,target))return false;
  if(slot===6)return target!==hero&&target.kind==="hero"&&!target.invulnerable&&Boolean(upgraded(match,hero));
  if(slot===0)return target!==hero&&isOrganicUnit(match,target);
  if(slot===2)return target.team===hero.team;
  return false;
 },
 onCastStart(match,hero,order){
  const target=match.units.get(order.target),slot=order.arg;
  if(slot===0||slot===2){
   const definition=ability(match,slot);
   if(!target&&!nearby(match,worldPoint(order.x,order.y),definition.searchRadius,true))return reject(match,hero,slot);
   if(target&&slot===0&&match.blueprint(target).id===definition.blockedTarget)return reject(match,hero,slot);
  }
  if(slot===6&&alliedHelpDisabled(match,hero,target))return reject(match,hero,slot);
  return true;
 },
 modifyRank(match,hero,slot,rank){
  if(slot!==5)return rank;
  const definition=ability(match,5),variant=definition.variants[hero.skillState?.earthSpirit?.charges??definition.maximum];
  return {...rank,nativeAbility:variant.id,nativeRank:1};
 },
 abilityPresentation(match,hero,slot){
  if(slot!==5)return;
  const definition=ability(match,5),variant=definition.variants[hero.skillState?.earthSpirit?.charges??definition.maximum];
  return {icon:variant.icon,name:variant.name,description:variant.description};
 },
 unitDefinition(match,hero,base){
  if(!hero.skillState?.earthSpirit?.roll)return base;
  const form=ability(match,1).form;
  return {...base,...form,baseAttackTimeMs:form.attackTimeMs,baseAttackPointMs:form.attackPointMs};
 },
 presentation(match,hero){
  if(hero.skillState?.earthSpirit?.roll)return {timeScaleMilli:3000};
 },
 onCast(match,hero,order,rank){
  const current=state(match,hero);
  if(order.arg===0||order.arg===2)moveStart(match,hero,current,order,rank);
  else if(order.arg===1)rollStart(match,hero,current,order);
  else if(order.arg===3)magnetize(match,hero,current,hero);
  else if(order.arg===5)place(match,hero,current,order);
  else if(order.arg===6)petrify(match,hero,current,match.units.get(order.target));
 },
 onUnitDeath(match,killer,victim){
  for(const hero of match.players){
   const current=hero?.skillState?.earthSpirit;
   if(!current)continue;
   if(victim===hero&&current.roll)rollEnd(match,hero,current);
   if(victim.key===ability(match,5).unit&&victim.ownerHeroId===hero.id){
    current.stones=current.stones.filter(id=>id!==victim.id);
    integer(hero,ability(match,5).countKey,current.stones.length);
   }
   for(const entry of current.motions)if(entry.unit===victim.id)moveEnd(match,hero,entry,victim);
   for(const entry of current.petrified)if(entry.unit===victim.id||entry.target===victim.id)release(match,hero,current,entry);
  }
 },
 onTick(match,hero){
  const current=state(match,hero);
  recharge(match,hero,current);
  for(const entry of current.motions)while(!entry.done&&entry.nextMs<=match.frame*50)moveTick(match,hero,current,entry);
  current.motions=current.motions.filter(entry=>!entry.done);
  while(current.roll&&current.roll.nextMs<=match.frame*50)rollTick(match,hero,current,ability(match,1));
  for(const entry of current.magnets)if(!entry.done&&entry.next<=match.frame)magnetTick(match,hero,current,entry,ability(match,3));
  current.magnets=current.magnets.filter(entry=>!entry.done);
  for(const entry of current.petrified)if(entry.until<=match.frame)release(match,hero,current,entry);
  current.petrified=current.petrified.filter(entry=>!entry.done);
  if(current.slows.length||current.silences.length)statusTick(match,current);
  current.effects=current.effects.filter(value=>value.until>match.frame);
 },
 aiOrder(match,hero,target){
  const current=hero.skillState?.earthSpirit;
  if(!target||!match.visibleTo(hero.team,target)||current?.roll||!eligible(match,hero,target))return null;
  const actor=hero.actor??hero.team,gap=distance(hero,target);
  if(match.canCast(hero,3)&&gap<=ability(match,3).radius)return {actor,type:"cast",arg:3};
  const stones=(current?.stones??[]).map(id=>match.units.get(id)).filter(unit=>unit?.hp>0&&!flag(unit,ability(match,0).markerKey)&&!flag(unit,ability(match,2).markerKey));
  if(match.canCast(hero,0)){
   const stone=stones.find(unit=>within(hero,unit,match.rank(hero,0).castRange));
   if(stone)return {actor,type:"cast",arg:0,target:stone.id};
   if(gap<=match.rank(hero,0).castRange&&match.canCast(hero,0,target))return {actor,type:"cast",arg:0,target:target.id};
  }
  if(match.canCast(hero,2)){
   const stone=stones.find(unit=>within(hero,unit,match.rank(hero,2).castRange));
   if(stone)return {actor,type:"cast",arg:2,target:stone.id};
   if(match.canCast(hero,5)&&gap<=match.rank(hero,5).castRange)return {actor,type:"groundCast",arg:5,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  }
  if(match.canCast(hero,1)&&gap<=ability(match,1).extendedDistance)return {actor,type:"groundCast",arg:1,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  if(match.canCast(hero,6,target)&&gap<=match.rank(hero,6).castRange)return {actor,type:"cast",arg:6,target:target.id};
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.earthSpirit,result=[];
  if(!current)return result;
  for(const entry of current.effects)result.push({
   kind:"ground",key:`earth:${hero.id}:effect:${entry.serial}`,source:hero.id,target:0,skill:entry.slot,model:entry.model,
   sequence:entry.sequence,loop:false,begin:entry.begin,until:entry.until,x:entry.x,y:entry.y,height:0,
  });
  for(const entry of current.motions)if(entry.slot===2&&!entry.done)attached(match,hero,result,ability(match,2).effect,2,"grip:"+entry.serial,entry.unit,entry.begin);
  for(const entry of current.silences)attached(match,hero,result,ability(match,2).buff,2,"silence:"+entry.target,entry.target,entry.begin);
  for(const entry of current.magnets)attached(match,hero,result,ability(match,3).marker,3,"magnet:"+entry.target,entry.target,entry.begin);
  return result;
 },
};
