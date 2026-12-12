import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {applyStun,applyPause,removePause,setFlyHeight,defaultFlyHeight}from "../status.mjs";
import {hasUnitAbility,isMagicImmune,isOrganicUnit,isLocustUnit}from "../spell-protection.mjs";
import {slowModifiers,speedModifiers}from "../skill-modifiers.mjs";

const frameUs=50000;
const maximumRocketTravelUs=750000;
const minimumRocketSpeed=200;
const firstDamageDelayUs=20000;
const now=match=>match.frame*frameUs;
const ability=(match,slot)=>match.data.abilities[match.data.heroes.tiny.abilities[slot]];
const ordered=match=>[...match.units.values()].sort((a,b)=>a.id-b.id);
const squared=(a,b)=>(a.x-b.x)**2+(a.y-b.y)**2;
const within=(a,b,radius)=>squared(a,b)<=(radius*fixed)**2;
const upgraded=(match,hero)=>Boolean(hero.inventory?.some(item=>item&&ability(match,3).scepter.itemIds.includes(item.id)));
const rawType=(match,unit)=>match.blueprint(unit).id??unit.key;
const ancient=(match,unit)=>unit.ancient||match.blueprint(unit).unitTypes?.includes("ancient");
const ground=(match,unit)=>match.blueprint(unit).movementType!=="fly"&&!match.blueprint(unit).targetTypes?.includes("air");
const heroClass=unit=>unit.kind==="hero"||unit.illusion||unit.isIllusion;

function state(hero){
 hero.skillState??={};
 return hero.skillState.tiny??={serial:0,avalanches:[],missiles:[],tosses:[],effects:[],ripples:[],grow:null};
}

function setInteger(unit,key,value){
 unit.skillState??={};unit.skillState.nativeIntegers??={};
 unit.skillState.nativeIntegers[key]=value;
}

function proxy(match,hero,point,spell,rank){
 const unit=match.spawnSummoned(hero,ability(match,0).proxy,[point.x/fixed,point.y/fixed],{ability:spell.ability,controllable:false});
 unit.idleAggro=false;
 unit.skillState??={};unit.skillState.nativeAbilityLevels={[spell.ability]:rank};
 return unit;
}

function effect(match,hero,slot,kind,art,point,target=0,sequence=art.sequence,duration=art.nativeSequences[sequence].durationMs){
 const current=state(hero);
 current.effects.push({serial:++current.serial,slot,kind,target,x:point.x,y:point.y,sequence,begin:match.frame,until:match.frame+ticks(duration)});
}

function airborneEvaluation(match,hero,entry,atUs){
 const definition=ability(match,0),rank=hero.skills[0],level=definition.levels[rank-1];
 const dummy=proxy(match,hero,entry,definition.stomp,rank);
 entry.evaluation++;entry.nextUs+=definition.periodUs;
 for(const target of ordered(match)){
  if(target.team===hero.team||target.skillState?.nativeIntegers?.[definition.airborneKey]!==1||!within(entry,target,definition.extraRadius))continue;
  const amount=match.damage(hero,target,level.extraHundredths,"magic",definition.damageProfile);
  match.emit("tinyAvalancheExtra",{source:hero.id,target:target.id,skill:0,amount,rank,atUs});
 }
 match.emit("tinyAvalancheEvaluation",{source:hero.id,skill:0,rank,proxy:dummy.id,evaluation:entry.evaluation,atUs});
}

function spellVictim(match,hero,unit){
 return unit.hp>0&&unit.team!==hero.team&&unit.kind!=="structure"&&!unit.invulnerable&&!isMagicImmune(match,unit)&&isOrganicUnit(match,unit)&&!isLocustUnit(match,unit);
}

function launchRocket(match,hero,entry,atUs){
 const current=state(hero),definition=ability(match,0),level=definition.levels[entry.rank-1],source=match.units.get(entry.proxy);
 const index=entry.launches++;
 entry.nextLaunchUs+=Math.max(20000,100000-(entry.rank-1)*10000);
 if(!source)return;
 const sample=()=>match.random(0,65535)/65536;
 const radius=level.aoe*fixed,angle=2*Math.PI*(entry.rotation/65536+(level.missiles-1-index)/(level.missiles-1));
 const y=entry.y+Math.round(radius*((index?Math.sin(angle)*0.5:0)+(sample()-0.5)*0.2));
 const x=entry.x+Math.round(radius*((index?Math.cos(angle)*0.5:0)+(sample()-0.5)*0.2));
 const distance=Math.hypot(x-source.x,y-source.y);
 const travelUs=Math.max(1,Math.min(maximumRocketTravelUs,Math.round(distance*1000000/(fixed*minimumRocketSpeed))));
 const impactUs=atUs+travelUs;
 if(!index){
  entry.rotation=match.random(0,65535);
  entry.contactUs=impactUs;
  entry.nextRocketUs=impactUs+firstDamageDelayUs;
 }
 const art=definition.rockets.art;
 current.missiles.push({serial:++current.serial,x,y,sourceX:source.x,sourceY:source.y,beginUs:atUs,impactUs,untilUs:impactUs+art.nativeSequences.death.durationMs*1000});
 match.emit("tinyAvalancheMissile",{source:hero.id,skill:0,rank:entry.rank,index,proxy:entry.proxy,x,y,atUs,impactUs});
}

function updateOccupants(match,hero,entry){
 const definition=ability(match,0),level=definition.levels[entry.rank-1],members=[];
 for(const unit of ordered(match)){
  if(!within(entry,unit,level.aoe)||!spellVictim(match,hero,unit)||!ground(match,unit))continue;
  members.push(unit.id);
  if(entry.members.includes(unit.id))continue;
  const buff=definition.rockets.buff,duration=heroClass(unit)?level.stunMs:level.unitStunMs;
  if(applyStun(match,unit,duration,buff.id)&&!match.data.statuses?.[buff.id]){
   const current=state(hero);
   current.effects=current.effects.filter(value=>value.kind!=="stun"||value.target!==unit.id);
   effect(match,hero,0,"stun",buff,unit,unit.id,"stand",duration);
  }
 }
 entry.members=members;
}

function rocketContact(match,hero,entry,atUs){
 entry.active=true;
 updateOccupants(match,hero,entry);
 match.emit("tinyAvalancheContact",{source:hero.id,skill:0,rank:entry.rank,proxy:entry.proxy,atUs});
}

function rocketPulse(match,hero,entry,atUs){
 const definition=ability(match,0),level=definition.levels[entry.rank-1],source=match.units.get(entry.proxy),hits=[];
 entry.pulse++;entry.nextRocketUs+=level.rocketPeriodUs;
 if(source){
  updateOccupants(match,hero,entry);
  for(const id of entry.members){
   const unit=match.units.get(id);
   const amount=match.damage(source,unit,level.damageHundredths,"magic",{creditHero:hero.id,attackType:"ATTACK_TYPE_NORMAL"});
   hits.push({target:unit.id,amount});
  }
 }
 match.emit("tinyAvalanchePulse",{source:hero.id,skill:0,rank:entry.rank,pulse:entry.pulse,proxy:entry.proxy,hits,atUs});
}

function avalanche(match,hero,order,level){
 const current=state(hero),definition=ability(match,0),dummy=proxy(match,hero,hero,definition.rockets,level.rank);
 const point=worldPoint(order.x,order.y),entry={...point,serial:++current.serial,rank:level.rank,proxy:dummy.id,evaluation:0,pulse:0,nextUs:now(match),launches:0,nextLaunchUs:now(match),active:false,members:[],rotation:0};
 current.avalanches.push(entry);
 launchRocket(match,hero,entry,now(match));
 if(definition.immediate)airborneEvaluation(match,hero,entry,now(match));
}

function scriptTarget(match,unit,definition){
 return unit.hp>0&&!hasUnitAbility(match,unit,definition.excludedMarker)&&!isLocustUnit(match,unit)&&(!ancient(match,unit)||definition.ancientExceptions.includes(rawType(match,unit)));
}

function passengers(match,hero){
 const definition=ability(match,1);
 return ordered(match).filter(unit=>unit!==hero&&unit.kind!=="structure"&&within(hero,unit,definition.grabRadius)&&scriptTarget(match,unit,definition)&&!definition.excludedTargets.includes(rawType(match,unit))&&match.visibleTo(hero.team,unit));
}

function destination(match,hero,target){
 if(!target||target===hero||target.hp<=0||target.invulnerable||ancient(match,target)||!ground(match,target)||isLocustUnit(match,target)||!match.visibleTo(hero.team,target))return false;
 return (target.ownerActor??target.actor)!==hero.actor;
}

function selectPassenger(match,hero,order){
 const group=passengers(match,hero);
 if(!group.length){
  match.emit("tinyTossRejected",{source:hero.id,skill:1,reason:"candidate",message:ability(match,1).messages.candidate});
  return false;
 }
 order.tinyPassenger=group[match.random(0,group.length-1)].id;
 return true;
}

function toss(match,hero,order){
 const definition=ability(match,1),current=state(hero),rider=match.units.get(order.tinyPassenger),target=match.resolveCastTarget(order.target);
 if(!rider||!target)return;
 const serial=++current.serial,token="tiny:"+hero.id+":"+serial;
 const destination=target.itemId!==undefined?{target:0,itemTarget:target.id}:{target:target.id};
 const entry={serial,token,passenger:rider.id,...destination,x:target.x,y:target.y,evaluation:0,begin:match.frame,nextUs:now(match)+definition.periodUs};
 current.tosses.push(entry);
 match.retainScriptUnit(rider.id,token);
 if(entry.target)match.retainScriptUnit(entry.target,token);
 applyPause(match,rider,{token,source:hero.id,ability:definition.id});
 rider.pathingDisabled=true;match.unitBodies.invalidate();
 setInteger(rider,definition.airborneKey,1);
 match.emit("tinyToss",{source:hero.id,skill:1,passenger:rider.id,...destination,x:entry.x,y:entry.y,animationIndex:definition.animationIndex});
}

function releaseRider(match,hero,entry,rider,point){
 const current=state(hero),definition=ability(match,1);
 if(!definition.heightExceptions.includes(rawType(match,rider)))setFlyHeight(match,rider,defaultFlyHeight(match,rider));
 removePause(match,rider,entry.token);
 rider.pathingDisabled=false;match.unitBodies.invalidate();
 if(rider.hp>0)match.transport(rider,point.x,point.y);
 else match.forcePosition(rider,point.x,point.y);
 setInteger(rider,definition.airborneKey,2);
 current.ripples.push({serial:entry.serial,x:point.x,y:point.y,begin:match.frame,until:match.frame+ticks(definition.ripple.durationMs)});
 effect(match,hero,1,"landing",definition.landing,rider);
 const rank=hero.skills[1],raw=definition.levels[rank-1].damageHundredths;
 const growth=hero.skills[3]+Number(upgraded(match,hero));
 const riderRawHundredths=rider.team===hero.team?0:Math.floor(raw*(definition.baseBasisPoints+definition.growBasisPoints*growth)/10000);
 const riderAmount=riderRawHundredths?match.damage(hero,rider,riderRawHundredths,"magic",definition.damageProfile):0;
 match.killTreesInSquare(point.x,point.y,definition.treeRadius);
 const hits=[];
 for(const unit of ordered(match)){
  if(unit.team===hero.team||!within(point,unit,definition.levels[rank-1].aoe)||!scriptTarget(match,unit,definition))continue;
  const rawHundredths=unit.kind==="structure"?Math.floor(raw/definition.buildingDivisor):raw;
  const amount=match.damage(hero,unit,rawHundredths,"magic",definition.damageProfile);
  hits.push({target:unit.id,rawHundredths,amount});
 }
 match.emit("tinyLanding",{source:hero.id,skill:1,rank,passenger:rider.id,target:entry.target,...(entry.itemTarget?{itemTarget:entry.itemTarget}:null),x:point.x,y:point.y,riderRawHundredths,riderAmount,hits});
}

function flightStep(match,hero,entry){
 const definition=ability(match,1),rider=match.units.get(entry.passenger),destinationUnit=match.units.get(entry.target);
 const point=destinationUnit&&within(entry,destinationUnit,definition.followRadius)?{x:destinationUnit.x,y:destinationUnit.y}:{x:entry.x,y:entry.y};
 entry.evaluation++;entry.nextUs+=definition.periodUs;
 if(!rider||entry.evaluation>=definition.evaluations){
  if(rider)releaseRider(match,hero,entry,rider,point);
  match.releaseScriptUnit(entry.passenger,entry.token);
  if(entry.target)match.releaseScriptUnit(entry.target,entry.token);
  entry.complete=true;
  return;
 }
 const remaining=definition.evaluations-entry.evaluation;
 const x=rider.x+Math.round((point.x-rider.x)/remaining),y=rider.y+Math.round((point.y-rider.y)/remaining);
 if(!definition.heightExceptions.includes(rawType(match,rider)))setFlyHeight(match,rider,definition.heightPeak-(entry.evaluation-definition.apex)**2);
 if(rider.hp<=0)match.forcePosition(rider,x,y);
 else{
  rider.x=x;rider.y=y;match.unitBodies.invalidate();match.vision.updated=-1;match.vision.cached=null;
 }
}

function grow(match,hero){
 const current=state(hero),definition=ability(match,3),rank=hero.skills[3],level=definition.levels[rank-1];
 if(!current.grow){
  const dummy=match.spawnSummoned(hero,definition.proxy,[0,0],{ability:definition.id,controllable:false});
  dummy.idleAggro=false;
  current.grow={proxy:dummy.id,refresh:match.frame+ticks(definition.refreshMs),scale:level.modelScaleBasisPoints};
 }
 const growth=current.grow,dummy=match.units.get(growth.proxy);
 if(dummy){
  dummy.skillState??={};dummy.skillState.nativeAbilityLevels={[level.aura]:1};
  dummy.nativeAbilities=[level.aura];
 }
 hero.skillState.buffs=(hero.skillState.buffs??[]).filter(id=>!definition.levels.some(value=>value.buff.id===id));
 hero.skillState.buffs.push(level.buff.id);
 growth.rank=rank;
 match.emit("tinyGrow",{source:hero.id,skill:3,rank,ability:level.aura,proxy:growth.proxy});
}

function updateGrowth(match,hero,current){
 const definition=ability(match,3),growth=current.grow;
 if(growth&&growth.refresh<=match.frame){
  growth.refresh+=ticks(definition.refreshMs);
  if(hero.hp>100)growth.scale=definition.levels[growth.rank-1].modelScaleBasisPoints;
 }
 if(hero.hp<=0||!upgraded(match,hero)){
  if(hero.animationOverride?.tiny)delete hero.animationOverride;
  return;
 }
 if(hero.animationOverride&&!hero.animationOverride.tiny&&hero.animationOverride.until>match.frame)return;
 const action=["stand","walk","attack","spell"].includes(hero.action)?hero.action:"stand";
 const sequence=action+" "+definition.scepter.properties;
 if(hero.animationOverride?.sequence!==sequence||hero.animationOverride?.actionAt!==hero.actionAt){
  hero.animationOverride={tiny:true,sequence,actionAt:hero.actionAt,begin:match.frame,until:Number.MAX_SAFE_INTEGER,loop:action==="stand"||action==="walk"};
 }
}

function craggy(match,hero,attacker){
 const definition=ability(match,2),rank=hero.skills[2],level=definition.levels[rank-1],roll=match.random(1,100);
 if(roll>level.chancePercent||squared(hero,attacker)>=(definition.rangeExclusive*fixed)**2)return;
 const dummy=proxy(match,hero,attacker,definition.bolt,rank);
 const duration=heroClass(attacker)?level.stunMs:level.unitStunMs;
 const applied=spellVictim(match,hero,attacker)&&applyStun(match,attacker,duration,definition.bolt.buff.id);
 let amount=0;
 if(applied){
  effect(match,hero,2,"bolt",definition.bolt.art,attacker,attacker.id,"death");
  amount=match.damage(dummy,attacker,level.damageHundredths,"magic",{attackType:"ATTACK_TYPE_NORMAL",creditHero:hero.id});
 }
 match.emit("tinyCraggy",{source:hero.id,target:attacker.id,skill:2,rank,roll,duration,applied,amount,proxy:dummy.id});
}

function timers(match,hero,current){
 const definition=ability(match,0);
 for(const wave of current.avalanches)if(wave.active&&wave.pulse<definition.levels[wave.rank-1].rocketPulses)updateOccupants(match,hero,wave);
 while(true){
  let due=now(match)+1,entry,process;
  for(const toss of current.tosses)if(!toss.complete&&toss.nextUs<due){due=toss.nextUs;entry=toss;process=flightStep;}
  for(const wave of current.avalanches){
   const level=definition.levels[wave.rank-1];
   if(wave.launches<level.missiles&&wave.nextLaunchUs<due){due=wave.nextLaunchUs;entry=wave;process=launchRocket;}
   if(!wave.active&&wave.contactUs<due){due=wave.contactUs;entry=wave;process=rocketContact;}
   if(wave.pulse<level.rocketPulses&&wave.nextRocketUs<due){due=wave.nextRocketUs;entry=wave;process=rocketPulse;}
   if(wave.evaluation<definition.evaluations&&wave.nextUs<due){due=wave.nextUs;entry=wave;process=airborneEvaluation;}
  }
  if(!entry)break;
  process(match,hero,entry,due);
 }
 current.tosses=current.tosses.filter(value=>!value.complete);
 current.avalanches=current.avalanches.filter(value=>value.evaluation<definition.evaluations||value.pulse<definition.levels[value.rank-1].rocketPulses);
 current.missiles=current.missiles.filter(value=>value.untilUs>now(match));
 current.effects=current.effects.filter(value=>value.until>match.frame);
 current.ripples=current.ripples.filter(value=>value.until>match.frame);
}

function visuals(match,hero){
 const current=hero.skillState?.tiny;
 if(!current)return [];
 const avalanche=ability(match,0),toss=ability(match,1),ripple=toss.ripple,rows=[];
 const art={stun:avalanche.rockets.buff,landing:toss.landing,bolt:ability(match,2).bolt.art,cleave:ability(match,3).scepter.cleaveEffect};
 for(const entry of current.missiles){
  const landed=now(match)>=entry.impactUs;
  const t=landed?1:(now(match)-entry.beginUs)/(entry.impactUs-entry.beginUs);
  const x=entry.sourceX+Math.round((entry.x-entry.sourceX)*t),y=entry.sourceY+Math.round((entry.y-entry.sourceY)*t);
  const sequence=landed?"death":"stand",beginUs=landed?entry.impactUs:entry.beginUs;
  rows.push({kind:landed?"ground":"projectile",key:"tiny:"+hero.id+":missile:"+entry.serial+":"+sequence,source:hero.id,target:0,skill:0,model:avalanche.rockets.art.model,sequence,loop:!landed,x,y,height:Math.round(avalanche.proxy.weaponVisual.launchZ*(1-t)),begin:Math.floor(beginUs/frameUs),until:Math.ceil(entry.untilUs/frameUs),allowDead:true});
 }
 for(const entry of current.effects){
  const model=art[entry.kind],target=match.units.get(entry.target);
  const stun=entry.kind==="stun";
  if(stun&&(!target||target.hp<=0||target.stunBuff!==model.id||target.stunBuffUntil<=match.frame))continue;
  rows.push({kind:target?"attachment":"ground",key:"tiny:"+hero.id+":effect:"+entry.serial,source:hero.id,target:target?.id??0,skill:entry.slot,model:model.model,attachment:model.attachment,sequence:entry.sequence,begin:entry.begin,until:entry.until,x:entry.x,y:entry.y,loop:stun,allowDead:!stun});
 }
 for(const entry of current.tosses){
  rows.push({kind:"attachment",key:"tiny:"+hero.id+":flight:"+entry.serial,source:hero.id,target:entry.passenger,skill:1,model:toss.flight.model,attachment:toss.flight.attachment,sequence:toss.flight.sequence,begin:entry.begin,until:entry.begin+Math.ceil(toss.periodUs*toss.evaluations/frameUs),loop:false});
 }
 for(const entry of current.ripples){
  rows.push({kind:"terrain-ripple",key:"tiny:"+hero.id+":landing:"+entry.serial,source:hero.id,skill:1,x:entry.x,y:entry.y,begin:entry.begin,until:entry.until,durationMs:ripple.durationMs,radius:ripple.endRadius,depth:ripple.depth,count:ripple.count,spaceWave:2*ripple.endRadius/ripple.waveWidth,timeWave:2*ripple.count,startRatio:ripple.startRadius/ripple.endRadius,limitNegative:true});
 }
 return rows;
}

export const tinyKit={
 target(slot){return ["point","unit","passive","passive"][slot];},
 canCast(match,hero,slot,target){return slot===0||slot===1&&destination(match,hero,target);},
 canCastItem(match,hero,slot,drop){
  return slot===1&&ability(match,1).runeIds.includes(drop.itemId)&&match.visibleTo(hero.team,{...drop,team:-2});
 },
 onCastStart(match,hero,order){return order.arg!==1||selectPassenger(match,hero,order);},
 onCast(match,hero,order,level){
  if(order.arg===0)avalanche(match,hero,order,level);
  if(order.arg===1)toss(match,hero,order);
 },
 onLearn(match,hero,slot){
  if(slot===3&&!hero.illusion&&!hero.isIllusion)grow(match,hero);
 },
 onTick(match,hero){
  const current=hero.skillState?.tiny;
  if(!current&&!upgraded(match,hero))return;
  updateGrowth(match,hero,current??state(hero));
  if(current)timers(match,hero,current);
 },
 unitDefinition(match,hero,base){
  const grow=ability(match,3),level=grow.levels[hero.skills[3]-1],scepter=upgraded(match,hero)?grow.scepter:null;
  if(!level&&!scepter)return base;
  return {...base,moveSpeed:base.moveSpeed+(level?.moveSpeed??0),attackDice:{...base.attackDice,base:base.attackDice.base+(level?.damage??0)},tinyIllusionScaleBasisPoints:level?.modelScaleBasisPoints??10000,...(scepter?{id:scepter.alternate,range:scepter.range,nativeAbilityIds:[...base.nativeAbilityIds,scepter.book],animationProperties:[scepter.properties]}:{})};
 },
 modifyUnitStats(match,hero,target,stats){
  if(!target.illusion&&!target.isIllusion)return stats;
  const scale=target.definition?.tinyIllusionScaleBasisPoints;
  return scale?{...stats,modelScaleBasisPoints:Math.max(scale,stats.modelScaleBasisPoints??10000)}:stats;
 },
 modifyStats(match,hero,stats){
  const grow=ability(match,3).levels[hero.skills[3]-1],armor=ability(match,2).levels[hero.skills[2]-1]?.armorHundredths??0;
  const output={...stats,armor100:stats.armor100+armor};
  if(!grow)return output;
  const base=match.data.heroes.tiny,items=match.itemRules.effects(hero);
  const attack=Math.max(2000,10000+stats.AGI*100+(items.attackSpeedBasisPoints??0)+speedModifiers(hero,match.frame).attack-slowModifiers(hero,match.frame).attack-grow.attackSlowBasisPoints);
  output.windup=Math.max(1,ticks(Math.round(base.baseAttackPointMs*10000/attack)));
  output.interval=Math.max(2,ticks(Math.round(base.baseAttackTimeMs*10000/attack)));
  output.modelScaleBasisPoints=hero.skillState?.tiny?.grow?.scale??grow.modelScaleBasisPoints;
  return output;
 },
 onAttackStart(match,source,target){
  if(target.key==="tiny"&&target.skills?.[2]&&!target.illusion&&!target.isIllusion)craggy(match,target,source);
 },
 onAttackRoll(match,hero,target,hit){
  if(hero.team===target.team||target.kind!=="structure"||!upgraded(match,hero))return;
  const definition=ability(match,3).scepter,rawAttack=hit.amount;
  hit.amount=Math.round(rawAttack*definition.structureBasisPoints/10000);
  match.emit("tinyDemolish",{source:hero.id,target:target.id,skill:3,rawAttack,modified:hit.amount});
 },
 onAttackHit(match,hero,target,hit){
  if(hero.team===target.team||target.kind==="structure"||!upgraded(match,hero))return;
  const definition=ability(match,3).scepter;
  for(const unit of ordered(match)){
   if(unit===target||unit.team===hero.team||unit.hp<=0||unit.invulnerable||unit.kind==="structure"||!within(target,unit,definition.cleaveRadius)||!ground(match,unit)||isLocustUnit(match,unit))continue;
   const amount=match.damage(hero,unit,Math.floor(hit.amount*definition.cleaveBasisPoints/10000),"cleave");
   effect(match,hero,3,"cleave",definition.cleaveEffect,unit,unit.id);
   match.emit("tinyCleave",{source:hero.id,target:unit.id,skill:3,rawAttack:hit.amount,amount});
  }
 },
 aiOrder(match,hero,target){
  if(!target||target.team===hero.team||target.kind==="structure"||!match.visibleTo(hero.team,target))return null;
  if(match.canCast(hero,0)&&within(hero,target,match.rank(hero,0).castRange))return {type:"groundCast",actor:hero.actor,arg:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  if(match.canCast(hero,1,target)&&within(hero,target,match.rank(hero,1).castRange)&&passengers(match,hero).length)return {type:"cast",actor:hero.actor,arg:1,target:target.id};
  return null;
 },
 visuals,
};
