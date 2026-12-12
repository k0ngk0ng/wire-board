import {fixed} from "../navigation.mjs";
import {ticks,worldPoint} from "../simulation-units.mjs";
import {captureSpellBlock,hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit,isWardUnit} from "../spell-protection.mjs";
import {applyStun} from "../status.mjs";
import {applyBlind} from "../blind.mjs";
import {applyTimedLife} from "../unit-entry.mjs";
import {solarTimeAt} from "../solar-clock.mjs";

function state(hero){
  return hero.skillState.keeperOfTheLight??={serial:0,form:null,vision:null,charge:null,waves:[],leaks:[],restores:[],recalls:[],locks:[],pushes:[],arts:[]};
}

function ability(match,slot){
  const owner=match.data.heroes.keeperOfTheLight;
  const id=slot<4?owner.abilities[slot]:owner.auxiliaryAbilities.find(entry=>entry.command===slot).abilityId;
  return match.data.abilities[id];
}

function within(a,b,radius){
  return (a.x-b.x)**2+(a.y-b.y)**2<=(radius*fixed)**2;
}

function allowed(match,unit,definition){
  if(unit.hp<=0||unit.removed||unit.kind==="structure"||hasUnitAbility(match,unit,definition.excludedMarker))return false;
  const original=match.blueprint(unit);
  return !unit.ancient&&!original.unitTypes?.includes("ancient")||definition.allowedAncientTypes.includes(original.id);
}

function proxy(match,hero,id,point,spell,durationMs=0,timedLifeBuff=""){
  const unit=match.spawnSummoned(hero,match.data.summonedUnits[id],[point.x/fixed,point.y/fixed],{ability:spell,durationMs,timedLifeBuff});
  unit.idleAggro=false;
  unit.skillState??={};
  return unit;
}

function marker(unit,id,active){
  unit.skillState??={};
  const buffs=unit.skillState.buffs??=[];
  if(active&&!buffs.includes(id))buffs.push(id);
  if(!active)unit.skillState.buffs=buffs.filter(value=>value!==id);
}

function art(match,hero,slot,field,point,target=null,scale=1){
  const current=state(hero),model=ability(match,slot)[field];
  const sequence=model.nativeSequences.death?"death":model.sequence;
  current.arts.push({
    serial:++current.serial,slot,field,sequence,scale,x:point.x,y:point.y,target:target?.id??0,
    begin:match.frame,until:match.frame+ticks(model.nativeSequences[sequence].durationMs)
  });
}

function daylight(match){
  const definition=ability(match,3),hour=solarTimeAt(match);
  return hour>definition.dayStart&&hour<definition.dayEnd;
}

function upgraded(match,hero){
  return hero.inventory?.some(item=>item&&ability(match,3).scepter.itemIds.includes(item.id))??false;
}

function formRank(match,hero){
  if(hero.illusion||hero.isIllusion)return 0;
  if(upgraded(match,hero))return hero.skills[3]??0;
  const current=hero.skillState?.keeperOfTheLight?.form;
  return current?.until>match.frame?current.rank:0;
}

function endForm(match,hero){
  const current=state(hero);
  if(!current.form)return;
  current.form=null;
  marker(hero,ability(match,3).buff.id,false);
  match.emit("keeperSpiritEnd",{source:hero.id,skill:3});
}

function syncForm(match,hero){
  if(hero?.key!=="keeperOfTheLight"||hero.illusion||hero.isIllusion)return;
  const current=state(hero),spirit=ability(match,3),scepter=spirit.scepter,permanent=upgraded(match,hero);
  const level=hero.skills[3]??0;
  const levels=hero.skillState.nativeAbilityLevels??={};
  levels[spirit.active]=permanent?0:level;
  levels[scepter.passive]=permanent?level:0;
  if(permanent&&level){
    endForm(match,hero);
    if(!current.vision){
      const unit=proxy(match,hero,scepter.visionProxy,hero,scepter.passive);
      unit.hidden=true;
      current.vision={id:unit.id,next:match.frame+ticks(scepter.periodMs)};
    }
  }else if(current.vision){
    match.units.delete(current.vision.id);
    current.vision=null;
    match.unitBodies.invalidate();
    match.vision.updated=-1;
  }
}

function updateVision(match,hero,current){
  if(!current.vision||current.vision.next>match.frame)return;
  const unit=match.units.get(current.vision.id);
  if(!unit||unit.hp<=0){current.vision=null;return;}
  current.vision.next+=ticks(ability(match,3).scepter.periodMs);
  unit.hidden=hero.hp<=0||!daylight(match)||!upgraded(match,hero);
  if(!unit.hidden){unit.x=hero.x;unit.y=hero.y;}
  match.vision.updated=-1;
  match.vision.cached=null;
}

function shift(match,hero,rank){
  const current=state(hero),definition=ability(match,3);
  current.form={rank:rank.rank,begin:match.frame,until:match.frame+ticks(rank.durationMs)};
  marker(hero,definition.buff.id,true);
  match.emit("keeperSpirit",{source:hero.id,skill:3,form:definition.forms[rank.rank-1].id,until:current.form.until});
}

function along(entry,length){
  return {x:entry.x+Math.round(length*entry.dx/1000000),y:entry.y+Math.round(length*entry.dy/1000000)};
}

function prepare(match,hero,order,rank){
  const current=state(hero),definition=ability(match,0);
  const aim=match.units.get(order.target)??worldPoint(order.x,order.y);
  const angle=aim.x===hero.x&&aim.y===hero.y?hero.facing/1000:Math.atan2(aim.y-hero.y,aim.x-hero.x);
  const heading={x:hero.x,y:hero.y,dx:Math.round(Math.cos(angle)*1000000),dy:Math.round(Math.sin(angle)*1000000)};
  const position=along(heading,definition.originOffset*fixed);
  const charge=proxy(match,hero,definition.chargeProxy,position,definition.id);
  charge.facing=Math.round(angle*1000);
  const spirit=formRank(match,hero)>0;
  const begin=match.frame;
  current.charge={
    ...heading,...position,proxy:charge.id,ghost:0,spirit,facing:charge.facing,begin,rank:rank.rank,steps:0,
    next:begin+ticks(definition.chargePeriodMs),until:begin+ticks(rank.channelMs+(spirit?definition.chargePeriodMs:0))
  };
  if(spirit){
    const projection=proxy(match,hero,definition.spiritProxy,hero,definition.id);
    projection.facing=charge.facing;
    projection.skillState.nativeOpacityByte=definition.spiritOpacityByte;
    projection.animationOverride={sequence:"spell",begin,until:current.charge.until,loop:true};
    current.charge.ghost=projection.id;
  }else match.beginChannel(hero,{slot:0,ability:definition.id,animation:"spell",durationMs:rank.channelMs});
}

function illuminateSight(match,hero,charge,step){
  const definition=ability(match,0);
  const ball=match.units.get(charge.proxy);
  if(ball)ball.definition.modelScale=String(Number(match.data.summonedUnits[ball.key].modelScale)*(100+step*definition.scaleIncrementPercent)/100);
  const point=along(charge,step*definition.visionStep*fixed);
  proxy(match,hero,definition.visionProxy,point,definition.id,definition.visionDurationMs,definition.visionBuff);
}

function release(match,hero,charge,steps){
  const current=state(hero);
  if(current.charge!==charge)return;
  current.charge=null;
  const definition=ability(match,0);
  const ghost=match.units.get(charge.ghost);
  if(ghost){
    ghost.hidden=true;
    applyTimedLife(match,ghost,definition.spiritHideMs,definition.spiritHideBuff);
  }
  const origin=along(charge,-definition.wave.offset*fixed);
  current.waves.push({
    serial:++current.serial,proxy:charge.proxy,...origin,dx:charge.dx,dy:charge.dy,facing:charge.facing,
    steps,begin:match.frame+1,launched:false,front:0,hit:[],budget:definition.wave.maximumDamageHundredths,
    healing:false,healed:[],healSteps:0,nextHeal:0,endedAt:0,until:0
  });
  match.emit("keeperRelease",{source:hero.id,skill:0,proxy:charge.proxy,steps});
}

function stepCharge(match,hero,charge){
  const definition=ability(match,0),rank=definition.levels[charge.rank-1];
  while(charge.next<=match.frame){
    illuminateSight(match,hero,charge,charge.steps);
    if(charge.steps>=rank.chargeSteps){
      release(match,hero,charge,charge.steps);
      return;
    }
    charge.steps++;
    charge.next+=ticks(definition.chargePeriodMs);
  }
}

function endCharge(match,hero,event){
  const charge=hero?.skillState?.keeperOfTheLight?.charge;
  if(!charge)return;
  stepCharge(match,hero,charge);
  if(!state(hero).charge)return;
  illuminateSight(match,hero,charge,charge.steps);
  if(!charge.spirit||event.ability===ability(match,5).id)release(match,hero,charge,charge.steps);
}

function launchWave(match,hero,entry,wave){
  entry.launched=true;
  const caster=proxy(match,hero,wave.proxy,entry,wave.id);
  caster.skillState.nativeAbilityLevels={[wave.id]:Math.max(1,entry.steps)};
  caster.skillState.nativeOrder="breathoffire";
  entry.caster=caster.id;
  const charge=match.units.get(entry.proxy);
  if(charge?.hp>0)match.killNoReward(null,charge,"illuminate");
  entry.healing=upgraded(match,hero)&&daylight(match);
  entry.nextHeal=match.frame+ticks(wave.healPeriodMs);
}

function swept(entry,wave,target,from,to){
  const x=target.x-entry.x,y=target.y-entry.y;
  const length=Math.round((x*entry.dx+y*entry.dy)/1000000);
  if(length<0||length>wave.distance*fixed)return false;
  const alongLane=Math.max(from,Math.min(length,to));
  const radius=wave.initialRadius*fixed+Math.round((wave.finalRadius-wave.initialRadius)*alongLane/wave.distance);
  const center=along(entry,alongLane);
  return (target.x-center.x)**2+(target.y-center.y)**2<=radius*radius;
}

function damageWave(match,hero,entry,wave){
  const from=entry.front;
  entry.front=Math.min(wave.distance*fixed,from+Math.round(wave.speed*fixed/20));
  const caster=match.units.get(entry.caster)??hero;
  for(const target of match.units.values()){
    if(!entry.budget||target.hp<=0||target.team===hero.team||target.kind==="structure"||entry.hit.includes(target.id))continue;
    if(!swept(entry,wave,target,from,entry.front)||target.invulnerable||isLocustUnit(match,target)||isWardUnit(match,target)||isMagicImmune(match,target))continue;
    entry.hit.push(target.id);
    const raw=Math.min(entry.budget,wave.damageHundredths[Math.max(1,entry.steps)-1]);
    entry.budget-=raw;
    const amount=match.damage(caster,target,raw,"magic",{creditHero:hero.id,attackType:"ATTACK_TYPE_NORMAL"});
    match.emit("keeperWaveHit",{source:hero.id,target:target.id,proxy:entry.caster,skill:0,amount});
  }
  if(entry.front>=wave.distance*fixed){
    entry.endedAt=match.frame;
    entry.until=match.frame+ticks(wave.projectile.nativeSequences.death?.durationMs??0);
  }
}

function healWave(match,hero,entry,wave){
  const definition=ability(match,0);
  entry.healSteps++;
  const pos=along(entry,entry.healSteps*wave.healStepFixed);
  for(const target of match.units.values()){
    if(target.team!==hero.team||entry.healed.includes(target.id)||!within(pos,target,wave.healRadius)||!allowed(match,target,definition))continue;
    entry.healed.push(target.id);
    const hp=target.hp;
    target.hp=Math.min(target.maxHp,hp+entry.steps*wave.healPerChargeHundredths);
    match.emit("keeperHeal",{source:hero.id,target:target.id,skill:0,amount:target.hp-hp});
  }
  entry.nextHeal+=ticks(wave.healPeriodMs);
  if(entry.healSteps>=wave.healSteps)entry.healing=false;
}

function updateWave(match,hero,entry){
  if(match.frame<entry.begin)return true;
  const wave=ability(match,0).wave;
  if(!entry.launched)launchWave(match,hero,entry,wave);
  else if(!entry.endedAt)damageWave(match,hero,entry,wave);
  if(entry.healing&&entry.nextHeal<=match.frame)healWave(match,hero,entry,wave);
  return entry.healing||!entry.endedAt||entry.until>match.frame;
}

function beginLeak(match,hero,target,rank){
  if(captureSpellBlock(match,hero,target,1))return;
  const current=state(hero),definition=ability(match,1);
  marker(target,rank.drainAbility,true);
  marker(target,rank.buff,true);
  current.leaks.push({
    serial:++current.serial,target:target.id,x:target.x,y:target.y,rank:rank.rank,count:0,residual:0,
    begin:match.frame,next:match.frame+ticks(definition.periodMs),until:match.frame+ticks(definition.periodMs*rank.ticks)
  });
}

function stopLeak(match,entry,target){
  if(!target)return;
  const rank=ability(match,1).levels[entry.rank-1];
  marker(target,rank.drainAbility,false);
  marker(target,rank.buff,false);
}

function tickLeak(match,hero,entry){
  const target=match.units.get(entry.target);
  if(!target||target.hp<=0){stopLeak(match,entry,target);return false;}
  if(match.frame<entry.next)return true;
  const definition=ability(match,1),rank=definition.levels[entry.rank-1];
  entry.next+=ticks(definition.periodMs);
  entry.count++;
  const dx=target.x-entry.x,dy=target.y-entry.y;
  entry.x=target.x;
  entry.y=target.y;
  if(dx*dx+dy*dy<=(definition.maxDisplacement*fixed)**2&&!isMagicImmune(match,target)){
    const scale=fixed*10000;
    const raw=Math.round(Math.hypot(dx,dy))*target.maxMana*definition.drainBasisPointsPerUnit;
    if(raw>0){
      const amount=Math.round((entry.residual+raw)/scale);
      entry.residual+=raw-amount*scale;
      const before=target.mana;
      target.mana=Math.max(0,before-amount);
      if(raw>definition.effectThresholdHundredths*scale&&entry.count%definition.effectEvery===0)art(match,hero,1,"drainEffect",target,target);
      match.emit("keeperManaLeak",{source:hero.id,target:target.id,skill:1,amount:before-target.mana});
    }
  }
  if(entry.count===rank.ticks){stopLeak(match,entry,target);return false;}
  if(target.mana>=definition.stunBelowHundredths)return true;
  const caster=proxy(match,target,definition.stunProxy,target,definition.stunAbility);
  caster.skillState.nativeAbilityLevels={[definition.stunAbility]:rank.stunRank};
  caster.skillState.nativeOrder="thunderbolt";
  if(!isMagicImmune(match,target))applyStun(match,target,target.kind==="hero"?rank.stunMs:rank.unitStunMs,rank.stunBuff);
  stopLeak(match,entry,target);
  return false;
}

function restoreMana(match,hero,entry){
  if(entry.at>match.frame)return true;
  const target=match.units.get(entry.target);
  if(target?.hp>0){
    const before=target.mana;
    target.mana=Math.min(target.maxMana,before+entry.amount);
    art(match,hero,2,"effect",target,target);
    match.emit("keeperChakra",{source:hero.id,target:target.id,skill:2,amount:target.mana-before});
  }
  return false;
}

function startRecall(match,hero,target){
  if(!target)return true;
  const definition=ability(match,6);
  const disabled=match.isHelpDisabled?.(target.ownerActor??target.actor)??target.skillState?.nativeBooleans?.[definition.disableHelpKey];
  if(!disabled)return true;
  match.emit("interfaceError",{source:hero.id,target:target.id,skill:6,audienceActor:hero.actor,text:definition.errorText,lifetimeMs:definition.errorDurationMs,color:[255,255,204,0],nativePositionHundredths:[50,-100]});
  match.emit("skillSound",{source:hero.id,target:hero.id,skill:6,key:"keeperOfTheLightError",global:true,audienceActor:hero.actor});
  return false;
}

function beginRecall(match,hero,order,rank){
  const definition=ability(match,6),current=state(hero);
  let target=match.units.get(order.target);
  if(!target){
    const aim=worldPoint(order.x,order.y);
    let best=Infinity;
    for(const unit of match.units.values()){
      if(unit===hero||unit.team!==hero.team||unit.kind!=="hero"&&!unit.illusion&&!unit.isIllusion||!allowed(match,unit,definition))continue;
      if(!within(unit,{x:0,y:0},definition.searchRadius))continue;
      const distance=(unit.x-aim.x)**2+(unit.y-aim.y)**2;
      if(distance<best){target=unit;best=distance;}
    }
  }
  if(!target)return;
  current.recalls.push({serial:++current.serial,target:target.id,begin:match.frame,until:match.frame+ticks(rank.delayMs)});
}

function recall(match,hero,entry){
  const target=match.units.get(entry.target);
  if(!target||target.hp<=0||hero.hp<=0)return false;
  if(entry.until>match.frame)return true;
  const current=state(hero),definition=ability(match,6);
  art(match,hero,6,"casterEffect",hero);
  art(match,hero,6,"targetEffect",target);
  target.skillState.nativeIntegers??={};
  target.skillState.nativeIntegers[definition.lockKey]=1;
  current.locks.push({target:target.id,until:match.frame+ticks(definition.lockMs)});
  match.transport(target,hero.x,hero.y);
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  match.emit("keeperRecall",{source:hero.id,target:target.id,skill:6,x:target.x,y:target.y});
  return false;
}

function stopRecallOnDamage(match,source,target,amount){
  if(amount<=ability(match,6).damageThresholdHundredths)return;
  if(source.kind!=="hero"&&!(source.kind==="summoned"&&match.players.some(hero=>hero?.id===source.ownerHeroId)))return;
  for(const hero of match.players){
    const current=hero?.skillState?.keeperOfTheLight;
    if(current?.recalls.length)current.recalls=current.recalls.filter(entry=>entry.target!==target.id);
  }
}

function beginPush(match,hero,order,rank){
  const current=state(hero),definition=ability(match,7),point=worldPoint(order.x,order.y);
  const ring=proxy(match,hero,definition.proxy,point,rank.nativeAbility);
  match.killNoReward(null,ring,"blinding-light");
  if(!ring.definition.deathVisual?.animations?.length)art(match,hero,7,"ringEffect",point,null,Number(ring.definition.modelScale));
  const targets=[];
  for(const target of match.units.values()){
    if(target.team===hero.team||!within(point,target,definition.radius)||!allowed(match,target,definition)||isMagicImmune(match,target))continue;
    targets.push(target.id);
  }
  current.pushes.push({
    ...point,ability:rank.nativeAbility,targets,steps:0,
    nextUs:match.frame*50000+definition.delayMs*1000+definition.pushPeriodUs
  });
}

function blind(match,hero,target,entry){
  const definition=ability(match,7);
  const rank=ability(match,3).blinds.indexOf(entry.ability)+1;
  const level=match.data.abilities[entry.ability].levels[0];
  const caster=proxy(match,hero,definition.blindProxy,target,definition.blindAbility);
  caster.skillState.nativeAbilityLevels={[definition.blindAbility]:rank};
  caster.skillState.nativeOrder="drunkenhaze";
  const duration=target.kind==="hero"?level.durationMs:level.unitDurationMs;
  if(!isOrganicUnit(match,target)||isLocustUnit(match,target))return;
  if(!applyBlind(match,target,duration,definition.buff.id,{source:hero.id,ability:definition.blindAbility,missBasisPoints:level.missBasisPoints}))return;
  const current=state(hero);
  current.arts=current.arts.filter(value=>value.target!==target.id||value.field!=="buff");
  current.arts.push({serial:++current.serial,slot:7,field:"buff",target:target.id,begin:match.frame,until:match.frame+ticks(duration),persistent:true});
  match.emit("keeperBlind",{source:hero.id,target:target.id,skill:7,proxy:caster.id,sourceAtUs:entry.nextUs,missBasisPoints:level.missBasisPoints});
}

function updatePush(match,hero,entry){
  const definition=ability(match,7),bounds=match.data.globalEntry.rect.boundsFixed256,margin=definition.marginFixed;
  while(entry.nextUs<=match.frame*50000){
    entry.steps++;
    for(const id of entry.targets){
      const target=match.units.get(id);
      if(!target||target.hp<=0)continue;
      const angle=Math.atan2(target.y-entry.y,target.x-entry.x);
      const x=Math.max(bounds[0]+margin,Math.min(bounds[2]-margin,target.x+Math.round(definition.pushStepFixed*Math.cos(angle))));
      const y=Math.max(bounds[1]+margin,Math.min(bounds[3]-margin,target.y+Math.round(definition.pushStepFixed*Math.sin(angle))));
      match.killTreesInSquare(x,y,definition.treeRadius);
      target.x=x;
      target.y=y;
    }
    match.unitBodies.invalidate();
    match.vision.updated=-1;
    match.vision.cached=null;
    if(entry.steps===definition.pushSteps){
      for(const id of entry.targets){
        const target=match.units.get(id);
        if(target?.hp>0)blind(match,hero,target,entry);
      }
      return false;
    }
    entry.nextUs+=definition.pushPeriodUs;
  }
  return true;
}

function visual(match,hero,slot,entry,model,target,serial){
  const standAt=entry.begin+ticks(model.nativeSequences.birth?.durationMs??0);
  const loop=Boolean(entry.persistent&&model.nativeSequences.stand&&match.frame>=standAt);
  const sequence=loop?"stand":entry.sequence??model.sequence;
  return {
    kind:target?"attachment":"ground",source:hero.id,target,skill:slot,key:"keeper:"+hero.id+":"+serial+":"+sequence,
    x:entry.x,y:entry.y,scale:entry.scale,begin:loop?standAt:entry.begin,until:entry.until,
    model:model.model,attachment:model.attachment,sequence,loop,deathOnRemove:loop&&Boolean(model.nativeSequences.death)
  };
}

function visuals(match,hero){
  const current=hero.skillState?.keeperOfTheLight,result=[];
  if(!current)return result;
  const charge=current.charge;
  if(charge)result.push(visual(match,hero,0,{...charge,persistent:true},ability(match,0).casterEffect,charge.ghost||hero.id,"charge:"+charge.proxy));
  for(const wave of current.waves){
    if(!wave.launched||wave.endedAt&&wave.until<=match.frame)continue;
    const model=ability(match,0).wave.projectile;
    const standAt=wave.begin+ticks(model.nativeSequences.birth?.durationMs??0);
    const standing=Boolean(model.nativeSequences.stand&&match.frame>=standAt);
    const sequence=wave.endedAt?"death":standing?"stand":model.sequence;
    result.push({
      kind:"projectile",key:"keeper:wave:"+hero.id+":"+wave.serial+":"+sequence,source:hero.id,target:0,skill:0,model:model.model,
      ...along(wave,wave.front),height:0,facingMilliRadians:wave.facing,sequence,loop:false,
      begin:wave.endedAt||(standing?standAt:wave.begin),until:wave.until||null,allowDead:true
    });
  }
  for(const entry of current.leaks)result.push(visual(match,hero,1,{...entry,persistent:true},ability(match,1).effect,entry.target,"leak:"+entry.serial));
  for(const entry of current.recalls)for(const id of [hero.id,entry.target]){
    result.push(visual(match,hero,6,{...entry,persistent:true},ability(match,6).channelEffect,id,"recall:"+entry.serial+":"+id));
  }
  for(const entry of current.arts)result.push(visual(match,hero,entry.slot,entry,ability(match,entry.slot)[entry.field],entry.target,"art:"+entry.serial));
  return result;
}

function commandVariant(match,hero,slot){
  const spirit=ability(match,3);
  if(slot===3)return spirit.active;
  if(slot!==6&&slot!==7)return null;
  const rank=formRank(match,hero);
  return (slot===6?spirit.recalls:spirit.blinds)[rank-1];
}

function step(match,hero){
  const current=hero.skillState?.keeperOfTheLight;
  if(!current)return;
  if(current.form&&current.form.until<=match.frame)endForm(match,hero);
  updateVision(match,hero,current);
  if(current.charge)stepCharge(match,hero,current.charge);
  current.waves=current.waves.filter(entry=>updateWave(match,hero,entry));
  current.leaks=current.leaks.filter(entry=>tickLeak(match,hero,entry));
  current.restores=current.restores.filter(entry=>restoreMana(match,hero,entry));
  current.recalls=current.recalls.filter(entry=>recall(match,hero,entry));
  current.locks=current.locks.filter(entry=>{
    if(entry.until>match.frame)return true;
    const target=match.units.get(entry.target);
    if(target?.skillState?.nativeIntegers)target.skillState.nativeIntegers[ability(match,6).lockKey]=2;
    return false;
  });
  current.pushes=current.pushes.filter(entry=>updatePush(match,hero,entry));
  current.arts=current.arts.filter(entry=>{
    if(entry.until<=match.frame)return false;
    if(!entry.target)return true;
    const target=match.units.get(entry.target);
    return target?.hp>0&&(entry.field!=="buff"||hasUnitAbility(match,target,ability(match,7).buff.id));
  });
}

function death(match,killer,victim){
  for(const hero of match.players){
    const current=hero?.skillState?.keeperOfTheLight;
    if(!current)continue;
    if(hero===victim){
      endForm(match,hero);
      const vision=match.units.get(current.vision?.id);
      if(vision)vision.hidden=true;
    }
    current.recalls=current.recalls.filter(entry=>hero!==victim&&entry.target!==victim.id);
    current.leaks=current.leaks.filter(entry=>{
      if(entry.target!==victim.id)return true;
      stopLeak(match,entry,victim);
      return false;
    });
  }
}

function computer(match,hero,target){
  const actor=hero.actor;
  if(hero.skillState?.keeperOfTheLight?.charge&&!hero.skillState.keeperOfTheLight.charge.spirit)return null;
  if(hero.skills[2]){
    const rank=match.rank(hero,2);
    const ally=match.players.find(unit=>unit&&unit.team===hero.team&&unit.maxMana-unit.mana>=rank.restoreHundredths&&within(hero,unit,rank.castRange)&&match.canCast(hero,2,unit));
    if(ally)return {actor,type:"cast",arg:2,target:ally.id};
  }
  if(!target||!match.visibleTo(hero.team,target))return null;
  if(target.kind==="hero"&&match.canCast(hero,3))return {actor,type:"cast",arg:3,target:0};
  if(target.kind==="hero"&&match.canCast(hero,1,target)&&within(hero,target,match.rank(hero,1).castRange))return {actor,type:"cast",arg:1,target:target.id};
  for(const slot of [7,0]){
    if(!match.canCast(hero,slot))continue;
    const range=slot===7?match.rank(hero,slot).castRange:ability(match,0).wave.distance;
    if(!within(hero,target,range))continue;
    return {actor,type:"groundCast",arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  }
  if(match.canCast(hero,6)){
    const ally=match.players.find(unit=>unit&&unit.hp>0&&unit.hp*2>unit.maxHp&&unit.team===hero.team&&unit!==hero&&!within(hero,unit,2000)&&match.canCast(hero,6,unit));
    if(ally)return {actor,type:"cast",arg:6,target:ally.id};
  }
  return null;
}

export const keeperOfTheLightKit={
  target(slot){return ["unit-or-point","unit","unit","none",null,"none","unit-or-point","point","passive"][slot];},
  abilityAvailable(match,hero,slot){
    const charge=hero.skillState?.keeperOfTheLight?.charge;
    if(slot===0)return !charge;
    if(slot===3)return !upgraded(match,hero);
    if(slot===5)return Boolean(charge);
    if(slot===6||slot===7)return formRank(match,hero)>0;
    if(slot===8)return upgraded(match,hero)&&hero.skills[3]>0;
    return true;
  },
  abilityPresentation(match,hero,slot){
    const id=commandVariant(match,hero,slot);
    if(id){
      const spell=match.data.abilities[id];
      return {name:spell.name,icon:spell.icon,description:spell.description,active:slot===3&&formRank(match,hero)>0};
    }
  },
  unitDefinition(match,hero,base){
    const rank=formRank(match,hero);
    if(!rank)return base;
    const form=ability(match,3).forms[rank-1];
    return {...base,id:form.id,model:form.model,modelScale:form.modelScale,portrait:form.portrait,icon:form.icon,nativeAbilityIds:form.nativeAbilityIds,deathVisual:form.deathVisual,deathMs:form.deathMs,shadow:form.shadow,projectile:form.projectile};
  },
  modifyRank(match,hero,slot,base){
    const id=commandVariant(match,hero,slot);
    if(!id||!base.rank)return base;
    const nativeRank=slot===3?base.rank:1;
    return {...match.data.abilities[id].levels[nativeRank-1],nativeAbility:id,nativeRank};
  },
  canCast(match,hero,slot,target){
    if(slot===0)return !target||Boolean(target.hp>0&&target.kind!=="structure"&&isOrganicUnit(match,target)&&match.visibleTo(hero.team,target));
    if(slot===1)return Boolean(match.spellTarget(hero,target)&&isOrganicUnit(match,target));
    if(slot===2)return Boolean(target&&target.hp>0&&target.kind!=="structure"&&(target.team===hero.team||target.kind==="neutral")&&match.visibleTo(hero.team,target));
    if(slot===3)return !target&&!formRank(match,hero)&&!hero.illusion&&!hero.isIllusion;
    if(slot===6)return !target||target!==hero&&target.hp>0&&target.team===hero.team&&(target.kind==="hero"||target.illusion||target.isIllusion);
    return slot===7&&!target;
  },
  onLearn(match,hero,slot){
    if(slot===3)syncForm(match,hero);
  },
  onInventorySync:syncForm,
  onCastStart(match,hero,order){return order.arg!==6||startRecall(match,hero,match.units.get(order.target));},
  onCast(match,hero,order,rank){
    const target=match.units.get(order.target);
    if(order.arg===0)prepare(match,hero,order,rank);
    else if(order.arg===1)beginLeak(match,hero,target,rank);
    else if(order.arg===2)state(hero).restores.push({target:target.id,amount:rank.restoreHundredths,at:match.frame+1});
    else if(order.arg===3)shift(match,hero,rank);
    else if(order.arg===6)beginRecall(match,hero,order,rank);
    else if(order.arg===7)beginPush(match,hero,order,rank);
  },
  onAbilityOrder(match,hero,command){
    if(command!==5||!hero.skillState?.keeperOfTheLight?.charge)return false;
    if(hero.skillState.channel?.slot===0)match.endChannel(hero,"order");
    else endCharge(match,hero,{ability:ability(match,5).id});
    return true;
  },
  onSpellEndCast:endCharge,
  onDamage:stopRecallOnDamage,
  onUnitDeath:death,
  onTick:step,
  aiOrder:computer,
  visuals
};
