import {fixed} from "../navigation.mjs";
import {ticks,worldPoint} from "../simulation-units.mjs";
import {changeNativeAttributes} from "../native-attributes.mjs";
import {applyPause,removePause,applyStun,isPaused,isHexed} from "../status.mjs";
import {applyDisarm} from "../disarm.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune,isOrganicUnit} from "../spell-protection.mjs";
import {broadcastHeroKits} from "./registry.mjs";

function state(hero){
  return hero.skillState.invoker??={
    serial:0,orbs:[],slots:[],orbAt:0,nextRegen:0,emps:[],waves:[],lifts:[],alacrity:[],
    ghost:null,slows:[],pushes:[],meteors:[],burns:[],spirits:[],armor:[],walls:[],suns:[],snaps:[],arts:[]
  };
}

function ability(match,slot){
  const main=match.data.heroes.invoker.abilities;
  return match.data.abilities[slot<4?main[slot]:match.data.abilities[main[3]].ordered[slot-5]];
}

function scepter(match,hero){
  return hero.inventory.some(item=>item&&ability(match,3).scepter.itemIds.includes(item.id));
}

function eligible(match,hero,unit){
  if(!unit||unit.hp<=0||unit.removed||unit.team===hero.team||unit.kind==="structure")return false;
  const definition=ability(match,3);
  if(hasUnitAbility(match,unit,definition.excludedMarker))return false;
  const native=match.blueprint(unit);
  return !unit.ancient&&!native.unitTypes?.includes("ancient")||definition.allowedAncientTypes.includes(native.id);
}

function within(a,b,radius){
  return (a.x-b.x)**2+(a.y-b.y)**2<=(radius*fixed)**2;
}

function victims(match,hero,point,radius){
  const units=[];
  for(const unit of match.units.values())if(within(point,unit,radius)&&eligible(match,hero,unit))units.push(unit);
  return units;
}

function heading(a,b){
  const angle=Math.atan2(b.y-a.y,b.x-a.x);
  return {dx:Math.round(Math.cos(angle)*1000000),dy:Math.round(Math.sin(angle)*1000000),facing:Math.round(angle*1000)};
}

function along(point,angle,length){
  return {x:point.x+Math.round(angle.dx*length/1000000),y:point.y+Math.round(angle.dy*length/1000000)};
}

function clamp(match,point){
  const bounds=match.data.globalEntry.rect.boundsFixed256,margin=ability(match,3).marginFixed;
  return {x:Math.max(bounds[0]+margin,Math.min(bounds[2]-margin,point.x)),y:Math.max(bounds[1]+margin,Math.min(bounds[3]-margin,point.y))};
}

function proxy(match,owner,id,point,spell,durationMs=0,timedLifeBuff="",controllable=false){
  const unit=match.spawnSummoned(owner,match.data.summonedUnits[id],[point.x/fixed,point.y/fixed],{ability:spell,durationMs,timedLifeBuff,controllable});
  unit.idleAggro=controllable;
  unit.skillState??={};
  return unit;
}

function spellProxy(match,owner,id,target,spell,rank,order){
  const unit=proxy(match,owner,id,target,spell);
  unit.skillState.nativeAbilityLevels={[spell]:rank};
  unit.skillState.nativeOrder=order;
  return unit;
}

function marker(target,id,enabled){
  target.skillState??={};
  const list=target.skillState.buffs??=[];
  if(enabled&&!list.includes(id))list.push(id);
  if(!enabled)target.skillState.buffs=list.filter(value=>value!==id);
}

function art(match,hero,slot,field,point,options={}){
  const current=state(hero),model=ability(match,slot)[field];
  const sequence=options.destroyed&&model.nativeSequences.death?"death":model.sequence;
  const timeScaleMilli=options.timeScaleMilli??1000;
  const duration=options.durationMs??Math.ceil(model.nativeSequences[sequence].durationMs*1000/timeScaleMilli);
  current.arts.push({
    serial:++current.serial,slot,field,x:point.x,y:point.y,target:options.attached?point.id:0,
    begin:match.frame,until:match.frame+ticks(duration),sequence,timeScaleMilli,
    scale:options.scale??1,height:options.height??0,persistent:Boolean(options.durationMs)
  });
}

function removeBonus(target,field,key){
  const rows=target.skillState?.[field];
  if(rows)target.skillState[field]=rows.filter(entry=>entry.invokerKey!==key);
}

function bonus(target,field,source,id,key,until,values){
  removeBonus(target,field,key);
  target.skillState??={};
  const rows=target.skillState[field]??=[];
  rows.push({source:source.id,ability:id,invokerKey:key,until,...values});
}

function orbCounts(orbs){
  const counts=[0,0,0];
  for(const index of orbs)counts[index]++;
  return counts;
}

function nativeCode(id){
  return id?[...id].reduce((value,letter)=>value*256+letter.charCodeAt(0),0):0;
}

function recompute(match,hero){
  const current=state(hero),counts=orbCounts(current.orbs);
  const [q,w,e]=counts.map((count,index)=>count*hero.skills[index]);
  const quas=ability(match,0),wex=ability(match,1),exort=ability(match,2);
  current.nextRegen=q?match.frame+ticks(quas.periodMs):0;
  const levels=hero.skillState.nativeAbilityLevels??={};
  const keys=hero.skillState.nativeIntegers??={};
  [keys[3000],keys[3001],keys[3002]]=[hero.skills[1],hero.skills[0],hero.skills[2]];
  [keys[3013],keys[3014],keys[3015]]=[counts[1],counts[0],counts[2]];
  for(let i=0;i<3;i++)keys[3012-i]=current.orbs.length>i?nativeCode(ability(match,current.orbs[current.orbs.length-1-i]).id):0;
  levels[wex.book]=w;
  levels[wex.attackAbility]=w;
  levels[exort.attackAbility]=e;
  levels[ability(match,8).id]=hero.skills[1];
  if(w)bonus(hero,"speedBonuses",hero,wex.book,"invoker-wex",Number.MAX_SAFE_INTEGER,{moveBasisPoints:wex.moveBasisPoints[w-1],attackBasisPoints:wex.attackBasisPoints[w-1]});
  else removeBonus(hero,"speedBonuses","invoker-wex");
  if(e)bonus(hero,"attackBonuses",hero,exort.attackAbility,"invoker-exort",Number.MAX_SAFE_INTEGER,{damageHundredths:exort.damageHundredths[e-1]});
  else removeBonus(hero,"attackBonuses","invoker-exort");
}

function learn(match,hero,slot){
  if(slot>2||hero.illusion||hero.isIllusion)return;
  const spell=ability(match,slot);
  changeNativeAttributes(hero,{[spell.stat]:spell.statBonus});
  recompute(match,hero);
  match.updateVitals(hero);
}

function orb(match,hero,slot){
  const current=state(hero);
  current.orbs.push(slot);
  if(current.orbs.length>3)current.orbs.shift();
  current.orbAt=match.frame;
  recompute(match,hero);
}

function invoke(match,hero){
  const current=state(hero),definition=ability(match,3),[q,w,e]=orbCounts(current.orbs);
  const id=definition.recipes["Q".repeat(q)+"W".repeat(w)+"E".repeat(e)];
  if(!id||id===current.slots[0])return;
  current.slots=[id,...current.slots.filter(other=>other!==id)].slice(0,2);
  const keys=hero.skillState.nativeIntegers??={};
  keys[3016]=nativeCode(current.slots[1]);
  keys[3017]=nativeCode(current.slots[0]);
  match.emit("invokerInvoke",{source:hero.id,skill:3,ability:id,previous:current.slots[1]??null});
}

function regen(match,hero,current){
  if(!current.nextRegen||current.nextRegen>match.frame)return;
  const definition=ability(match,0);
  current.nextRegen+=ticks(definition.periodMs);
  if(hero.hp<=0)return;
  const before=hero.hp;
  hero.hp=Math.min(hero.maxHp,hero.hp+orbCounts(current.orbs)[0]*hero.skills[0]*definition.healHundredths);
  match.emit("invokerQuas",{source:hero.id,target:hero.id,skill:0,amount:hero.hp-before});
}

function emp(match,hero,point){
  const current=state(hero),definition=ability(match,5);
  const unit=proxy(match,hero,definition.proxy,point,definition.id);
  unit.facing=heading(hero,point).facing;
  current.emps.push({id:unit.id,w:hero.skills[1],count:0,next:match.frame+ticks(definition.periodMs)});
}

function updateEmp(match,hero,entry){
  const definition=ability(match,5),unit=match.units.get(entry.id);
  if(!unit||unit.hp<=0)return false;
  if(entry.next>match.frame)return true;
  entry.next+=ticks(definition.periodMs);
  entry.count++;
  const scale=definition.minimumScaleMilli+Math.round((definition.maximumScaleMilli-definition.minimumScaleMilli)*entry.count/definition.limit);
  unit.definition.modelScale=String(Number(match.data.summonedUnits[unit.key].modelScale)*scale/1000);
  if(entry.count<=definition.limit)return true;
  for(const target of victims(match,hero,unit,definition.radius)){
    if(isMagicImmune(match,target)||definition.cycloneBuffs.some(id=>hasUnitAbility(match,target,id)))continue;
    const mana=Math.min(definition.manaHundredths[entry.w-1],Math.max(0,target.mana));
    if(!mana)continue;
    const raw=Math.round(mana*definition.damageBasisPoints/10000),before=target.hp,previous=hero.mana;
    if(target.hp>raw+definition.guardHundredths)target.hp-=raw;
    else{
      target.hp=100;
      match.damage(hero,target,raw,"magic",ability(match,3).magicProfile);
    }
    target.mana=Math.max(0,target.mana-mana);
    if(target.kind==="hero"||target.illusion||target.isIllusion)hero.mana=Math.min(hero.maxMana,hero.mana+Math.round(mana*definition.refundBasisPoints/10000));
    match.emit("invokerEmpHit",{source:hero.id,target:target.id,skill:5,mana,amount:before-target.hp,restored:hero.mana-previous});
  }
  const burst=proxy(match,hero,definition.burstProxy,unit,definition.id);
  burst.skillState.nativeTimeScaleMilli=definition.burstTimeScaleMilli;
  art(match,hero,5,"burst",burst,{scale:Number(burst.definition.modelScale),height:burst.definition.defaultFlyHeight,timeScaleMilli:definition.burstTimeScaleMilli});
  match.units.delete(unit.id);
  match.unitBodies.invalidate();
  match.killNoReward(null,burst,"emp");
  return false;
}

function launch(match,hero,slot,point){
  const current=state(hero),definition=ability(match,slot),angle=heading(hero,point);
  const [q,w,e]=hero.skills;
  const distance=slot===6?definition.distances[w-1]:definition.distance;
  const unit=proxy(match,hero,definition.proxy,hero,definition.id);
  unit.facing=angle.facing;
  current.waves.push({id:unit.id,slot,q,w,e,...angle,goal:along(hero,angle,distance*fixed),steps:0,hit:[],nextUs:match.frame*50000+definition.periodUs});
}

function lift(match,hero,wave,target){
  const definition=ability(match,6),current=state(hero);
  const duration=(target.kind==="hero"?definition.liftMs:definition.unitLiftMs)[wave.q-1];
  const token="invoker:cyclone:"+hero.id+":"+(++current.serial);
  const active=!target.invulnerable&&!isMagicImmune(match,target)&&isOrganicUnit(match,target)&&!isLocustUnit(match,target);
  const caster=spellProxy(match,hero,definition.spellProxy,target,definition.cycloneAbility,wave.q,"cyclone");
  const damage=proxy(match,hero,definition.spellProxy,target,definition.id);
  const entry={
    token,target:target.id,proxy:damage.id,active,complete:false,amount:definition.damageHundredths[wave.w-1],
    original:target.skillState?.nativeFlyHeightFixed??match.blueprint(target).defaultFlyHeightFixed??0,
    beginUs:wave.nextUs,untilUs:wave.nextUs+duration*1000,begin:match.frame,until:Math.ceil((wave.nextUs+duration*1000)/50000)
  };
  current.lifts.push(entry);
  if(!active)return;
  match.clearOrder(target,"stun");
  applyPause(match,target,{source:caster.id,token,ability:definition.cycloneAbility});
  marker(target,definition.buff,true);
  marker(target,definition.alternateBuff,true);
  target.invulnerable=true;
  match.disjoint(target);
  match.emit("skillSound",{source:hero.id,target:target.id,skill:6,key:definition.soundKey,token,loop:true,global:false,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
}

function liftHeight(definition,age){
  const animation=definition.cyclone.nativeSequences;
  const phase=age<animation.birth.durationMs?"birth":"stand";
  const time=phase==="birth"?age:(age-animation.birth.durationMs)%animation.stand.durationMs;
  const frames=definition.heightTrack.filter(key=>key.phase===phase);
  let previous=frames[0];
  if(!previous)return 0;
  for(const key of frames){
    if(key.timeMs>time){
      const length=key.timeMs-previous.timeMs;
      if(!length)return previous.z;
      const t=(time-previous.timeMs)/length,r=1-t;
      return Math.round(r**3*previous.z+3*r*r*t*previous.outZ+3*r*t*t*key.inZ+t**3*key.z);
    }
    previous=key;
  }
  return previous.z;
}

function updateLift(match,hero,entry){
  if(entry.complete)return false;
  const definition=ability(match,6),target=match.units.get(entry.target);
  if(!target)return false;
  if(target.hp>0&&entry.untilUs>match.frame*50000){
    if(entry.active)target.skillState.nativeFlyHeightFixed=entry.original+liftHeight(definition,(match.frame*50000-entry.beginUs)/1000);
    return true;
  }
  entry.complete=true;
  if(entry.active){
    removePause(match,target,entry.token);
    marker(target,definition.buff,false);
    marker(target,definition.alternateBuff,false);
    target.invulnerable=false;
    target.skillState.nativeFlyHeightFixed=entry.original;
    match.emit("skillSoundStop",{source:hero.id,skill:6,key:definition.soundKey,token:entry.token});
  }
  if(target.hp>0){
    const source=match.units.get(entry.proxy)??hero;
    const amount=match.damage(source,target,entry.amount,"magic",ability(match,3).magicProfile);
    match.emit("invokerLand",{source:hero.id,target:target.id,skill:6,sourceAtUs:entry.untilUs,amount});
  }
  return false;
}

function blast(match,hero,wave,target,unit){
  const definition=ability(match,9),angle=heading(unit,target);
  const amount=match.damage(unit,target,wave.e*definition.damagePerRank,"magic",ability(match,3).magicProfile);
  match.emit("invokerBlastHit",{source:hero.id,target:target.id,skill:9,sourceAtUs:wave.nextUs,amount});
  if(target.hp<=0)return;
  state(hero).pushes.push({
    target:target.id,...angle,w:wave.w,steps:definition.pushSteps[wave.q-1],count:0,
    force:definition.pushFixed*10000,nextUs:wave.nextUs+definition.pushPeriodUs
  });
}

function waveHits(match,hero,wave,unit,radius){
  for(const target of victims(match,hero,unit,radius)){
    if(wave.hit.includes(target.id)||wave.slot===9&&isMagicImmune(match,target))continue;
    wave.hit.push(target.id);
    if(wave.slot===6)lift(match,hero,wave,target);
    else blast(match,hero,wave,target,unit);
  }
}

function updateWave(match,hero,wave){
  const definition=ability(match,wave.slot),unit=match.units.get(wave.id);
  if(!unit||unit.hp<=0)return false;
  while(wave.nextUs<=match.frame*50000){
    wave.steps++;
    const point=along(unit,wave,definition.stepFixed);
    const reached=wave.slot===6?within(point,wave.goal,definition.snap):(unit.x-wave.goal.x)**2+(unit.y-wave.goal.y)**2<(definition.snap*fixed)**2;
    Object.assign(unit,clamp(match,reached?wave.goal:point));
    waveHits(match,hero,wave,unit,definition.radius);
    if(reached||wave.steps>definition.limit){
      if(wave.slot===9)waveHits(match,hero,wave,unit,definition.endRadius);
      match.killNoReward(null,unit,"invoker-wave");
      return false;
    }
    wave.nextUs+=definition.periodUs;
  }
  return true;
}

function updatePush(match,hero,entry){
  const target=match.units.get(entry.target),definition=ability(match,9);
  if(!target||target.hp<=0)return false;
  while(entry.nextUs<=match.frame*50000){
    entry.count++;
    if(entry.count>entry.steps){
      const caster=spellProxy(match,target,definition.spellProxy,target,definition.disarm,entry.w,"drunkenhaze");
      const duration=(target.kind==="hero"?definition.disarmMs:definition.unitDisarmMs)[entry.w-1];
      if(isOrganicUnit(match,target)&&applyDisarm(match,target,duration,definition.buff.id,{source:caster.id,ability:definition.disarm,attackPreventionFlags:definition.disarmFlags})){
        art(match,hero,9,"buff",target,{attached:true,durationMs:duration});
      }
      return false;
    }
    const point=clamp(match,along(target,entry,Math.round(entry.force/10000)));
    if(entry.count>Math.floor(entry.steps/3))entry.force=Math.round(entry.force*definition.pushScaleBasisPoints/10000);
    match.killTreesInSquare(point.x,point.y,definition.treeRadius);
    match.forcePosition(target,point.x,point.y);
    entry.nextUs+=definition.pushPeriodUs;
  }
  return true;
}

function alacrity(match,hero,target){
  const current=state(hero),definition=ability(match,7);
  const key="invoker-alacrity:"+hero.id,until=match.frame+ticks(definition.durationMs);
  marker(target,definition.attackAbility,true);
  marker(target,definition.damageAbility,true);
  const levels=target.skillState.nativeAbilityLevels??={};
  levels[definition.attackAbility]=hero.skills[1];
  levels[definition.damageAbility]=hero.skills[2];
  bonus(target,"speedBonuses",hero,definition.attackAbility,key,until,{attackBasisPoints:definition.attackBasisPoints[hero.skills[1]-1]});
  bonus(target,"attackBonuses",hero,definition.damageAbility,key,until,{damageHundredths:definition.damageHundredths[hero.skills[2]-1]});
  current.alacrity=current.alacrity.filter(entry=>entry.target!==target.id);
  current.alacrity.push({serial:++current.serial,target:target.id,key,begin:match.frame,until});
}

function updateAlacrity(match,entry){
  const definition=ability(match,7),target=match.units.get(entry.target);
  if(!target)return false;
  if(target.hp>0&&entry.until>match.frame&&hasUnitAbility(match,target,definition.attackAbility)&&hasUnitAbility(match,target,definition.damageAbility))return true;
  removeBonus(target,"speedBonuses",entry.key);
  removeBonus(target,"attackBonuses",entry.key);
  marker(target,definition.attackAbility,false);
  marker(target,definition.damageAbility,false);
  delete target.skillState.nativeAbilityLevels[definition.attackAbility];
  delete target.skillState.nativeAbilityLevels[definition.damageAbility];
  return false;
}

function slow(match,hero,target,slot,id,amount,durationMs){
  const current=state(hero),definition=ability(match,slot),buff=definition.buff.id;
  const key="invoker-slow:"+hero.id+":"+slot,until=match.frame+ticks(durationMs);
  const entry=current.slows.find(row=>row.target===target.id&&row.slot===slot);
  if(entry){
    entry.until=until;
    if(slot===12){id=entry.id;amount=entry.amount;}
  }else current.slows.push({serial:++current.serial,target:target.id,slot,id,key,amount,begin:match.frame,until});
  marker(target,id,true);
  marker(target,buff,true);
  bonus(target,"slows",hero,id,key,until,{buff,moveBasisPoints:amount});
}

function updateSlow(match,entry){
  const definition=ability(match,entry.slot),target=match.units.get(entry.target);
  if(!target)return false;
  if(target.hp>0&&entry.until>match.frame&&hasUnitAbility(match,target,entry.id)&&hasUnitAbility(match,target,definition.buff.id))return true;
  removeBonus(target,"slows",entry.key);
  marker(target,entry.id,false);
  if(!target.skillState.slows?.some(row=>row.buff===definition.buff.id))marker(target,definition.buff.id,false);
  return false;
}

function endGhost(match,hero){
  const current=hero.skillState?.invoker,entry=current?.ghost;
  if(!entry)return;
  current.ghost=null;
  const definition=ability(match,8),unit=match.units.get(entry.id);
  marker(hero,definition.selfBuff,false);
  hero.skillState.invisibility=hero.skillState.invisibility.filter(row=>row.ability!==definition.id||row.source!==hero.id);
  removeBonus(hero,"speedBonuses",entry.key);
  removeBonus(hero,"slows",entry.key);
  if(unit?.hp>0)match.killNoReward(null,unit,"ghost-end");
}

function ghost(match,hero,rank){
  endGhost(match,hero);
  const definition=ability(match,8),unit=proxy(match,hero,definition.proxy,hero,definition.aura);
  const until=match.frame+ticks(rank.durationMs),key="invoker-ghost:"+hero.id;
  const speed=definition.moveBasisPoints[rank.nativeRank-1];
  state(hero).ghost={id:unit.id,key,begin:match.frame,until};
  marker(hero,definition.selfBuff,true);
  const invisibility=hero.skillState.invisibility??=[];
  invisibility.push({source:hero.id,ability:definition.id,enabled:false,until});
  if(speed>0)bonus(hero,"speedBonuses",hero,definition.id,key,until,{moveBasisPoints:speed,buff:definition.selfBuff});
  if(speed<0)bonus(hero,"slows",hero,definition.id,key,until,{moveBasisPoints:-speed,buff:definition.selfBuff});
  match.emit("skillSound",{source:hero.id,skill:8,key:definition.soundKey,global:false,x:Math.round(hero.x/fixed),y:Math.round(hero.y/fixed)});
}

function updateGhost(match,hero,entry){
  const definition=ability(match,8),unit=match.units.get(entry.id);
  if(!unit||unit.hp<=0||hero.hp<=0||entry.until<=match.frame||!hasUnitAbility(match,hero,definition.selfBuff)){endGhost(match,hero);return;}
  const invisibility=hero.skillState.invisibility.find(row=>row.ability===definition.id&&row.source===hero.id);
  if(invisibility&&match.frame>=entry.begin+ticks(definition.fadeMs))invisibility.enabled=true;
  unit.x=hero.x;
  unit.y=hero.y;
  unit.skillState.nativeAbilityLevels={[definition.aura]:hero.skills[0]};
  for(const target of victims(match,hero,hero,definition.radius)){
    if(!isLocustUnit(match,target))slow(match,hero,target,8,definition.aura,definition.slowBasisPoints[hero.skills[0]-1],definition.periodMs*2);
  }
}

function meteor(match,hero,point){
  const current=state(hero),definition=ability(match,10),angle=heading(hero,point);
  const fall=proxy(match,hero,definition.fallProxy,point,definition.id,definition.fallMs,definition.timedLifeBuff);
  fall.facing=angle.facing;
  fall.skillState.nativeTimeScaleMilli=definition.fallTimeScaleMilli;
  fall.animationOverride={sequence:"birth",begin:match.frame,until:fall.expires,loop:false};
  current.meteors.push({...point,...angle,id:0,count:-definition.fallTicks,next:match.frame+ticks(definition.periodMs)});
}

function updateMeteor(match,hero,entry){
  if(match.frame<entry.next)return true;
  const current=state(hero),definition=ability(match,10);
  entry.next+=ticks(definition.periodMs);
  entry.count++;
  if(entry.count<1)return true;
  if(entry.count===1){
    const roll=proxy(match,hero,definition.rollProxy,entry,definition.id);
    roll.facing=entry.facing;
    entry.id=roll.id;
  }
  const unit=match.units.get(entry.id);
  if(!unit||unit.hp<=0)return false;
  Object.assign(unit,clamp(match,along(unit,entry,definition.stepFixed)));
  if(entry.count===1||entry.count%definition.interval===0){
    const raw=definition.damageHundredths[hero.skills[2]-1];
    for(const target of victims(match,hero,unit,definition.radius)){
      const serial=++current.serial,token="invoker:burn:"+hero.id+":"+serial;
      match.retainScriptUnit(target.id,token);
      current.burns.push({
        serial,token,target:target.id,amount:Math.round(raw/definition.burnDivisor),count:0,begin:match.frame,
        next:match.frame+ticks(definition.burnPeriodMs),until:match.frame+ticks(definition.burnCount*definition.burnPeriodMs)
      });
      const amount=match.damage(hero,target,raw,"magic",ability(match,3).magicProfile);
      match.emit("invokerMeteorHit",{source:hero.id,target:target.id,skill:10,amount});
    }
    art(match,hero,10,"explosion",unit,{destroyed:true});
  }
  if(entry.count*definition.divisorMilli<=definition.distancesMilli[hero.skills[1]-1])return true;
  match.killNoReward(null,unit,"meteor-end");
  return false;
}

function updateBurn(match,hero,entry){
  if(entry.next>match.frame)return true;
  const definition=ability(match,10),target=match.units.get(entry.target);
  if(target?.hp>0){
    const amount=match.damage(hero,target,entry.amount,"magic",ability(match,3).magicProfile);
    match.emit("invokerBurn",{source:hero.id,target:target.id,skill:10,amount});
  }
  entry.count++;
  entry.next+=ticks(definition.burnPeriodMs);
  if(entry.count<definition.burnCount)return true;
  match.releaseScriptUnit(entry.target,entry.token);
  return false;
}

function forge(match,hero){
  const current=state(hero),definition=ability(match,11);
  const [q,,e]=hero.skills,quas=definition.quasUpgrades[q-1],exort=definition.exortUpgrades[e-1];
  for(const id of current.spirits){
    const spirit=match.units.get(id);
    if(spirit?.hp>0)match.killNoReward(null,spirit,"forge-replaced");
  }
  current.spirits=[];
  const count=q>definition.doubleAbove&&e>definition.doubleAbove?2:1;
  for(let index=0;index<count;index++){
    const unit=proxy(match,hero,definition.unit,hero,definition.id,definition.durationMs[q-1],definition.timedLifeBuff,true);
    unit.facing=hero.facing;
    const original=unit.definition;
    original.hp+=exort.hp;
    original.attackMin+=exort.damage;
    original.attackMax+=exort.damage;
    original.armorHundredths+=exort.armorHundredths;
    original.armor=original.armorHundredths/100;
    original.maxMana+=quas.mana;
    original.range+=quas.range;
    unit.maxHp=unit.hp=original.hp*100;
    unit.maxMana=original.maxMana*100;
    unit.mana=Math.min(unit.mana,unit.maxMana);
    unit.skillState.nativeAbilityLevels={[definition.melt]:e};
    unit.skillState.invokerSpirit={rank:e,autocast:definition.autocast};
    current.spirits.push(unit.id);
    art(match,hero,11,"effect",unit,{attached:true});
  }
}

function ownedAbility(match,hero,unit){
  const spirit=unit?.skillState?.invokerSpirit;
  if(!spirit||unit.hp<=0||unit.ownerHeroId!==hero.id)return null;
  return {command:0,abilityId:ability(match,11).melt,autocast:spirit.autocast};
}

function spiritAttack(match,hero,unit,target,hit){
  const forge=ability(match,11),status=unit.skillState?.invokerSpirit;
  if(!status?.autocast||target.team===hero.team||target.kind!=="hero"||isMagicImmune(match,target)||!isOrganicUnit(match,target))return;
  const rank=match.data.abilities[forge.melt].levels[status.rank-1];
  if(unit.mana<rank.mana*100||!within(unit,target,rank.castRange+target.radius+80))return;
  unit.mana-=rank.mana*100;
  hit.invokerMelt=true;
  hit.projectile={...forge.projectile};
}

function spiritHit(match,hero,source,target,hit){
  if(!hit.invokerMelt||hit.miss||target.hp<=0||source.ownerHeroId!==hero.id||isMagicImmune(match,target))return;
  const current=state(hero),definition=ability(match,11),id=definition.armor;
  const old=current.armor.find(item=>item.target===target.id);
  const level=Math.min(definition.armorHundredths.length,(old?.level??0)+1);
  marker(target,id,true);
  const levels=target.skillState.nativeAbilityLevels??={};
  levels[id]=level;
  const key="invoker-armor:"+hero.id,until=match.frame+ticks(definition.armorMs);
  current.armor=current.armor.filter(entry=>entry.target!==target.id);
  current.armor.push({target:target.id,key,until,level});
  bonus(target,"armorBonuses",hero,id,key,until,{armorHundredths:definition.armorHundredths[level-1]});
  match.emit("invokerMelt",{source:hero.id,proxy:source.id,target:target.id,skill:11,level});
}

function updateArmor(match,entry){
  const target=match.units.get(entry.target),id=ability(match,11).armor;
  if(!target)return false;
  if(target.hp>0&&entry.until>match.frame&&hasUnitAbility(match,target,id))return true;
  marker(target,id,false);
  removeBonus(target,"armorBonuses",entry.key);
  delete target.skillState.nativeAbilityLevels[id];
  return false;
}

function wall(match,hero){
  const current=state(hero),definition=ability(match,12);
  const a=hero.facing/1000,dx=Math.cos(a),dy=Math.sin(a);
  const x=hero.x+Math.round(definition.distance*fixed*dx),y=hero.y+Math.round(definition.distance*fixed*dy);
  const [q,,e]=hero.skills,duration=definition.durationMs[q-1];
  const points=[];
  for(let i=1;i<=definition.pairs;i++)for(const sign of [1,-1]){
    const offset=sign*i*definition.spacing*fixed;
    const point={x:x-Math.round(offset*dy),y:y+Math.round(offset*dx)};
    const unit=proxy(match,hero,definition.proxy,point,definition.id,duration,definition.timedLifeBuff);
    unit.facing=Math.round(match.random(0,359999)*Math.PI/180);
    unit.skillState.nativeAbilityLevels={[definition.aura]:q,[definition.damageAbility]:e};
    points.push(point);
  }
  current.walls.push({points,e,next:match.frame+ticks(definition.periodMs),nextDamage:match.frame+ticks(1000),until:match.frame+ticks(duration)});
}

function updateWall(match,hero,entry){
  if(entry.next>match.frame)return true;
  const definition=ability(match,12);
  const damage=entry.nextDamage<=match.frame;
  entry.next+=ticks(definition.periodMs);
  if(damage)entry.nextDamage+=ticks(1000);
  for(const target of match.units.values()){
    if(!eligible(match,hero,target)||isMagicImmune(match,target)||!entry.points.some(point=>within(point,target,definition.radius)))continue;
    slow(match,hero,target,12,definition.slows[hero.skills[0]-1],definition.slowBasisPoints[hero.skills[0]-1],definition.lingerMs);
    if(damage&&isOrganicUnit(match,target)&&match.blueprint(target).targetTypes?.includes("ground")){
      const amount=match.damage(hero,target,definition.damageHundredths[entry.e-1],"magic",ability(match,3).magicProfile);
      match.emit("invokerIceHit",{source:hero.id,target:target.id,skill:12,amount});
    }
  }
  return entry.until>match.frame;
}

function sun(match,hero,point){
  const current=state(hero),definition=ability(match,13);
  match.reveal(hero,point,definition.visionRadius,definition.visionMs,{ability:definition.id,fly:true});
  current.suns.push({...point,serial:++current.serial,begin:match.frame,until:match.frame+ticks(definition.delayMs),amount:definition.damageHundredths[hero.skills[2]-1]});
}

function updateSun(match,hero,entry){
  if(entry.until>match.frame)return true;
  const definition=ability(match,13),group=victims(match,hero,entry,definition.radius);
  const raw=Math.floor(entry.amount/Math.max(1,group.length));
  for(const target of group){
    if(definition.excludedTypes.includes(match.blueprint(target).id))continue;
    const amount=match.damage(hero,target,raw,"pure",ability(match,3).pureProfile);
    match.emit("invokerSunHit",{source:hero.id,target:target.id,skill:13,amount,count:group.length});
  }
  art(match,hero,13,"impact",entry,{destroyed:true});
  return false;
}

function freeze(match,hero,target,entry){
  const definition=ability(match,14);
  const caster=spellProxy(match,target,definition.proxy,target,definition.stun,1,"thunderbolt");
  if(isMagicImmune(match,target)||!isOrganicUnit(match,target))return;
  applyStun(match,target,target.kind==="hero"?definition.stunMs:definition.unitStunMs,definition.stunBuff);
  const amount=match.damage(hero,target,definition.damageHundredths[entry.q-1],"magic",ability(match,3).magicProfile);
  match.emit("invokerSnap",{source:hero.id,proxy:caster.id,target:target.id,skill:14,amount});
}

function snap(match,hero,target){
  const current=state(hero),definition=ability(match,14),q=hero.skills[0];
  const serial=++current.serial,token="invoker:snap:"+hero.id+":"+serial;
  const entry={serial,token,q,target:target.id,begin:match.frame,until:match.frame+ticks(definition.durationMs[q-1]),readyAtUs:0,busy:false};
  current.snaps.push(entry);
  match.retainScriptUnit(target.id,token,entry.until);
  freeze(match,hero,target,entry);
}

function owner(unit){
  if(unit.kind==="hero")return unit.actor;
  if(unit.kind==="summoned")return unit.ownerActor;
  return -2-unit.team;
}

function triggerSnap(match,source,target,amount){
  const definition=ability(match,14);
  if(amount<=definition.thresholdHundredths||owner(source)===owner(target))return;
  const now=match.frame*50000;
  for(const hero of match.players){
    for(const entry of hero?.skillState?.invoker?.snaps??[]){
      if(entry.target!==target.id||entry.busy||entry.until<=match.frame||entry.readyAtUs>now||target.hp<=0)continue;
      entry.busy=true;
      freeze(match,hero,target,entry);
      entry.busy=false;
      entry.readyAtUs=now+definition.cooldownUs[entry.q-1];
    }
  }
}

function step(match,hero){
  const current=hero.skillState?.invoker;
  if(!current)return;
  regen(match,hero,current);
  current.emps=current.emps.filter(entry=>updateEmp(match,hero,entry));
  current.waves=current.waves.filter(entry=>updateWave(match,hero,entry));
  current.lifts=current.lifts.filter(entry=>updateLift(match,hero,entry));
  current.alacrity=current.alacrity.filter(entry=>updateAlacrity(match,entry));
  if(current.ghost)updateGhost(match,hero,current.ghost);
  current.pushes=current.pushes.filter(entry=>updatePush(match,hero,entry));
  current.meteors=current.meteors.filter(entry=>updateMeteor(match,hero,entry));
  current.burns=current.burns.filter(entry=>updateBurn(match,hero,entry));
  current.spirits=current.spirits.filter(id=>match.units.get(id)?.hp>0);
  current.armor=current.armor.filter(entry=>updateArmor(match,entry));
  current.walls=current.walls.filter(entry=>updateWall(match,hero,entry));
  current.slows=current.slows.filter(entry=>updateSlow(match,entry));
  current.suns=current.suns.filter(entry=>updateSun(match,hero,entry));
  current.snaps=current.snaps.filter(entry=>entry.until>match.frame);
  current.arts=current.arts.filter(entry=>{
    if(entry.until<=match.frame)return false;
    if(!entry.target)return true;
    const target=match.units.get(entry.target);
    return target?.hp>0&&(entry.slot!==9||hasUnitAbility(match,target,ability(match,9).buff.id));
  });
}

function onDeath(match,killer,victim){
  if(victim.key==="invoker")endGhost(match,victim);
  for(const hero of match.players){
    const current=hero?.skillState?.invoker;
    if(!current)continue;
    for(const entry of current.lifts)if(entry.target===victim.id)updateLift(match,hero,entry);
    current.pushes=current.pushes.filter(entry=>entry.target!==victim.id);
  }
}

function visuals(match,hero){
  const current=hero.skillState?.invoker,result=[];
  if(!current)return result;
  function visual(entry,slot,model,part,options={}){
    if(entry.complete||entry.until<=match.frame)return;
    const standAt=entry.begin+ticks(model.nativeSequences.birth?.durationMs??0);
    const loop=Boolean(entry.persistent!==false&&model.nativeSequences.stand&&match.frame>=standAt);
    const sequence=loop?"stand":entry.sequence??model.sequence;
    result.push({
      kind:entry.target?"attachment":"ground",source:hero.id,target:entry.target??0,skill:slot,
      key:"invoker:"+hero.id+":"+slot+":"+part+":"+sequence,
      x:entry.x,y:entry.y,height:entry.height,scale:entry.scale,timeScaleMilli:entry.timeScaleMilli,
      begin:loop?standAt:entry.begin,until:entry.until,model:model.model,attachment:model.attachment,
      sequence,loop,deathOnRemove:loop&&Boolean(model.nativeSequences.death),...options
    });
  }
  if(hero.hp>0&&current.orbs.length){
    const definition=ability(match,3),set=definition.orbSets[orbCounts(current.orbs).join("")];
    for(const id of set[scepter(match,hero)?"scepter":"normal"]){
      visual({target:hero.id,begin:current.orbAt},3,definition.orbVisuals[id],"orb:"+id);
    }
  }
  for(const entry of current.arts)visual(entry,entry.slot,ability(match,entry.slot)[entry.field],"fx:"+entry.serial);
  for(const entry of current.lifts){
    const target=match.units.get(entry.target);
    if(entry.active&&target?.hp>0)visual({...entry,x:target.x,y:target.y,target:0},6,ability(match,6).cyclone,entry.token);
  }
  for(const entry of current.alacrity)visual(entry,7,ability(match,7).effect,entry.serial);
  for(const entry of current.slows)visual(entry,entry.slot,ability(match,entry.slot).buff,entry.serial);
  for(const entry of current.burns)visual(entry,10,ability(match,10).burnEffect,entry.serial);
  for(const entry of current.suns)visual(entry,13,ability(match,13).marker,entry.serial,{audienceTeams:[hero.team],observers:true});
  for(const entry of current.snaps)visual(entry,14,ability(match,14).effect,entry.serial);
  return result;
}

function computer(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target))return null;
  const actor=hero.actor;
  for(const slot of [14,5,13,10,6,9,11,7,12,8]){
    const unit=slot===14?target:slot===7?hero:null;
    if(!match.canCast(hero,slot,unit))continue;
    const definition=ability(match,slot);
    if(unit)return {actor,type:"cast",arg:slot,target:unit.id};
    if(definition.target==="none")return {actor,type:"cast",arg:slot,target:0};
    if(within(hero,target,match.rank(hero,slot).castRange))return {actor,type:"groundCast",arg:slot,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  }
  if(!match.canCast(hero,3))return null;
  const current=hero.skillState?.invoker;
  for(const [index,slot] of [[0,14],[2,13],[1,5]]){
    if(!hero.skills[index]||current?.slots.includes(ability(match,slot).id))continue;
    const active=current?.orbs??[];
    const arg=active.length===3&&active.every(item=>item===index)?3:index;
    if(match.canCast(hero,arg))return {actor,type:"cast",arg,target:0};
  }
  return null;
}

export const invokerKit={
  target(slot){
    return ["none","none","none","none",null,"point","point","unit","none","point","point","none","none","point","unit"][slot];
  },
  onLearn:learn,
  abilityAvailable(match,hero,slot){
    if(slot<5)return true;
    return Boolean(hero.skills[3]&&hero.skillState?.invoker?.slots.includes(ability(match,slot).id));
  },
  abilityPresentation(match,hero,slot){
    if(slot<5)return;
    const definition=ability(match,slot);
    const index=hero.skillState?.invoker?.slots.indexOf(definition.id)??-1;
    if(index<0)return;
    const [x,y]=definition.button;
    return {button:[x+index,y],description:definition.description};
  },
  modifyRank(match,hero,slot,base){
    if(slot===3&&base.rank&&scepter(match,hero)){
      const id=ability(match,3).scepter.ability;
      return {...match.data.abilities[id].levels[base.rank-1],nativeAbility:id,nativeRank:base.rank};
    }
    if(slot===8&&hero.skills[1]){
      const nativeRank=hero.skills[1];
      return {...ability(match,8).levels[nativeRank-1],nativeRank};
    }
    return base;
  },
  canCast(match,hero,slot,target){
    if(slot===7)return Boolean(target&&target.hp>0&&target.team===hero.team&&!target.invulnerable&&target.kind!=="structure"&&match.visibleTo(hero.team,target));
    if(slot===14)return Boolean(match.spellTarget(hero,target)&&isOrganicUnit(match,target));
    return !target;
  },
  controlOrder(match,hero,order){
    if(order.type!=="cast"||order.arg<0||order.arg>2)return;
    if(order.target||!match.canCast(hero,order.arg))return false;
    const slot=order.arg,id=ability(match,slot).id;
    match.emit("cast",{source:hero.id,target:0,skill:slot});
    broadcastHeroKits(match,"onSpellEffect",hero,{kind:"hero",slot,ability:id,target:0});
    orb(match,hero,slot);
    return true;
  },
  onCast(match,hero,order,rank){
    const slot=order.arg;
    if(slot>=5)endGhost(match,hero);
    if(slot<3)orb(match,hero,slot);
    else if(slot===3)invoke(match,hero);
    else if(slot===5)emp(match,hero,worldPoint(order.x,order.y));
    else if(slot===6||slot===9)launch(match,hero,slot,worldPoint(order.x,order.y));
    else if(slot===7)alacrity(match,hero,match.units.get(order.target));
    else if(slot===8)ghost(match,hero,rank);
    else if(slot===10)meteor(match,hero,worldPoint(order.x,order.y));
    else if(slot===11)forge(match,hero);
    else if(slot===12)wall(match,hero);
    else if(slot===13)sun(match,hero,worldPoint(order.x,order.y));
    else if(slot===14)snap(match,hero,match.units.get(order.target));
  },
  onAttackRoll:endGhost,
  onOwnedAttackRoll:spiritAttack,
  onAllyAttackHit:spiritHit,
  ownedAbility,
  onOwnedAbilityOrder(match,hero,unit,command){
    if(command!==0||!ownedAbility(match,hero,unit)||isPaused(match,unit)||isHexed(match,unit)||unit.stunUntil>match.frame)return false;
    const status=unit.skillState.invokerSpirit;
    status.autocast=!status.autocast;
    return true;
  },
  onBeforeLifeDamage:triggerSnap,
  onUnitDeath:onDeath,
  onTick:step,
  retreatAiOrder(match,hero){
    if(!hero.skillState?.invoker?.ghost&&match.canCast(hero,8))return {actor:hero.actor,type:"cast",arg:8,target:0};
  },
  aiOrder:computer,
  audioLoops(match,hero){
    const loops=[];
    for(const entry of hero.skillState?.invoker?.lifts??[]){
      const target=match.units.get(entry.target);
      if(entry.active&&!entry.complete&&target?.hp>0)loops.push({source:hero.id,key:ability(match,6).soundKey,token:entry.token,global:false,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
    }
    return loops;
  },
  visuals
};
