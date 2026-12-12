import {fixed} from "../navigation.mjs";
import {ticks,worldPoint} from "../simulation-units.mjs";
import {applySilence} from "../silence.mjs";
import {captureSpellBlock,hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit} from "../spell-protection.mjs";

function state(hero){
  return hero.skillState.skywrathMage??={serial:0,flights:[],flares:[],arts:[],debuffs:[]};
}

function ability(match,slot){
  return match.data.abilities[match.data.heroes.skywrathMage.abilities[slot]];
}

function hasScepter(match,hero){
  const {itemIds}=ability(match,3).scepter;
  return hero.inventory.some(entry=>entry&&itemIds.includes(entry.id));
}

function squared(left,right){
  const dx=left.x-right.x,dy=left.y-right.y;
  return dx*dx+dy*dy;
}

function inRange(left,right,radius){
  return squared(left,right)<=(radius*fixed)**2;
}

function eligible(match,hero,target,definition){
  if(target.kind!=="hero"||target.team===hero.team||target.hp<=0||hasUnitAbility(match,target,definition.excludedMarker))return false;
  const original=match.blueprint(target);
  if((target.ancient||original.unitTypes?.includes("ancient"))&&!definition.allowedAncientTypes.includes(original.id))return false;
  return !definition.requiresVision||match.visibleTo(hero.team,target);
}

function closest(match,hero){
  const shot=ability(match,1);
  let selected=null;
  for(const unit of match.units.values()){
    if(!eligible(match,hero,unit,shot)||!inRange(hero,unit,shot.searchRadius))continue;
    if(!selected||squared(unit,hero)<squared(selected,hero))selected=unit;
  }
  return selected;
}

function vision(match,hero,flight){
  const definition=ability(match,flight.slot);
  const sight=definition.projectile.sight;
  const view=match.reveal(hero,flight,match.isNight()?sight.night:sight.day,50,{ability:definition.id,fly:true});
  view.serial=flight.serial;
}

function launch(match,hero,slot,target){
  const current=state(hero),definition=ability(match,slot);
  const beginUs=match.frame*50000;
  const flight={serial:++current.serial,slot,target:target.id,x:hero.x,y:hero.y,facing:hero.facing??0,beginUs,nextUs:beginUs+definition.periodUs,endedUs:null,until:null};
  current.flights.push(flight);
  vision(match,hero,flight);
  match.emit("skywrathLaunch",{source:hero.id,target:target.id,skill:slot,serial:flight.serial,model:definition.projectile.model});
}

function addGroundArt(match,hero,slot,point,art){
  const current=state(hero);
  current.arts.push({serial:++current.serial,slot,x:point.x,y:point.y,begin:match.frame,until:match.frame+ticks(art.modelDurationMs)});
}

function markDebuff(match,hero,target,slot,until){
  const current=state(hero);
  current.debuffs=current.debuffs.filter(entry=>entry.target!==target.id||entry.slot!==slot);
  current.debuffs.push({serial:++current.serial,slot,target:target.id,begin:match.frame,until});
}

function clap(match,hero,center,atUs){
  const definition=ability(match,1),level=definition.levels[hero.skills[1]-1];
  if(!level)return;
  const proxy=match.spawnSummoned(hero,match.data.summonedUnits[definition.proxyId],[center.x/fixed,center.y/fixed],{ability:definition.clap.id});
  proxy.idleAggro=false;
  proxy.skillState.nativeAbilityLevels={[definition.clap.id]:level.rank};
  addGroundArt(match,hero,1,center,definition.effect);
  for(const target of match.units.values()){
    if(target.hp<=0||target.team===hero.team||target.kind==="structure"||target.invulnerable||isLocustUnit(match,target)||isMagicImmune(match,target)||!isOrganicUnit(match,target)||!inRange(center,target,level.impactRadius))continue;
    const types=match.blueprint(target).targetTypes;
    if(types?.length&&!types.includes("ground"))continue;
    const amount=match.damage(proxy,target,level.damageHundredths,"magic",{attackType:"ATTACK_TYPE_NORMAL",creditHero:hero.id});
    match.emit("skywrathClapHit",{source:hero.id,proxy:proxy.id,target:target.id,skill:1,sourceAtUs:atUs,amount});
    if(target.hp<=0)continue;
    const until=match.frame+ticks(target.kind==="hero"?level.slowMs:level.unitSlowMs);
    const buff=definition.buff.id;
    target.skillState??={};
    const buffs=target.skillState.buffs??=[];
    if(!buffs.includes(buff))buffs.push(buff);
    const slows=(target.skillState.slows??[]).filter(entry=>entry.buff!==buff);
    slows.push({source:hero.id,buff,ability:definition.clap.id,until,moveBasisPoints:level.moveSlowBasisPoints,attackBasisPoints:0});
    target.skillState.slows=slows;
    markDebuff(match,hero,target,1,until);
  }
}

function finishFlight(match,hero,flight,atUs){
  const definition=ability(match,flight.slot);
  flight.endedUs=atUs;
  flight.until=Math.ceil((atUs+(definition.projectile.visual.nativeSequences.death?.durationMs??0)*1000)/50000);
  match.reveals=match.reveals.filter(entry=>entry.source!==hero.id||entry.ability!==definition.id||entry.serial!==flight.serial);
}

function advanceFlight(match,hero,flight,nowUs){
  const definition=ability(match,flight.slot);
  while(flight.nextUs<=nowUs){
    const atUs=flight.nextUs;
    flight.nextUs+=definition.periodUs;
    const target=match.units.get(flight.target);
    if(!target||target.hp<=0){
      finishFlight(match,hero,flight,atUs);
      return;
    }
    const dx=target.x-flight.x,dy=target.y-flight.y;
    const length=Math.round(Math.hypot(dx,dy));
    flight.facing=Math.round(Math.atan2(dy,dx)*1000);
    flight.x+=length?Math.round(dx*definition.stepFixed/length):definition.stepFixed;
    flight.y+=length?Math.round(dy*definition.stepFixed/length):0;
    if(squared(flight,target)>definition.stepFixed**2)continue;
    finishFlight(match,hero,flight,atUs);
    if(flight.slot===1)clap(match,hero,target,atUs);
    else{
      const level=definition.levels[hero.skills[0]-1];
      if(!level)return;
      const raw=level.baseDamageHundredths+definition.intelligenceHundredths*match.getHeroInt(hero,true);
      const amount=match.damage(hero,target,raw,"magic",definition.nativeDamageProfile);
      match.emit("skywrathBoltHit",{source:hero.id,target:target.id,skill:0,serial:flight.serial,sourceAtUs:atUs,raw,amount});
    }
    return;
  }
  vision(match,hero,flight);
}

function seal(match,hero,target,rank){
  const definition=ability(match,2);
  const duration=target.kind==="hero"?rank.durationMs:rank.unitDurationMs;
  const until=match.frame+ticks(duration);
  if(!applySilence(match,target,duration,definition.buff.id,{source:hero.id,ability:definition.id,interruptSpells:true,allowMagicImmune:false}))return;
  markDebuff(match,hero,target,2,until);
  if(target.kind!=="hero")return;
  const modifiers=target.skillState.spellDamageModifiers??=[];
  const old=modifiers.find(item=>item.ability===definition.id&&item.until>match.frame);
  if(old){
    old.until=Math.min(until,old.until);
    old.damageTakenBasisPoints=Math.max(old.damageTakenBasisPoints,rank.damageTakenBasisPoints);
  }else modifiers.push({source:hero.id,ability:definition.id,until,book:rank.book,passive:rank.passive,damageTakenBasisPoints:rank.damageTakenBasisPoints});
}

function flare(match,hero,order){
  const current=state(hero),definition=ability(match,3);
  const point=worldPoint(order.x,order.y);
  current.flares.push({...point,serial:++current.serial,pulses:0,nextUs:match.frame*50000+definition.periodUs});
  addGroundArt(match,hero,3,point,definition.effect);
  match.emit("skillSound",{source:hero.id,skill:3,key:definition.soundKey,x:order.x,y:order.y,global:false,volumePercent:100});
}

function pulse(match,hero,area,nowUs){
  const definition=ability(match,3);
  if(area.nextUs>nowUs)return true;
  if(area.pulses===definition.pulses)return false;
  const targets=[...match.units.values()].filter(target=>eligible(match,hero,target,definition)&&inRange(area,target,definition.searchRadius));
  const damage=definition.levels[hero.skills[3]-1].damage;
  const raw=targets.length?Math.floor(Math.floor(damage/targets.length)/definition.pulses)*100:0;
  for(const target of targets)match.damage(hero,target,raw,"magic",definition.nativeDamageProfile);
  area.pulses++;
  match.emit("skywrathFlarePulse",{source:hero.id,serial:area.serial,skill:3,sourceAtUs:area.nextUs,targets:targets.map(t=>t.id),raw});
  area.nextUs+=definition.periodUs;
  return true;
}

function updateDebuffs(match,hero,current){
  for(const unit of match.players){
    const modifiers=unit?.skillState?.spellDamageModifiers;
    if(modifiers?.some(entry=>entry.source===hero.id&&entry.until<=match.frame))unit.skillState.spellDamageModifiers=modifiers.filter(entry=>entry.source!==hero.id||entry.until>match.frame);
  }
  current.debuffs=current.debuffs.filter(entry=>{
    const target=match.units.get(entry.target);
    if(!target)return false;
    const buff=ability(match,entry.slot).buff.id;
    if(entry.until>match.frame&&target.hp>0&&hasUnitAbility(match,target,buff))return true;
    if(entry.slot===1){
      target.skillState.slows=target.skillState.slows.filter(item=>item.buff!==buff);
      target.skillState.buffs=target.skillState.buffs.filter(item=>item!==buff);
    }
    return false;
  });
}

function modelPhase(art,begin,frame){
  const stand=begin+ticks(art.nativeSequences.birth?.durationMs??0);
  if(art.nativeSequences.stand&&frame>=stand)return {sequence:"stand",begin:stand,loop:true};
  return {sequence:art.sequence,begin,loop:false};
}

export const skywrathMageKit={
  target(slot){return ["unit","none","unit","point"][slot];},
  canCast(match,hero,slot,target){
    if(slot===1||slot===3)return !target;
    return (slot===0||slot===2)&&Boolean(match.spellTarget(hero,target)&&!isLocustUnit(match,target)&&isOrganicUnit(match,target));
  },
  modifyRank(match,hero,slot,rank){
    if(slot!==3||!hasScepter(match,hero))return rank;
    const id=ability(match,3).scepter.ability;
    return {...match.data.abilities[id].levels[rank.rank-1],nativeAbility:id,nativeRank:rank.rank,scepter:true};
  },
  onCast(match,hero,order,rank){
    const slot=order.arg;
    if(slot===3){flare(match,hero,order);return;}
    const target=slot===1?closest(match,hero):match.units.get(order.target);
    if(!target||slot!==1&&captureSpellBlock(match,hero,target,slot))return;
    if(slot===2)seal(match,hero,target,rank);
    else launch(match,hero,slot,target);
  },
  onTick(match,hero){
    const current=hero.skillState?.skywrathMage;
    if(!current)return;
    const nowUs=match.frame*50000;
    updateDebuffs(match,hero,current);
    for(const flight of current.flights)if(flight.endedUs===null)advanceFlight(match,hero,flight,nowUs);
    current.flights=current.flights.filter(entry=>entry.until===null||entry.until>match.frame);
    current.flares=current.flares.filter(area=>pulse(match,hero,area,nowUs));
    current.arts=current.arts.filter(entry=>entry.until>match.frame);
  },
  aiOrder(match,hero,target){
    if(!target||!match.visibleTo(hero.team,target))return null;
    for(const slot of [2,3,0,1]){
      const unit=slot===0||slot===2?target:undefined;
      if(!hero.skills[slot]||!match.canCast(hero,slot,unit))continue;
      if(slot===1&&!closest(match,hero)||slot===3&&target.kind!=="hero")continue;
      if(slot!==1&&!inRange(hero,target,match.rank(hero,slot).castRange))continue;
      return slot===3?{actor:hero.actor,type:"groundCast",arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)}:{actor:hero.actor,type:"cast",arg:slot,target:unit?.id??0};
    }
    return null;
  },
  visuals(match,hero){
    const current=hero.skillState?.skywrathMage,result=[];
    if(!current)return result;
    const token="skywrath:"+hero.id+":";
    for(const flight of current.flights){
      const proxy=ability(match,flight.slot).projectile;
      const stage=flight.endedUs===null?modelPhase(proxy.visual,Math.ceil(flight.beginUs/50000),match.frame):{sequence:"death",begin:Math.ceil(flight.endedUs/50000),loop:false};
      result.push({kind:"unit",key:token+flight.serial+":"+stage.sequence,source:hero.id,target:0,skill:flight.slot,model:proxy.model,x:flight.x,y:flight.y,height:proxy.defaultFlyHeightFixed/fixed,scale:Number(proxy.modelScale),facingMilliRadians:flight.facing,until:flight.until,allowDead:true,...stage});
    }
    for(const entry of current.arts){
      const art=ability(match,entry.slot).effect;
      result.push({kind:"ground",key:token+entry.serial,source:hero.id,target:0,skill:entry.slot,model:art.model,sequence:art.sequence,loop:false,x:entry.x,y:entry.y,begin:entry.begin,until:entry.until,allowDead:true});
    }
    for(const entry of current.debuffs){
      const art=ability(match,entry.slot).buff,stage=modelPhase(art,entry.begin,match.frame);
      result.push({kind:"attachment",key:token+entry.serial+":"+stage.sequence,source:hero.id,target:entry.target,skill:entry.slot,model:art.model,attachment:art.attachment,until:entry.until,deathOnRemove:stage.sequence==="stand",...stage});
    }
    return result;
  }
};
