import {fixed} from "../navigation.mjs";
import {ticks,worldPoint} from "../simulation-units.mjs";
import {isMagicImmune,isLocustUnit,isOrganicUnit,hasUnitAbility} from "../spell-protection.mjs";
import {applyStun} from "../status.mjs";
import {applySilence} from "../silence.mjs";
import {castSpell} from "../spells.mjs";

function state(hero){
  return hero.skillState.puck??={serial:0,orb:null,flights:[],jaunt:false,coils:[],arts:[],phase:null,autoOff:0,resetAt:0};
}

function ability(match,slot){
  return match.data.abilities[slot===5?"A0SA":match.data.heroes.puck.abilities[slot]];
}

function within(a,b,radius){
  return (a.x-b.x)**2+(a.y-b.y)**2<=(radius*fixed)**2;
}

function victim(match,hero,unit,definition){
  return unit.hp>0&&unit.team!==hero.team&&unit.kind!=="structure"&&!unit.removed&&!hasUnitAbility(match,unit,definition.excludedMarker);
}

function sound(match,hero,slot,key){
  match.emit("skillSound",{source:hero.id,skill:slot,key,global:false,x:Math.round(hero.x/fixed),y:Math.round(hero.y/fixed)});
}

function proxy(match,hero,id,point,spell){
  const unit=match.spawnSummoned(hero,match.data.summonedUnits[id],[point.x/fixed,point.y/fixed],{ability:spell});
  unit.idleAggro=false;
  return unit;
}

function art(match,hero,slot,field,point,target=null,duration=null){
  const current=state(hero),definition=ability(match,slot)[field];
  current.arts.push({serial:++current.serial,slot,field,x:point.x,y:point.y,target:target?.id??0,begin:match.frame,until:match.frame+ticks(duration??definition.modelDurationMs)});
}

function launch(match,hero,order,rank){
  const current=state(hero),definition=ability(match,0);
  const target=worldPoint(order.x,order.y);
  const dx=target.x-hero.x,dy=target.y-hero.y;
  const length=Math.round(Math.hypot(dx,dy));
  const orb=proxy(match,hero,definition.proxy.id,hero,definition.id);
  orb.definition.modelScale=String(Number(definition.proxy.modelScale)*definition.scaleMilli/1000);
  orb.facing=Math.round(Math.atan2(dy,dx)*1000);
  current.orb={id:orb.id};
  current.flights.push({
    id:orb.id,rank:rank.rank,steps:0,visited:[],nextUs:match.frame*50000+definition.periodUs,
    dx:length?Math.round(dx*definition.stepFixed/length):definition.stepFixed,
    dy:length?Math.round(dy*definition.stepFixed/length):0,
  });
  current.jaunt=true;
  sound(match,hero,0,"puckOrb");
  match.emit("puckOrb",{source:hero.id,skill:0,proxy:orb.id});
}

function endOrb(match,hero,id,jaunt){
  const current=state(hero),definition=ability(match,0);
  const orb=match.units.get(id);
  current.flights=current.flights.filter(entry=>entry.id!==id);
  current.orb=null;
  if(!orb)return;
  orb.definition.modelScale=String(Number(definition.proxy.modelScale)*definition.deathScaleMilli/1000);
  if(orb.hp>0)match.killNoReward(null,orb,jaunt?"jaunt":"orb-expired");
  if(!jaunt||hero.hp<=0)return;
  const original=proxy(match,hero,definition.proxy.id,hero,definition.id);
  original.definition.modelScale=orb.definition.modelScale;
  match.killNoReward(null,original,"jaunt-origin");
  match.transport(hero,orb.x,orb.y);
  match.disjoint(hero);
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  match.emit("puckJaunt",{source:hero.id,skill:5,x:hero.x,y:hero.y,proxy:orb.id});
}

function jaunt(match,hero){
  const current=state(hero),definition=ability(match,5);
  const orb=match.units.get(current.orb?.id);
  if(orb?.hp>0){endOrb(match,hero,orb.id,true);return;}
  match.emit("interfaceError",{source:hero.id,target:hero.id,skill:5,audienceActor:hero.actor,text:definition.errorText,lifetimeMs:definition.errorDurationMs,color:[255,255,204,0],nativePositionHundredths:[50,-100]});
  match.emit("skillSound",{source:hero.id,target:hero.id,skill:5,key:"puckError",global:true,audienceActor:hero.actor});
}

function moveOrb(match,hero,entry,nowUs){
  const definition=ability(match,0);
  const orb=match.units.get(entry.id);
  if(!orb||orb.hp<=0){endOrb(match,hero,entry.id,false);return;}
  const [left,bottom,right,top]=match.data.globalEntry.rect.boundsFixed256;
  const margin=definition.marginFixed;
  while(entry.nextUs<=nowUs){
    if(entry.steps>=definition.steps){endOrb(match,hero,orb.id,false);return;}
    for(const target of match.units.values()){
      if(entry.visited.includes(target.id)||!victim(match,hero,target,definition)||!within(orb,target,definition.radius))continue;
      entry.visited.push(target.id);
      const amount=match.damage(orb,target,definition.levels[entry.rank-1].damageHundredths,"magic",definition.nativeDamageProfile);
      match.emit("puckOrbHit",{source:hero.id,target:target.id,proxy:orb.id,skill:0,amount,sourceAtUs:entry.nextUs});
    }
    orb.x=Math.max(left+margin,Math.min(right-margin,orb.x+entry.dx));
    orb.y=Math.max(bottom+margin,Math.min(top-margin,orb.y+entry.dy));
    entry.nextUs+=definition.periodUs;
    entry.steps++;
  }
}

function rift(match,hero,rank){
  const definition=ability(match,1);
  const caster=proxy(match,hero,definition.proxyId,hero,definition.silenceId);
  caster.skillState.nativeAbilityLevels={[definition.silenceId]:rank.rank};
  art(match,hero,1,"casterEffect",hero);
  art(match,hero,1,"areaEffect",hero);
  for(const unit of match.units.values()){
    if(!victim(match,hero,unit,definition)||!within(hero,unit,definition.radius))continue;
    if(within(hero,unit,rank.silenceRadius)&&!isLocustUnit(match,unit)&&isOrganicUnit(match,unit)){
      const duration=unit.kind==="hero"?rank.silenceMs:rank.unitSilenceMs;
      if(applySilence(match,unit,duration,definition.buff.id,{source:hero.id,ability:definition.silenceId,interruptSpells:true,allowMagicImmune:false}))art(match,hero,1,"buff",unit,unit,duration);
    }
    const amount=match.damage(hero,unit,rank.damageHundredths,"magic",definition.nativeDamageProfile);
    art(match,hero,1,"targetEffect",unit,unit);
    match.emit("puckRiftHit",{source:hero.id,target:unit.id,skill:1,amount,proxy:caster.id});
  }
}

function setBuff(unit,buff,enabled){
  const list=unit.skillState.buffs??=[];
  if(enabled&&!list.includes(buff))list.push(buff);
  if(!enabled)unit.skillState.buffs=list.filter(id=>id!==buff);
}

function releasePhase(match,hero,reason){
  const current=state(hero),active=current.phase;
  if(!active)return;
  current.phase=null;
  hero.invulnerable=active.previousInvulnerable;
  if(!active.previousMarker)setBuff(hero,ability(match,2).marker,false);
  if(hero.skillState.channel?.slot===2)match.endChannel(hero,reason);
  match.emit("puckPhaseEnd",{source:hero.id,skill:2,reason});
}

function phase(match,hero,rank){
  const definition=ability(match,2),current=state(hero);
  current.phase={
    begin:match.frame,x:hero.x,y:hero.y,nativeUntil:match.frame+ticks(rank.durationMs),
    until:match.frame+ticks(rank.invulnerableMs),next:match.frame+ticks(definition.periodMs),
    previousInvulnerable:Boolean(hero.invulnerable),previousMarker:hasUnitAbility(match,hero,definition.marker),
  };
  current.resetAt=match.frame+ticks(definition.lockMs);
  hero.skillState.nativeIntegers??={};
  hero.skillState.nativeIntegers[definition.cooldownKey]=1;
  hero.invulnerable=true;
  setBuff(hero,definition.marker,true);
  match.disjoint(hero);
  match.beginChannel(hero,{ability:definition.id,slot:2,durationMs:rank.durationMs});
  art(match,hero,2,"effect",hero);
  sound(match,hero,2,"puckShift");
}

function updatePhase(match,hero,current){
  const definition=ability(match,2),active=current.phase;
  if(current.autoOff&&current.autoOff<=match.frame)current.autoOff=0;
  if(current.resetAt&&current.resetAt<=match.frame){
    hero.skillState.nativeIntegers[definition.cooldownKey]=2;
    current.resetAt=0;
  }
  if(!active||active.next>match.frame)return;
  active.next+=ticks(definition.periodMs);
  if(match.frame>=active.until)releasePhase(match,hero,"completed");
  else if(!within(hero,active,definition.maxDisplacement))releasePhase(match,hero,"displaced");
}

function coilStun(match,hero,target,rank,breaking){
  const spell=breaking?rank.breakStunAbility:rank.initialStunAbility;
  const definition=ability(match,1);
  if(!breaking||rank.scepter){
    const bolt=proxy(match,hero,definition.proxyId,target,spell);
    bolt.skillState.nativeAbilityLevels={[spell]:breaking?rank.breakStunRank:1};
  }else{
    const bolt=proxy(match,target,definition.proxyId,target,spell);
    bolt.skillState.nativeAbilityLevels={[spell]:rank.breakStunRank};
  }
  if(!isOrganicUnit(match,target)||isMagicImmune(match,target)&&!(breaking&&rank.scepter))return;
  applyStun(match,target,breaking?rank.breakStunMs:rank.initialStunMs,breaking?rank.breakStunBuff:rank.initialStunBuff);
}

function dreamCoil(match,hero,order,rank){
  const current=state(hero),definition=ability(match,3),point=worldPoint(order.x,order.y);
  const anchor=proxy(match,hero,definition.proxy.id,point,definition.id);
  const until=match.frame+ticks(rank.durationMs);
  anchor.animationOverride={sequence:"channel",begin:match.frame,until,loop:true};
  const coil={serial:++current.serial,id:anchor.id,rank:{...rank},targets:[],begin:match.frame,until,nextUs:match.frame*50000+definition.periodUs};
  current.coils.push(coil);
  for(const unit of match.units.values()){
    if(unit.kind!=="hero"&&!unit.illusion&&!unit.isIllusion)continue;
    if(!victim(match,hero,unit,definition)||!within(point,unit,definition.radius))continue;
    const data=match.blueprint(unit);
    if((unit.ancient||data.unitTypes?.includes("ancient"))&&!definition.allowedAncientTypes.includes(data.id))continue;
    coil.targets.push(unit.id);
    const amount=match.damage(hero,unit,rank.initialHundredths,"magic",definition.nativeDamageProfile);
    if(unit.hp>0)coilStun(match,hero,unit,rank,false);
    match.emit("puckCoil",{source:hero.id,target:unit.id,skill:3,amount,anchor:anchor.id});
  }
}

function checkCoil(match,hero,coil,nowUs){
  const definition=ability(match,3),anchor=match.units.get(coil.id);
  if(!anchor||anchor.hp<=0)return false;
  while(coil.nextUs<=nowUs&&coil.nextUs<coil.until*50000){
    const atUs=coil.nextUs;
    coil.nextUs+=definition.periodUs;
    coil.targets=coil.targets.filter(id=>{
      const target=match.units.get(id);
      if(!target||target.hp<=0)return false;
      if(within(anchor,target,definition.breakDistance))return true;
      coilStun(match,hero,target,coil.rank,true);
      const amount=match.damage(anchor,target,coil.rank.breakHundredths,"magic",definition.nativeDamageProfile);
      match.emit("puckSnap",{source:hero.id,target:id,skill:3,anchor:anchor.id,amount,sourceAtUs:atUs});
      return false;
    });
  }
  if(match.frame<coil.until)return true;
  match.killNoReward(null,anchor,"coil-expired");
  anchor.removeAt=match.frame+1;
  return false;
}

function evade(match,hero){
  if(hero.skills[2]&&match.canCast(hero,2))return {actor:hero.actor,type:"cast",arg:2,target:0};
  return null;
}

export const puckKit={
  target(slot){return slot===0||slot===3?"point":"none";},
  abilityAvailable(match,hero,command){
    return command!==5||Boolean(hero.skillState?.puck?.jaunt);
  },
  canCast(match,hero,slot,target){
    if(target)return false;
    if(slot===2)return !hero.illusion&&!hero.isIllusion&&hero.skillState?.nativeIntegers?.[ability(match,2).cooldownKey]!==1;
    return slot!==5||this.abilityAvailable(match,hero,5);
  },
  modifyRank(match,hero,slot,rank){
    if(slot!==3)return rank;
    const upgrade=ability(match,3).scepter;
    if(!hero.inventory.some(item=>item&&upgrade.itemIds.includes(item.id)))return rank;
    return {...match.data.abilities[upgrade.ability].levels[rank.rank-1],nativeAbility:upgrade.ability,nativeRank:rank.rank,scepter:true};
  },
  onLearn(match,hero,slot){
    if(slot===0&&ability(match,5).learnedHandlerRegistered&&!hero.illusion&&!hero.isIllusion)state(hero).jaunt=true;
  },
  autocastState(match,hero,command){
    return command===2?{enabled:Boolean(hero.skillState?.puck?.autoOff)}:null;
  },
  onAutocastOrder(match,hero,command,enabled){
    if(command!==2)return false;
    state(hero).autoOff=enabled?match.frame+1:0;
    return true;
  },
  controlOrder(match,hero,order){
    if(order.type==="cast"&&order.arg===2){
      if(!match.canCast(hero,2)||order.target)return false;
      match.clearOrder(hero);
      match.beginSpellCast(hero,{kind:"hero",slot:2,ability:ability(match,2).id,target:0});
      castSpell(match,hero,order);
      return true;
    }
    if(hero.skillState?.puck?.phase&&!["learn","buy","sell"].includes(order.type))releasePhase(match,hero,"order");
  },
  onSpellEndCast(match,caster,event){
    if(caster.key==="puck"&&event.slot===2&&!event.completed)releasePhase(match,caster,event.reason);
  },
  onCast(match,hero,order,rank){
    if(order.arg===0)launch(match,hero,order,rank);
    else if(order.arg===1)rift(match,hero,rank);
    else if(order.arg===2)phase(match,hero,rank);
    else if(order.arg===3)dreamCoil(match,hero,order,rank);
    else if(order.arg===5)jaunt(match,hero);
  },
  onUnitDeath(match,killer,victim){
    for(const hero of match.players){
      const current=hero?.skillState?.puck;
      if(!current)continue;
      if(victim===hero)releasePhase(match,hero,"death");
      if(current.flights.some(entry=>entry.id===victim.id))endOrb(match,hero,victim.id,true);
      for(const coil of current.coils)coil.targets=coil.targets.filter(id=>id!==victim.id);
    }
  },
  onTick(match,hero){
    const current=hero.skillState?.puck;
    if(!current)return;
    const nowUs=match.frame*50000;
    updatePhase(match,hero,current);
    for(const flight of current.flights)moveOrb(match,hero,flight,nowUs);
    current.coils=current.coils.filter(coil=>checkCoil(match,hero,coil,nowUs));
    current.arts=current.arts.filter(entry=>{
      if(entry.until<=match.frame)return false;
      if(!entry.target)return true;
      const target=match.units.get(entry.target);
      return target?.hp>0&&(entry.field!=="buff"||hasUnitAbility(match,target,ability(match,1).buff.id));
    });
  },
  presentation(match,hero){
    return {opacityByte:hero.skillState?.puck?.phase?.nativeUntil>match.frame?0:255};
  },
  retreatAiOrder:evade,
  aiOrder(match,hero,target){
    if(!target||!match.visibleTo(hero.team,target))return null;
    for(const slot of [3,1,0]){
      if(slot===3&&target.kind!=="hero"||!hero.skills[slot]||!match.canCast(hero,slot))continue;
      if(!within(hero,target,slot===1?ability(match,1).radius:match.rank(hero,slot).castRange))continue;
      if(slot===1)return {actor:hero.actor,type:"cast",arg:slot,target:0};
      return {actor:hero.actor,type:"groundCast",arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
    }
    return null;
  },
  visuals(match,hero){
    const current=hero.skillState?.puck;
    if(!current)return [];
    const result=[];
    for(const entry of current.arts){
      const model=ability(match,entry.slot)[entry.field];
      const hold=entry.field==="buff"&&model.nativeSequences.stand;
      const standAt=entry.begin+ticks(model.nativeSequences.birth?.durationMs??0);
      const standing=Boolean(hold&&match.frame>=standAt);
      const sequence=standing?"stand":model.sequence;
      result.push({kind:entry.target?"attachment":"ground",source:hero.id,target:entry.target,key:"puck:"+hero.id+":"+entry.serial+":"+sequence,skill:entry.slot,x:entry.x,y:entry.y,model:model.model,attachment:model.attachment,begin:standing?standAt:entry.begin,until:entry.until,sequence,loop:standing,deathOnRemove:standing});
    }
    const lightning=ability(match,3).lightning;
    for(const coil of current.coils){
      const anchor=match.units.get(coil.id);
      if(!anchor||anchor.hp<=0)continue;
      for(const id of coil.targets){
        const target=match.units.get(id);
        if(!target||target.hp<=0)continue;
        result.push({kind:"lightning",key:"puck:coil:"+coil.id+":"+id,source:coil.id,target:id,skill:3,x:anchor.x,y:anchor.y,tx:target.x,ty:target.y,sourceHeight:match.blueprint(anchor).defaultFlyHeight,targetHeight:match.blueprint(target).weaponVisual?.impactZ??0,type:lightning.type,texture:lightning.texture,settings:lightning,begin:coil.begin,until:coil.until});
      }
    }
    return result;
  }
};
