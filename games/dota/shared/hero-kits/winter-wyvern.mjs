import {fixed} from "../navigation.mjs";
import {ticks} from "../simulation-units.mjs";
import {captureSpellBlock,hasUnitAbility,isMagicImmune,isOrganicUnit} from "../spell-protection.mjs";
import {applyStun} from "../status.mjs";

const key="winterWyvern";
const now=match=>match.frame*50000;
const frame=us=>Math.ceil(us/50000);
const ability=(match,slot)=>match.data.abilities[match.data.heroes[key].abilities[slot]];
const squared=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const within=(a,b,radius)=>squared(a,b)<=(radius*fixed)**2;
const kind=(match,unit)=>match.blueprint(unit).id??unit.key;
const ancient=(match,unit)=>Boolean(unit.ancient||match.blueprint(unit).unitTypes?.includes("ancient"));
const active=(match,hero)=>hero.skillState?.[key]?.siege?.until>match.frame;
const owner=match=>match.players.find(hero=>hero?.key===key);

function state(hero) {
  hero.skillState??={};
  return hero.skillState[key]??={
    serial:0,sight:false,siege:null,watches:[],locks:[],burns:[],bolts:[],splinters:[],embraces:[],curses:[],tails:[],impacts:[],
  };
}

function group(match,hero,target,def) {
  const result=[];
  for(const unit of match.units.values()) {
    if(unit===target||unit.team===hero.team||unit.hp<=0||unit.kind==="structure"||!within(unit,target,def.radius)) continue;
    if(hasUnitAbility(match,unit,def.excludedMarker)||ancient(match,unit)&&!def.allowedAncientTypes.includes(kind(match,unit))) continue;
    result.push(unit);
  }
  return result.sort((a,b)=>a.id-b.id);
}

function setMarker(unit,id,value) {
  unit.skillState??={};
  (unit.skillState.nativeIntegers??={})[id]=value;
}

function addBuff(unit,...ids) {
  unit.skillState??={};
  const buffs=unit.skillState.buffs??=[];
  for(const id of ids) if(!buffs.includes(id)) buffs.push(id);
}

function removeBuff(unit,...ids) {
  if(unit?.skillState?.buffs) unit.skillState.buffs=unit.skillState.buffs.filter(value=>!ids.includes(value));
}

function slow(match,hero,unit,def,setting,until) {
  addBuff(unit,setting.book,setting.slowAbility,def.slowBuff.id);
  const buff=def.slowBuff.id;
  const current=unit.skillState;
  current.slows=(current.slows??[]).filter(entry=>entry.source!==hero.id||entry.ability!==def.id);
  current.slows.push({source:hero.id,ability:def.id,until,buff,stackGroup:buff,moveBasisPoints:setting.moveBasisPoints});
}

function endSlow(match,hero,unit,def,setting) {
  if(!unit) return;
  removeBuff(unit,setting.book,setting.slowAbility,def.slowBuff.id);
  if(unit.skillState?.slows) unit.skillState.slows=unit.skillState.slows.filter(entry=>entry.source!==hero.id||entry.ability!==def.id);
}

function followSight(match,hero) {
  const def=ability(match,0), sight=def.sight;
  const point=hero.hp>0?hero:match.structures.find(unit=>unit.team===hero.team&&unit.role==="fountain");
  if(!point) return;
  const radius=match.isNight()?sight.night:sight.day;
  const reveal=match.reveals.find(entry=>entry.source===hero.id&&entry.ability===def.id);
  if(reveal) {
    if(reveal.x!==point.x||reveal.y!==point.y||reveal.radius!==radius) {
      Object.assign(reveal,{x:point.x,y:point.y,radius});
      match.vision.updated=-1;
    }
    reveal.until=match.frame+2;
  } else match.reveal(hero,point,radius,100,{ability:def.id,fly:sight.fly});
}

function siege(match,hero,rank) {
  const current=state(hero), def=ability(match,0);
  current.sight=true;
  current.siege={serial:++current.serial,rank:rank.rank,begin:match.frame,until:match.frame+ticks(rank.durationMs)};
  addBuff(hero,def.buff.id,def.sphere);
  followSight(match,hero);
  match.unitBodies.invalidate();
  match.vision.updated=-1;
  match.emit("arcticSiege",{source:hero.id,skill:0,form:rank.unitId,until:current.siege.until});
}

function land(match,hero) {
  const current=state(hero), def=ability(match,0);
  if(!current.siege) return;
  current.siege=null;
  removeBuff(hero,def.buff.id,def.sphere);
  if(hero.hp>0) {
    match.killTreesInSquare(hero.x,hero.y,def.treeRadius);
    const destination=hero.route?.at(-1);
    if(!match.nav.walkableFor(hero,hero.x/fixed,hero.y/fixed,match.blueprint(hero))) match.transport(hero,hero.x,hero.y);
    if(destination&&hero.route?.length) match.go(hero,destination[0]/fixed,destination[1]/fixed);
  }
  match.unitBodies.invalidate();
  match.vision.updated=-1;
}

function watch(match,source,target) {
  if(source.key!==key||source.illusion||source.isIllusion||!active(match,source)||target.kind==="structure"||target.team===source.team) return;
  const def=ability(match,0);
  state(source).watches.push({target:target.id,begin:match.frame,until:match.frame+ticks(def.watchMs)});
}

function startBurn(match,source,target) {
  if(source.key!==key||!source.skillState?.[key]) return;
  const current=state(source), def=ability(match,0);
  if(!current.watches.some(entry=>entry.target===target.id&&entry.until>match.frame)) return;
  current.watches=current.watches.filter(entry=>entry.target!==target.id);
  if(target.hp<=0||target.skillState?.nativeIntegers?.[def.lock]===1||target.nativeIntegers?.[def.lock]===1||kind(match,target)===def.excludedType) return;
  const rank=source.skills[0], level=def.levels[rank-1];
  if(!level) return;
  setMarker(target,def.lock,1);
  current.locks.push({target:target.id,until:match.frame+ticks(def.lockMs)});
  const entry={target:target.id,serial:++current.serial,rank,begin:match.frame,until:match.frame+ticks(def.slowMs),nextUs:now(match)+def.periodUs,count:0};
  current.burns.push(entry);
  slow(match,source,target,def,level,entry.until);
}

function updateBurns(match,hero) {
  const current=state(hero), def=ability(match,0);
  current.watches=current.watches.filter(entry=>entry.until>match.frame);
  current.locks=current.locks.filter(entry=>{
    if(entry.until>match.frame) return true;
    const target=match.units.get(entry.target);
    if(target) setMarker(target,def.lock,2);
    return false;
  });
  current.burns=current.burns.filter(entry=>{
    const target=match.units.get(entry.target);
    if(!target||target.hp<=0) return false;
    if(entry.nextUs>now(match)) return true;
    const atUs=entry.nextUs, hpBefore=target.hp;
    const raw=Math.floor(hpBefore*def.lifeBasisPoints/10000);
    const magic=def.magicMarkers.some(id=>hasUnitAbility(match,target,id));
    const damage=magic?match.damage(hero,target,raw,"magic",{...def.damageProfile,damageType:"DAMAGE_TYPE_MAGIC"}):match.damage(hero,target,raw,"pure",def.damageProfile);
    match.emit("arcticBurnPulse",{source:hero.id,target:target.id,skill:0,hpBefore,raw,damage,magic,sourceAtUs:atUs});
    entry.nextUs+=def.periodUs;
    entry.count++;
    if(entry.count<def.pulses&&target.hp>0) return true;
    endSlow(match,hero,target,def,def.levels[entry.rank-1]);
    return false;
  });
}

function projectile(match,hero,start,target,atUs,primary) {
  const current=state(hero), def=ability(match,1), serial=++current.serial;
  const facingMilliRadians=Math.round(Math.atan2(target.y-start.y,target.x-start.x)*1000);
  const entry={serial,target:target.id,primary,x:start.x,y:start.y,count:0,begin:frame(atUs),nextUs:atUs+(primary?def.periodUs:def.subPeriodUs),facingMilliRadians};
  if(primary) {
    entry.token=key+":"+hero.id+":primary:"+serial;
    match.retainScriptUnit(target.id,entry.token);
  }
  current.bolts.push(entry);
}

function split(match,hero,entry,unit,atUs) {
  const def=ability(match,1), targets=group(match,hero,unit,def);
  for(const target of targets) projectile(match,hero,unit,target,atUs,false);
  match.releaseScriptUnit(entry.target,entry.token);
  match.emit("splinterSplit",{source:hero.id,skill:1,target:entry.target,sourceAtUs:atUs,x:unit.x,y:unit.y,targets:targets.map(value=>value.id)});
}

function impact(match,hero,unit,atUs) {
  if(isMagicImmune(match,unit)) return;
  const def=ability(match,1), current=state(hero);
  const raw=def.levels[hero.skills[1]-1].damageHundredths;
  const damage=match.damage(hero,unit,raw,"magic",def.damageProfile);
  match.emit("splinterImpact",{source:hero.id,target:unit.id,skill:1,sourceAtUs:atUs,raw,damage});
  if(unit.hp<=0) return;
  const entry={serial:++current.serial,target:unit.id,begin:frame(atUs),until:frame(atUs+def.slowMs*1000)};
  current.splinters=current.splinters.filter(value=>value.target!==unit.id);
  current.splinters.push(entry);
  slow(match,hero,unit,def,def,entry.until);
  addBuff(unit,def.effectAbility);
}

function moveBolt(match,hero,entry,atUs) {
  const current=state(hero), def=ability(match,1), unit=match.units.get(entry.target);
  if(!unit) {
    if(entry.primary) match.releaseScriptUnit(entry.target,entry.token);
    entry.complete=true;
    return;
  }
  entry.count++;
  const dx=unit.x-entry.x,dy=unit.y-entry.y;
  const distance=Math.round(Math.hypot(dx,dy));
  const remaining=Math.max(1,def.maximumUs-entry.count*def.periodUs);
  const speedStep=entry.primary?Math.round(def.minimumSpeed*fixed*def.periodUs/1000000):Math.round(def.subSpeed*fixed*def.subPeriodUs/1000000);
  const step=entry.primary?Math.max(speedStep,Math.round(distance*def.periodUs/remaining)):speedStep;
  entry.facingMilliRadians=Math.round(Math.atan2(dy,dx)*1000);
  entry.x+=distance?Math.round(dx*step/distance):step;
  entry.y+=distance?Math.round(dy*step/distance):0;
  entry.nextUs+=entry.primary?def.periodUs:def.subPeriodUs;
  const cancelled=!entry.primary&&(unit.hp<=0||def.disjointable&&unit.skillState?.nativeIntegers?.[4422]===1);
  if(!cancelled&&squared(unit,entry)>step**2) return;
  entry.complete=true;
  const art=entry.primary?def.primary:def.secondary;
  if(art.nativeSequences.death) current.impacts.push({...entry,begin:frame(atUs),until:frame(atUs+art.nativeSequences.death.durationMs*1000)});
  if(cancelled) return;
  if(entry.primary) split(match,hero,entry,unit,atUs);
  else impact(match,hero,unit,atUs);
}

function updateBlast(match,hero) {
  const current=state(hero), def=ability(match,1);
  for(;;) {
    let next;
    for(const bolt of current.bolts) {
      if(bolt.complete||bolt.nextUs>now(match)) continue;
      if(!next||bolt.nextUs<next.nextUs||bolt.nextUs===next.nextUs&&bolt.serial<next.serial) next=bolt;
    }
    if(!next) break;
    moveBolt(match,hero,next,next.nextUs);
  }
  current.bolts=current.bolts.filter(entry=>!entry.complete);
  current.impacts=current.impacts.filter(entry=>entry.until>match.frame);
  current.splinters=current.splinters.filter(entry=>{
    const unit=match.units.get(entry.target);
    if(unit?.hp>0&&entry.until>match.frame) return true;
    endSlow(match,hero,unit,def,def);
    removeBuff(unit,def.effectAbility);
    return false;
  });
}

function startEmbrace(match,hero,unit) {
  const current=state(hero), def=ability(match,2);
  if(!isOrganicUnit(match,unit)||!applyStun(match,unit,def.stunMs,def.stunBuff.id)) return;
  const entry={serial:++current.serial,target:unit.id,begin:match.frame,count:0,nextUs:now(match)+def.initialTimerUs};
  entry.until=frame(entry.nextUs+def.periodUs*(def.evaluations-1));
  current.embraces.push(entry);
  addBuff(unit,def.armorAbility);
  (unit.skillState.armorBonuses??=[]).push({source:hero.id,ability:def.id,stackGroup:def.armorAbility,armorHundredths:def.armorHundredths,until:entry.until});
}

function endEmbrace(match,hero,unit) {
  const def=ability(match,2);
  removeBuff(unit,def.armorAbility);
  if(unit?.skillState?.armorBonuses) unit.skillState.armorBonuses=unit.skillState.armorBonuses.filter(entry=>entry.source!==hero.id||entry.ability!==def.id);
}

function updateEmbraces(match,hero) {
  const current=state(hero), def=ability(match,2);
  current.embraces=current.embraces.filter(entry=>{
    const unit=match.units.get(entry.target);
    if(!unit||unit.hp<=0) {
      endEmbrace(match,hero,unit);
      return false;
    }
    while(entry.nextUs<=now(match)) {
      const level=def.levels[hero.skills[2]-1], previous=unit.hp;
      const amount=Math.floor((def.healPerSecondHundredths*10000+unit.maxHp*level.healBasisPoints)*def.healFractionBasisPoints/100000000);
      unit.hp=Math.min(unit.maxHp,unit.hp+amount);
      entry.count++;
      match.emit("coldEmbraceHeal",{source:hero.id,target:unit.id,skill:2,sourceAtUs:entry.nextUs,evaluation:entry.count,amount:unit.hp-previous});
      entry.nextUs+=def.periodUs;
      if(entry.count>=def.evaluations||entry.count===1&&unit.hidden) {
        endEmbrace(match,hero,unit);
        return false;
      }
    }
    return true;
  });
}

function startCurse(match,hero,target,rank) {
  const def=ability(match,3), current=state(hero);
  if(isOrganicUnit(match,target)) applyStun(match,target,rank.durationMs,def.stunBuff.id);
  current.curseCaster=hero.id;
  current.curses.push({serial:++current.serial,target:target.id,rank:rank.rank,x:target.x,y:target.y,begin:match.frame,
    until:match.frame+ticks(rank.durationMs),count:0,nextUs:now(match)+def.periodUs,members:[]});
}

function endCurse(match,hero,entry) {
  const current=state(hero), def=ability(match,3);
  for(const id of entry.members) {
    const unit=match.units.get(id);
    if(!unit) continue;
    if(unit.skillState?.taunts) unit.skillState.taunts=unit.skillState.taunts.filter(value=>value.owner!==hero.id||value.serial!==entry.serial||value.ability!==def.id);
    setMarker(unit,def.marker,1);
    current.tails.push({target:id,until:match.frame+ticks(def.tailMs)});
  }
}

function curseTick(match,hero,entry) {
  const current=state(hero), def=ability(match,3), target=match.units.get(entry.target);
  const level=def.levels[entry.rank-1];
  entry.count++;
  entry.nextUs+=def.periodUs;
  if(target) {
    for(const unit of group(match,hero,target,def)) {
      if(entry.members.includes(unit.id)) continue;
      entry.members.push(unit.id);
      setMarker(unit,def.marker,1);
      current.tails=current.tails.filter(value=>value.target!==unit.id);
    }
  }
  if(entry.count>=level.evaluations||!target||target.hp<=0) {
    endCurse(match,hero,entry);
    return false;
  }
  for(const id of entry.members) {
    const unit=match.units.get(id);
    if(!unit||unit.hp<=0) continue;
    const taunts=unit.skillState.taunts??=[];
    const index=taunts.findIndex(value=>value.owner===hero.id&&value.serial===entry.serial&&value.ability===def.id);
    if(hasUnitAbility(match,unit,def.orderBuff)) {
      if(index>=0) taunts.splice(index,1);
    } else if(index<0) taunts.push({owner:hero.id,source:target.id,serial:entry.serial,ability:def.id,until:entry.until});
    match.wakeUp(unit);
    match.forceAttack(unit,target);
  }
  return true;
}

function updateCurses(match,hero) {
  const current=state(hero), def=ability(match,3);
  current.curses=current.curses.filter(entry=>entry.nextUs>now(match)||curseTick(match,hero,entry));
  current.tails=current.tails.filter(entry=>{
    if(entry.until>match.frame) return true;
    const unit=match.units.get(entry.target);
    if(unit) setMarker(unit,def.marker,2);
    return false;
  });
}

function onDeath(match,killer,unit) {
  const hero=owner(match), current=hero?.skillState?.[key];
  if(!current) return;
  if(unit===hero) land(match,hero);
  const burn=ability(match,0), blast=ability(match,1);
  current.watches=current.watches.filter(entry=>entry.target!==unit.id);
  for(const entry of current.burns) if(entry.target===unit.id) endSlow(match,hero,unit,burn,burn.levels[entry.rank-1]);
  current.burns=current.burns.filter(entry=>entry.target!==unit.id);
  if(current.splinters.some(entry=>entry.target===unit.id)) {
    endSlow(match,hero,unit,blast,blast);
    removeBuff(unit,blast.effectAbility);
    current.splinters=current.splinters.filter(entry=>entry.target!==unit.id);
  }
  if(current.embraces.some(entry=>entry.target===unit.id)) {
    endEmbrace(match,hero,unit);
    current.embraces=current.embraces.filter(entry=>entry.target!==unit.id);
  }
}

function visuals(match,hero) {
  const current=hero.skillState?.[key], result=[];
  if(!current) return result;
  function add(entry,slot,name,options={}) {
    const art=ability(match,slot)[name];
    const target=options.target??entry.target;
    const stand=entry.begin+ticks(art.nativeSequences.birth?.durationMs??0);
    const sequence=options.sequence??(art.nativeSequences.stand&&match.frame>=stand?"stand":art.sequence);
    const point=match.units.get(target)??entry;
    const attachment=options.attachment??art.attachment;
    result.push({
      kind:target?"attachment":art.id?"projectile":"ground",model:art.model,source:hero.id,target,skill:slot,attachment,
      key:[key,hero.id,entry.serial,name,attachment,options.sequence??"active"].join(":"),
      x:point.x,y:point.y,scale:Number(art.scale??1),height:art.height??0,facingMilliRadians:entry.facingMilliRadians??0,
      sequence,loop:sequence==="stand",begin:sequence==="stand"?stand:entry.begin,until:entry.until??null,allowDead:true,
      deathOnRemove:Boolean(!art.id&&art.nativeSequences.death),
    });
  }
  if(current.siege) add(current.siege,0,"effect",{target:hero.id});
  for(const entry of current.burns) {
    add(entry,0,"burnEffect");
    add(entry,0,"slowBuff");
  }
  for(const entry of current.bolts) add(entry,1,entry.primary?"primary":"secondary",{target:0});
  for(const entry of current.impacts) add(entry,1,entry.primary?"primary":"secondary",{target:0,sequence:"death"});
  for(const entry of current.splinters) {
    add(entry,1,"slowBuff");
    add(entry,1,"effect");
  }
  const embrace=ability(match,2);
  const sequences=Object.keys(embrace.effect.nativeSequences).filter(name=>name.startsWith("birth"));
  for(const entry of current.embraces) {
    for(const [index,attachment] of embrace.attachments.entries()) add(entry,2,"effect",{attachment,sequence:sequences[(entry.serial+index)%sequences.length]});
  }
  for(const entry of current.curses) {
    add(entry,3,"overhead");
    add(entry,3,"ground",{target:0});
  }
  return result;
}

function healOrder(match,hero) {
  if(!hero.skills[2]) return null;
  const allies=match.players.filter(unit=>unit&&unit.team===hero.team&&unit.hp*2<unit.maxHp&&match.canCast(hero,2,unit)&&within(hero,unit,match.rank(hero,2).castRange));
  allies.sort((a,b)=>a.hp*b.maxHp-b.hp*a.maxHp||a.id-b.id);
  return allies.length?{actor:hero.actor,type:"cast",arg:2,target:allies[0].id}:null;
}

export const winterWyvernKit={
  target(slot) {return slot===0?"none":"unit";},
  canCast(match,hero,slot,target) {
    if(slot===0) return !target&&!active(match,hero);
    if(!target||target.hp<=0||target.invulnerable||target.kind==="structure"||!match.visibleTo(hero.team,target)) return false;
    if(slot===2) return (target.team===hero.team||target.team<0)&&!isMagicImmune(match,target);
    if(target.team===hero.team||ancient(match,target)) return false;
    if(slot===1) return isOrganicUnit(match,target)&&!isMagicImmune(match,target);
    return slot===3&&(ability(match,3).magicImmuneTargetsAllowed||!isMagicImmune(match,target));
  },
  unitDefinition(match,hero,base) {
    if(!active(match,hero)) return base;
    const form=ability(match,0).forms[hero.skillState[key].siege.rank-1];
    return {...base,...form};
  },
  abilityPresentation(match,hero,slot) {
    if(!hero.skills[slot]) return null;
    const definition=ability(match,slot);
    return {name:definition.name,description:definition.levelDescriptions[hero.skills[slot]-1]};
  },
  onLearn(match,hero,slot) {
    if(slot===0&&hero.skills[0]===1) {
      state(hero).sight=true;
      followSight(match,hero);
    }
  },
  onCast(match,hero,order,rank) {
    const target=match.units.get(order.target);
    if(order.arg===0) siege(match,hero,rank);
    else if(order.arg===2) startEmbrace(match,hero,target);
    else if(!captureSpellBlock(match,hero,target,order.arg)) {
      if(order.arg===1) projectile(match,hero,hero,target,now(match),true);
      if(order.arg===3) startCurse(match,hero,target,rank);
    }
  },
  onTick(match,hero) {
    const current=hero.skillState?.[key];
    if(!current) return;
    if(current.sight) followSight(match,hero);
    if(current.siege&&current.siege.until<=match.frame) land(match,hero);
    if(current.burns.length||current.watches.length||current.locks.length) updateBurns(match,hero);
    if(current.bolts.length||current.splinters.length||current.impacts.length) updateBlast(match,hero);
    if(current.embraces.length) updateEmbraces(match,hero);
    if(current.curses.length||current.tails.length) updateCurses(match,hero);
  },
  onAttackStart:watch,
  onDamage:startBurn,
  onUnitDeath:onDeath,
  deathTerms(match,killer,victim) {
    const hero=owner(match), current=hero?.skillState?.[key];
    if(!current?.curseCaster||!killer||killer.team!==victim.team) return null;
    const id=ability(match,3).marker;
    if(killer.skillState?.nativeIntegers?.[id]!==1&&killer.nativeIntegers?.[id]!==1) return null;
    return {creditSourceId:current.curseCaster};
  },
  visuals,
  aiOrder(match,hero,target) {
    const heal=healOrder(match,hero);
    if(heal) return heal;
    if(!target||!match.visibleTo(hero.team,target)) return null;
    for(const slot of [3,1]) {
      if(!hero.skills[slot]||!match.canCast(hero,slot,target)||!within(hero,target,match.rank(hero,slot).castRange)) continue;
      const nearby=group(match,hero,target,ability(match,slot)).some(unit=>match.visibleTo(hero.team,unit));
      if(nearby||slot===3) return {actor:hero.actor,type:"cast",arg:slot,target:target.id};
    }
    if(hero.skills[0]&&match.canCast(hero,0)&&within(hero,target,ability(match,0).forms[hero.skills[0]-1].range)) return {actor:hero.actor,type:"cast",arg:0,target:0};
    return null;
  },
  retreatAiOrder:healOrder,
};
