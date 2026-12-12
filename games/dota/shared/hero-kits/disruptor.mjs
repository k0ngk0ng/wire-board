import {fixed} from "../navigation.mjs";
import {ticks,worldPoint} from "../simulation-units.mjs";
import {captureSpellBlock,hasUnitAbility,isMagicImmune,isOrganicUnit} from "../spell-protection.mjs";
import {applySilence} from "../silence.mjs";

function state(hero) {
  hero.skillState ??= {};
  return hero.skillState.disruptor ??= {
    serial:0,history:{},strikes:[],orbs:[],fields:[],storms:[],effects:[],markers:[],
  };
}

const now = match => match.frame * 50000;
const frame = us => Math.ceil(us / 50000);
const ability = (match,slot) => match.data.abilities[match.data.heroes.disruptor.abilities[slot]];
const actor = unit => unit.ownerActor ?? unit.actor ?? unit.team;
const squared = (a,b) => (a.x-b.x)**2 + (a.y-b.y)**2;
const within = (a,b,radius) => squared(a,b) <= (radius*fixed)**2;
const type = (match,unit) => match.blueprint(unit).id ?? unit.key;
const ancient = (match,unit) => Boolean(unit.ancient || match.blueprint(unit).unitTypes?.includes("ancient"));
const valid = (match,unit) => unit.hp>0 && unit.kind!=="structure" && !hasUnitAbility(match,unit,ability(match,0).excludedMarker);
const allowed = (match,unit) => !ancient(match,unit) || ability(match,0).allowedAncientTypes.includes(type(match,unit));
const enemies = (match,hero) => [...match.units.values()].filter(unit=>unit.team!==hero.team && valid(match,unit)).sort((a,b)=>a.id-b.id);

function marker(match,hero,unit,definition,atUs) {
  unit.skillState ??= {};
  unit.skillState.nativeIntegers ??= {};
  unit.skillState.nativeIntegers[definition.marker] = 1;
  const current = state(hero);
  const id = definition.marker;
  const until = frame(atUs + definition.markerMs*1000);
  const previous = current.markers.find(entry=>entry.target===unit.id && entry.id===id);
  if (previous) previous.until = until;
  else current.markers.push({target:unit.id,id,until});
}

function effect(match,hero,slot,name,unit,atUs,durationMs,attached=true) {
  const current=state(hero), art=ability(match,slot)[name];
  const begin=frame(atUs), end=begin+ticks(durationMs ?? art.modelDurationMs);
  const until=durationMs == null ? end : end+ticks(art.nativeSequences.death?.durationMs ?? 0);
  current.effects.push({slot,name,serial:++current.serial,target:attached?unit.id:0,x:unit.x,y:unit.y,begin,end,until});
}

function movingSight(match,hero,entry,slot,proxy) {
  const id=ability(match,slot).id;
  const previous=match.reveals.find(value=>value.source===hero.id && value.ability===id && value.disruptor===entry.serial);
  if(previous && previous.x===entry.x && previous.y===entry.y) {
    previous.until=match.frame+2;
    return;
  }
  if(previous) match.reveals.splice(match.reveals.indexOf(previous),1);
  const reveal=match.reveal(hero,entry,proxy.sight,100,{ability:id});
  reveal.disruptor=entry.serial;
}

function stopSight(match,hero,entry) {
  match.reveals=match.reveals.filter(value=>value.source!==hero.id || value.disruptor!==entry.serial);
  match.vision.updated=-1;
}

function strike(match,hero,target,rank) {
  const def=ability(match,0), current=state(hero), beginUs=now(match), serial=++current.serial;
  const entry={serial,target:target.id,x:target.x,y:target.y,rank:rank.rank,beginUs,count:0,nextUs:beginUs+def.periodUs};
  entry.token="disruptor:"+hero.id+":strike:"+serial;
  match.retainScriptUnit(target.id,entry.token);
  current.strikes.push(entry);
  movingSight(match,hero,entry,0,def.cloud);
}

function strikeTick(match,hero,entry,atUs) {
  const def=ability(match,0), target=match.units.get(entry.target);
  entry.nextUs+=def.periodUs;
  entry.count++;
  if(target) {
    entry.x=target.x;
    entry.y=target.y;
  }
  if(!def.evaluations.includes(entry.count)) return;
  const raw=def.levels[entry.rank-1].damageHundredths;
  const primary=target?.hp>0?match.damage(hero,target,raw,"magic",def.damageProfile):0;
  const collateral=[];
  effect(match,hero,0,"ground",target ?? entry,atUs,def.groundMs,Boolean(target));
  effect(match,hero,0,"carrierImpact",target ?? entry,atUs,null,Boolean(target));
  const current=state(hero);
  current.effects.push({slot:0,name:"lightning",serial:++current.serial,target:entry.target,x:entry.x,y:entry.y,
    begin:frame(atUs),until:frame(atUs)+ticks(def.lightning.durationMs)});
  for(const unit of enemies(match,hero)) {
    if(unit.id===entry.target || !allowed(match,unit) || !within(unit,entry,def.radius)) continue;
    const damage=match.damage(hero,unit,raw,"magic",def.damageProfile);
    collateral.push([unit.id,damage]);
    effect(match,hero,0,"impact",unit,atUs);
  }
  match.emit("thunderStrike",{source:hero.id,target:entry.target,sourceAtUs:atUs,raw,primary,collateral,evaluation:entry.count});
  if(entry.count===def.evaluations.at(-1)) {
    entry.complete=true;
    stopSight(match,hero,entry);
    match.releaseScriptUnit(entry.target,entry.token);
  }
}

function history(match,hero) {
  const def=ability(match,1);
  if(((match.frame-match.started)*50000)%def.samplePeriodUs) return;
  const previous=state(hero).history;
  for(const unit of match.units.values()) {
    if(unit.kind!=="hero" || !valid(match,unit) || !allowed(match,unit) || type(match,unit)===def.excludedType) continue;
    const samples=previous[unit.id] ??= [];
    samples.push([unit.x,unit.y]);
    if(samples.length>def.historyLength) samples.shift();
  }
  for(const key of Object.keys(previous)) if(!match.units.has(Number(key))) delete previous[key];
}

function orbTick(match,hero,entry,atUs) {
  const def=ability(match,1), target=match.units.get(entry.target);
  const dx=entry.tx-entry.x,dy=entry.ty-entry.y;
  const distance2=dx*dx+dy*dy;
  const length=Math.max(1,Math.round(Math.sqrt(distance2)));
  entry.x+=Math.round(entry.step*dx/length);
  entry.y+=Math.round(entry.step*dy/length);
  entry.nextUs+=def.periodUs;
  const arrived=distance2 < (def.arrivalRange*fixed)**2;
  if(!arrived && target && !isMagicImmune(match,target)) return;
  entry.complete=true;
  stopSight(match,hero,entry);
  effect(match,hero,1,"destinationEffect",{x:entry.tx,y:entry.ty},atUs,0,false);
  if(target) effect(match,hero,1,"targetEffect",target,atUs,0);
  if(!target || !arrived) return;
  marker(match,hero,target,def,atUs);
  const moved=match.transport(target,entry.tx,entry.ty);
  match.unitBodies.invalidate();
  match.vision.updated=-1;
  match.emit("glimpseReturn",{source:hero.id,target:target.id,ownerActor:actor(target),sourceAtUs:atUs,x:Math.round(entry.tx/fixed),y:Math.round(entry.ty/fixed),moved});
}

function glimpse(match,hero,target) {
  if(target.illusion || target.isIllusion) {
    match.killNoReward(hero,target,"glimpse-illusion");
    return;
  }
  const current=state(hero), def=ability(match,1), beginUs=now(match);
  const samples=current.history[target.id];
  const [tx,ty]=samples?.length===def.historyLength ? samples[0] : [0,0];
  const distance=Math.round(Math.hypot(tx-target.x,ty-target.y));
  const step=Math.max(Math.round(def.minimumSpeed*fixed*def.periodUs/1000000),Math.round(distance*def.periodUs/(def.maxTravelMs*1000)));
  const entry={serial:++current.serial,target:target.id,beginUs,nextUs:beginUs,x:target.x,y:target.y,tx,ty,step};
  orbTick(match,hero,entry,beginUs);
  if(entry.complete) return;
  current.orbs.push(entry);
  movingSight(match,hero,entry,1,def.orb);
}

function field(match,hero,point) {
  const current=state(hero), def=ability(match,2), beginUs=now(match);
  current.fields.push({...point,serial:++current.serial,beginUs,active:false,count:0,nextUs:beginUs+def.delayUs});
  match.reveal(hero,point,def.sight,def.sightMs,{ability:def.id});
}

function fieldTick(match,hero,entry,atUs) {
  const def=ability(match,2);
  entry.nextUs+=def.periodUs;
  if(!entry.active) {
    effect(match,hero,2,"startEffect",entry,atUs,0,false);
    entry.active=true;
    return;
  }
  entry.count++;
  const durationMs=def.levels[hero.skills[2]-1]?.durationMs ?? 2000;
  if(entry.count*def.periodUs>durationMs*1000) {
    effect(match,hero,2,"standEffect",entry,atUs,0,false);
    entry.complete=true;
    return;
  }
  const nearby=enemies(match,hero).filter(unit=>allowed(match,unit) && !isMagicImmune(match,unit) && within(entry,unit,def.radius+def.probeRadius));
  for(const [dx,dy] of def.offsets) {
    const probe={x:entry.x+dx,y:entry.y+dy};
    for(const unit of nearby) {
      if(!within(unit,probe,def.probeRadius)) continue;
      if(unit.skillState?.nativeIntegers?.[def.marker]!==1) marker(match,hero,unit,def,atUs);
      const x=unit.x-entry.x, y=unit.y-entry.y, length=Math.max(1,Math.round(Math.hypot(x,y)));
      const push=(within(unit,entry,def.radius)?-1:1)*def.push*fixed;
      match.forcePosition(unit,unit.x+Math.round(push*x/length),unit.y+Math.round(push*y/length));
    }
  }
}

function loop(match,hero,entry) {
  const spec=match.data.explicitSounds.disruptorStormLoop.source;
  return {source:hero.id,key:"disruptorStormLoop",token:"disruptor:"+hero.id+":storm:"+entry.serial,
    pitchMilli:spec.pitchMilli,volume:spec.volume,x:Math.round(entry.x/fixed),y:Math.round(entry.y/fixed),z:100};
}

function silenceCloud(match,hero,entry) {
  const def=ability(match,3);
  const left=entry.silenceUntil-match.frame;
  if(left<=0) return;
  const targets=[];
  for(const unit of enemies(match,hero)) {
    if(!within(entry,unit,def.silenceRadius) || ancient(match,unit) || !isOrganicUnit(match,unit) || isMagicImmune(match,unit)) continue;
    if(applySilence(match,unit,Math.min(2,left)*50,def.silenceBuff.id,{source:hero.id,ability:def.cloudIds[hero.team],interruptSpells:true}))
      targets.push(unit.id);
  }
  entry.silenced=targets;
}

function storm(match,hero,point,rank) {
  const current=state(hero), def=ability(match,3), beginUs=now(match), upgraded=Boolean(rank.scepter);
  const pulses=upgraded?def.scepter.pulses:def.pulses;
  const silenceUntil=match.frame+ticks(def.silenceDurationsMs[upgraded?1:0]);
  const entry={...point,serial:++current.serial,beginUs,count:0,rank:rank.rank,upgraded,pulses,silenceUntil,nextUs:beginUs+def.periodUs};
  current.storms.push(entry);
  match.reveal(hero,point,def.effect.sight,(pulses+1)*def.periodUs/1000,{ability:def.id});
  match.emit("skillSound",{...loop(match,hero,entry),loop:true});
  silenceCloud(match,hero,entry);
}

function stormTick(match,hero,entry,atUs) {
  const def=ability(match,3);
  entry.count++;
  entry.nextUs+=def.periodUs;
  if(entry.count>entry.pulses) {
    match.emit("skillSoundStop",loop(match,hero,entry));
    entry.complete=true;
    return;
  }
  const raw=Math.round(def.levels[entry.rank-1].maxDps*def.periodUs*entry.count/(10000*entry.pulses));
  const hits=[];
  for(const unit of enemies(match,hero)) {
    if(!within(entry,unit,def.radius)) continue;
    if(entry.upgraded && isOrganicUnit(match,unit) && applySilence(match,unit,def.muteMs,def.muteBuff,{source:hero.id,ability:def.doom,interruptSpells:true,allowInvulnerable:true,allowMagicImmune:false})) {
      unit.skillState.itemMuteUntil=Math.max(unit.skillState.itemMuteUntil??0,match.frame+ticks(def.muteMs));
    }
    const amount=match.damage(hero,unit,raw,"magic",def.damageProfile);
    hits.push([unit.id,amount]);
    effect(match,hero,3,"hitEffect",unit,atUs);
  }
  match.emit("staticStormPulse",{source:hero.id,sourceAtUs:atUs,pulse:entry.count,upgraded:entry.upgraded,raw,hits});
}

const timers = [["strikes",strikeTick],["orbs",orbTick],["fields",fieldTick],["storms",stormTick]];

function update(match,hero) {
  const current=state(hero), limit=now(match);
  history(match,hero);
  for(const entry of current.markers) {
    if(entry.until>match.frame) continue;
    const flags=match.units.get(entry.target)?.skillState?.nativeIntegers;
    if(flags) delete flags[entry.id];
  }
  current.markers=current.markers.filter(entry=>entry.until>match.frame);
  for (const entry of current.storms) silenceCloud(match,hero,entry);
  for (;;) {
    let next,run;
    for(const [name,callback] of timers) {
      for(const entry of current[name]) {
        if(entry.complete || entry.nextUs>limit) continue;
        if(!next || entry.nextUs<next.nextUs || entry.nextUs===next.nextUs && entry.serial<next.serial) {
          next=entry;
          run=callback;
        }
      }
    }
    if(!next) break;
    run(match,hero,next,next.nextUs);
  }
  for(const [name] of timers) current[name]=current[name].filter(entry=>!entry.complete);
  for(const entry of current.strikes) movingSight(match,hero,entry,0,ability(match,0).cloud);
  for(const entry of current.orbs) movingSight(match,hero,entry,1,ability(match,1).orb);
  current.effects=current.effects.filter(entry=>entry.until>match.frame);
}

function visuals(match,hero) {
  const current=hero.skillState?.disruptor, result=[];
  if(!current) return result;
  function add(slot,entry,name,point,art,begin,until,target=null,death=false) {
    const sequences=art.nativeSequences;
    const stand=begin+ticks(sequences.birth?.durationMs??0);
    const sequence=death?"death":sequences.stand && match.frame>=stand?"stand":art.sequence;
    const active=target?.hp>0;
    result.push({kind:active?"attachment":art.id?"unit":"ground",
      key:["disruptor",hero.id,entry.serial,name,sequence,target?.id??0].join(":"),
      source:hero.id,target:active?target.id:0,skill:slot,model:art.model,attachment:art.attachment,
      x:point.x,y:point.y,height:art.height??0,scale:Number(art.scale??1),
      sequence,begin:sequence==="stand"?stand:begin,until,loop:sequence==="stand",allowDead:true});
  }
  for(const entry of current.effects) {
    const target=match.units.get(entry.target);
    if(entry.name==="lightning") {
      const def=ability(match,0), settings=def.lightning;
      result.push({kind:"lightning",key:"disruptor:"+hero.id+":strike:"+entry.serial,source:hero.id,target:entry.target,
        skill:0,type:settings.type,texture:settings.texture,settings,x:entry.x,y:entry.y,
        tx:target?.x??entry.x,ty:target?.y??entry.y,sourceHeight:def.cloud.height,targetHeight:60,begin:entry.begin,until:entry.until});
      continue;
    }
    const art=ability(match,entry.slot)[entry.name], death=match.frame>=entry.end;
    add(entry.slot,entry,entry.name,entry,art,death?entry.end:entry.begin,entry.until,target,death);
  }
  for(const entry of current.strikes) {
    const def=ability(match,0);
    add(0,entry,"cloud",entry,def.cloud,frame(entry.beginUs),frame(entry.beginUs+def.periodUs*def.evaluations.at(-1)));
  }
  for(const entry of current.orbs) {
    const def=ability(match,1), start=frame(entry.beginUs), target=match.units.get(entry.target);
    add(1,entry,"orb",entry,def.orb,start,null);
    add(1,entry,"destination",{x:entry.tx,y:entry.ty},def.destinationEffect,start,null);
    if(target) add(1,entry,"target",target,def.targetEffect,start,null,target);
  }
  for(const entry of current.fields) {
    const def=ability(match,2), art=entry.active?def.standEffect:def.startEffect;
    add(2,entry,entry.active?"field":"forming",entry,art,frame(entry.beginUs+(entry.active?def.delayUs:0)),null);
  }
  for(const entry of current.storms) {
    const def=ability(match,3), start=frame(entry.beginUs);
    add(3,entry,"storm",entry,def.effect,start,frame(entry.beginUs+(entry.pulses+1)*def.periodUs));
    for(const id of entry.silenced) {
      const target=match.units.get(id);
      if(target?.hp>0) add(3,entry,"silence",target,def.silenceBuff,start,entry.silenceUntil,target);
    }
  }
  return result;
}

export const disruptorKit = {
  target(slot) {return slot<2?"unit":"point";},
  canCast(match,hero,slot,target) {
    if(slot>=2) return !target;
    return Boolean(target && match.spellTarget(hero,target) && (slot===1?target.kind==="hero" && isOrganicUnit(match,target):!ancient(match,target)));
  },
  modifyRank(match,hero,slot,rank) {
    if(slot!==3 || !rank.rank) return rank;
    const scepter=ability(match,3).scepter;
    if(!hasUnitAbility(match,hero,scepter.upgradeAbility) && !hero.inventory.some(item=>item && scepter.itemIds.includes(item.id))) return rank;
    return {...scepter.levels[rank.rank-1],nativeAbility:scepter.ability,nativeRank:rank.rank,scepter:true};
  },
  onCast(match,hero,order,rank) {
    const slot=order.arg;
    if(slot<2) {
      const target=match.units.get(order.target);
      if(!target || captureSpellBlock(match,hero,target,slot)) return;
      if(slot===0) strike(match,hero,target,rank);
      else glimpse(match,hero,target);
    } else {
      const point=worldPoint(order.x,order.y);
      if(slot===2) field(match,hero,point);
      else storm(match,hero,point,rank);
    }
  },
  onTick:update,
  visuals,
  audioLoops(match,hero) {return (hero.skillState?.disruptor?.storms??[]).map(entry=>loop(match,hero,entry));},
  aiOrder(match,hero,target) {
    if(!target || !match.visibleTo(hero.team,target)) return null;
    for(const slot of [2,3,0,1]) {
      if(!hero.skills[slot] || !within(hero,target,match.rank(hero,slot).castRange) || !match.canCast(hero,slot,slot<2?target:undefined)) continue;
      if(slot===1 && (hero.skillState?.disruptor?.history[target.id]?.length??0)<ability(match,1).historyLength) continue;
      return slot<2 ? {actor:actor(hero),type:"cast",arg:slot,target:target.id} :
        {actor:actor(hero),type:"groundCast",arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
    }
    return null;
  },
};
