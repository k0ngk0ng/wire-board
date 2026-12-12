import {fixed} from "../navigation.mjs";
import {ticks,worldPoint} from "../simulation-units.mjs";
import {captureSpellBlock,hasUnitAbility,isMagicImmune,isOrganicUnit} from "../spell-protection.mjs";
import {applyStun} from "../status.mjs";

const key="ancientApparition";
const now=match=>match.frame*50000;
const frame=us=>Math.ceil(us/50000);
const ability=(match,slot)=>match.data.abilities[match.data.heroes[key].abilities[slot]];
const actor=unit=>unit.ownerActor??unit.actor??unit.team;
const squared=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const within=(a,b,radius)=>squared(a,b)<=(radius*fixed)**2;
const type=(match,unit)=>match.blueprint(unit).id??unit.key;
const ancient=(match,unit)=>Boolean(unit.ancient||match.blueprint(unit).unitTypes?.includes("ancient"));
const activeOwners=match=>match.players.filter(hero=>hero?.key===key&&hero.skillState?.[key]);

function state(hero) {
  hero.skillState??={};
  return hero.skillState[key]??={
    serial:0,feet:[],crystals:[],fields:[],vortexes:[],touches:[],watchers:[],tracer:null,flights:[],frosts:[],effects:[],
  };
}

function group(match,hero,def,point,radiusFixed,allies=false) {
  const result=[];
  for(const unit of match.units.values()) {
    if(unit.hp<=0||unit.kind==="structure"||(unit.team===hero.team)!==allies||squared(unit,point)>radiusFixed**2) continue;
    if(hasUnitAbility(match,unit,def.excludedMarker)||ancient(match,unit)&&!def.allowedAncientTypes.includes(type(match,unit))) continue;
    if(!allies||unit.kind==="hero") result.push(unit);
  }
  return result.sort((a,b)=>a.id-b.id);
}

function addBuff(unit,...values) {
  unit.skillState??={};
  const buffs=unit.skillState.buffs??=[];
  for(const value of values) if(!buffs.includes(value)) buffs.push(value);
}

function removeBuff(unit,...values) {
  if(unit?.skillState?.buffs) unit.skillState.buffs=unit.skillState.buffs.filter(value=>!values.includes(value));
}

function clearModifiers(unit,hero,def) {
  for(const name of ["slows","spellDamageModifiers"]) {
    const entries=unit?.skillState?.[name];
    if(entries) unit.skillState[name]=entries.filter(value=>value.ability!==def.id||value.source!==hero.id);
  }
}

function burst(match,hero,slot,name,point,attachment=null) {
  const art=ability(match,slot)[name], current=state(hero);
  const sequence=art.nativeSequences.death?"death":art.sequence;
  const until=match.frame+ticks(art.nativeSequences[sequence].durationMs);
  current.effects.push({serial:++current.serial,slot,name,attachment,target:attachment?point.id:0,x:point.x,y:point.y,sequence,begin:match.frame,until});
}

function startFeet(match,hero,target,rank) {
  const current=state(hero), def=ability(match,0);
  addBuff(target,def.marker,def.buff.id);
  current.feet.push({serial:++current.serial,rank:rank.rank,target:target.id,x:target.x,y:target.y,begin:match.frame,overhead:match.frame,count:0,nextUs:now(match)+def.periodUs});
}

function updateFeet(match,hero) {
  const current=state(hero), def=ability(match,0);
  current.feet=current.feet.filter(entry=>{
    if(entry.nextUs>now(match)) return true;
    const unit=match.units.get(entry.target), level=def.levels[entry.rank-1];
    const atUs=entry.nextUs;
    entry.nextUs+=def.periodUs;
    entry.count++;
    if(!unit||unit.hp<=0||!within(unit,entry,def.escapeRadius)||!hasUnitAbility(match,unit,def.buff.id)) {
      removeBuff(unit,def.marker,def.buff.id);
      return false;
    }
    if(def.evaluations.includes(entry.count)) {
      entry.overhead=entry.count===def.evaluations.at(-1)?null:match.frame;
      const damage=match.damage(hero,unit,level.damageHundredths,"magic",def.damageProfile);
      match.emit("coldFeetPulse",{source:hero.id,target:unit.id,skill:0,sourceAtUs:atUs,evaluation:entry.count,damage});
      return unit.hp>0;
    }
    if(entry.count<=def.freezeAfter) return true;
    removeBuff(unit,def.marker,def.buff.id);
    const duration=unit.kind==="hero"?level.stunMs:level.unitStunMs;
    if(!isMagicImmune(match,unit)&&applyStun(match,unit,duration,def.stunBuff.id)) {
      current.crystals.push({serial:++current.serial,target:unit.id,begin:match.frame,until:match.frame+ticks(duration)});
      match.emit("coldFeetFreeze",{source:hero.id,target:unit.id,skill:0,sourceAtUs:atUs,duration});
    }
    return false;
  });
  current.crystals=current.crystals.filter(entry=>entry.until>match.frame&&match.units.get(entry.target)?.stunUntil>match.frame);
}

function startField(match,hero,point) {
  const def=ability(match,1), current=state(hero);
  current.fields.push({...point,serial:++current.serial,begin:match.frame,until:match.frame+ticks(def.durationMs),nextUs:now(match)+def.periodUs});
  match.reveal(hero,point,def.proxy.sight,def.durationMs,{ability:def.id,fly:def.proxy.movementType==="fly"});
}

function endVortex(match,hero,entry) {
  const def=ability(match,1), unit=match.units.get(entry.target);
  clearModifiers(unit,hero,def);
  removeBuff(unit,def.buff.id,def.levels[entry.rank-1].book);
}

function admitVortex(match,hero,unit,atUs,until) {
  const def=ability(match,1), current=state(hero), rank=hero.skills[1], level=def.levels[rank-1];
  if(!level||isMagicImmune(match,unit)||def.excludedTypes.includes(type(match,unit))) return;
  let existing=current.vortexes.find(value=>value.target===unit.id);
  if(existing) {
    delete existing.exitUs;
    if(existing.rank===rank&&hasUnitAbility(match,unit,level.book)) {
      for(const name of ["slows","spellDamageModifiers"]) {
        const modifier=unit.skillState[name]?.find(value=>value.source===hero.id&&value.ability===def.id);
        if(modifier) modifier.until=Math.max(modifier.until,until);
      }
      return;
    }
    endVortex(match,hero,existing);
  } else {
    existing={target:unit.id};
    current.vortexes.push(existing);
  }
  Object.assign(existing,{serial:++current.serial,rank,begin:match.frame,atUs});
  addBuff(unit,level.book,def.buff.id);
  const modifier={source:hero.id,ability:def.id,buff:def.buff.id,until};
  (unit.skillState.slows??=[]).push({...modifier,stackGroup:def.buff.id,moveBasisPoints:level.moveBasisPoints});
  (unit.skillState.spellDamageModifiers??=[]).push({...modifier,damageTakenBasisPoints:level.damageTakenBasisPoints});
}

function updateFields(match,hero) {
  const current=state(hero), def=ability(match,1);
  if(!current.fields.length&&!current.vortexes.length) return;
  current.fields=current.fields.filter(entry=>entry.until>match.frame);
  const covered=new Set();
  for(const entry of current.fields) {
    if(entry.nextUs<=now(match)) {
      const units=group(match,hero,def,entry,def.radius*fixed);
      for(const unit of units) admitVortex(match,hero,unit,entry.nextUs,entry.until+frame(def.lingerUs+def.exitPeriodUs));
      entry.members=units.map(unit=>unit.id);
      entry.nextUs+=def.periodUs;
    }
    for(const id of entry.members??[]) covered.add(id);
  }
  current.vortexes=current.vortexes.filter(entry=>{
    const unit=match.units.get(entry.target);
    if(unit?.hp>0) {
      if(covered.has(unit.id)) {
        delete entry.exitUs;
        return true;
      }
      entry.exitUs??=now(match)+def.exitPeriodUs;
      if(entry.exitUs>now(match)) return true;
      entry.exitUs+=def.exitPeriodUs;
      if(entry.atUs+def.lingerUs>=now(match)) return true;
    }
    endVortex(match,hero,entry);
    return false;
  });
}

function endTouch(match,hero,entry) {
  const def=ability(match,2), unit=match.units.get(entry.target);
  clearModifiers(unit,hero,def);
  removeBuff(unit,def.marker,def.buff.id,def.slowAbility);
  if(unit?.skillState?.nativeIntegers) {
    unit.skillState.nativeIntegers[def.chargeKey]=0;
    unit.skillState.nativeIntegers[def.lock]=2;
  }
}

function startTouch(match,hero,point,rank) {
  const current=state(hero), def=ability(match,2);
  burst(match,hero,2,"ground",point);
  const units=group(match,hero,def,point,def.radius*fixed,true);
  if(!units.includes(hero)) units.push(hero);
  for(const unit of units) {
    const prior=current.touches.find(entry=>entry.target===unit.id);
    if(prior) endTouch(match,hero,prior);
    const entry=prior??{target:unit.id};
    Object.assign(entry,{serial:++current.serial,rank:rank.rank,charges:rank.charges,begin:match.frame,until:match.frame+ticks(def.durationMs),lockUntil:0});
    if(!prior) current.touches.push(entry);
    addBuff(unit,def.marker,def.slowAbility,def.buff.id);
    (unit.skillState.nativeIntegers??={})[def.chargeKey]=entry.charges;
    (unit.skillState.slows??=[]).push({source:hero.id,ability:def.id,buff:def.buff.id,stackGroup:def.buff.id,attackBasisPoints:def.attackBasisPoints,until:entry.until});
  }
}

function watchAttack(match,source,target) {
  const def=ability(match,2);
  for(const hero of activeOwners(match)) {
    const current=state(hero);
    current.touches=current.touches.filter(entry=>{
      if(!entry.charges) {
        endTouch(match,hero,entry);
        return false;
      }
      if(entry.target!==source.id||target.kind==="structure"||entry.lockUntil>match.frame) return true;
      entry.lockUntil=match.frame+ticks(def.lockMs);
      source.skillState.nativeIntegers[def.lock]=1;
      current.watchers.push({source:source.id,target:target.id,rank:entry.rank,begin:match.frame,until:match.frame+ticks(def.watchMs)});
      return true;
    });
  }
}

function touchDamage(match,source,target,amount) {
  const def=ability(match,2);
  if(amount<=def.damageThresholdHundredths) return;
  for(const hero of activeOwners(match)) {
    const current=state(hero);
    const touched=current.watchers.filter(watcher=>watcher.source===source.id&&watcher.target===target.id&&watcher.until>match.frame);
    if(!touched.length) continue;
    current.watchers=current.watchers.filter(watcher=>!touched.includes(watcher));
    const entry=current.touches.find(value=>value.target===source.id);
    for(const watcher of touched) {
      if(!entry?.charges||target.hp<=0) break;
      const raw=def.levels[watcher.rank-1].damageHundredths;
      entry.charges--;
      source.skillState.nativeIntegers[def.chargeKey]=entry.charges;
      const damage=match.damage(source,target,raw,"magic",def.damageProfile);
      match.emit("chillingTouchHit",{source:source.id,target:target.id,skill:2,damage,raw,charges:entry.charges,textTarget:source.id,text:"+"+Math.floor(raw/100),floatingText:def.floatingText});
    }
  }
}

function updateTouches(match,hero) {
  const current=state(hero), def=ability(match,2);
  current.touches=current.touches.filter(entry=>{
    const target=match.units.get(entry.target);
    if(!target||target.hp<=0||entry.until<=match.frame) {
      endTouch(match,hero,entry);
      return false;
    }
    if(entry.lockUntil&&entry.lockUntil<=match.frame) {
      target.skillState.nativeIntegers[def.lock]=2;
      entry.lockUntil=0;
    }
    return true;
  });
  current.watchers=current.watchers.filter(entry=>entry.until>match.frame);
}

function strongerBlast(match,hero) {
  const scepter=ability(match,3).scepter;
  return hasUnitAbility(match,hero,scepter.upgradeAbility)||hero.inventory.some(item=>item&&scepter.itemIds.includes(item.id));
}

function removeFrost(match,hero,unit) {
  const def=ability(match,3), current=state(hero);
  removeBuff(unit,def.marker,def.buff.id,def.book,def.hiddenAbility);
  current.frosts=current.frosts.filter(entry=>entry.target!==unit.id);
}

function applyFrost(match,hero,unit,atUs) {
  const current=state(hero), def=ability(match,3), rank=match.rank(hero,3);
  if(!rank.rank||unit.kind!=="hero"||unit.isIllusion||unit.illusion||def.excludedTypes.includes(type(match,unit))) return;
  addBuff(unit,def.marker,def.buff.id,def.book,def.hiddenAbility);
  let frost=current.frosts.find(entry=>entry.target===unit.id);
  if(!frost) {
    frost={target:unit.id,begin:match.frame,serial:++current.serial};
    current.frosts.push(frost);
  }
  Object.assign(frost,{hp:unit.hp,mana:unit.mana,rank:rank.rank,untilUs:atUs+rank.frostMs*1000});
}

function frostTick(match,hero,atUs) {
  const current=state(hero), def=ability(match,3);
  for(const entry of [...current.frosts]) {
    const unit=match.units.get(entry.target);
    if(!unit) {
      current.frosts=current.frosts.filter(value=>value!==entry);
      continue;
    }
    if(unit.hp<=0||!hasUnitAbility(match,unit,def.buff.id)||entry.untilUs<atUs) {
      removeFrost(match,hero,unit);
      continue;
    }
    if(entry.untilUs===atUs) continue;
    entry.hp=unit.hp=Math.min(unit.hp,entry.hp);
    entry.mana=Math.min(unit.mana,entry.mana);
    const count=(unit.skillState.iceBlastTicks??0)+1;
    unit.skillState.iceBlastTicks=count%def.ticksPerPulse;
    if(count<def.ticksPerPulse) continue;
    const raw=def.levels[entry.rank-1].pulseHundredths;
    const damage=match.damage(hero,unit,raw,"magic",def.damageProfile);
    match.emit("iceBlastPulse",{source:hero.id,target:unit.id,skill:3,sourceAtUs:atUs,raw,damage});
  }
}

function shatter(match,source,target,context) {
  if(target.kind!=="hero"||actor(target)===actor(source)) return;
  const def=ability(match,3);
  if(!hasUnitAbility(match,target,def.buff.id)||target.skillState?.nativeIntegers?.[def.guard]===1||target.nativeIntegers?.[def.guard]===1) return;
  for(const hero of activeOwners(match)) {
    const entry=state(hero).frosts.find(value=>value.target===target.id);
    if(!entry||context.hpBefore*10000>=context.maxHp*def.levels[entry.rank-1].thresholdBasisPoints) continue;
    removeFrost(match,hero,target);
    for(const attach of def.shatterAttachments) burst(match,hero,3,"shatter",target,attach);
    match.emit("iceBlastShatter",{source:source.id,target:target.id,skill:3,caster:hero.id,hpBefore:context.hpBefore});
    match.executeUnit(source,target,{purge:true,removeAbilities:[def.removeAbility]});
    return;
  }
}

function clearSight(match,hero,serial) {
  match.reveals=match.reveals.filter(entry=>entry.source!==hero.id||entry.iceBlast!==serial);
  match.vision.updated=-1;
}

function moveSight(match,hero,entry,proxy) {
  const reveal=match.reveals.find(value=>value.source===hero.id&&value.iceBlast===entry.serial&&!value.destination);
  if(reveal) {
    Object.assign(reveal,{x:entry.x,y:entry.y,until:match.frame+2});
    match.vision.updated=-1;
    return;
  }
  const created=match.reveal(hero,entry,proxy.sight,100,{ability:ability(match,3).id,fly:proxy.movementType==="fly"});
  created.iceBlast=entry.serial;
}

function motion(hero,point,serial,atUs) {
  const dx=point.x-hero.x, dy=point.y-hero.y;
  const length=Math.round(Math.hypot(dx,dy));
  return {serial,beginUs:atUs,x:hero.x,y:hero.y,startX:hero.x,startY:hero.y,dx:length?dx:1,dy,length,index:0,facingMilliRadians:Math.round(Math.atan2(dy,dx)*1000)};
}

function step(def,entry) {
  const [minX,minY,maxX,maxY]=def.boundsFixed256, margin=def.margin*fixed;
  const distance=++entry.index*def.step*fixed;
  const x=entry.startX+Math.round(entry.dx*distance/Math.max(1,entry.length));
  const y=entry.startY+Math.round(entry.dy*distance/Math.max(1,entry.length));
  entry.x=Math.max(minX+margin,Math.min(maxX-margin,x));
  entry.y=Math.max(minY+margin,Math.min(maxY-margin,y));
  return x!==entry.x||y!==entry.y;
}

function startTracer(match,hero,point) {
  const current=state(hero), def=ability(match,3);
  const entry=motion(hero,point,++current.serial,now(match));
  current.tracer={...entry,nextUs:now(match)+def.periodUs};
  moveSight(match,hero,entry,def.tracer);
}

function nextFlightTime(def,entry) {
  const index=entry.index+1;
  const maxUs=def.maxPeriodUs*index;
  const scaledUs=def.maxFlightUs*def.step*fixed*index;
  return entry.beginUs+Math.min(maxUs,Math.floor(scaledUs/Math.max(1,entry.length)));
}

function releaseTrace(match,hero,atUs,release) {
  const current=state(hero), def=ability(match,3), tracer=current.tracer;
  if(!tracer) return;
  const boundary=step(def,tracer);
  if(!boundary&&!release) return;
  clearSight(match,hero,tracer.serial);
  current.tracer=null;
  const rank=match.rank(hero,3), flight=motion(hero,tracer,++current.serial,atUs);
  flight.tx=tracer.x;
  flight.ty=tracer.y;
  flight.rank=rank.rank;
  flight.radiusFixed=Math.min(def.maxRadius*fixed,def.minRadius*fixed+Math.round((atUs-tracer.beginUs)*def.growthPerSecond*fixed/1000000));
  flight.nextUs=nextFlightTime(def,flight);
  current.flights.push(flight);
  const reveal=match.reveal(hero,tracer,def.markerSight,Math.ceil(def.maxFlightUs/1000)+50,{ability:def.id});
  Object.assign(reveal,{iceBlast:flight.serial,destination:true});
  moveSight(match,hero,flight,def.projectile);
  match.emit("iceBlastLaunch",{source:hero.id,skill:3,sourceAtUs:atUs,x:flight.tx,y:flight.ty,radiusFixed:flight.radiusFixed,boundary});
}

function moveBlast(match,hero,flight,atUs) {
  const def=ability(match,3), destination={x:flight.tx,y:flight.ty};
  const impact=step(def,flight)||squared(flight,destination)<(def.arrivalRadius*fixed)**2;
  if(!impact) {
    for(const unit of group(match,hero,def,flight,def.trailRadius*fixed)) applyFrost(match,hero,unit,atUs);
    flight.nextUs=nextFlightTime(def,flight);
    return;
  }
  clearSight(match,hero,flight.serial);
  flight.complete=true;
  burst(match,hero,3,"projectile",destination);
  const units=group(match,hero,def,destination,flight.radiusFixed+def.impactExtra*fixed);
  for(const unit of units) {
    applyFrost(match,hero,unit,atUs);
    match.damage(hero,unit,def.levels[flight.rank-1].damageHundredths,"magic",def.damageProfile);
    burst(match,hero,3,"impact",unit,def.impact.attachment);
  }
  match.emit("iceBlastImpact",{source:hero.id,skill:3,sourceAtUs:atUs,x:flight.tx,y:flight.ty,targets:units.map(unit=>unit.id)});
}

function updateBlast(match,hero) {
  const current=state(hero), def=ability(match,3), limit=now(match);
  while(current.tracer&&current.tracer.nextUs<=limit) {
    const atUs=current.tracer.nextUs;
    current.tracer.nextUs+=def.periodUs;
    releaseTrace(match,hero,atUs,false);
  }
  if(current.tracer) moveSight(match,hero,current.tracer,def.tracer);
  for(const flight of current.flights) {
    while(!flight.complete&&flight.nextUs<=limit) moveBlast(match,hero,flight,flight.nextUs);
    if(!flight.complete) moveSight(match,hero,flight,def.projectile);
  }
  current.flights=current.flights.filter(entry=>!entry.complete);
  if(current.frosts.length&&(match.frame-match.started)*50000%def.frostPeriodUs===0) frostTick(match,hero,limit);
}

function death(match,killer,victim) {
  for(const hero of activeOwners(match)) {
    const current=state(hero);
    if(hero===victim&&current.tracer) releaseTrace(match,hero,now(match),true);
    if(current.feet.some(entry=>entry.target===victim.id)) {
      const def=ability(match,0);
      removeBuff(victim,def.marker,def.buff.id);
      current.feet=current.feet.filter(entry=>entry.target!==victim.id);
    }
    current.crystals=current.crystals.filter(entry=>entry.target!==victim.id);
    for(const entry of current.vortexes) if(entry.target===victim.id) endVortex(match,hero,entry);
    current.vortexes=current.vortexes.filter(entry=>entry.target!==victim.id);
    for(const entry of current.touches) if(entry.target===victim.id) endTouch(match,hero,entry);
    current.touches=current.touches.filter(entry=>entry.target!==victim.id);
    current.watchers=current.watchers.filter(entry=>entry.source!==victim.id&&entry.target!==victim.id);
    if(current.frosts.some(entry=>entry.target===victim.id)) removeFrost(match,hero,victim);
  }
}

function visuals(match,hero) {
  const current=hero.skillState?.[key], result=[];
  if(!current) return result;
  function add(slot,entry,name,point,options={}) {
    const art=ability(match,slot)[name], sequences=art.nativeSequences;
    const begin=options.begin??entry.begin??frame(entry.beginUs);
    const stand=begin+ticks(sequences.birth?.durationMs??0);
    const sequence=options.sequence??(sequences.stand&&match.frame>=stand?"stand":art.sequence);
    const target=options.target??0;
    result.push({
      kind:target?"attachment":art.id?"unit":"ground",
      key:[key,hero.id,entry.serial,name,options.sequence??"active",options.attachment??"",begin].join(":"),
      skill:slot,source:hero.id,target,attachment:options.attachment??art.attachment,
      x:point.x,y:point.y,height:art.height??0,scale:Number(art.scale??1),
      sequence,begin:sequence==="stand"?stand:begin,until:entry.until??null,
      model:art.model,loop:sequence==="stand",allowDead:true,deathOnRemove:Boolean(sequences.death&&!options.sequence&&name!=="tracer"&&name!=="projectile"),
      ...(options.teamOnly?{audienceTeams:[hero.team],observers:true}:{}),
      ...(options.facing?{facingMilliRadians:entry.facingMilliRadians}:{}),
    });
  }
  function attach(slot,entry,name,options={}) {
    const target=match.units.get(entry.target);
    if(target) add(slot,entry,name,target,{target:target.id,...options});
  }
  for(const entry of current.feet) {
    add(0,entry,"ground",entry);
    if(entry.overhead!==null) attach(0,entry,"overhead",{begin:entry.overhead});
  }
  for(const entry of current.crystals) if(!match.data.statuses?.[ability(match,0).stunBuff.id]) attach(0,entry,"stunBuff");
  for(const entry of current.fields) add(1,entry,"proxy",entry);
  for(const entry of current.vortexes) attach(1,entry,"buff");
  for(const entry of current.touches) for(const attachment of ability(match,2).hands) attach(2,entry,"handEffect",{attachment});
  if(current.tracer) add(3,current.tracer,"tracer",current.tracer,{facing:true});
  for(const entry of current.flights) {
    add(3,entry,"projectile",entry,{facing:true});
    add(3,entry,"destination",{x:entry.tx,y:entry.ty},{teamOnly:true});
  }
  for(const entry of current.effects) add(entry.slot,entry,entry.name,entry,{target:entry.target,sequence:entry.sequence,attachment:entry.attachment});
  return result;
}

export const ancientApparitionKit={
  target(slot) {return ["unit","point","point","point",null,"none"][slot];},
  abilityAvailable(match,hero,command) {
    const tracing=Boolean(hero.skillState?.[key]?.tracer);
    return command===5?tracing:command!==3||!tracing;
  },
  abilityPresentation(match,hero,slot) {
    if(slot===5) {
      const release=match.data.abilities[ability(match,3).release];
      return {name:release.name,description:release.description};
    }
    if(slot<0||slot>3||!hero.skills[slot]) return null;
    const base=ability(match,slot);
    const selected=slot===3&&strongerBlast(match,hero)?match.data.abilities[base.scepter.ability]:base;
    return {name:selected.name,description:selected.levelDescriptions?.[hero.skills[slot]-1]??selected.description};
  },
  canCast(match,hero,slot,target) {
    if(slot===0) return Boolean(match.spellTarget(hero,target)&&isOrganicUnit(match,target)&&!ancient(match,target));
    return !target;
  },
  modifyRank(match,hero,slot,rank) {
    if(slot!==3||!rank.rank||!strongerBlast(match,hero)) return rank;
    const scepter=ability(match,3).scepter;
    return {...scepter.levels[rank.rank-1],nativeAbility:scepter.ability,nativeRank:rank.rank,scepter:true};
  },
  onCast(match,hero,order,rank) {
    if(order.arg===0) {
      const unit=match.units.get(order.target);
      if(unit&&!captureSpellBlock(match,hero,unit,0)) startFeet(match,hero,unit,rank);
    }
    if(order.arg===1) startField(match,hero,worldPoint(order.x,order.y));
    if(order.arg===2) startTouch(match,hero,worldPoint(order.x,order.y),rank);
    if(order.arg===3) startTracer(match,hero,worldPoint(order.x,order.y));
  },
  onSpellEffect(match,source,event) {
    for(const hero of activeOwners(match)) if(state(hero).tracer) releaseTrace(match,hero,now(match),event.ability===ability(match,3).release);
  },
  onTick(match,hero) {
    const current=hero.skillState?.[key];
    if(!current) return;
    if(current.feet.length||current.crystals.length) updateFeet(match,hero);
    if(current.fields.length||current.vortexes.length) updateFields(match,hero);
    if(current.touches.length||current.watchers.length) updateTouches(match,hero);
    if(current.tracer||current.flights.length||current.frosts.length) updateBlast(match,hero);
    if(current.effects.length) current.effects=current.effects.filter(entry=>entry.until>match.frame);
  },
  onAttackStart:watchAttack,
  onBeforeLifeDamage(match,source,target,amount,damageType,context) {
    shatter(match,source,target,context);
    if(target.hp>0) touchDamage(match,source,target,amount);
  },
  onUnitDeath:death,
  visuals,
  aiOrder(match,hero,target) {
    if(!target||!match.visibleTo(hero.team,target)) return null;
    const tracer=hero.skillState?.[key]?.tracer;
    if(tracer) {
      const dx=target.x-tracer.x,dy=target.y-tracer.y;
      if(match.canCast(hero,5)&&(within(tracer,target,180)||dx*tracer.dx+dy*tracer.dy<=0)) return {actor:hero.actor,type:"cast",arg:5,target:0};
      return null;
    }
    for(const slot of [0,1,3,2]) {
      if(!hero.skills[slot]||!within(hero,target,match.rank(hero,slot).castRange)||!match.canCast(hero,slot,slot===0?target:undefined)) continue;
      return slot===0?{actor:hero.actor,type:"cast",arg:slot,target:target.id}:
        {actor:hero.actor,type:"groundCast",arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
    }
    return null;
  },
};
