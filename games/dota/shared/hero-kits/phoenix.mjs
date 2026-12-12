import {fixed} from "../navigation.mjs";
import {ticks,worldPoint} from "../simulation-units.mjs";
import {hasUnitAbility,isMagicImmune,isOrganicUnit} from "../spell-protection.mjs";
import {applyDisarm} from "../disarm.mjs";
import {applyPause,removePause,isPaused,isHexed,isRooted,applyStun,setFlyHeight} from "../status.mjs";
import {isSilenced} from "../silence.mjs";
import {clearAbilityCooldown} from "../cooldowns.mjs";
import {stoneSkinDamage} from "../native-damage.mjs";

const now=match=>match.frame*50000;
const frame=us=>Math.ceil(us/50000);
const ability=(match,slot)=>match.data.abilities[match.data.heroes.phoenix.abilities[slot]];
const owner=match=>match.players.find(hero=>hero?.key==="phoenix");
const squared=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const near=(a,b,radius)=>squared(a,b)<=(radius*fixed)**2;
const ident=(match,unit)=>match.blueprint(unit).id??unit.key;
const direction=(from,to)=>Math.atan2(to.y-from.y,to.x-from.x);
const degrees=angle=>Math.round(angle*180000/Math.PI);
const radians=angle=>angle*Math.PI/180000;
const triggerSet=(match,unit,ids)=>ids.some(id=>hasUnitAbility(match,unit,id));
const magic=(match,hero,target,raw,def)=>match.damage(hero,target,raw,"magic",def.damageProfile);
const offset=(origin,angle,radius)=>({x:origin.x+Math.round(Math.cos(angle)*radius*fixed),y:origin.y+Math.round(Math.sin(angle)*radius*fixed)});

function state(hero) {
  hero.skillState??={};
  return hero.skillState.phoenix??={
    serial:0,dive:null,diveBurns:[],diveRelease:0,spirits:null,flights:[],spiritBurns:[],
    ray:null,marked:[],splats:[],egg:null,remnant:null,effects:[],
  };
}

function mark(unit,code,value) {
  unit.skillState??={};
  (unit.skillState.nativeIntegers??={})[code]=value;
}

function grant(unit,...values) {
  unit.skillState??={};
  const buffs=unit.skillState.buffs??=[];
  for(const value of values) if(!buffs.includes(value)) buffs.push(value);
}

function remove(unit,...values) {
  if(unit?.skillState?.buffs) unit.skillState.buffs=unit.skillState.buffs.filter(value=>!values.includes(value));
}

function bounded(match,point) {
  const def=ability(match,0), margin=def.margin*fixed;
  const [left,bottom,right,top]=def.boundsFixed256;
  point.x=Math.max(left+margin,Math.min(right-margin,point.x));
  point.y=Math.max(bottom+margin,Math.min(top-margin,point.y));
  return point;
}

function valid(match,unit,def) {
  if(unit.hp<=0||unit.kind==="structure"||hasUnitAbility(match,unit,def.excludedMarker)) return false;
  return !(unit.ancient||match.blueprint(unit).unitTypes?.includes("ancient"))||def.allowedAncientTypes.includes(ident(match,unit));
}

function enemies(match,hero,point,def,immune=false) {
  return [...match.units.values()].filter(unit=>unit.team!==hero.team&&near(point,unit,def.radius)&&valid(match,unit,def)&&(immune||!isMagicImmune(match,unit))).sort((a,b)=>a.id-b.id);
}

function sound(hero,key,entry,point=entry) {
  return {source:hero.id,key,token:"phoenix:"+hero.id+":"+key+":"+entry.serial,x:Math.round(point.x/fixed),y:Math.round(point.y/fixed),z:100,pitchMilli:1000,volume:127};
}

function effect(match,hero,slot,name,point,atUs,attached=false,ms) {
  const art=ability(match,slot)[name];
  if(!art?.model) return;
  const current=state(hero);
  current.effects.push({serial:++current.serial,slot,name,target:attached?point.id:0,x:point.x,y:point.y,
    begin:frame(atUs),until:frame(atUs+(ms??art.modelDurationMs)*1000)});
}

function sight(match,source,point,radius,ms,id,serial) {
  const existing=match.reveals.find(entry=>entry.source===source.id&&entry.ability===id&&entry.phoenix===serial&&
    (serial||entry.x===point.x&&entry.y===point.y&&entry.radius===radius));
  if(existing) {
    if(existing.x!==point.x||existing.y!==point.y) {
      existing.x=point.x;
      existing.y=point.y;
      match.vision.updated=-1;
    }
    existing.until=match.frame+ticks(ms);
  } else {
    const created=match.reveal(source,point,radius,ms,{ability:id});
    if(created) created.phoenix=serial;
  }
}

function stopSight(match,hero,serial) {
  match.reveals=match.reveals.filter(entry=>entry.source!==hero.id||entry.phoenix!==serial);
  match.vision.updated=-1;
}

function addSlow(unit,hero,def,until,moveBasisPoints,attackBasisPoints) {
  unit.skillState??={};
  const slows=unit.skillState.slows??=[];
  const old=slows.find(entry=>entry.source===hero.id&&entry.ability===def.id);
  if(old) old.until=until;
  else slows.push({source:hero.id,ability:def.id,stackGroup:def.id,moveBasisPoints,attackBasisPoints,until});
}

function endSlow(unit,hero,def) {
  if(unit?.skillState?.slows) unit.skillState.slows=unit.skillState.slows.filter(entry=>entry.source!==hero.id||entry.ability!==def.id);
}

function payLife(hero,basisPoints) {
  hero.hp=Math.max(1,Math.round(hero.hp*(10000-basisPoints)/10000));
}

function disabled(match,hero) {
  return hero.stunUntil>match.frame||isPaused(match,hero)||isHexed(match,hero)||match.isSleeping(hero)||triggerSet(match,hero,ability(match,0).disableMarkers);
}

function rooted(match,hero) {
  return isRooted(match,hero)||triggerSet(match,hero,ability(match,0).rootMarkers);
}

function dive(match,hero,point) {
  const current=state(hero), def=ability(match,0), angle=direction(hero,point);
  payLife(hero,def.lifeCostBasisPoints);
  for(const id of def.markers) mark(hero,id,1);
  current.diveRelease=match.frame+ticks(def.markerMs);
  hero.pathingDisabled=true;
  hero.skillState.nativeOpacityByte=def.opacityByte;
  current.dive={serial:++current.serial,x:hero.x,y:hero.y,cos:Math.round(Math.cos(angle)*1000000),sin:Math.round(Math.sin(angle)*1000000),
    facing:Math.round(angle*1000),count:0,targets:[],nextUs:now(match)+def.periodUs};
}

function endDive(match,hero,point=hero) {
  const current=state(hero);
  if(!current.dive) return;
  match.killTreesInSquare(point.x,point.y,ability(match,0).trees[0]);
  current.dive=null;
  hero.pathingDisabled=Boolean(current.ray);
  hero.skillState.nativeOpacityByte=255;
}

function diveTick(match,hero,entry,atUs,cancel=false) {
  const def=ability(match,0), current=state(hero);
  const [dx,dy,turn]=def.samples[entry.count];
  const point=bounded(match,{x:entry.x+Math.round((entry.cos*dx-entry.sin*dy)/1000000),y:entry.y+Math.round((entry.sin*dx+entry.cos*dy)/1000000)});
  if(cancel&&entry.count>0||hero.hp<=0||entry.count>def.lastSample||rooted(match,hero)||disabled(match,hero)) {
    endDive(match,hero,point);
    return;
  }
  if(entry.count%def.treeFrequency===0) match.killTreesInSquare(point.x,point.y,def.trees[1]);
  entry.count++;
  match.forcePosition(hero,point.x,point.y);
  hero.facing=entry.facing+turn;
  for(const unit of enemies(match,hero,point,def)) {
    if(entry.targets.includes(unit.id)) continue;
    entry.targets.push(unit.id);
    const until=frame(atUs+def.pulses*def.burnPeriodUs);
    grant(unit,def.slowAbility,def.buff.id);
    addSlow(unit,hero,def,until,def.moveBasisPoints,0);
    effect(match,hero,0,"impact",unit,atUs,true);
    current.diveBurns.push({serial:++current.serial,target:unit.id,rank:hero.skills[0],begin:frame(atUs),until,count:0,nextUs:atUs+def.burnPeriodUs});
  }
}

function updateDive(match,hero) {
  const current=state(hero), def=ability(match,0);
  if(current.diveRelease&&current.diveRelease<=match.frame) {
    for(const id of def.markers) mark(hero,id,2);
    current.diveRelease=0;
  }
  while(current.dive&&current.dive.nextUs<=now(match)) {
    const entry=current.dive, atUs=entry.nextUs;
    entry.nextUs+=def.periodUs;
    diveTick(match,hero,entry,atUs);
  }
  current.diveBurns=current.diveBurns.filter(entry=>{
    const unit=match.units.get(entry.target);
    if(unit?.hp>0&&entry.nextUs>now(match)) return true;
    if(unit?.hp>0) {
      const raw=def.levels[entry.rank-1].damageHundredths;
      const damage=magic(match,hero,unit,raw,def);
      match.emit("icarusBurn",{source:hero.id,skill:0,target:unit.id,raw,damage,sourceAtUs:entry.nextUs});
      entry.count++;
      entry.nextUs+=def.burnPeriodUs;
      if(entry.count<def.pulses&&unit.hp>0&&!isMagicImmune(match,unit)) return true;
    }
    endSlow(unit,hero,def);
    remove(unit,def.slowAbility,def.buff.id);
    return false;
  });
}

function spirits(match,hero) {
  const def=ability(match,1),current=state(hero), orbit=[];
  payLife(hero,def.lifeCostBasisPoints);
  for(let index=0;index<def.count;index++) {
    const angle=index*Math.PI*2/def.count;
    const entry={serial:++current.serial,begin:match.frame,index,...offset(hero,angle,def.orbitRadius),facing:Math.round(angle*1000)};
    orbit.push(entry);
    sight(match,hero,entry,def.carrier.sight,100,def.id,entry.serial);
  }
  current.spirits={serial:++current.serial,count:0,nextUs:now(match)+def.periodUs,orbit};
}

function endSpirits(match,hero) {
  const current=state(hero);
  for(const entry of current.spirits?.orbit??[]) stopSight(match,hero,entry.serial);
  current.spirits=null;
}

function launch(match,hero,point) {
  const current=state(hero), def=ability(match,1), entry=current.spirits?.orbit.shift();
  if(!entry) return;
  Object.assign(entry,{tx:point.x,ty:point.y,nextUs:now(match)+def.flightPeriodUs});
  current.flights.push(entry);
  if(!current.spirits.orbit.length) current.spirits=null;
}

function hitSpirit(match,hero,entry,atUs) {
  const current=state(hero), def=ability(match,1), targets=enemies(match,hero,entry,def);
  stopSight(match,hero,entry.serial);
  for(const unit of targets) {
    const untilUs=atUs+def.burnMs*1000;
    const existing=current.spiritBurns.find(value=>value.target===unit.id);
    const rank=existing?.rank??hero.skills[1],level=def.levels[rank-1];
    if(existing) existing.untilUs=untilUs;
    else current.spiritBurns.push({serial:++current.serial,rank,target:unit.id,begin:frame(atUs),count:0,untilUs,nextUs:atUs+def.burnPeriodUs});
    if(!def.skipPenaltyTypes.includes(ident(match,unit))) {
      grant(unit,level.book,level.penalty);
      addSlow(unit,hero,def,frame(untilUs),0,level.attackBasisPoints);
    }
  }
  effect(match,hero,1,"impact",entry,atUs);
  match.emit("fireSpiritImpact",{source:hero.id,skill:1,x:entry.x,y:entry.y,sourceAtUs:atUs,targets:targets.map(unit=>unit.id)});
  entry.complete=true;
}

function advanceSpirit(match,hero,entry,atUs) {
  const def=ability(match,1), destination={x:entry.tx,y:entry.ty},angle=direction(entry,destination);
  Object.assign(entry,offset(entry,angle,def.step),{facing:Math.round(angle*1000)});
  if(squared(entry,destination)<(def.step*fixed*def.arrivalSteps)**2) hitSpirit(match,hero,entry,atUs);
}

function updateSpirits(match,hero) {
  const current=state(hero), def=ability(match,1);
  const active=current.spirits;
  while(current.spirits&&active.nextUs<=now(match)) {
    active.count++;
    active.nextUs+=def.periodUs;
    if(active.count>def.lastSample||hero.hp<=0) {
      endSpirits(match,hero);
      break;
    }
    if(active.count===def.lastSample-def.soundBefore) match.emit("skillSound",{...sound(hero,"phoenixWarning",active,hero),audienceActor:hero.actor});
    for(const entry of active.orbit) {
      const angle=-Math.PI*2*(entry.index/def.count+active.count*def.periodUs/(def.orbitMs*1000));
      Object.assign(entry,bounded(match,offset(hero,angle,def.orbitRadius)),{facing:Math.round((angle-Math.PI/2)*1000)});
    }
  }
  for(const entry of current.spirits?.orbit??[]) sight(match,hero,entry,def.carrier.sight,100,def.id,entry.serial);
  for(const entry of current.flights) {
    while(!entry.complete&&entry.nextUs<=now(match)) {
      const atUs=entry.nextUs;
      entry.nextUs+=def.flightPeriodUs;
      advanceSpirit(match,hero,entry,atUs);
    }
    if(!entry.complete) sight(match,hero,entry,def.carrier.sight,100,def.id,entry.serial);
  }
  current.flights=current.flights.filter(entry=>!entry.complete);
  current.spiritBurns=current.spiritBurns.filter(entry=>{
    const unit=match.units.get(entry.target);
    if(unit?.hp>0&&entry.nextUs>now(match)) return true;
    if(unit?.hp>0) {
      const atUs=entry.nextUs;
      entry.count++;
      entry.nextUs+=def.burnPeriodUs;
      if(entry.count%def.ticksPerPulse===0) {
        const raw=def.levels[hero.skills[1]-1].damageHundredths;
        const damage=magic(match,hero,unit,raw,def);
        match.emit("fireSpiritBurn",{source:hero.id,skill:1,target:unit.id,sourceAtUs:atUs,raw,damage});
      }
      if(unit.hp>0&&atUs<entry.untilUs&&!isMagicImmune(match,unit)) return true;
    }
    const level=def.levels[entry.rank-1];
    endSlow(unit,hero,def);
    remove(unit,level.book,level.penalty);
    return false;
  });
}

function markRay(match,hero,unit,atUs) {
  const current=state(hero), def=ability(match,2), level=def.levels[hero.skills[2]-1];
  let entry=current.marked.find(item=>item.target===unit.id);
  if(!entry) {
    entry={target:unit.id};
    current.marked.push(entry);
  }
  if(entry.book&&entry.book!==level.book) remove(unit,entry.book,entry.marker);
  grant(unit,level.book,level.marker,def.markerBuff.id);
  Object.assign(entry,{book:level.book,marker:level.marker,until:frame(atUs+def.markerMs*1000)});
}

function rayPulse(match,hero,entry,atUs) {
  const def=ability(match,2), current=state(hero), level=def.levels[hero.skills[2]-1];
  const angle=radians(entry.angle), end=offset(hero,angle,def.length), ids=new Set();
  const candidates=[...match.units.values()].filter(unit=>unit!==hero&&near(entry,unit,def.length+def.radius)&&valid(match,unit,def)).sort((a,b)=>a.id-b.id);
  for(let sample=0;sample*def.spacing<=def.length;sample++) {
    const point=offset(entry,angle,sample*def.spacing);
    for(const unit of candidates) if(near(unit,point,def.radius)) ids.add(unit.id);
    if(sample%3===0) sight(match,hero,point,def.sight,def.sightMs,def.id,0);
  }
  const maximum=def.durationMs*1000/def.periodUs;
  const hits=[];
  for(const id of ids) {
    const unit=match.units.get(id);
    const base=level.baseHundredths*10000+unit.maxHp*level.maxLifeBasisPoints;
    const pulsesPerSecond=1000000/(def.periodUs*def.ticksPerPulse);
    const raw=Math.floor(base*(maximum+entry.count)/(10000*maximum*pulsesPerSecond));
    let amount;
    if(unit.team===hero.team) {
      amount=Math.min(unit.maxHp-unit.hp,Math.floor(raw*def.healBasisPoints/10000));
      unit.hp+=amount;
    } else {
      amount=magic(match,hero,unit,raw,def);
      if(unit.hp>0&&!isMagicImmune(match,unit)) markRay(match,hero,unit,atUs);
    }
    hits.push([id,raw,amount]);
    effect(match,hero,2,"targetEffect",unit,atUs,true);
    sight(match,unit,hero,def.counterSight,def.sightMs,def.id,0);
  }
  effect(match,hero,2,"endpointEffect",end,atUs);
  current.splats.push({...end,serial:++current.serial,createdAtUs:atUs,until:frame(atUs+def.splatMs*1000)});
  match.emit("sunRayPulse",{source:hero.id,skill:2,sourceAtUs:atUs,evaluation:entry.count,hits});
}

function endRay(match,hero) {
  const current=state(hero), def=ability(match,2),entry=current.ray;
  if(!entry) return;
  mark(hero,def.marker,2);
  remove(hero,def.movement,"Abun");
  hero.skillState.disarms=(hero.skillState.disarms??[]).filter(value=>value.source!==hero.id||value.ability!==def.id);
  hero.pathingDisabled=Boolean(current.dive);
  match.emit("skillSoundStop",sound(hero,"phoenixRay",entry,hero));
  current.ray=null;
}

function rayTrees(match,entry,point) {
  if(entry.treeX===point.x&&entry.treeY===point.y&&entry.epoch===match.destructibles.epoch) return;
  match.killTreesInSquare(point.x,point.y,200);
  entry.treeX=point.x;
  entry.treeY=point.y;
  entry.epoch=match.destructibles.epoch;
}

function rayTick(match,hero,entry,atUs) {
  const def=ability(match,2);
  if(entry.count*def.periodUs>=def.durationMs*1000||hero.hp<=0||disabled(match,hero)||isSilenced(match,hero)||triggerSet(match,hero,def.silenceMarkers)) {
    endRay(match,hero);
    return;
  }
  const diff=(entry.desired-entry.angle+540000)%360000-180000;
  const step=(entry.count<def.initialTurnSteps&&entry.initial?def.initialTurnDegrees:def.turnDegrees)*1000;
  if(Math.abs(diff)<=step) entry.initial=false;
  entry.angle=(entry.angle+Math.max(-step,Math.min(step,diff))+360000)%360000;
  const angle=radians(entry.angle);
  if(hero.skillState.nativeIntegers?.[4301]!==1) hero.facing=Math.round(angle*1000);
  entry.count++;
  Object.assign(entry,offset(hero,angle,def.spacing));
  if(entry.moving&&!rooted(match,hero)) {
    const multiplier=hero.skillState.nativeIntegers?.[4331]===1?2:1;
    const point=bounded(match,offset(hero,angle,def.moveStep*multiplier));
    match.killTreesInSquare(point.x,point.y,200);
    match.forcePosition(hero,point.x,point.y);
  }
  payLife(hero,def.lifeDrainBasisPoints*def.periodUs/1000000);
  rayTrees(match,entry,entry);
  if(entry.count%def.ticksPerPulse===0) rayPulse(match,hero,entry,atUs);
}

function ray(match,hero,point) {
  const current=state(hero), def=ability(match,2), angle=(degrees(direction(hero,point))+360000)%360000;
  const entry={serial:++current.serial,begin:match.frame,nextUs:now(match)+def.periodUs,count:0,moving:false,angle,desired:angle,initial:true};
  current.ray=entry;
  hero.pathingDisabled=true;
  mark(hero,def.marker,1);
  grant(hero,def.movement);
  applyDisarm(match,hero,def.durationMs,"Abun",{source:hero.id,ability:def.id,allowMagicImmune:true});
  match.emit("skillSound",{...sound(hero,"phoenixRay",entry,hero),loop:true});
  rayTick(match,hero,entry,now(match));
}

function updateRay(match,hero) {
  const current=state(hero),def=ability(match,2);
  while(current.ray&&current.ray.nextUs<=now(match)) {
    const entry=current.ray, atUs=entry.nextUs;
    entry.nextUs+=def.periodUs;
    rayTick(match,hero,entry,atUs);
  }
  current.marked=current.marked.filter(entry=>{
    const unit=match.units.get(entry.target);
    if(unit?.hp>0&&entry.until>match.frame) return true;
    remove(unit,entry.book,entry.marker,def.markerBuff.id);
    return false;
  });
  current.splats=current.splats.filter(entry=>entry.until>match.frame);
}

function scepter(match,hero) {
  const upgrade=ability(match,3).scepter;
  return hasUnitAbility(match,hero,upgrade.upgradeAbility)||hero.inventory.some(item=>item&&upgrade.itemIds.includes(item.id));
}

function select(match,hero,unit) {
  match.emit("selectUnit",{source:hero.id,target:unit.id,audienceActor:hero.actor,additive:false});
}

function shelter(match,hero,unit,entry) {
  const def=ability(match,3);
  match.clearOrder(unit);
  unit.hidden=true;
  unit.invulnerable=true;
  unit.stunUntil=unit.stunBuffUntil=unit.slowUntil=unit.attackSlowUntil=unit.sleepUntil=0;
  const skills=unit.skillState;
  for(const name of ["slows","disarms","silences","hexes","sleeps","roots","speedBonuses","armorBonuses","attackBonuses","attackPercentBonuses","taunts"]) {
    if(skills[name]) skills[name]=skills[name].filter(item=>!item.buff);
  }
  skills.buffs=(skills.buffs??[]).filter(id=>!id.startsWith("B"));
  grant(unit,def.excludedMarker);
  mark(unit,def.marker,1);
  applyPause(match,unit,{source:hero.id,ability:def.id,token:entry.token});
  match.forcePosition(unit,entry.x,entry.y);
}

function nova(match,hero,partner,rank) {
  const current=state(hero),def=ability(match,3);
  const egg=match.spawnSummoned(hero,match.data.summonedUnits[rank.egg],[hero.x/fixed,hero.y/fixed],{ability:def.id,controllable:false,durationMs:def.timedLifeMs,timedLifeBuff:"BTLF"});
  egg.idleAggro=false;
  egg.removedNativeAbilities=[def.eggRemoval];
  const entry={serial:++current.serial,rank:rank.rank,unit:egg.id,partner:partner&&partner!==hero?partner.id:0,
    x:hero.x,y:hero.y,begin:match.frame,descend:match.frame+ticks(def.descendMs),until:match.frame+ticks(def.durationMs),
    next:match.frame+ticks(def.pulseMs),aura:hero.inventory.some(item=>item?.id===def.aura.item)};
  entry.token="phoenix:"+hero.id+":egg:"+entry.serial;
  current.egg=entry;
  select(match,hero,egg);
  match.killTreesInSquare(entry.x,entry.y,def.treeRadius);
  shelter(match,hero,hero,entry);
  if(entry.partner) shelter(match,hero,partner,entry);
  match.emit("skillSound",sound(hero,"phoenixSun",entry));
  match.emit("supernovaStart",{source:hero.id,target:egg.id,partner:entry.partner,skill:3,rank:entry.rank,until:entry.until});
}

function novaPulse(match,hero,entry) {
  const def=ability(match,3), level=def.levels[entry.rank-1], targets=[],auraTargets=[];
  for(const unit of enemies(match,hero,entry,def,true)) {
    targets.push(unit.id);
    magic(match,hero,unit,level.damageHundredths,def);
    effect(match,hero,3,"pulseEffect",unit,now(match),true,def.pulseEffectMs);
    if(entry.aura&&unit.hp>0&&near(entry,unit,def.aura.radius)&&isOrganicUnit(match,unit)&&!unit.ancient&&!match.blueprint(unit).unitTypes?.includes("ancient")) {
      magic(match,hero,unit,def.aura.damageHundredths,def);
      auraTargets.push(unit.id);
    }
  }
  match.emit("supernovaPulse",{source:hero.id,skill:3,targets,auraTargets,raw:level.damageHundredths});
}

function finishEgg(match,hero,killer) {
  const current=state(hero),def=ability(match,3),entry=current.egg;
  if(!entry) return;
  current.egg=null;
  match.emit("skillSoundStop",sound(hero,"phoenixSun",entry));
  const participants=entry.partner?[hero,match.units.get(entry.partner)]:[hero];
  for(const unit of participants) {
    if(!unit) continue;
    unit.hidden=false;
    unit.invulnerable=false;
    mark(unit,def.marker,2);
    remove(unit,def.excludedMarker);
    removePause(match,unit,entry.token);
    select(match,unit,unit);
    if(killer) {
      unit.hp=100;
      match.executeUnit(killer,unit,{purge:true,removeAbilities:[def.removeAbility]});
    } else {
      unit.hp=unit.maxHp;
      unit.mana=unit.maxMana;
    }
  }
  match.unitBodies.invalidate();
  match.vision.updated=-1;
  if(killer) {
    match.emit("supernovaBroken",{source:hero.id,target:entry.unit,partner:entry.partner,killer:killer.id,skill:3});
    return;
  }
  const egg=match.units.get(entry.unit);
  if(egg) {
    egg.invulnerable=true;
    current.remnant={unit:egg.id,descend:entry.descend};
  }
  for(const index of [0,1,2]) if(hero.skills[index]) clearAbilityCooldown(hero,index,match.frame);
  hero.animationOverride={sequence:def.birthSequence,begin:match.frame,until:match.frame+ticks(def.birthMs),loop:false};
  const level=def.levels[entry.rank-1],stunned=[];
  for(const unit of enemies(match,hero,entry,def,true)) {
    if(!near(unit,entry,def.stunRadius)||!match.blueprint(unit).targetTypes?.includes("ground")) continue;
    if(applyStun(match,unit,level.stunMs,def.stunBuff.id)) stunned.push(unit.id);
  }
  match.emit("skillSound",sound(hero,"phoenixRebirth",entry));
  effect(match,hero,3,"explosion",entry,now(match));
  effect(match,hero,3,"stomp",entry,now(match));
  match.emit("supernovaRebirth",{source:hero.id,target:entry.unit,partner:entry.partner,skill:3,stunned});
}

function updateEgg(match,hero) {
  const current=state(hero),def=ability(match,3),entry=current.egg??current.remnant;
  const egg=match.units.get(entry.unit);
  if(!egg||egg.hp<=0) {
    current.remnant=null;
    return;
  }
  if(entry.descend<=match.frame) setFlyHeight(match,egg,Math.max(0,match.blueprint(egg).defaultFlyHeight-def.descentRate*(match.frame-entry.descend)/20));
  if(!current.egg) return;
  for(const unit of [hero,egg,match.units.get(entry.partner)]) if(unit&&(unit.x!==entry.x||unit.y!==entry.y)) match.forcePosition(unit,entry.x,entry.y);
  if(entry.next<=match.frame) {
    entry.next+=ticks(def.pulseMs);
    novaPulse(match,hero,entry);
  }
  if(entry.until<=match.frame) finishEgg(match,hero,null);
}

function visuals(match,hero) {
  const result=[], current=hero.skillState?.phoenix;
  if(!current) return result;
  function add(slot,entry,name,extra={}) {
    const art=ability(match,slot)[name], target=match.units.get(entry.target), point=target??entry;
    const stand=entry.begin+ticks(art.nativeSequences.birth?.durationMs??0);
    const sequence=art.nativeSequences.stand&&match.frame>=stand?"stand":art.sequence;
    result.push({
      kind:target?"attachment":art.id?"unit":"ground",key:["phoenix",hero.id,entry.serial,name].join(":"),
      skill:slot,model:art.model,source:hero.id,target:target?.id??0,attachment:art.attachment,
      sequence,loop:sequence==="stand",begin:sequence==="stand"?stand:entry.begin,until:entry.until??null,
      x:point.x,y:point.y,height:art.height??0,scale:Number(art.scale??1),allowDead:true,
      deathOnRemove:Boolean(sequence!=="death"&&art.nativeSequences.death),...extra,
    });
  }
  for(const entry of current.effects) add(entry.slot,entry,entry.name);
  for(const entry of current.diveBurns) add(0,entry,"burn");
  for(const entry of current.spiritBurns) add(1,entry,"burn");
  const spiritsDef=ability(match,1), spirits=current.spirits;
  for(const entry of [...(spirits?.orbit??[]),...current.flights]) {
    const warning=!Object.hasOwn(entry,"tx")&&spirits&&spirits.count>spiritsDef.lastSample-spiritsDef.warningBefore&&spirits.count%10<5;
    add(1,entry,"carrier",{scale:spiritsDef.scaleMilli/1000,facingMilliRadians:entry.facing,vertexColor:warning?[255,0,0]:[255,255,255]});
  }
  const def=ability(match,2), ray=current.ray;
  if(ray) {
    const angle=radians(ray.angle), lightning=def.lightning, [a,b,c]=def.widthOffsets;
    const offsets=[[0,0,0],[a,b,0],[-a,-b,0],[0,0,c],[0,0,-c]];
    for(let index=0;index<def.lightningCount;index++) {
      const [dx,dy,dz]=offsets[index];
      const origin={x:ray.x+Math.round(dx*fixed*Math.sin(angle)),y:ray.y+Math.round(dy*fixed*Math.sin(angle))};
      const end=offset(origin,angle,def.length);
      result.push({kind:"lightning",key:"phoenix:"+hero.id+":ray:"+ray.serial+":"+index,source:hero.id,skill:2,
        type:lightning.type,texture:lightning.texture,settings:lightning,...origin,tx:end.x,ty:end.y,
        sourceHeight:200+dz,targetHeight:0,begin:ray.begin,until:ray.begin+ticks(def.durationMs)});
    }
  }
  for(const entry of current.splats) result.push({kind:"ubersplat",key:"phoenix:"+hero.id+":splat:"+entry.serial,source:hero.id,skill:2,
    x:entry.x,y:entry.y,createdAtUs:entry.createdAtUs,until:entry.until,ubersplat:def.ubersplat.id,
    createColor:def.ubersplat.createColor,noBirthTime:def.ubersplat.noBirthTime,forcePaused:def.ubersplat.forcePaused,renderAlways:def.ubersplat.renderAlways});
  if(current.egg) for(const name of ["ground","sun","attachment"]) add(3,current.egg,name);
  return result;
}

function onSpell(match,hero,event) {
  if(hero.key!=="phoenix"||!hero.skillState?.phoenix) return;
  const current=state(hero),nova=ability(match,3),egg=event.ability===nova.id||event.ability===nova.scepter.ability;
  for(const entry of current.flights) if(!entry.complete) advanceSpirit(match,hero,entry,now(match));
  current.flights=current.flights.filter(entry=>!entry.complete);
  if(current.dive) diveTick(match,hero,current.dive,now(match),egg||event.ability===ability(match,0).cancel);
  if(current.ray&&(egg||event.ability===ability(match,2).end)) endRay(match,hero);
  if(egg) {
    endDive(match,hero);
    endSpirits(match,hero);
  }
}

function update(match,hero) {
  const current=hero.skillState?.phoenix;
  if(!current) return;
  if(current.dive||current.diveRelease||current.diveBurns.length) updateDive(match,hero);
  if(current.spirits||current.flights.length||current.spiritBurns.length) updateSpirits(match,hero);
  if(current.ray||current.splats.length||current.marked.length) updateRay(match,hero);
  if(current.egg||current.remnant) updateEgg(match,hero);
  if(current.effects.length) current.effects=current.effects.filter(entry=>entry.until>match.frame);
}

export const phoenixKit={
  target(slot) {return ["point","none","point","none",null,"none","point","none","none","unit"][slot];},
  abilityAvailable(match,hero,command) {
    const current=hero.skillState?.phoenix;
    if(current?.egg) return false;
    if(command===0||command===5) return Boolean(current?.dive)===(command===5);
    if(command===1||command===6) return Boolean(current?.spirits?.orbit.length)===(command===6);
    if(command===2||command===7||command===8) return Boolean(current?.ray)===(command!==2);
    if(command===3||command===9) return scepter(match,hero)===(command===9);
    return false;
  },
  abilityPresentation(match,hero,command) {
    const base=match.data.heroes.phoenix, extra=base.auxiliaryAbilities.find(value=>value.command===command);
    const def=match.data.abilities[extra?.abilityId??base.abilities[command]];
    if(!def) return null;
    if(command===8&&hero.skillState?.phoenix?.ray?.moving) return {...def.off,active:true};
    const rank=extra?.fixedRank??hero.skills[extra?.rankSlot??command];
    return {name:def.name,description:def.levelDescriptions[(rank||1)-1]};
  },
  canCast(match,hero,command,target) {
    if(command===9) return Boolean(target&&target.kind==="hero"&&target.hp>0&&target.team===hero.team&&!target.hidden&&!target.invulnerable&&!target.illusion&&!target.isIllusion);
    return !target;
  },
  controlOrder(match,hero,op) {
    const current=hero.skillState?.phoenix;
    if(!current?.ray||!["move","attack","patrol","attackMove"].includes(op.type)) return;
    if(isPaused(match,hero)||match.tauntTarget(hero,op)) return false;
    const target=op.type==="attack"?match.units.get(op.target):worldPoint(op.x,op.y);
    if(!target||op.type==="attack"&&!match.visibleTo(hero.team,target)) return false;
    if(op.type==="move"||op.type==="attack") current.ray.desired=(degrees(direction(hero,target))+360000)%360000;
    return true;
  },
  onAbilityOrder(match,hero,command) {
    const entry=hero.skillState?.phoenix?.ray;
    if(command!==8||!entry) return false;
    entry.moving=!entry.moving;
    match.emit("sunRayMovement",{source:hero.id,skill:2,moving:entry.moving});
    return true;
  },
  onCast(match,hero,order,rank) {
    if(order.arg===0) dive(match,hero,worldPoint(order.x,order.y));
    if(order.arg===1) spirits(match,hero);
    if(order.arg===2) ray(match,hero,worldPoint(order.x,order.y));
    if(order.arg===6) launch(match,hero,worldPoint(order.x,order.y));
    if(order.arg===3||order.arg===9) nova(match,hero,match.units.get(order.target),rank);
  },
  onSpellEffect:onSpell,
  onTick:update,
  modifySummonDamage(match,hero,source,target,amount,type,options) {
    const current=hero.skillState?.phoenix;
    if(current?.egg?.unit!==target.id) return amount;
    if(type!=="physical"||options.origin!=="weapon"||!options.attack||amount<=0) return 0;
    const illusion=source.illusion||source.isIllusion;
    if(illusion&&target.hp>100) return 0;
    const tier=ability(match,3).damageBlock[source.kind==="hero"||illusion?"hero":"other"];
    return stoneSkinDamage(amount,tier.reduction,tier.minimum);
  },
  onUnitDeath(match,killer,unit) {
    const hero=owner(match),current=hero?.skillState?.phoenix;
    if(!current) return;
    if(current.egg?.unit===unit.id) finishEgg(match,hero,killer??hero);
    if(unit===hero) {
      endDive(match,hero);
      endSpirits(match,hero);
      endRay(match,hero);
    }
  },
  visuals,
  audioLoops(match,hero) {
    const entry=hero.skillState?.phoenix?.ray;
    return entry?[sound(hero,"phoenixRay",entry,hero)]:[];
  },
  aiOrder(match,hero,target) {
    if(!target||!match.visibleTo(hero.team,target)) return null;
    const point=arg=>({actor:hero.actor,type:"groundCast",arg,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
    if(hero.hp*2<hero.maxHp&&hero.skills[3]&&near(hero,target,ability(match,3).radius)) {
      if(match.canCast(hero,3)) return {actor:hero.actor,type:"cast",arg:3,target:0};
      if(match.canCast(hero,9,hero)) return {actor:hero.actor,type:"cast",arg:9,target:hero.id};
    }
    if(match.canCast(hero,6)&&near(hero,target,match.rank(hero,6).castRange)) return point(6);
    if(hero.skillState?.phoenix?.ray||hero.skillState?.phoenix?.dive) return null;
    if(match.canCast(hero,1)&&near(hero,target,match.rank(hero,1).castRange)) return {actor:hero.actor,type:"cast",arg:1,target:0};
    if(match.canCast(hero,2)&&near(hero,target,match.rank(hero,2).castRange)) return point(2);
    if(match.canCast(hero,0)&&near(hero,target,ability(match,0).length)) return point(0);
    return null;
  },
};
