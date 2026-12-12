import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune}from "../spell-protection.mjs";
import {isPaused,isHexed,setFlyHeight}from "../status.mjs";
import {changeNativeAttributes,changeNativeIntelligence,nativeAttributeAdjustments}from "../native-attributes.mjs";

const key="slark";
const frameUs=50000;

function state(hero){
 hero.skillState??={};
 return hero.skillState.slark??={serial:0,pact:null,pounce:null,leashes:[],marks:[],watches:[],pending:[],transfers:[],guardUntil:0,passive:null,dance:null,visuals:[]};
}

function ability(match,slot){return match.data.abilities[match.data.heroes[key].abilities[slot]];}
function now(match){return match.frame*frameUs;}
function squared(a,b){const x=a.x-b.x,y=a.y-b.y;return x*x+y*y;}
function within(a,b,radius){return squared(a,b)<=(radius*fixed)**2;}
function integer(unit,id){return unit.skillState?.nativeIntegers?.[id]??unit.nativeIntegers?.[id]??0;}
function save(unit,id,value){
 unit.skillState??={};unit.skillState.nativeIntegers??={};
 unit.skillState.nativeIntegers[id]=value;
}

function addBuff(unit,id){
 unit.skillState??={};unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}
function removeIds(unit,ids){
 for(const container of [unit,unit.skillState])if(container){
  for(const name of ["buffs","nativeBuffs","abilities","nativeAbilities"]){
   const values=container[name];
   if(Array.isArray(values))container[name]=values.filter(id=>!ids.has(id));
   else if(values&&typeof values==="object")for(const id of Object.keys(values))if(ids.has(id))delete values[id];
  }
  if(container.nativeAbilityLevels)for(const id of ids)delete container.nativeAbilityLevels[id];
 }
}
function addAbility(unit,id){
 unit.skillState??={};unit.skillState.nativeAbilityLevels??={};unit.nativeAbilities??=[];
 if(!unit.nativeAbilities.includes(id))unit.nativeAbilities.push(id);
 unit.skillState.nativeAbilityLevels[id]=1;
}
function victim(match,hero,unit,definition,heroOnly){
 if(unit.team===hero.team||unit.hp<=0||unit.hidden||unit.kind==="structure")return false;
 const raw=match.blueprint(unit),types=raw.unitTypes??[];
 if(types.includes("structure")||isLocustUnit(match,unit)||hasUnitAbility(match,unit,definition.targetFilter.marker))return false;
 if((types.includes("ancient")||unit.ancient)&&!definition.targetFilter.ancientExceptions.includes(raw.id))return false;
 return !heroOnly||(unit.kind==="hero"||types.includes("hero"))&&!isMagicImmune(match,unit);
}
function visual(match,hero,slot,durationMs){
 const current=state(hero),definition=ability(match,slot);
 const record={serial:++current.serial,slot,x:hero.x,y:hero.y,begin:match.frame,release:match.frame+ticks(durationMs),lifeBuff:definition.timedLifeBuff??""};
 current.visuals.push(record);return record.serial;
}

function purge(match,hero,definition){
 const ids=new Set(definition.purgeIds);
 if(match.players.some(unit=>unit&&match.blueprint(unit).id===definition.dynamicHero)){
  for(const id of definition.dynamicIds)ids.add(id);
  ids.add(definition.dynamicBuff);
 }
 const intrinsic=match.blueprint(hero).nativeAbilityIds??[];
 for(const id of intrinsic)if(ids.has(id)&&!hero.removedNativeAbilities?.includes(id)){
  hero.removedNativeAbilities??=[];hero.removedNativeAbilities.push(id);
 }
 removeIds(hero,ids);
 if(ids.has(hero.stunBuff)){hero.stunUntil=0;hero.stunBuffUntil=0;delete hero.stunBuff;}
 if(ids.has(hero.sleepBuff)){hero.sleepUntil=0;delete hero.sleepBuff;}
 for(const name of ["slows","armorBonuses","attackBonuses","attackPercentBonuses","speedBonuses","roots","hexes","sleeps","taunts","silences","disarms","blinds"]){
  const leases=hero.skillState[name];
  if(leases)hero.skillState[name]=leases.filter(entry=>!ids.has(entry.ability)&&!ids.has(entry.buff)&&!ids.has(entry.stackGroup));
 }
}

function pulse(match,hero,entry){
 const definition=ability(match,0),rank=definition.levels[hero.skills[0]-1],targets=[];
 entry.index++;
 if(entry.index===1)visual(match,hero,0,definition.timedLifeMs);
 const point={x:hero.x,y:hero.y};
 const candidates=[...match.units.values()].filter(unit=>within(point,unit,definition.radius)&&victim(match,hero,unit,definition,false)).sort((a,b)=>a.id-b.id);
 for(const unit of candidates){
  targets.push(unit.id);
  match.damage(hero,unit,rank.damageHundredths,"magic",definition.damageProfile);
 }
 let selfRaw=rank.selfHundredths;
 if(hero.hp*10000<=selfRaw*definition.lifeRatioBasisPoints)selfRaw=Math.max(0,Math.round(hero.hp*10000/definition.lifeRatioBasisPoints)-definition.paddingHundredths);
 const selfAmount=match.damage(hero,hero,selfRaw,"magic",definition.damageProfile);
 const cleanse=entry.index>=definition.firstPurge;
 if(cleanse)purge(match,hero,definition);
 match.emit("slarkPactPulse",{source:hero.id,skill:0,rank:rank.rank,index:entry.index,rawHundredths:rank.damageHundredths,selfRaw,selfAmount,targets,cleanse});
 if(entry.index>=definition.pulses)state(hero).pact=null;
 else entry.next+=ticks(definition.periodMs);
}

function clip(point,bounds){
 return {x:Math.max(bounds[0]*fixed,Math.min(bounds[2]*fixed,point.x)),y:Math.max(bounds[1]*fixed,Math.min(bounds[3]*fixed,point.y))};
}
function projected(entry,distance){
 return {x:entry.x+Math.round(distance*fixed*entry.dx/1000000),y:entry.y+Math.round(distance*fixed*entry.dy/1000000)};
}
function pounce(match,hero,rank){
 const definition=ability(match,1),current=state(hero),angle=hero.facing/1000;
 const entry={x:hero.x,y:hero.y,facing:hero.facing,dx:Math.round(Math.cos(angle)*1000000),dy:Math.round(Math.sin(angle)*1000000),nextUs:now(match)+definition.periodUs,rank:rank.rank,evaluations:0};
 entry.destination=clip(projected(entry,definition.distance),definition.bounds);
 current.pounce=entry;
 hero.pathingDisabled=true;hero.idleAggro=false;
 addAbility(hero,definition.markerAbility);
 match.unitBodies.invalidate();
}
function resetJump(match,hero,entry){
 hero.pathingDisabled=false;hero.skillState.nativeTimeScaleMilli=1000;
 hero.idleAggro=true;hero.facing=entry.facing;
 delete hero.animationOverride;
 setFlyHeight(match,hero,0);
 removeIds(hero,new Set([ability(match,1).markerAbility]));
 state(hero).pounce=null;
 match.unitBodies.invalidate();
}
function tether(match,hero,target,entry,atUs){
 const definition=ability(match,1),rank=definition.levels[entry.rank-1],current=state(hero);
 const untilUs=atUs+definition.leashDurationMs*1000;
 const leash={serial:++current.serial,target:target.id,x:hero.x,y:hero.y,tx:target.x,ty:target.y,begin:match.frame,untilUs,nextUs:atUs+definition.leashPeriodUs};
 current.leashes.push(leash);
 save(target,definition.leashKey,1);
 current.marks.push({target:target.id,until:match.frame+ticks(definition.markerDurationMs)});
 const amount=match.damage(hero,target,rank.damageHundredths,"magic",definition.damageProfile);
 if(hero.hp>0&&target.hp>0&&match.canAttack(hero,target,true)&&match.visibleTo(hero.team,target))match.executeCommand({actor:hero.actor,type:"attack",target:target.id});
 match.emit("slarkPounceHit",{source:hero.id,target:target.id,skill:1,rank:rank.rank,amount,atUs,untilUs});
}
function advancePounce(match,hero,entry){
 const definition=ability(match,1);
 while(entry.nextUs<=now(match)){
  const atUs=entry.nextUs;
  entry.nextUs+=definition.periodUs;entry.evaluations++;
  const point=projected(entry,definition.step*entry.evaluations),bounded=clip(point,definition.bounds);
  const remaining=Math.round(Math.sqrt(squared(point,entry.destination))),distance=definition.distance*fixed;
  const arch=Math.max(0,Math.min(distance-remaining,remaining));
  if(entry.evaluations===1||remaining*2<distance){
   hero.animationOverride={begin:match.frame,until:match.frame+ticks(Math.ceil(definition.periodUs*(definition.evaluationLimit+1)/1000)),sequence:definition.sequence};
   hero.skillState.nativeTimeScaleMilli=definition.timeScaleMilli;
  }
  setFlyHeight(match,hero,arch*definition.height*2/distance);
  match.forcePosition(hero,bounded.x,bounded.y);hero.facing=entry.facing;
  let target=null;
  for(const unit of match.units.values()){
   if(within(point,unit,definition.radius)&&victim(match,hero,unit,definition,true)&&(!target||unit.id<target.id))target=unit;
  }
  if(remaining<definition.endDistance*fixed||target||entry.evaluations>definition.evaluationLimit){
   resetJump(match,hero,entry);
   const trees=match.killTreesInSquare(hero.x,hero.y,definition.treeHalfExtent);
   match.emit("slarkPounceEnd",{source:hero.id,target:target?.id??0,skill:1,atUs,evaluations:entry.evaluations,trees,x:hero.x,y:hero.y});
   if(target&&!isMagicImmune(match,target))tether(match,hero,target,entry,atUs);
   break;
  }
 }
}
function advanceLeash(match,hero,entry){
 const definition=ability(match,1),target=match.units.get(entry.target);
 if(!target||target.hp<=0)return false;
 while(entry.nextUs<=now(match)){
  const atUs=entry.nextUs;
  entry.nextUs+=definition.leashPeriodUs;
  if(atUs>entry.untilUs||isMagicImmune(match,target)||!within({x:entry.tx,y:entry.ty},target,definition.breakDistance))return false;
  entry.tx=target.x;entry.ty=target.y;
  const limit=definition.leashRadius*fixed,distanceSquared=squared(entry,target);
  if(distanceSquared>limit*limit){
   const ratio=limit/Math.sqrt(distanceSquared);
   match.forcePosition(target,entry.x+Math.round((target.x-entry.x)*ratio),entry.y+Math.round((target.y-entry.y)*ratio));
  }
 }
 return true;
}

function watchAttack(match,hero,target){
 const current=hero.skillState?.slark;
 if(!current?.shiftRegistered||current.guardUntil>match.frame||target.kind!=="hero"||target.team===hero.team)return;
 const definition=ability(match,2),rank=definition.levels[hero.skills[2]-1];
 if(!rank||match.blueprint(target).id===definition.excludedType)return;
 save(hero,definition.guardKey,1);current.guardUntil=match.frame+ticks(rank.guardMs);
 current.watches.push({target:target.id,until:match.frame+ticks(definition.watchMs)});
}
function noteDamage(match,hero,target){
 const current=hero.skillState?.slark;
 if(!current?.watches.length)return;
 current.watches=current.watches.filter(entry=>{
  if(entry.until<=match.frame)return false;
  if(entry.target!==target.id)return true;
  current.pending.push({target:entry.target,atUs:now(match)+ability(match,2).delayMs*1000});
  return false;
 });
}
function changeVictim(match,target,values,direction){
 const hpBefore=target.hp,delta=values.STR*direction*match.blueprint(target).hpPerStrength*100;
 if(!changeNativeAttributes(target,{STR:values.STR*direction,AGI:values.AGI*direction})||!changeNativeIntelligence(match,target,values.INT*direction))throw Error("Essence Shift native attribute change rejected");
 target.maxHp=Math.max(100,target.maxHp+delta);
 target.hp=hpBefore<=0?0:Math.min(target.maxHp,Math.max(Math.min(100,hpBefore),hpBefore+delta));
}
function takeAttributes(match,hero,target,atUs){
 if(!target||target.hp<=0||hero.hp<=0)return;
 const definition=ability(match,2),row=match.blueprint(target),rank=definition.levels[hero.skills[2]-1];
 if(!rank||!definition.heroTypes.includes(row.id))return;
 const attrs=nativeAttributeAdjustments(target);
 const values={};
 for(const name of ["STR","AGI","INT"]){
  const base=row.attributesLevel1[name]+Math.floor((target.level-1)*row.attributeGainHundredths[name]/100)+attrs[name];
  values[name]=Math.min(definition.takePerAttribute,Math.max(0,base-definition.minimumBase));
 }
 const gained=values.STR+values.AGI+values.INT;
 if(!gained)return;
 changeNativeAttributes(hero,{AGI:gained});
 changeVictim(match,target,values,-1);
 const until=Math.ceil((atUs+rank.durationMs*1000)/frameUs);
 state(hero).transfers.push({target:target.id,until,gained,values,sourceReturned:false,targetReturned:false});
 match.emit("slarkShift",{source:hero.id,target:target.id,skill:2,rank:rank.rank,gained,values,until,atUs});
}
function returnTransfer(match,hero,entry,dead){
 const target=match.units.get(entry.target),expired=entry.until<=match.frame;
 if(!entry.sourceReturned&&(expired||dead===hero)){
  changeNativeAttributes(hero,{AGI:-entry.gained});
  entry.sourceReturned=true;
 }
 if(!entry.targetReturned&&(expired||dead===target||!target)){
  if(target)changeVictim(match,target,entry.values,1);
  entry.targetReturned=true;
 }
 return !(entry.sourceReturned&&entry.targetReturned);
}
function updateTransfers(match,hero,current){
 if(current.guardUntil&&current.guardUntil<=match.frame){
  save(hero,ability(match,2).guardKey,2);current.guardUntil=0;
 }
 if(current.watches.length)current.watches=current.watches.filter(entry=>entry.until>match.frame&&match.units.has(entry.target));
 if(current.pending.length)current.pending=current.pending.filter(entry=>{
  if(entry.atUs>now(match))return true;
  takeAttributes(match,hero,match.units.get(entry.target),entry.atUs);
  return false;
 });
 if(current.transfers.length)current.transfers=current.transfers.filter(entry=>returnTransfer(match,hero,entry));
}

function setPassive(match,hero,rank){
 const current=state(hero),passive=current.passive;
 if(!passive||passive.rank===rank)return;
 const definition=ability(match,3),old=definition.levels[passive.rank-1];
 if(old){
  removeIds(hero,new Set([old.book,...old.abilities,definition.moveBuff.id,definition.regenBuff.id]));
  hero.skillState.speedBonuses=hero.skillState.speedBonuses.filter(item=>item.ability!==old.book);
 }
 passive.rank=rank;
 if(rank){
  const value=definition.levels[rank-1];
  for(const id of [value.book,...value.abilities])addAbility(hero,id);
  addBuff(hero,definition.moveBuff.id);addBuff(hero,definition.regenBuff.id);
  hero.skillState.speedBonuses??=[];
  hero.skillState.speedBonuses.push({source:hero.id,ability:value.book,buff:definition.moveBuff.id,moveBasisPoints:value.moveBasisPoints,until:Number.MAX_SAFE_INTEGER,positive:true});
 }
 match.emit("slarkShadowPassive",{source:hero.id,skill:3,rank});
}
function sampleVisibility(match,hero,source){
 const passive=hero.skillState?.slark?.passive;
 if(!passive||hero.hp<=0)return;
 const definition=ability(match,3);
 if(source&&(source.kind==="neutral"||source.kind==="roshan"||source.ownerPlayer===definition.neutralPlayer)){
  setPassive(match,hero,0);
  passive.blockedUntil=match.frame+ticks(definition.neutralBlockMs);
  return;
 }
 if(passive.blockedUntil>match.frame)return;
 const shadow=integer(hero,definition.hiddenKey)===1||integer(hero,definition.otherHiddenKey)===1;
 const visible=(!shadow&&match.visibleTo(1-hero.team,hero))||hasUnitAbility(match,hero,definition.doomBuff);
 if(visible){
  passive.unseenMs=0;
  if(passive.rank)passive.seenMs+=definition.periodMs;
  if(passive.seenMs>definition.thresholdMs){passive.seenMs=0;setPassive(match,hero,0);}
 }else{
  passive.seenMs=0;
  if(passive.rank!==hero.skills[3])passive.unseenMs+=definition.periodMs;
  if(passive.unseenMs>definition.thresholdMs){passive.unseenMs=0;setPassive(match,hero,hero.skills[3]);}
 }
}
function beginDance(match,hero){
 const definition=ability(match,3),current=state(hero);
 const until=match.frame+ticks(definition.durationMs),fade=match.frame+ticks(definition.fadeMs);
 current.dance={until,fade,nextUs:now(match)+definition.followUs,observations:0,visual:visual(match,hero,3,definition.durationMs+2*definition.followUs/1000)};
 save(hero,definition.hiddenKey,1);
 hero.skillState.invisibility??=[];
 for(const id of definition.invisibilityIds){
  addAbility(hero,id);
  hero.skillState.invisibility.push({source:hero.id,ability:id,until,enabled:false,hiddenFromTrueSight:true});
 }
 match.disjoint(hero);
 match.emit("slarkShadowDance",{source:hero.id,skill:3,until,fade,form:definition.form.id});
}
function liftDance(match,hero){
 const ids=new Set(ability(match,3).invisibilityIds);
 removeIds(hero,ids);
 hero.skillState.invisibility=hero.skillState.invisibility.filter(value=>!ids.has(value.ability));
}
function endDance(match,hero){
 const current=state(hero),definition=ability(match,3),dance=current.dance;
 if(!dance)return;
 liftDance(match,hero);save(hero,definition.hiddenKey,2);
 const record=current.visuals.find(value=>value.serial===dance.visual);
 if(record)record.release=match.frame;
 current.dance=null;
 match.emit("slarkShadowEnd",{source:hero.id,skill:3,form:match.data.heroes[key].id});
}
function updateDance(match,hero,dance){
 const definition=ability(match,3),record=state(hero).visuals.find(value=>value.serial===dance.visual);
 if(match.frame===dance.fade){
  for(const entry of hero.skillState.invisibility)if(definition.invisibilityIds.includes(entry.ability))entry.enabled=true;
 }
 if(match.frame===dance.until)liftDance(match,hero);
 while(dance.nextUs<=now(match)){
  dance.nextUs+=definition.followUs;
  if(dance.observations*definition.followUs>definition.durationMs*1000){endDance(match,hero);break;}
  dance.observations++;
  if(record){record.x=hero.x;record.y=hero.y;}
 }
}
function modelLifetime(match,entry){
 const proxy=ability(match,entry.slot).proxy;
 return entry.release+ticks(proxy.nativeSequences.death?.durationMs??0);
}
function tick(match,hero){
 const current=hero.skillState?.slark;
 if(!current)return;
 if(current.pact&&current.pact.next<=match.frame)pulse(match,hero,current.pact);
 if(current.pounce)advancePounce(match,hero,current.pounce);
 if(current.leashes.length)current.leashes=current.leashes.filter(entry=>advanceLeash(match,hero,entry));
 if(current.marks.length)current.marks=current.marks.filter(entry=>{
  if(entry.until>match.frame)return true;
  const target=match.units.get(entry.target);
  if(target)save(target,ability(match,1).leashKey,2);
  return false;
 });
 updateTransfers(match,hero,current);
 if(current.dance)updateDance(match,hero,current.dance);
 const passive=current.passive;
 if(passive&&passive.next<=match.frame){
  passive.next+=ticks(ability(match,3).periodMs);
  sampleVisibility(match,hero);
 }
 if(current.visuals.length)current.visuals=current.visuals.filter(entry=>match.frame<modelLifetime(match,entry));
}
function onDeath(match,killer,target){
 for(const hero of match.players){
  const current=hero?.skillState?.slark;
  if(!current)continue;
  current.pending=current.pending.filter(entry=>target!==hero&&entry.target!==target.id);
  current.leashes=current.leashes.filter(entry=>entry.target!==target.id);
  current.transfers=current.transfers.filter(entry=>returnTransfer(match,hero,entry,target));
  if(target!==hero)continue;
  current.pact=null;
  if(current.pounce)resetJump(match,hero,current.pounce);
  if(current.dance)endDance(match,hero);
  if(current.passive)setPassive(match,hero,0);
 }
}
function visuals(match,hero){
 const current=hero.skillState?.slark,result=[];
 if(!current)return result;
 for(const entry of current.visuals){
  const proxy=ability(match,entry.slot).proxy,standAt=entry.begin+ticks(proxy.nativeSequences.birth.durationMs);
  const death=match.frame>=entry.release,stand=Boolean(proxy.nativeSequences.stand)&&match.frame>=standAt;
  const sequence=death?"death":stand?"stand":"birth";
  const begin=death?entry.release:stand?standAt:entry.begin;
  result.push({kind:"unit",key:"slark:"+hero.id+":fx:"+entry.serial+":"+sequence,source:hero.id,skill:entry.slot,target:0,model:proxy.model,sequence,loop:sequence==="stand",x:entry.x,y:entry.y,begin,until:modelLifetime(match,entry),height:Math.round(proxy.defaultFlyHeightFixed/fixed),scale:Number(proxy.modelScale),vertexColor:proxy.vertexColor});
 }
 for(const entry of current.leashes){
  const settings=ability(match,1).lightning;
  result.push({kind:"lightning",key:"slark:"+hero.id+":tether:"+entry.serial,source:hero.id,target:entry.target,skill:1,type:settings.type,texture:settings.texture,settings,x:entry.x,y:entry.y,tx:entry.tx,ty:entry.ty,sourceHeight:0,targetHeight:0,begin:entry.begin,until:Math.ceil(entry.untilUs/frameUs)});
 }
 return result;
}

export const slarkKit={
 target(slot){return slot===2?"passive":"none";},
 canCast(match,hero,slot){return slot===0||slot===3||slot===1&&!hero.skillState?.slark?.pounce;},
 onLearn(match,hero,slot){
  if(hero.illusion||hero.isIllusion||hero.skills[slot]!==1)return;
  if(slot===2)state(hero).shiftRegistered=true;
  if(slot===3)state(hero).passive={rank:0,seenMs:0,unseenMs:0,next:match.frame+ticks(ability(match,3).periodMs),blockedUntil:match.frame};
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)state(hero).pact={index:0,next:match.frame+ticks(ability(match,0).delayMs)};
  if(order.arg===1)pounce(match,hero,rank);
  if(order.arg===3)beginDance(match,hero);
 },
 onAttackStart(match,source,target){
  if(target.skillState?.slark?.dance)match.clearOrder(source);
  if(source.key===key)watchAttack(match,source,target);
 },
 onBeforeLifeDamage(match,source,target){
  if(source.key===key)noteDamage(match,source,target);
  if(target.key===key)sampleVisibility(match,target,source);
 },
 onUnitDeath:onDeath,
 onTick:tick,
 unitDefinition(match,hero,base){
  if(!hero.skillState?.slark?.dance)return base;
  const form=ability(match,3).form;
  return {...base,id:form.id,model:form.model,modelScale:form.modelScale,shadow:form.shadow,deathVisual:form.deathVisual};
 },
 modifyStats(match,hero,stats){
  const rank=hero.skillState?.slark?.passive?.rank;
  if(rank)stats.hpRegen+=Math.round(stats.hp*ability(match,3).levels[rank-1].regenBasisPoints/10000);
  return stats;
 },
 aiOrder(match,hero,target){
  if(!target||hero.hp<=0||isPaused(match,hero)||isHexed(match,hero)||hero.skillState?.slark?.pounce||!match.visibleTo(hero.team,target))return null;
  const actor=hero.actor;
  if(hero.hp*3<hero.maxHp&&match.canCast(hero,3))return {actor,type:"cast",arg:3};
  if(target.kind!=="structure"&&within(hero,target,ability(match,0).radius)&&match.canCast(hero,0))return {actor,type:"cast",arg:0};
  const definition=ability(match,1);
  if(target.kind==="hero"&&match.canCast(hero,1)&&within(hero,target,definition.distance)&&!isMagicImmune(match,target)){
   const dx=target.x-hero.x,dy=target.y-hero.y,angle=hero.facing/1000;
   const lateral=Math.round(dx*Math.sin(angle)-dy*Math.cos(angle)),forward=Math.round(dx*Math.cos(angle)+dy*Math.sin(angle));
   if(forward>0&&Math.abs(lateral)<=definition.radius*fixed)return {actor,type:"cast",arg:1};
  }
  return null;
 },
 audioLoops(match,hero){
  if(!hero.skillState?.slark?.passive?.rank||hero.hp<=0)return [];
  return [{source:hero.id,key:"slarkShadowRegen",token:"slark:regen:"+hero.id,x:Math.round(hero.x/fixed),y:Math.round(hero.y/fixed),global:false}];
 },
 visuals,
};
