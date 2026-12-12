import {heroIllusionDefinition,heroIllusionDamage}from "../hero-illusions.mjs";
import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {reveal,transport}from "../unit-position.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune}from "../spell-protection.mjs";

function state(hero){
 hero.skillState??={};
 return hero.skillState.darkSeer??={serial:0,pulls:[],shells:[],surges:[],walls:[],bursts:[],autocast:false};
}

function ability(match,slot){
 return match.data.abilities[match.data.heroes.darkSeer.abilities[slot]];
}

function within(a,b,radius){
 const dx=a.x-b.x,dy=a.y-b.y;
 return dx*dx+dy*dy<=(radius*fixed)**2;
}

function sound(match,hero,slot,point){
 match.emit("skillSound",{source:hero.id,skill:slot,key:ability(match,slot).soundKey,global:false,x:Math.round(point.x/fixed),y:Math.round(point.y/fixed)});
}

function burst(match,hero,slot,point){
 const current=state(hero),art=ability(match,slot).effect;
 current.bursts.push({serial:++current.serial,slot,x:point.x,y:point.y,target:slot===2?point.id:0,begin:match.frame,until:match.frame+ticks(art.modelDurationMs)});
}

function legalHost(match,hero,target,slot){
 if(!target||target.hp<=0||target.kind==="structure"||isLocustUnit(match,target)||!match.visibleTo(hero.team,target))return false;
 const native=match.blueprint(target);
 if(native.targetTypes?.includes("structure")||native.unitTypes?.includes("structure"))return false;
 if(slot===2)return hero.team===target.team;
 return !target.invulnerable&&!target.ancient&&!native.unitTypes?.includes("ancient")&&(hero.team===target.team||!isMagicImmune(match,target));
}

function hostile(match,hero,target){
 if(target.hp<=0||hero.team===target.team||target.kind==="structure")return false;
 const definition=ability(match,0),native=match.blueprint(target);
 if(native.unitTypes?.includes("structure")||native.targetTypes?.includes("structure")||hasUnitAbility(match,target,definition.excludedAbility)||isLocustUnit(match,target))return false;
 return !target.ancient&&!native.unitTypes?.includes("ancient")||definition.allowedAncients.includes(native.id);
}

function vacuumPoint(match,x,y){
 if(!match.nav.walkable(x,y))return false;
 const point=worldPoint(x,y);
 return !ability(match,0).excludedRegions.some(([left,bottom,right,top])=>point.x>=left&&point.x<=right&&point.y>=bottom&&point.y<=top);
}

function vacuumStart(match,hero,order){
 if(vacuumPoint(match,order.x,order.y))return true;
 const error=ability(match,0).castError,actor=hero.actor??hero.ownerActor;
 match.emit("interfaceError",{source:hero.id,target:hero.id,skill:0,text:error.text,lifetimeMs:error.durationMs,color:error.color,nativePositionHundredths:error.position,audienceActor:actor});
 match.emit("skillSound",{source:hero.id,target:hero.id,skill:0,key:error.sound,global:true,audienceActor:actor});
 return false;
}

function vacuum(match,hero,order,rank){
 const current=state(hero),definition=ability(match,0),point=worldPoint(order.x,order.y);
 sound(match,hero,0,point);burst(match,hero,0,point);
 for(const target of match.units.values()){
  if(!within(point,target,rank.radius)||!hostile(match,hero,target)||isMagicImmune(match,target)||definition.blockedBuffs.some(id=>hasUnitAbility(match,target,id)))continue;
  current.pulls.push({target:target.id,rank:rank.rank,steps:0,dx:point.x-target.x,dy:point.y-target.y,nextMs:match.frame*50+definition.periodMs});
 }
 match.killTreesInSquare(point.x,point.y,definition.treeSquare);
}

function advancePulls(match,hero,current){
 const definition=ability(match,0);
 for(const entry of current.pulls){
  const target=match.units.get(entry.target);
  if(!target||target.hp<=0){entry.done=true;continue;}
  while(entry.nextMs<=match.frame*50&&entry.steps<definition.steps){
   const position=delta=>Math.round(delta*(entry.steps+1)/definition.divisor)-Math.round(delta*entry.steps/definition.divisor);
   const x=target.x+position(entry.dx),y=target.y+position(entry.dy);
   if(target.kind==="hero"||match.blueprint(target).unitTypes?.includes("hero"))transport(match,target,x,y);
   else{target.x=x;target.y=y;}
   entry.steps++;entry.nextMs+=definition.periodMs;
  }
  match.unitBodies.invalidate();match.vision.updated=-1;
  if(entry.steps===definition.steps){
   entry.done=true;
   const amount=match.damage(hero,target,definition.levels[entry.rank-1].damageHundredths,"magic",definition.damageProfile);
   match.emit("darkSeerVacuumHit",{source:hero.id,target:target.id,skill:0,rank:entry.rank,steps:entry.steps,amount});
  }
 }
 current.pulls=current.pulls.filter(entry=>!entry.done);
}

function shell(match,hero,target){
 const current=state(hero),definition=ability(match,1);
 current.shells.push({serial:++current.serial,target:target.id,count:0,begin:match.frame,next:match.frame+ticks(definition.periodMs)});
 sound(match,hero,1,target);
}

function pulse(match,hero,entry,event){
 const definition=ability(match,1),host=match.units.get(entry.target);
 if(entry.done)return;
 entry.count++;
 if(!host||host.hp<=0||entry.count>definition.ticks||entry.count>definition.sameHostAfter&&event?.ability===definition.id&&event.target===host.id){
  entry.done=true;
  return;
 }
 const rank=hero.skills[1],raw=definition.levels[rank-1].damageHundredths;
 for(const victim of [...match.units.values()]){
  if(victim===host||!within(victim,host,definition.radius)||!hostile(match,hero,victim))continue;
  const amount=match.damage(hero,victim,raw,"magic",definition.damageProfile);
  match.emit("darkSeerShellTick",{source:hero.id,target:victim.id,host:host.id,skill:1,rank,raw,amount,cause:event?"spell":"timer",serial:entry.serial});
 }
}

function advanceShells(match,hero,current,event){
 for(const entry of current.shells){
  if(event)pulse(match,hero,entry,event);
  else while(!entry.done&&entry.next<=match.frame){
   entry.next+=ticks(ability(match,1).periodMs);
   pulse(match,hero,entry);
  }
 }
 current.shells=current.shells.filter(entry=>!entry.done);
}

function removeBuffs(unit,ids){
 for(const container of [unit,unit?.skillState]){
  if(!container)continue;
  for(const field of ["abilities","buffs","nativeAbilities","nativeBuffs","nativeAbilityLevels"]){
   const values=container[field];
   if(Array.isArray(values))container[field]=values.filter(value=>!ids.includes(value));
   else if(values&&typeof values==="object")for(const id of ids)delete values[id];
  }
 }
 for(const field of ["speedBonuses","slows","blinds","attackBonuses","armorBonuses"]){
  const values=unit?.skillState?.[field];
  if(values)unit.skillState[field]=values.filter(value=>!ids.includes(value.buff));
 }
}

function surge(match,hero,target,rank){
 const current=state(hero),definition=ability(match,2),buff=definition.buff.id;
 const until=match.frame+ticks(rank.durationMs);
 target.skillState??={};target.skillState.buffs??=[];target.skillState.speedBonuses??=[];
 if(!target.skillState.buffs.includes(buff))target.skillState.buffs.push(buff);
 target.skillState.speedBonuses.push({source:hero.id,ability:definition.id,buff,stackGroup:buff,until,moveBasisPoints:rank.moveBasisPoints});
 current.surges.push({target:target.id,until});
 sound(match,hero,2,target);burst(match,hero,2,target);
}

function advanceSurges(match,current){
 const definition=ability(match,2),buff=definition.buff.id;
 for(const entry of current.surges){
  const target=match.units.get(entry.target);
  if(!target)continue;
  if(entry.until<=match.frame)removeBuffs(target,definition.removeBuffs);
  else if(target.hp<=0||!hasUnitAbility(match,target,buff))removeBuffs(target,[buff]);
 }
 current.surges=current.surges.filter(entry=>entry.until>match.frame&&match.units.has(entry.target));
}

function form(match,hero,rank){
 const scepter=ability(match,3).scepter;
 if(!rank.rank||!hero.inventory?.some(item=>item&&scepter.itemIds.includes(item.id)))return rank;
 return {...scepter.levels[rank.rank-1],nativeAbility:scepter.ability,nativeRank:rank.rank,scepter:true};
}

function wall(match,hero,order,rank){
 const current=state(hero),definition=ability(match,3),center=worldPoint(order.x,order.y);
 const dx=center.x-hero.x,dy=center.y-hero.y,angle=dx||dy?Math.atan2(dy,dx):hero.facing/1000;
 hero.facing=Math.round(angle*1000);
 const axis=angle-definition.facingOffset*Math.PI/180,detectorAngle=axis-definition.detectorOffset*Math.PI/180;
 const detectors=Array.from({length:definition.detectors},(_,index)=>{
  const distance=(definition.first-definition.spacing*index)*fixed;
  return {x:center.x+Math.round(distance*Math.cos(detectorAngle)),y:center.y+Math.round(distance*Math.sin(detectorAngle))};
 });
 const unit=match.data.summonedUnits[definition.centerUnit];
 const entry={serial:++current.serial,id:match.nextId++,...center,begin:match.frame,until:match.frame+ticks(rank.durationMs),facingMilliRadians:Math.round(axis*1000),scepter:Boolean(rank.scepter),detectors,images:[],inside:[]};
 current.walls.push(entry);
 reveal(match,hero,center,unit.sight[match.isNight()?"night":"day"],rank.durationMs,{fly:unit.movementType==="fly",ability:definition.id});
 sound(match,hero,3,center);
 detect(match,hero,entry);
}

function replicate(match,hero,entry,target){
 const definition=ability(match,3),native=definition.replica,unit=match.data.summonedUnits[definition.centerUnit];
 const index=hero.skills[3]+(entry.scepter?native.scepterOffset:0),rank=native.levels[index-1];
 const caster={id:entry.id,kind:"proxy",key:unit.id,definition:unit,x:entry.x,y:entry.y,ownerActor:hero.actor,ownerHeroId:hero.id,team:hero.team,hp:unit.hp*100,maxHp:unit.hp*100,skillState:{}};
 const summon=match.spawnSummoned(hero,heroIllusionDefinition(match,target,rank),[target.x/fixed,target.y/fixed],{ability:native.id,controllable:true,durationMs:Math.min(rank.durationMs,(entry.until-match.frame)*50)});
 Object.assign(summon,{illusion:true,facing:target.facing,level:target.level,properName:target.properName,hp:target.hp,maxHp:target.maxHp,mana:target.mana??0,maxMana:target.maxMana??0});
 summon.skillState.nativeOpacityByte=native.opacityByte;
 summon.skillState.darkSeerReplica={target:target.id,wall:entry.id,level:index,incomingBasisPoints:rank.incomingBasisPoints};
 entry.images.push({target:target.id,id:summon.id});
 const amount=match.damage(caster,target,definition.damageHundredths,"magic",definition.damageProfile);
 burst(match,hero,3,target);
 match.emit("darkSeerReplica",{source:entry.id,owner:hero.id,target:target.id,skill:3,ability:native.id,rank:index,unit:summon.id,amount});
}

function detect(match,hero,entry){
 const definition=ability(match,3),inside=[];
 for(const target of [...match.units.values()]){
  if(target.team===hero.team||target.hp<=0||target.kind!=="hero"&&!target.illusion)continue;
  if(definition.excludedTypes.includes(match.blueprint(target).id))continue;
  const indices=[];
  for(const [index,detector]of entry.detectors.entries())if(within(detector,target,definition.radius))indices.push(index);
  if(!indices.length)continue;
  inside.push({id:target.id,indices});
  if(entry.images.some(item=>item.target===target.id))continue;
  const previous=entry.inside.find(item=>item.id===target.id);
  if(indices.some(index=>!previous?.indices.includes(index)))replicate(match,hero,entry,target);
 }
 entry.inside=inside;
}

function advanceWalls(match,hero,current){
 for(const entry of current.walls){
  if(match.frame<entry.until){detect(match,hero,entry);continue;}
  for(const reference of entry.images){
   const image=match.units.get(reference.id);
   if(!image||image.hp<=0)continue;
   burst(match,hero,3,image);
   match.clearOrder(image);match.units.delete(image.id);match.unitBodies.invalidate();match.vision.updated=-1;
  }
 }
 current.walls=current.walls.filter(entry=>entry.until>match.frame);
}

function death(match,hero,victim){
 const current=hero.skillState?.darkSeer;
 if(!current)return;
 for(const entry of current.shells)if(entry.target===victim.id)entry.done=true;
 current.shells=current.shells.filter(entry=>!entry.done);
 current.pulls=current.pulls.filter(entry=>entry.target!==victim.id);
 if(current.surges.some(entry=>entry.target===victim.id))removeBuffs(victim,[ability(match,2).buff.id]);
 for(const wall of current.walls){
  if(!wall.images.some(image=>image.id===victim.id))continue;
  wall.images=wall.images.filter(image=>image.id!==victim.id);
  burst(match,hero,3,victim);
 }
}

function visuals(match,hero){
 const current=hero.skillState?.darkSeer;
 if(!current)return [];
 const prefix="darkSeer:"+hero.id+":",result=[];
 for(const entry of current.bursts){
  const art=ability(match,entry.slot).effect,target=match.units.get(entry.target);
  if(entry.target&&!target?.hp)continue;
  result.push({key:prefix+entry.serial,kind:target?"attachment":"ground",source:hero.id,target:entry.target,skill:entry.slot,begin:entry.begin,until:entry.until,x:target?.x??entry.x,y:target?.y??entry.y,model:art.model,sequence:art.sequence,attachment:art.attachment,loop:false});
 }
 for(const entry of current.shells){
  const target=match.units.get(entry.target);
  if(!target?.hp||entry.done)continue;
  const definition=ability(match,1),art=definition.effect,stand=entry.begin+ticks(art.modelDurationMs),born=match.frame>=stand;
  result.push({key:prefix+entry.serial+(born?":stand":":birth"),kind:"attachment",source:hero.id,target:target.id,skill:1,begin:born?stand:entry.begin,until:entry.next+(definition.ticks-entry.count)*ticks(definition.periodMs),x:target.x,y:target.y,model:art.model,attachment:art.attachment,sequence:born?"stand":art.sequence,loop:born,deathOnRemove:born});
 }
 for(const entry of current.walls){
  const native=match.data.summonedUnits[ability(match,3).centerUnit];
  result.push({key:prefix+entry.serial,kind:"unit",source:hero.id,target:0,skill:3,x:entry.x,y:entry.y,model:native.model,scale:Number(native.modelScale),sequence:"stand",loop:true,facingMilliRadians:entry.facingMilliRadians,begin:entry.begin,until:entry.until});
 }
 return result;
}

export const darkSeerKit={
 target(slot){return [0,3].includes(slot)?"point":"unit";},
 canCast(match,hero,slot,target){return slot===0||slot===3||legalHost(match,hero,target,slot);},
 modifyRank(match,hero,slot,rank){return slot===3?form(match,hero,rank):rank;},
 modifySummonDamage(match,hero,source,target,amount,type){
  const replica=target.skillState?.darkSeerReplica;
  if(!replica)return amount;
  return heroIllusionDamage(amount,type,replica.incomingBasisPoints);
 },
 autocastState(match,hero,slot){return slot===2?{enabled:Boolean(hero.skillState?.darkSeer?.autocast)}:null;},
 onAutocastOrder(match,hero,slot,enabled){
  if(slot!==2||typeof enabled!=="boolean"||!hero.skills[slot])return false;
  state(hero).autocast=enabled;return true;
 },
 autocastOrder(match,hero){
  if(!hero.skillState?.darkSeer?.autocast||!hero.skills[2]||hero.cooldowns[2]>match.frame)return null;
  const definition=ability(match,2),rank=match.rank(hero,2);
  for(const target of match.players){
   if(!target||!within(hero,target,rank.castRange)||hasUnitAbility(match,target,definition.buff.id)||!match.canCast(hero,2,target))continue;
   if(![...match.units.values()].some(enemy=>enemy.team!==hero.team&&enemy.hp>0&&within(target,enemy,rank.castRange)&&match.visibleTo(hero.team,enemy)))continue;
   return {actor:hero.actor,type:"cast",arg:2,target:target.id};
  }
  return null;
 },
 onCastStart(match,hero,order){return order.arg!==0||vacuumStart(match,hero,order);},
 onCast(match,hero,order,rank){
  if(order.arg===0)vacuum(match,hero,order,rank);
  if(order.arg===1)shell(match,hero,match.units.get(order.target));
  if(order.arg===2)surge(match,hero,match.units.get(order.target),rank);
  if(order.arg===3)wall(match,hero,order,rank);
 },
 onSpellEffect(match,caster,event){
  if(caster.key==="darkSeer"&&caster.skillState?.darkSeer?.shells.length)advanceShells(match,caster,caster.skillState.darkSeer,event);
 },
 onUnitDeath(match,killer,victim){for(const hero of match.players)if(hero?.key==="darkSeer")death(match,hero,victim);},
 onTick(match,hero){
  const current=hero.skillState?.darkSeer;
  if(!current)return;
  if(current.pulls.length)advancePulls(match,hero,current);
  if(current.shells.length)advanceShells(match,hero,current);
  if(current.surges.length)advanceSurges(match,current);
  if(current.walls.length)advanceWalls(match,hero,current);
  if(current.bursts.length)current.bursts=current.bursts.filter(entry=>entry.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target)||hero.skillState?.channel)return null;
  for(const slot of [3,0,1,2]){
   if(!hero.skills[slot])continue;
   const rank=match.rank(hero,slot),actor=hero.actor??hero.ownerActor;
   if(slot===1||slot===2){
    if(!match.canCast(hero,slot,hero)||slot===1&&!within(hero,target,ability(match,1).radius))continue;
    return {actor,type:"cast",arg:slot,target:hero.id};
   }
   const x=Math.round(target.x/fixed),y=Math.round(target.y/fixed);
   if(!match.canCast(hero,slot)||!within(hero,target,rank.castRange)||slot===0&&!vacuumPoint(match,x,y))continue;
   return {actor,type:"groundCast",arg:slot,x,y};
  }
  return null;
 },
 visuals,
};
