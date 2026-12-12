import {fixed} from "../navigation.mjs";
import {ticks,worldPoint} from "../simulation-units.mjs";
import {captureSpellBlock,hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit,isWardUnit} from "../spell-protection.mjs";
import {applyPause,removePause} from "../status.mjs";

function state(hero){
  return hero.skillState.stormSpirit??={serial:0,remnants:[],vortices:[],slows:[],charge:null,watchers:[],flights:[],arts:[]};
}

function ability(match,slot){
  return match.data.abilities[match.data.heroes.stormSpirit.abilities[slot]];
}

function within(a,b,radius){
  return (a.x-b.x)**2+(a.y-b.y)**2<=(radius*fixed)**2;
}

function enemy(match,hero,target,definition){
  return target.hp>0&&!target.removed&&target.team!==hero.team&&target.kind!=="structure"&&!hasUnitAbility(match,target,definition.excludedMarker);
}

function targets(match,hero,origin,radius,definition){
  const result=[];
  for(const target of match.units.values()){
    if(!within(target,origin,radius)||!enemy(match,hero,target,definition))continue;
    const data=match.blueprint(target);
    if((target.ancient||data.unitTypes?.includes("ancient"))&&!definition.allowedAncientTypes.includes(data.id))continue;
    result.push(target);
  }
  return result;
}

function direction(origin,target,step){
  const x=target.x-origin.x,y=target.y-origin.y;
  const length=Math.hypot(x,y);
  return length?{dx:Math.round(x*step/length),dy:Math.round(y*step/length)}:{dx:step,dy:0};
}

function proxy(match,hero,id,point,spell,durationMs=0,timedLifeBuff=""){
  const unit=match.spawnSummoned(hero,match.data.summonedUnits[id],[point.x/fixed,point.y/fixed],{ability:spell,durationMs,timedLifeBuff});
  unit.idleAggro=false;
  unit.skillState??={};
  return unit;
}

function art(match,hero,slot,field,point,target=null,durationMs=null){
  const current=state(hero),model=ability(match,slot)[field];
  current.arts.push({serial:++current.serial,slot,field,x:point.x,y:point.y,target:target?.id??0,begin:match.frame,until:match.frame+ticks(durationMs??model.modelDurationMs),persistent:durationMs!==null});
}

function prepare(match,hero,rank){
  const current=state(hero),definition=ability(match,0);
  const time=definition.periodMs*definition.armTicks;
  current.remnants.push({x:hero.x,y:hero.y,facing:hero.facing,rank:rank.rank,arm:match.frame+ticks(time),next:0,id:0});
  art(match,hero,0,"shieldEffect",hero,null,definition.periodMs);
  art(match,hero,0,"armEffect",hero,null,time);
}

function updateRemnant(match,hero,entry){
  if(entry.arm>match.frame)return true;
  const definition=ability(match,0);
  if(!entry.id){
    const unit=proxy(match,hero,definition.proxy,entry,definition.id,definition.durationMs,definition.timedLifeBuff);
    unit.facing=entry.facing;
    unit.skillState.nativeOpacityByte=definition.opacityByte;
    entry.id=unit.id;
    entry.next=match.frame;
  }
  const unit=match.units.get(entry.id);
  if(!unit||unit.hp<=0)return false;
  if(unit.expires<=match.frame){
    unit.hidden=true;
    match.killNoReward(null,unit,"timed-life");
    return false;
  }
  if(entry.next<=match.frame){
    art(match,hero,0,"pulseEffect",unit,unit);
    entry.next+=ticks(definition.periodMs);
  }
  for(const trigger of match.units.values()){
    if(!within(trigger,unit,definition.triggerRadius)||!enemy(match,hero,trigger,definition))continue;
    const rank=definition.levels[entry.rank-1];
    for(const target of targets(match,hero,unit,definition.radius,definition)){
      art(match,hero,0,"hitEffect",target);
      const amount=match.damage(unit,target,rank.damageHundredths,"magic",definition.nativeDamageProfile);
      match.emit("stormRemnantHit",{source:hero.id,target:target.id,skill:0,proxy:unit.id,amount});
    }
    for(let i=0;i<definition.blastCopies;i++)art(match,hero,0,"blastEffect",unit);
    unit.hidden=true;
    match.killNoReward(null,unit,"remnant-exploded");
    return false;
  }
  return true;
}

function buff(unit,id,active){
  unit.skillState??={};
  const buffs=unit.skillState.buffs??=[];
  if(active&&!buffs.includes(id))buffs.push(id);
  if(!active)unit.skillState.buffs=buffs.filter(value=>value!==id);
}

function slow(match,hero,target,slot){
  const effect=ability(match,slot).slow;
  const caster=proxy(match,hero,effect.proxy,target,effect.id);
  caster.skillState.nativeAbilityLevels={[effect.id]:1};
  caster.skillState.nativeOrder="slow";
  caster.facing=slot===1?hero.facing:0;
  const original=match.blueprint(target);
  if(target.hp<=0||target.invulnerable||isLocustUnit(match,target)||isMagicImmune(match,target)||isWardUnit(match,target))return;
  if(effect.targetTypes.includes("nonancient")&&(target.ancient||original.unitTypes?.includes("ancient")))return;
  const until=match.frame+ticks(target.kind==="hero"?effect.durationMs:effect.unitDurationMs);
  const id=effect.buff.id,current=state(hero);
  buff(target,id,true);
  target.skillState.slows=(target.skillState.slows??[]).filter(row=>row.buff!==id);
  target.skillState.slows.push({source:hero.id,buff:id,ability:effect.id,until,moveBasisPoints:effect.moveBasisPoints,attackBasisPoints:effect.attackBasisPoints});
  current.slows=current.slows.filter(entry=>entry.target!==target.id||entry.buff!==id);
  current.slows.push({target:target.id,buff:id,until});
}

function updateSlow(match,hero,entry){
  const target=match.units.get(entry.target);
  if(!target)return false;
  if(target.hp>0&&entry.until>match.frame&&hasUnitAbility(match,target,entry.buff))return true;
  const active=target.skillState?.slows??[];
  target.skillState.slows=active.filter(row=>row.source!==hero.id||row.buff!==entry.buff);
  if(!target.skillState.slows.some(row=>row.buff===entry.buff))buff(target,entry.buff,false);
  return false;
}

function vortex(match,hero,target,rank){
  const definition=ability(match,1);
  if(!target||match.blueprint(target).id===definition.excludedType||captureSpellBlock(match,hero,target,1))return;
  const current=state(hero);
  const caster=proxy(match,hero,definition.proxy,hero,definition.leash,rank.proxyDurationMs,definition.timedLifeBuff);
  caster.facing=hero.facing;
  caster.skillState.nativeAbilityLevels={[definition.leash]:rank.rank};
  caster.skillState.nativeOrder="magicleash";
  const duration=target.kind==="hero"?rank.durationMs:rank.unitDurationMs;
  const token="stormSpirit:vortex:"+hero.id+":"+(++current.serial);
  const entry={
    id:caster.id,target:target.id,token,rank:rank.rank,x:hero.x,y:hero.y,...direction(hero,target,definition.stepFixed),
    begin:match.frame,until:match.frame+ticks(duration),next:match.frame+ticks(definition.periodMs),steps:rank.steps,active:true
  };
  current.vortices.push(entry);
  match.clearOrder(target,"stun");
  applyPause(match,target,{source:caster.id,ability:definition.leash,token});
  buff(target,definition.targetBuff.id,true);
  buff(caster,definition.soundBuff.id,true);
  slow(match,hero,hero,1);
  match.emit("skillSound",{source:hero.id,target:target.id,skill:1,key:definition.soundKey,token,loop:true,global:false,x:Math.round(hero.x/fixed),y:Math.round(hero.y/fixed)});
}

function endLeash(match,hero,entry,reason){
  if(!entry.active)return;
  entry.active=false;
  const target=match.units.get(entry.target),definition=ability(match,1);
  const caster=match.units.get(entry.id);
  if(target){
    removePause(match,target,entry.token);
    if(!target.skillState.pauses.some(row=>row.ability===definition.leash))buff(target,definition.targetBuff.id,false);
  }
  if(caster)buff(caster,definition.soundBuff.id,false);
  match.emit("skillSoundStop",{source:hero.id,skill:1,key:definition.soundKey,token:entry.token,reason});
}

function drag(match,target,entry){
  let x=target.x-entry.dx,y=target.y-entry.dy;
  if((entry.x-x)**2+(entry.y-y)**2<ability(match,1).snapDistanceSquared*fixed*fixed){
    x=entry.x;
    y=entry.y;
  }
  match.forcePosition(target,x,y);
  entry.steps--;
}

function updateVortex(match,hero,entry){
  const target=match.units.get(entry.target);
  if(!target||target.hp<=0||entry.steps<=0){
    endLeash(match,hero,entry,"death");
    return false;
  }
  if(match.frame>=entry.next){
    drag(match,target,entry);
    entry.next+=ticks(ability(match,1).periodMs);
  }
  if(match.frame>=entry.until||!hasUnitAbility(match,target,ability(match,1).targetBuff.id))endLeash(match,hero,entry,"completed");
  return entry.steps>0;
}

function charge(match,hero,event){
  if(hero?.key!=="stormSpirit"||!hero.skills[2]||hero.illusion||hero.isIllusion)return;
  const definition=ability(match,2);
  if(!definition.triggers.includes(event.ability))return;
  const current=state(hero);
  if(current.charge)return;
  hero.skillState.nativeIntegers??={};
  hero.skillState.nativeIntegers[definition.chargeKey]=1;
  current.charge={begin:match.frame,serial:++current.serial};
}

function watchAttack(match,hero,target){
  const current=hero?.skillState?.stormSpirit;
  if(!current?.charge||target.kind==="structure"||target.team===hero.team)return;
  current.watchers=current.watchers.filter(entry=>entry.target!==target.id);
  current.watchers.push({target:target.id,until:match.frame+ticks(ability(match,2).windowMs)});
}

function discharge(match,hero,target){
  const current=hero?.skillState?.stormSpirit;
  if(!current?.charge||!current.watchers.some(entry=>entry.target===target.id&&entry.until>match.frame))return;
  const definition=ability(match,2),rank=definition.levels[hero.skills[2]-1];
  current.charge=null;
  hero.skillState.nativeIntegers[definition.chargeKey]=2;
  current.watchers=current.watchers.filter(entry=>entry.target!==target.id);
  const center={x:target.x,y:target.y};
  for(const victim of targets(match,hero,center,definition.radius,definition)){
    slow(match,hero,victim,2);
    const amount=match.damage(hero,victim,rank.damageHundredths,"magic",definition.nativeDamageProfile);
    match.emit("stormOverloadHit",{source:hero.id,target:victim.id,skill:2,amount});
  }
  art(match,hero,2,"clapEffect",center);
}

function initialCost(hero,definition){
  return definition.initialHundredths+Math.round(hero.maxMana*definition.initialBasisPoints/10000);
}

function startBall(match,hero){
  const definition=ability(match,3);
  if((hero.mana-definition.initialHundredths)*10000>=hero.maxMana*definition.initialBasisPoints)return true;
  match.emit("interfaceError",{source:hero.id,target:hero.id,skill:3,audienceActor:hero.actor,text:definition.errorText,lifetimeMs:definition.errorDurationMs,color:[255,255,204,0],nativePositionHundredths:[50,-100]});
  match.emit("skillSound",{source:hero.id,target:hero.id,skill:3,key:"stormSpiritError",global:true,audienceActor:hero.actor});
  return false;
}

function fly(match,hero,order,rank){
  const current=state(hero),definition=ability(match,3);
  hero.mana=Math.max(0,hero.mana-initialCost(hero,definition));
  if(hero.mana<=definition.minRemainingHundredths)return;
  const target=match.units.get(order.target)??worldPoint(order.x,order.y);
  const steps=Math.max(1,Math.floor(Math.hypot(hero.x-target.x,hero.y-target.y)/(rank.step*fixed)));
  const body=proxy(match,hero,definition.proxy,hero,definition.id);
  const tail=proxy(match,hero,definition.tailProxy,hero,definition.id);
  body.pathingDisabled=true;
  tail.skillState.nativeOpacityByte=0;
  if(!current.flights.length){
    current.previousInvulnerable=Boolean(hero.invulnerable);
    current.previousPathingDisabled=Boolean(hero.pathingDisabled);
  }
  hero.invulnerable=true;
  hero.pathingDisabled=true;
  const flight={
    id:body.id,tail:tail.id,rank:rank.rank,steps,count:0,residual:0,visited:[],
    x:hero.x,y:hero.y,tx:target.x,ty:target.y,begin:match.frame,nextUs:match.frame*50000+definition.periodUs,
    until:match.frame+Math.ceil(steps*definition.periodUs/50000)
  };
  current.flights.push(flight);
  match.disjoint(hero);
  match.emit("stormBallStart",{source:hero.id,skill:3,proxy:body.id,tail:tail.id,steps});
}

function finishBall(match,hero,flight,reason){
  const current=state(hero);
  current.flights=current.flights.filter(other=>other!==flight);
  match.units.delete(flight.id);
  match.units.delete(flight.tail);
  if(!current.flights.length){
    hero.invulnerable=current.previousInvulnerable;
    hero.pathingDisabled=current.previousPathingDisabled;
  }
  match.unitBodies.invalidate();
  match.vision.updated=-1;
  match.vision.cached=null;
  match.emit("stormBallEnd",{source:hero.id,skill:3,proxy:flight.id,reason,x:hero.x,y:hero.y});
}

function updateFlight(match,hero,flight,nowUs){
  const definition=ability(match,3),rank=definition.levels[flight.rank-1];
  const body=match.units.get(flight.id),tail=match.units.get(flight.tail);
  if(!body||!tail||hero.hp<=0){finishBall(match,hero,flight,"removed");return;}
  while(flight.nextUs<=nowUs){
    const {dx,dy}=direction(hero,{x:flight.tx,y:flight.ty},rank.step*fixed);
    flight.count++;
    if(flight.count>definition.tailAfter){flight.x+=dx;flight.y+=dy;}
    const denominator=definition.travelDistance*10000;
    const cost=flight.residual+rank.step*(definition.travelHundredths*10000+hero.maxMana*definition.travelBasisPoints);
    const spent=Math.round(cost/denominator);
    flight.residual=cost-spent*denominator;
    hero.mana=Math.max(0,hero.mana-spent);
    body.x=tail.x=hero.x+dx;
    body.y=tail.y=hero.y+dy;
    match.forcePosition(hero,body.x,body.y);
    const raw=Math.round(flight.count*rank.step*rank.damagePer100Hundredths/100);
    for(const victim of targets(match,hero,hero,rank.radius,definition)){
      if(flight.visited.includes(victim.id))continue;
      flight.visited.push(victim.id);
      const amount=match.damage(hero,victim,raw,"magic",definition.nativeDamageProfile);
      art(match,hero,3,"hitEffect",victim,victim);
      match.emit("stormBallHit",{source:hero.id,target:victim.id,skill:3,proxy:flight.id,amount,sourceAtUs:flight.nextUs});
    }
    match.killTreesInSquare(hero.x,hero.y,definition.treeRadius);
    if(flight.count===flight.steps||hero.mana<definition.endBelowHundredths){
      finishBall(match,hero,flight,flight.count===flight.steps?"completed":"depleted");
      return;
    }
    flight.nextUs+=definition.periodUs;
  }
}

function modelVisual(match,hero,entry,model){
  const standAt=entry.begin+ticks(model.nativeSequences.birth?.durationMs??0);
  const loop=Boolean(entry.persistent&&model.nativeSequences.stand&&match.frame>=standAt);
  const sequence=loop?"stand":model.sequence;
  return {
    kind:entry.target?"attachment":"ground",key:"stormSpirit:"+hero.id+":"+entry.serial+":"+sequence,
    source:hero.id,target:entry.target,skill:entry.slot,x:entry.x,y:entry.y,begin:loop?standAt:entry.begin,until:entry.until,
    model:model.model,attachment:model.attachment,sequence,loop,deathOnRemove:Boolean(model.nativeSequences.death&&(loop||!entry.persistent||entry.until<=standAt))
  };
}

function lightning(match,slot,entry,target){
  const settings=ability(match,slot).lightning;
  const caster=match.units.get(entry.id);
  return {
    kind:"lightning",key:"stormSpirit:lightning:"+entry.id,source:entry.id,target:target.id,skill:slot,
    x:entry.x,y:entry.y,tx:target.x,ty:target.y,begin:entry.begin,until:entry.until,settings,type:settings.type,texture:settings.texture,
    sourceHeight:slot===1?match.blueprint(caster).defaultFlyHeight:0,targetHeight:slot===1?match.blueprint(target).weaponVisual?.impactZ??0:0
  };
}

function visuals(match,hero){
  const current=hero.skillState?.stormSpirit,result=[];
  if(!current)return result;
  for(const entry of current.arts)result.push(modelVisual(match,hero,entry,ability(match,entry.slot)[entry.field]));
  if(current.charge&&hero.hp>0){
    for(const [i,hand] of ability(match,2).hands.entries()){
      const entry={...current.charge,serial:"charge:"+current.charge.serial+":"+i,target:hero.id,slot:2,persistent:true};
      result.push({...modelVisual(match,hero,entry,hand),audienceTeams:[hero.team],observers:true});
    }
  }
  for(const entry of current.vortices){
    const target=match.units.get(entry.target);
    if(!entry.active||!target||!match.units.has(entry.id))continue;
    result.push(lightning(match,1,entry,target));
    result.push(modelVisual(match,hero,{...entry,serial:entry.token,slot:1,persistent:true},ability(match,1).targetBuff));
  }
  for(const entry of current.flights){
    const body=match.units.get(entry.id);
    if(!body)continue;
    result.push(lightning(match,3,entry,body));
    result.push(modelVisual(match,hero,{...entry,serial:"tail:"+entry.tail,target:entry.tail,slot:3,persistent:true},ability(match,3).tailEffect));
  }
  return result;
}

export const stormSpiritKit={
  target(slot){return ["none","unit","passive","unit-or-point"][slot];},
  canCast(match,hero,slot,target){
    if(slot===0)return !target;
    if(slot===1)return Boolean(match.spellTarget(hero,target)&&isOrganicUnit(match,target));
    return slot===3&&(!target||Boolean(match.spellTarget(hero,target)));
  },
  onCastStart(match,hero,order){return order.arg!==3||startBall(match,hero);},
  onSpellEffect:charge,
  onAttackStart:watchAttack,
  onBeforeLifeDamage:discharge,
  onCast(match,hero,order,rank){
    if(order.arg===0)prepare(match,hero,rank);
    else if(order.arg===1)vortex(match,hero,match.units.get(order.target),rank);
    else if(order.arg===3)fly(match,hero,order,rank);
  },
  onUnitDeath(match,killer,victim){
    for(const hero of match.players){
      const current=hero?.skillState?.stormSpirit;
      if(!current)continue;
      for(const entry of current.vortices){
        if(entry.target===victim.id&&entry.steps>0){
          drag(match,victim,entry);
          entry.steps=0;
        }
        if(entry.target===victim.id||entry.id===victim.id)endLeash(match,hero,entry,"death");
      }
      if(victim===hero)for(const flight of current.flights)finishBall(match,hero,flight,"death");
      if(current.remnants.some(entry=>entry.id===victim.id)){
        victim.hidden=true;
        for(const corpse of match.corpses)if(corpse.source===victim.id)corpse.hidden=true;
      }
    }
  },
  onTick(match,hero){
    const current=hero.skillState?.stormSpirit;
    if(!current)return;
    current.watchers=current.watchers.filter(entry=>entry.until>match.frame);
    current.slows=current.slows.filter(entry=>updateSlow(match,hero,entry));
    current.remnants=current.remnants.filter(entry=>updateRemnant(match,hero,entry));
    current.vortices=current.vortices.filter(entry=>updateVortex(match,hero,entry));
    for(const flight of current.flights)updateFlight(match,hero,flight,match.frame*50000);
    current.arts=current.arts.filter(entry=>entry.until>match.frame&&(!entry.target||match.units.get(entry.target)?.hp>0));
  },
  presentation(match,hero){
    return {opacityByte:hero.skillState?.stormSpirit?.flights.length?0:255};
  },
  audioLoops(match,hero){
    return (hero.skillState?.stormSpirit?.vortices??[]).filter(entry=>entry.active).map(entry=>({
      token:entry.token,key:ability(match,1).soundKey,source:hero.id,global:false,x:Math.round(entry.x/fixed),y:Math.round(entry.y/fixed)
    }));
  },
  aiOrder(match,hero,target){
    if(!target||!match.visibleTo(hero.team,target))return null;
    const current=hero.skillState?.stormSpirit;
    if(current?.charge&&within(hero,target,match.stats(hero).range))return null;
    if(match.canCast(hero,1,target)&&within(hero,target,match.rank(hero,1).castRange))return {actor:hero.actor,type:"cast",arg:1,target:target.id};
    if(match.canCast(hero,0)&&within(hero,target,ability(match,0).triggerRadius))return {actor:hero.actor,type:"cast",arg:0,target:0};
    if(target.kind!=="hero"||current?.flights.length||!match.canCast(hero,3)||within(hero,target,match.stats(hero).range))return null;
    const definition=ability(match,3);
    const distance=Math.ceil(Math.hypot(hero.x-target.x,hero.y-target.y)/fixed);
    const spent=initialCost(hero,definition)+Math.ceil(distance*(definition.travelHundredths+hero.maxMana*definition.travelBasisPoints/10000)/definition.travelDistance);
    if(hero.mana<=spent+definition.minRemainingHundredths)return null;
    return {actor:hero.actor,type:"groundCast",arg:3,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  },
  visuals
};
