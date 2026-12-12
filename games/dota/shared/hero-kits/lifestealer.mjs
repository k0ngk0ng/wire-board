import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {applyPause,removePause,isPaused,isHexed}from "../status.mjs";
import {hasUnitAbility,isMagicImmune,isOrganicUnit,isLocustUnit,captureSpellBlock}from "../spell-protection.mjs";
import {retainScriptUnit,releaseScriptUnit}from "../script-unit-references.mjs";

function state(hero){
 hero.skillState??={};
 return hero.skillState.lifestealer??={serial:0,rage:null,registered:false,feastUntil:0,watches:[],wounds:[],infest:null,missiles:[],effects:[]};
}
function owners(match){return match.players.filter(hero=>hero?.key==="lifestealer");}
function ability(match,slot){return match.data.abilities[match.data.heroes.lifestealer.abilities[slot]];}
function within(a,b,range){const dx=a.x-b.x,dy=a.y-b.y;return dx*dx+dy*dy<=(range*fixed)**2;}
function classified(match,unit,name){return Boolean(unit.kind===name||unit[name]||match.blueprint(unit).unitTypes?.includes(name));}
function illusion(unit){return Boolean(unit.illusion||unit.isIllusion);}
function alive(unit){return Boolean(unit&&unit.hp>0&&!unit.deathNotified);}
function setFlag(unit,key,value){unit.skillState??={};unit.skillState.nativeIntegers??={};unit.skillState.nativeIntegers[key]=value;}
function add(unit,id){
 unit.skillState??={};
 const values=id.startsWith("A")?(unit.nativeAbilities??=[]):(unit.skillState.buffs??=[]);
 if(!values.includes(id))values.push(id);
}
function remove(unit,id){
 for(const owner of [unit,unit.skillState])if(owner){
  for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"]){
   const values=owner[key];
   if(Array.isArray(values))owner[key]=values.filter(value=>value!==id);
   else if(values&&typeof values==="object")delete values[id];
  }
  if(owner.nativeAbilityLevels)delete owner.nativeAbilityLevels[id];
 }
}
function purge(unit,ids,all=false){
 for(const id of ids)remove(unit,id);
 if(!all)return;
 for(const owner of [unit,unit.skillState])if(owner){
  for(const key of ["buffs","nativeBuffs"])if(owner[key])owner[key]=[];
  for(const key of ["abilities","nativeAbilities"])if(Array.isArray(owner[key]))owner[key]=owner[key].filter(id=>!id.startsWith("B"));
 }
 for(const key of ["stunUntil","stunBuffUntil","slowUntil","attackSlowUntil","sleepUntil"])if(key in unit)unit[key]=0;
 delete unit.stunBuff;
 delete unit.sleepBuff;
 for(const key of ["slows","speedBonuses","attackBonuses","armorBonuses","attackPercentBonuses","roots","silences","hexes","blinds","disarms","sleeps"]){
  if(unit.skillState?.[key])unit.skillState[key]=unit.skillState[key].filter(entry=>!entry.buff);
 }
}
function heal(unit,amount){
 if(!alive(unit))return 0;
 const before=unit.hp;
 unit.hp=Math.min(unit.maxHp,before+amount);
 return unit.hp-before;
}
function hold(match,hero,target,kind,serial){
 const token=["lifestealer",kind,hero.id,serial].join(":");
 retainScriptUnit(match,target.id,token);
 return token;
}
function art(match,entry){
 const definition=ability(match,entry.slot);
 if(entry.slot===0)return definition.hands[entry.index];
 if(entry.slot===3)return entry.ground?definition.burst:definition.markers[entry.index];
 return entry.slot===2&&entry.index===1?definition.buff:definition.effect;
}
function effect(match,hero,target,slot,index=0,options={}){
 const current=state(hero);
 const entry={serial:++current.serial,target:target.id,x:target.x,y:target.y,slot,index,begin:match.frame,ground:Boolean(options.ground),teamOnly:Boolean(options.teamOnly),sustained:Boolean(options.sustained),release:null};
 const model=art(match,entry);
 entry.until=entry.sustained?Number.MAX_SAFE_INTEGER:entry.begin+ticks(model.modelDurationMs);
 current.effects.push(entry);
 match.emit("skillEffect",{source:hero.id,target:entry.ground?0:target.id,skill:slot,model:model.model,attachment:model.attachment,sequence:model.sequence,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed),persistent:true,...(entry.teamOnly?{audienceTeams:[hero.team],observers:true}:{})});
 return entry.serial;
}
function releaseEffect(match,hero,serial){
 const entry=state(hero).effects.find(value=>value.serial===serial);
 if(!entry||entry.release!==null)return;
 entry.release=match.frame;
 entry.until=match.frame+ticks(art(match,entry).nativeSequences.death?.durationMs??0);
}
function visuals(match,hero){
 const result=[];
 for(const entry of hero.skillState?.lifestealer?.effects??[]){
  if(entry.until<=match.frame)continue;
  const model=art(match,entry),target=match.units.get(entry.target);
  let sequence=model.sequence,begin=entry.begin,loop=false;
  if(entry.release!==null){sequence="death";begin=entry.release;}
  else if(entry.sustained&&model.nativeSequences.stand){
   const active=entry.begin+ticks(model.nativeSequences.birth?.durationMs??0);
   if(match.frame>=active){sequence="stand";begin=active;loop=true;}
  }
  const ground=entry.ground||!target;
  result.push({key:["lifestealer",hero.id,entry.serial,sequence].join(":"),kind:ground?"ground":"attachment",target:ground?0:target.id,source:hero.id,skill:entry.slot,model:model.model,attachment:model.attachment,sequence,begin,until:entry.until,loop,x:ground?entry.x:target.x,y:ground?entry.y:target.y,height:0,allowDead:true,...(entry.teamOnly?{audienceTeams:[hero.team],observers:true}:{})});
 }
 return result;
}
function stopRage(match,hero){
 const current=state(hero),rage=current.rage,definition=ability(match,0);
 if(!rage)return;
 for(const id of rage.added)remove(hero,id);
 hero.skillState.speedBonuses=hero.skillState.speedBonuses.filter(entry=>entry.ability!==definition.speedAbility);
 for(const id of rage.effects)releaseEffect(match,hero,id);
 current.rage=null;
}
function rage(match,hero,rank){
 const current=state(hero),definition=ability(match,0);
 stopRage(match,hero);
 const added=[definition.book,definition.speedAbility,definition.immunity].filter(id=>!hasUnitAbility(match,hero,id));
 for(const id of added)add(hero,id);
 purge(hero,definition.cleanse);
 const until=match.frame+ticks(rank.durationMs);
 hero.skillState.speedBonuses??=[];
 hero.skillState.speedBonuses.push({ability:definition.speedAbility,stackGroup:definition.speedAbility,attackBasisPoints:rank.attackBasisPoints,until});
 current.rage={rank:rank.rank,until,added,effects:definition.hands.map((_,index)=>effect(match,hero,hero,0,index,{sustained:true}))};
 match.emit("lifestealerRage",{source:hero.id,skill:0,rank:rank.rank,until});
}
function watchAttack(match,hero,target){
 if(hero?.key!=="lifestealer"||!hero.skillState?.lifestealer?.registered||!hero.skills[1]||hero.team===target.team||classified(match,target,"structure"))return;
 const current=state(hero),definition=ability(match,1);
 if(match.blueprint(target).id===definition.excludedType||hero.skillState.nativeIntegers?.[definition.gateKey]===1)return;
 setFlag(hero,definition.gateKey,1);
 current.feastUntil=match.frame+ticks(definition.gateMs);
 const serial=++current.serial;
 current.watches.push({serial,token:hold(match,hero,target,"watch",serial),target:target.id,until:match.frame+ticks(definition.listenerMs)});
}
function feast(match,hero,target){
 const current=hero.skillState?.lifestealer;
 if(!current?.watches.length)return;
 const definition=ability(match,1),ready=current.watches.filter(entry=>entry.target===target.id&&entry.until>match.frame);
 if(!ready.length)return;
 current.watches=current.watches.filter(entry=>!ready.includes(entry));
 for(const entry of ready){
  releaseScriptUnit(match,entry.target,entry.token);
  if(!alive(target)||hasUnitAbility(match,target,definition.excludedMarker)||hasUnitAbility(match,hero,definition.doom))continue;
  const level=definition.levels[hero.skills[1]-1];
  if(!level)continue;
  const rawHundredths=Math.floor(target.hp*level.lifeBasisPoints/10000);
  const dealt=match.damage(hero,target,rawHundredths,"physical",definition.profile);
  const healed=heal(hero,rawHundredths);
  effect(match,hero,hero,1);
  match.emit("lifestealerFeast",{source:hero.id,target:target.id,skill:1,rank:level.rank,rawHundredths,dealt,healed});
 }
}
function dummy(match,owner,target,id,abilityId){
 const child=match.spawnSummoned(owner,match.data.summonedUnits[id],[target.x/fixed,target.y/fixed],{controllable:false,ability:abilityId});
 child.idleAggro=false;
 if(abilityId)add(child,abilityId);
 return child;
}
function clearSlow(match,target){
 const mark=target?.skillState?.lifestealerWound;
 if(!mark)return;
 const owner=match.units.get(mark.source);
 if(owner)releaseEffect(match,owner,mark.effect);
 const buff=ability(match,2).buff.id;
 target.skillState.slows=target.skillState.slows?.filter(entry=>entry.buff!==buff)??[];
 remove(target,buff);
 delete target.skillState.lifestealerWound;
}
function issueSlow(match,hero,target,index,atUs){
 const definition=ability(match,2),rank=definition.slowRanks[index-1];
 const proxy=dummy(match,target,target,definition.proxyId,rank?definition.slowId:"");
 if(!index){match.forceAttack(hero,target);return;}
 if(!rank||!alive(target)||target.invulnerable||isMagicImmune(match,target))return;
 proxy.skillState??={};
 proxy.skillState.nativeAbilityLevels={[definition.slowId]:rank};
 const level=definition.slowLevels[rank-1],duration=target.kind==="hero"?level.durationMs:level.unitDurationMs;
 const until=Math.ceil((atUs+duration*1000)/50000),buff=definition.buff.id;
 const previous=target.skillState?.lifestealerWound;
 if(previous&&previous.source!==hero.id)clearSlow(match,target);
 add(target,buff);
 const current=target.skillState;
 current.lifestealerWound={source:hero.id,rank,until,effect:current.lifestealerWound?.effect??effect(match,hero,target,2,1,{sustained:true})};
 current.slows=(current.slows??[]).filter(entry=>entry.buff!==buff);
 current.slows.push({source:hero.id,ability:definition.slowId,buff,stackGroup:buff,moveBasisPoints:level.moveBasisPoints,attackBasisPoints:0,until});
 match.emit("lifestealerSlow",{source:hero.id,target:target.id,skill:2,index,rank,until,atUs});
}
function wound(match,hero,target,rank){
 if(!target||captureSpellBlock(match,hero,target,2))return;
 const definition=ability(match,2),current=state(hero),serial=++current.serial,start=match.frame*50000;
 issueSlow(match,hero,target,0,start);
 current.wounds.push({serial,target:target.id,token:hold(match,hero,target,"wound",serial),rank:rank.rank,index:0,start,nextUs:start+definition.firstUs});
}
function woundHeal(match,source,target,amount){
 const definition=ability(match,2),[low,high]=definition.strictDamageHundredths;
 if(!source||amount<=low||amount>=high||source.team===target.team||classified(match,source,"structure"))return;
 for(const hero of owners(match))for(const entry of hero.skillState?.lifestealer?.wounds??[]){
  if(entry.target!==target.id||entry.index>=definition.endIndex)continue;
  const recipient=source.kind==="hero"||!hasUnitAbility(match,source,definition.excludedMarker)?source:match.units.get(source.ownerHeroId??source.owner)??match.hero(source.ownerActor);
  const raw=Math.floor(amount*definition.levels[entry.rank-1].healBasisPoints/10000);
  const healed=heal(recipient,raw);
  effect(match,hero,source,2);
  match.emit("lifestealerWoundHeal",{source:source.id,target:target.id,recipient:recipient?.id??0,skill:2,rawHundredths:raw,healed});
 }
}
function advanceWounds(match,hero){
 const current=state(hero),definition=ability(match,2);
 for(const entry of current.wounds){
  const target=match.units.get(entry.target);
  while(target&&entry.index<definition.endIndex&&entry.nextUs<=match.frame*50000){
   entry.index++;
   issueSlow(match,hero,target,entry.index,entry.nextUs);
   entry.nextUs=entry.start+entry.index*definition.periodUs;
  }
  if(!target||entry.index===definition.endIndex){
   entry.complete=true;
   releaseScriptUnit(match,entry.target,entry.token);
  }
 }
 current.wounds=current.wounds.filter(entry=>!entry.complete);
 if(owners(match)[0]!==hero)return;
 for(const target of match.units.values()){
  const mark=target.skillState?.lifestealerWound;
  if(mark&&(!alive(target)||mark.until<=match.frame||isMagicImmune(match,target)||!hasUnitAbility(match,target,definition.buff.id)))clearSlow(match,target);
 }
}
function restoreHost(host,entry){
 if(!host||!entry.original)return;
 if(host.skillState?.orderQueue)host.skillState.orderQueue=[];
 for(const key of entry.changedFields){
  if(Object.hasOwn(entry.original,key))host[key]=entry.original[key];
  else delete host[key];
 }
 delete host.skillState.lifestealerHost;
}
function charm(match,hero,host,entry){
 const definition=ability(match,3),blueprint=match.blueprint(host);
 add(host,definition.controlAbility);
 dummy(match,hero,host,definition.proxyId,definition.charmId);
 host.mana=host.maxMana??0;
 if((host.level??blueprint.level??1)>definition.charmMaxLevel||isMagicImmune(match,host))return;
 entry.changedFields=["kind","team","owner","ownerActor","ownerHeroId","controllable","definition","playerColor","idleAggro","nextPath"];
 entry.original=Object.fromEntries(entry.changedFields.filter(key=>host[key]!==undefined).map(key=>[key,host[key]]));
 match.clearOrder(host);
 if(host.kind==="creep"){
  host.kind="summoned";
  host.definition=structuredClone(blueprint);
 }
 Object.assign(host,{team:hero.team,owner:hero.id,ownerActor:hero.actor,ownerHeroId:hero.id,controllable:false,playerColor:hero.playerColor,idleAggro:false,order:{type:"hold"}});
 host.skillState.lifestealerHost=hero.id;
 match.unitBodies.invalidate();
}
function infest(match,hero,host,rank){
 const definition=ability(match,3),current=state(hero),serial=++current.serial;
 const controller=match.spawnSummoned(hero,match.data.summonedUnits[definition.controlId],definition.controlLocation,{controllable:false,ability:definition.controlAbility});
 Object.assign(controller,{idleAggro:false,invulnerable:true,pathingDisabled:true});
 add(controller,definition.controlAbility);
 purge(hero,definition.cleanse,true);
 const entry={serial,host:host.id,controller:controller.id,rank:rank.rank,token:hold(match,hero,host,"infest",serial),next:match.frame+ticks(definition.followMs),began:match.frame,previous:{hidden:Boolean(hero.hidden),invulnerable:Boolean(hero.invulnerable),pathingDisabled:Boolean(hero.pathingDisabled)}};
 current.infest=entry;
 if(hero.skillState.orderQueue)hero.skillState.orderQueue=[];
 hero.hidden=true;hero.invulnerable=true;hero.pathingDisabled=true;hero.idleAggro=false;
 applyPause(match,hero,{source:hero.id,ability:definition.id,token:entry.token});
 setFlag(hero,definition.activeKey,1);
 entry.effects=definition.markers.map((_,index)=>effect(match,hero,host,3,index,{teamOnly:true,sustained:index!==0}));
 if(host.kind!=="hero"&&!illusion(host))charm(match,hero,host,entry);
 match.unitBodies.invalidate();match.vision.updated=-1;
 match.emit("lifestealerInfest",{source:hero.id,target:host.id,controller:controller.id,controlled:Boolean(entry.original),skill:3,rank:rank.rank,audienceTeams:[hero.team],observers:true});
}
function blast(match,hero,host,rank){
 const definition=ability(match,3),current=state(hero),missile=definition.missile;
 for(const target of [...match.units.values()].sort((a,b)=>a.id-b.id)){
  if(!alive(target)||target.team===hero.team||!within(host,target,definition.radius)||classified(match,target,"structure")||hasUnitAbility(match,target,definition.excludedMarker))continue;
  if(classified(match,target,"ancient")&&!definition.ancientExceptions.includes(match.blueprint(target).id))continue;
  const unit=match.spawnSummoned(hero,match.data.summonedUnits[missile.id],[hero.x/fixed,hero.y/fixed],{controllable:false,ability:definition.id});
  Object.assign(unit,{idleAggro:false,pathingDisabled:true});
  const serial=++current.serial,token=hold(match,hero,target,"infest",serial);
  current.missiles.push({serial,token,target:target.id,unit:unit.id,rank,nextUs:match.frame*50000+missile.periodUs});
 }
}
function exitHost(match,hero,reason){
 const current=state(hero),entry=current.infest;
 if(!entry)return false;
 current.infest=null;
 const definition=ability(match,3),host=match.units.get(entry.host),consume=reason==="consume";
 const devour=consume&&alive(host)&&host.kind!=="hero";
 const healed=devour?heal(hero,host.hp):0;
 for(const id of entry.effects)releaseEffect(match,hero,id);
 if(host)effect(match,hero,host,3,0,{ground:true});
 removePause(match,hero,entry.token);
 Object.assign(hero,entry.previous);
 if(host)match.transport(hero,host.x,host.y);
 hero.idleAggro=true;
 if(consume)hero.animationOverride={sequence:"stand victory",begin:match.frame,until:match.frame+ticks(definition.victoryMs),loop:false};
 match.units.delete(entry.controller);
 releaseScriptUnit(match,entry.host,entry.token);
 if(host&&!alive(host))restoreHost(host,entry);
 if(host)blast(match,hero,host,entry.rank);
 if(devour){
  restoreHost(host,entry);
  if(host.kind!=="neutral")host.team=1-hero.team;
  host.ownerHeroId=undefined;host.owner=undefined;
  dummy(match,host,host,definition.proxyId,definition.charmId);
  purge(host,definition.cleanse,true);
  remove(host,definition.controlAbility);
  for(const profile of definition.consumeProfiles)match.damage(hero,host,definition.consumeDamageHundredths,profile.p6iMode===2?"physical":"magic",profile);
 }
 setFlag(hero,definition.activeKey,2);
 match.unitBodies.invalidate();match.vision.updated=-1;
 match.emit("lifestealerExit",{source:hero.id,target:entry.host,skill:3,rank:entry.rank,reason,healed});
 return true;
}
function followHost(match,hero){
 const entry=state(hero).infest;
 if(!entry)return;
 const host=match.units.get(entry.host);
 if(!alive(host)){exitHost(match,hero,"death");return;}
 if(match.frame<entry.next)return;
 if(host.kind==="hero"&&host.team!==hero.team){exitHost(match,hero,"enemy");return;}
 entry.next+=ticks(ability(match,3).followMs);
 hero.x=host.x;hero.y=host.y;
}
function advanceMissiles(match,hero){
 const current=state(hero),definition=ability(match,3),step=definition.missile.stepFixed;
 for(const entry of current.missiles){
  const target=match.units.get(entry.target),child=match.units.get(entry.unit);
  while(!entry.complete&&entry.nextUs<=match.frame*50000){
   const atUs=entry.nextUs;entry.nextUs+=definition.missile.periodUs;
   if(target&&child){
    const dx=target.x-child.x,dy=target.y-child.y,length=Math.round(Math.hypot(dx,dy));
    child.x+=length?Math.round(dx*step/length):step;
    child.y+=length?Math.round(dy*step/length):0;
    child.facing=Math.round(Math.atan2(dy,dx)*1000);
    const rx=target.x-child.x,ry=target.y-child.y;
    if(alive(target)&&rx*rx+ry*ry>step*step)continue;
   }
   entry.complete=true;
   if(alive(child))match.killNoReward(null,child,"lifestealer-infest-end");
   if(target&&child&&alive(target)){
    const rawHundredths=definition.levels[entry.rank-1].damageHundredths;
    const amount=target.team===hero.team?0:match.damage(hero,target,rawHundredths,"magic",definition.profile);
    match.emit("lifestealerInfestHit",{source:hero.id,target:entry.target,skill:3,rank:entry.rank,rawHundredths,amount,atUs});
   }
   releaseScriptUnit(match,entry.target,entry.token);
  }
 }
 current.missiles=current.missiles.filter(entry=>!entry.complete);
}
function controlOrder(match,hero,op){
 const entry=hero.skillState?.lifestealer?.infest;
 if(!entry||op.type==="abilityOrder"&&op.arg===5)return undefined;
 const host=match.units.get(entry.host);
 if(!entry.original||!alive(host)||host.ownerActor!==hero.actor||host.skillState?.lifestealerHost!==hero.id||isPaused(match,host)||isHexed(match,host)||host.stunUntil>match.frame)return false;
 if(!["move","attackMove","patrol","attack","stop","hold"].includes(op.type))return false;
 if(op.type==="attack"){
  const target=match.units.get(op.target);
  if(!match.canAttack(host,target,true)||!match.visibleTo(host.team,target))return false;
 }
 match.clearOrder(host);
 host.idleAggro=op.type==="attackMove"||op.type==="patrol";
 host.order={type:op.type==="stop"?"hold":op.type,target:op.target??0,x:op.x??0,y:op.y??0};
 if(op.type==="patrol"){
  host.order.fromX=Math.round(host.x/fixed);
  host.order.fromY=Math.round(host.y/fixed);
 }
 if(["move","attackMove","patrol"].includes(op.type))match.go(host,op.x,op.y);
 return true;
}
function creepOrder(match,hero){
 if(!hero.skills[3]||hero.cooldowns[3]>match.frame)return null;
 const range=match.rank(hero,3).castRange;
 const targets=[...match.units.values()].filter(target=>target.team!==hero.team&&target.kind!=="hero"&&within(hero,target,range)&&match.canCast(hero,3,target));
 targets.sort((a,b)=>b.hp-a.hp||a.id-b.id);
 return targets.length?{actor:hero.actor,type:"cast",arg:3,target:targets[0].id}:null;
}
export const lifestealerKit={
 target(slot){return ["none","passive","unit","unit",null,"none"][slot];},
 unitDefinition(match,hero,base){
  return hero.skillState?.lifestealer?.rage?{...base,vertexColor:ability(match,0).vertexColor}:base;
 },
 abilityAvailable(match,hero,command){
  const entry=hero.skillState?.lifestealer?.infest;
  return command===5?Boolean(entry):!entry;
 },
 orderWhilePaused(match,hero,command){
  const entry=hero.skillState?.lifestealer?.infest;
  return Boolean(command===5&&entry&&hero.skillState.pauses?.length===1&&hero.skillState.pauses[0].token===entry.token);
 },
 orderQueueUnit(match,hero,op){
  const entry=hero.skillState?.lifestealer?.infest;
  if(!entry)return undefined;
  const consume=op.type==="abilityOrder"&&op.arg===5;
  if(!entry.original)return consume?hero:null;
  if(!consume&&!["move","attackMove","patrol","attack","hold","stop"].includes(op.type))return null;
  const host=match.units.get(entry.host);
  return host?.ownerActor===hero.actor&&host.skillState?.lifestealerHost===hero.id?host:null;
 },
 controlOrder,
 onAbilityOrder(match,hero,command){
  return command===5&&this.orderWhilePaused(match,hero,command)&&exitHost(match,hero,"consume");
 },
 canCast(match,hero,slot,target){
  if(hero.skillState?.lifestealer?.infest)return false;
  if(slot===0)return true;
  if(slot!==2&&slot!==3||!alive(target)||target===hero||target.invulnerable||classified(match,target,"structure")||isLocustUnit(match,target)||!isOrganicUnit(match,target)||!match.visibleTo(hero.team,target))return false;
  if(slot===2)return target.team!==hero.team&&!isMagicImmune(match,target);
  return !classified(match,target,"ancient")&&!(hero.team!==target.team&&(target.kind==="hero"||illusion(target)));
 },
 onLearn(match,hero,slot){
  if(slot===1&&hero.skills[1]===1&&!illusion(hero))state(hero).registered=true;
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)rage(match,hero,rank);
  else if(order.arg===2)wound(match,hero,match.units.get(order.target),rank);
  else if(order.arg===3)infest(match,hero,match.units.get(order.target),rank);
 },
 onAttackStart:watchAttack,
 onBeforeLifeDamage(match,source,target,amount){
  if(source?.key==="lifestealer")feast(match,source,target);
  woundHeal(match,source,target,amount);
 },
 onUnitDeath(match,killer,victim){
  clearSlow(match,victim);
  for(const hero of owners(match)){
   const entry=hero.skillState?.lifestealer?.infest;
   if(entry?.host===victim.id)exitHost(match,hero,"death");
   if(hero.id===victim.id&&entry)exitHost(match,hero,"caster-death");
  }
 },
 onTick(match,hero){
  const current=state(hero);
  if(current.rage&&current.rage.until<=match.frame)stopRage(match,hero);
  if(current.feastUntil&&current.feastUntil<=match.frame){
   setFlag(hero,ability(match,1).gateKey,2);current.feastUntil=0;
  }
  current.watches=current.watches.filter(entry=>{
   if(entry.until>match.frame)return true;
   releaseScriptUnit(match,entry.target,entry.token);return false;
  });
  advanceWounds(match,hero);
  followHost(match,hero);
  advanceMissiles(match,hero);
  current.effects=current.effects.filter(entry=>entry.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!alive(hero)||hero.skillState?.channel||isPaused(match,hero)||isHexed(match,hero))return null;
  if(hero.hp*2<hero.maxHp){const option=creepOrder(match,hero);if(option)return option;}
  if(!target||!match.visibleTo(hero.team,target)||target.team===hero.team)return null;
  if(hero.skills[2]&&match.canCast(hero,2,target)&&within(hero,target,match.rank(hero,2).castRange))return {actor:hero.actor,type:"cast",arg:2,target:target.id};
  if(hero.skills[0]&&match.canCast(hero,0)&&within(hero,target,400))return {actor:hero.actor,type:"cast",arg:0};
  return null;
 },
 pausedAiOrder(match,hero){
  const entry=hero.skillState?.lifestealer?.infest;
  if(!entry||match.frame-entry.began<ticks(ability(match,3).followMs)||!this.orderWhilePaused(match,hero,5))return null;
  return {actor:hero.actor,type:"abilityOrder",arg:5};
 },
 retreatAiOrder:creepOrder,
 visuals,
};
