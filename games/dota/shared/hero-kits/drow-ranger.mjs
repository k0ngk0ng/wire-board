import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {hasUnitAbility,isMagicImmune,isOrganicUnit,isWardUnit}from "../spell-protection.mjs";
import {applySilence}from "../silence.mjs";

function state(hero){hero.skillState??={};return hero.skillState.drowRanger??={sequence:0,autocast:false,waves:[],pushes:[],corpses:[],silenceProxies:[],slowTargets:[],aura:{registered:false,nextUs:0,active:false,activeUntilUs:0,available:false,damage:0,level:1,proxy:null},marksmanship:{registered:false,nextUs:0,appliedRank:0}};}
function ability(match,slot){return match.data.abilities[match.data.heroes.drowRanger.abilities[slot]];}
function nowUs(match){return match.frame*50000;}
function squared(a,b){const dx=a.x-b.x,dy=a.y-b.y;return dx*dx+dy*dy;}
function within(a,b,radius){const limit=radius*fixed;return squared(a,b)<=limit*limit;}
function classified(match,unit,kind){return Boolean(unit[kind]||match.blueprint(unit).unitTypes?.includes(kind));}
function unitType(match,unit){return match.blueprint(unit).id??unit.key;}
function addBuff(unit,ident){unit.skillState??={};unit.skillState.buffs??=[];if(!unit.skillState.buffs.includes(ident))unit.skillState.buffs.push(ident);}
function removeBuff(unit,ident){for(const current of [unit,unit.skillState])if(current)for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"]){const values=current[key];if(Array.isArray(values))current[key]=values.filter(value=>value!==ident);else if(values&&typeof values==="object")delete values[ident];}}
function proxy(match,owner,definition,point){return {id:match.nextId++,key:definition.id,kind:"proxy",team:owner.team,ownerActor:owner.actor??owner.ownerActor??owner.team,ownerHeroId:owner.ownerHeroId??owner.id,x:point.x,y:point.y,hp:definition.hp*100,maxHp:definition.hp*100,abilities:[...definition.nativeAbilityIds],skillState:{},definition};}
function vector(dx,dy){const distance=Math.round(Math.hypot(dx,dy));return distance===0?{dx:1000000,dy:0}:{dx:Math.round(dx*1000000/distance),dy:Math.round(dy*1000000/distance)};}
function clipped(match,slot,axis,value){const clip=ability(match,slot).clip,bounds=clip.simulationInitialPlayableArea,index=axis==="x"?0:1;return Math.max((bounds[index]+clip.margin)*fixed,Math.min((bounds[index+2]-clip.margin)*fixed,value));}
function scriptTarget(match,hero,target,definition,heroOnly=false){return target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&(!heroOnly||target.kind==="hero")&&!hasUnitAbility(match,target,definition.excludedMarker)&&(!classified(match,target,"ancient")||definition.allowedAncientTypes.includes(unitType(match,target)));}
function blocked(match,target){const definition=ability(match,1);return isMagicImmune(match,target)||definition.blockedAbilityIds.some(ident=>hasUnitAbility(match,target,ident))||(target.skillState?.nativeIntegers?.[definition.blockedHashtableFlag]??target.nativeIntegers?.[definition.blockedHashtableFlag]??0)===1;}
function frostTarget(match,hero,target){return Boolean(target&&target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!target.invulnerable&&!isMagicImmune(match,target)&&!hasUnitAbility(match,target,"Aloc")&&!isWardUnit(match,target)&&match.visibleTo(hero.team,target));}

function pollMarksmanship(match,hero){
 const current=state(hero).marksmanship,definition=ability(match,3),near=[...match.units.values()].some(target=>scriptTarget(match,hero,target,definition,true)&&within(hero,target,definition.radius));current.appliedRank=near?0:hero.skills[3];hero.skillState.nativeAbilityLevels??={};hero.skillState.nativeAbilityLevels[definition.bonusAbility]=current.appliedRank;
 if(current.appliedRank)addBuff(hero,definition.bonusAbility);else removeBuff(hero,definition.bonusAbility);
}

function refreshAura(match,hero,atUs,activate=false){
 const current=state(hero).aura,definition=ability(match,2);if(!current.registered)return;
 if(current.activeUntilUs<atUs)current.active=false;
 if(activate){current.active=true;current.activeUntilUs=atUs+definition.activeDurationMs*1000;}
 current.available=hero.hp>0;
 if(!current.available){if(current.proxy)current.proxy.abilities=current.proxy.abilities.filter(ident=>ident!==definition.heroAura.id&&ident!==definition.activeAura.id);return;}
 const agility=match.stats(hero).AGI,formula=definition.agilityFormula,coefficient=Math.fround(Math.fround(formula.baseBasisPoints/10000)+Math.fround(Math.fround(formula.perRankBasisPoints/10000)*hero.skills[2])),damage=Math.fround(agility*coefficient),level=Math.trunc(Math.fround(Math.fround(damage/2)+Math.fround(0.5)));
 current.level=Math.max(1,Math.min(definition.damageLevels.length,level));current.damage=definition.damageLevels[current.level-1];current.proxy.x=hero.x;current.proxy.y=hero.y;current.proxy.abilities=current.proxy.abilities.filter(ident=>ident!==definition.heroAura.id&&ident!==definition.activeAura.id);current.proxy.abilities.push(definition.heroAura.id);if(current.active)current.proxy.abilities.push(definition.activeAura.id);current.proxy.abilityLevels={[definition.heroAura.id]:current.level,[definition.activeAura.id]:current.level};
}

function auraRecipient(match,owner,target){const current=owner.skillState?.drowRanger?.aura;if(!current?.available||target.hp<=0||target.team!==owner.team||target.kind==="structure"||isWardUnit(match,target)||target.kind!=="hero"&&!current.active)return false;const definition=match.blueprint(target);return (definition.attackProjectileSpeed??0)>0;}

function releasePush(match,hero,entry,target){if(entry.complete)return;entry.complete=true;if(target)match.killTreesInSquare(target.x/fixed,target.y/fixed,ability(match,1).push.treeRadius);match.emit("drowGustPushEnd",{source:hero.id,target:entry.target,skill:1,evaluations:entry.evaluations});}

function hitGust(match,hero,wave,target,atUs){
 const current=state(hero),definition=ability(match,1),rank=hero.skills[1],parameters=definition.levels[rank-1];if(!parameters)return;
 wave.visited.push(target.id);const direction=vector(target.x-wave.proxy.x,target.y-wave.proxy.y),distance=Math.round(Math.hypot(target.x-wave.originX,target.y-wave.originY)),pushDistance=Math.max(definition.push.minimumDistanceWorld*fixed,Math.round(definition.push.maximumDistanceWorld*fixed*(definition.push.distanceDivisorWorld*fixed-distance)/(definition.push.distanceDivisorWorld*fixed)));
 current.pushes.push({serial:++current.sequence,target:target.id,x:target.x,y:target.y,directionX:direction.dx,directionY:direction.dy,distanceFixed:pushDistance,rank,evaluations:0,nextUs:atUs+definition.push.periodMs*1000,complete:false});
 const dummy=proxy(match,target,definition.silence.proxy,target);dummy.abilities.push(definition.silence.ability);dummy.abilityLevels={[definition.silence.ability]:rank};current.silenceProxies.push({proxy:dummy,target:target.id,rank,until:match.frame+ticks(target.kind==="hero"?parameters.silenceMs:parameters.unitSilenceMs)});
 if(!target.invulnerable&&isOrganicUnit(match,target))applySilence(match,target,target.kind==="hero"?parameters.silenceMs:parameters.unitSilenceMs,definition.silence.buff.id,{source:dummy.id,ability:definition.silence.ability,interruptSpells:true});
 match.emit("drowGustHit",{source:hero.id,target:target.id,skill:1,rank,proxy:dummy.id,pushDistanceFixed:pushDistance,nativeAbility:definition.silence.ability,proxyOwner:target.actor??target.ownerActor??target.team});
}

function enumerateWave(match,hero,wave,atUs){const definition=ability(match,1);for(const target of [...match.units.values()].sort((a,b)=>a.id-b.id))if(!wave.visited.includes(target.id)&&within(wave,target,definition.radius)&&scriptTarget(match,hero,target,definition)&&!blocked(match,target))hitGust(match,hero,wave,target,atUs);}

function stepWave(match,hero,wave,atUs){
 const definition=ability(match,1),limit=definition.snapDistanceWorld*fixed;wave.evaluations++;
 if(squared(wave,{x:wave.endX,y:wave.endY})<limit*limit){wave.x=wave.endX;wave.y=wave.endY;}
 else{wave.x+=Math.round(definition.stepWorld*fixed*wave.directionX/1000000);wave.y+=Math.round(definition.stepWorld*fixed*wave.directionY/1000000);}
 wave.proxy.x=clipped(match,1,"x",wave.x);wave.proxy.y=clipped(match,1,"y",wave.y);enumerateWave(match,hero,wave,atUs);
 if(wave.x===wave.endX&&wave.y===wave.endY||wave.evaluations>definition.maximumEvaluations){enumerateWave(match,hero,wave,atUs);wave.complete=true;match.killNoReward(null,wave.proxy,"drow-gust-wave");currentCorpse(match,hero,wave);}
 else{wave.x=wave.proxy.x;wave.y=wave.proxy.y;wave.nextUs+=definition.periodMs*1000;}
}

function currentCorpse(match,hero,wave){const definition=ability(match,1).projectile;if(definition.deathMs>0)state(hero).corpses.push({serial:wave.serial,x:wave.proxy.x,y:wave.proxy.y,facing:wave.facing,begin:match.frame,until:match.frame+ticks(definition.deathMs)});}

function nativeGustHistory(match,wave){
 const definition=ability(match,1),elapsedMs=Math.max(0,(match.frame-wave.begin)*50),points=[{elapsedMs:0,x:wave.originX,y:wave.originY,height:definition.projectile.height,facingMilliRadians:wave.facing}];let x=wave.originX,y=wave.originY;
 for(let evaluation=1;evaluation<=Math.min(wave.evaluations,definition.maximumEvaluations+1);evaluation++){
  const limit=definition.snapDistanceWorld*fixed;if(squared({x,y},{x:wave.endX,y:wave.endY})<limit*limit){x=wave.endX;y=wave.endY;}else{x+=Math.round(definition.stepWorld*fixed*wave.directionX/1000000);y+=Math.round(definition.stepWorld*fixed*wave.directionY/1000000);}x=clipped(match,1,"x",x);y=clipped(match,1,"y",y);points.push({elapsedMs:evaluation*definition.periodMs,x,y,height:definition.projectile.height,facingMilliRadians:wave.facing});
 }
 if(points[points.length-1].elapsedMs<elapsedMs)points.push({elapsedMs,x:wave.proxy.x,y:wave.proxy.y,height:definition.projectile.height,facingMilliRadians:wave.facing});return points;
}

function stepPush(match,hero,entry){
 const target=match.units.get(entry.target),definition=ability(match,1).push;entry.evaluations++;
 const duration=definition.baseDurationMs+definition.perRankDurationMs*hero.skills[1];if(!target||target.hp<=0||entry.evaluations*definition.periodMs>duration){releasePush(match,hero,entry,target);return;}
 entry.x=clipped(match,1,"x",entry.x+Math.round(entry.distanceFixed*definition.periodMs*entry.directionX/(duration*1000000)));entry.y=clipped(match,1,"y",entry.y+Math.round(entry.distanceFixed*definition.periodMs*entry.directionY/(duration*1000000)));target.x=entry.x;target.y=entry.y;entry.nextUs+=definition.periodMs*1000;
}

function nextTimer(current,until){
 const tasks=[];if(current.marksmanship.registered)tasks.push({kind:"marks",at:current.marksmanship.nextUs,serial:current.marksmanship.serial});if(current.aura.registered)tasks.push({kind:"aura",at:current.aura.nextUs,serial:current.aura.serial});for(const entry of current.waves)if(!entry.complete)tasks.push({kind:"wave",at:entry.nextUs,serial:entry.serial,entry});for(const entry of current.pushes)if(!entry.complete)tasks.push({kind:"push",at:entry.nextUs,serial:entry.serial,entry});tasks.sort((a,b)=>a.at-b.at||a.serial-b.serial);return tasks[0]?.at<=until?tasks[0]:null;
}

export const drowRangerKit={
 target(slot){return slot===0?"unit":slot===1?"point":slot===2?"none":"passive";},
 attackAbility(match,hero,command){return command===0?{spellStart:false,spellEffect:false}:null;},
 canCast(match,hero,slot,target){return slot===0?frostTarget(match,hero,target):slot===1||slot===2;},
 autocastState(match,hero,command){return command===0?{enabled:hero.skillState?.drowRanger?.autocast??ability(match,0).autocast.defaultEnabled}:null;},
 onAutocastOrder(match,hero,command,enabled){if(command!==0||!hero.skills[0]||typeof enabled!=="boolean")return false;state(hero).autocast=enabled;return true;},
 onLearn(match,hero,slot){
  const current=state(hero);if(slot===2&&hero.skills[2]===1&&!hero.illusion&&!hero.isIllusion&&!current.aura.registered){const definition=ability(match,2);current.aura.registered=true;current.aura.serial=++current.sequence;current.aura.nextUs=nowUs(match)+definition.periodMs*1000;current.aura.proxy=proxy(match,hero,definition.proxy,{x:0,y:0});current.aura.proxy.abilities.push(definition.heroAura.id);current.aura.available=true;current.aura.level=1;current.aura.damage=definition.damageLevels[0];}
  if(slot===3&&hero.skills[3]===1&&!current.marksmanship.registered){current.marksmanship.registered=true;current.marksmanship.serial=++current.sequence;current.marksmanship.nextUs=nowUs(match)+ability(match,3).periodMs*1000;}
 },
 modifyAttributes(match,hero,attributes){const rank=hero.skillState?.drowRanger?.marksmanship?.appliedRank??0;return rank?{...attributes,AGI:attributes.AGI+ability(match,3).levels[rank-1].agilityBonus}:attributes;},
 modifyUnitStats(match,owner,target,stats){
  if(!auraRecipient(match,owner,target))return stats;const candidates=match.players.filter(hero=>hero?.key==="drowRanger"&&auraRecipient(match,hero,target)).sort((a,b)=>b.skillState.drowRanger.aura.damage-a.skillState.drowRanger.aura.damage||a.id-b.id);if(candidates[0]!==owner)return stats;const damage=owner.skillState.drowRanger.aura.damage;return {...stats,min:stats.min+damage,max:stats.max+damage};
 },
 onSpellEffect(match,caster,context){if(caster.key==="drowRanger"&&context.ability!==ability(match,2).id)refreshAura(match,caster,nowUs(match));},
 onCast(match,hero,order){
  if(order.arg===2){refreshAura(match,hero,nowUs(match),true);return;}if(order.arg!==1)return;
  const current=state(hero),definition=ability(match,1),direction=vector(order.x*fixed-hero.x,order.y*fixed-hero.y),unit=proxy(match,hero,definition.projectile,hero);current.waves.push({serial:++current.sequence,originX:hero.x,originY:hero.y,x:hero.x,y:hero.y,endX:hero.x+Math.round(definition.distanceWorld*fixed*direction.dx/1000000),endY:hero.y+Math.round(definition.distanceWorld*fixed*direction.dy/1000000),directionX:direction.dx,directionY:direction.dy,facing:Math.round(Math.atan2(direction.dy,direction.dx)*1000),proxy:unit,visited:[],evaluations:0,begin:match.frame,nextUs:nowUs(match)+definition.periodMs*1000,complete:false});
 },
 onAttackRoll(match,hero,target,hit){
  const manual=hit.attackAbility?.command===0&&hit.attackAbility?.manual,definition=ability(match,0),rank=manual?hit.attackAbility.rank:hero.skills[0],parameters=definition.levels[(Number.isSafeInteger(rank)?rank:rank?.rank)-1];if(!parameters||hit.secondary||!frostTarget(match,hero,target)||!manual&&!this.autocastState(match,hero,0).enabled)return;
  if(!manual||!hit.attackAbility.costPaid){if(hero.mana<parameters.mana*100)return;hero.mana-=parameters.mana*100;}
  hit.drowFrost={rank:parameters.rank};hit.projectile={model:definition.projectile.model,speed:definition.projectile.speed,arcBasisPoints:definition.projectile.arcBasisPoints,homing:definition.projectile.homing};match.emit("drowFrostRelease",{source:hero.id,target:target.id,skill:0,rank:parameters.rank,manual:Boolean(manual)});
 },
 onAttackHit(match,hero,target,hit){
  if(!hit.drowFrost||hit.miss||target.hp<=0||target.invulnerable||isMagicImmune(match,target))return;const definition=ability(match,0),parameters=definition.levels[hit.drowFrost.rank-1],duration=target.kind==="hero"?parameters.durationMs:parameters.unitDurationMs;target.skillState??={};target.skillState.slows??=[];target.skillState.slows=target.skillState.slows.filter(entry=>entry.source!==hero.id||entry.ability!==definition.id);target.skillState.slows.push({source:hero.id,ability:definition.id,buff:definition.buffIds[0],stackGroup:definition.buffIds[0],until:match.frame+ticks(duration),moveBasisPoints:parameters.moveSlowBasisPoints,attackBasisPoints:parameters.attackSlowBasisPoints});for(const ident of definition.buffIds)addBuff(target,ident);const current=state(hero);if(!current.slowTargets.includes(target.id))current.slowTargets.push(target.id);
 },
 onUnitDeath(match,killer,victim){for(const hero of match.players)if(hero?.key==="drowRanger")for(const entry of hero.skillState?.drowRanger?.pushes??[])if(entry.target===victim.id)releasePush(match,hero,entry,victim);},
 onTick(match,hero){
  const current=state(hero),until=nowUs(match);let task=nextTimer(current,until);while(task){if(task.kind==="marks"){pollMarksmanship(match,hero);current.marksmanship.nextUs+=ability(match,3).periodMs*1000;}else if(task.kind==="aura"){refreshAura(match,hero,task.at);current.aura.nextUs+=ability(match,2).periodMs*1000;}else if(task.kind==="wave")stepWave(match,hero,task.entry,task.at);else stepPush(match,hero,task.entry);task=nextTimer(current,until);}
  current.waves=current.waves.filter(entry=>!entry.complete);current.pushes=current.pushes.filter(entry=>!entry.complete);current.corpses=current.corpses.filter(entry=>entry.until>match.frame);current.silenceProxies=current.silenceProxies.filter(entry=>entry.until>match.frame);
  for(const id of current.slowTargets){const target=match.units.get(id);if(!target)continue;target.skillState.slows=target.skillState.slows.filter(entry=>entry.source!==hero.id||entry.ability!==ability(match,0).id||entry.until>match.frame&&target.hp>0&&hasUnitAbility(match,target,entry.buff));if(!target.skillState.slows.some(entry=>entry.ability===ability(match,0).id))for(const ident of ability(match,0).buffIds)removeBuff(target,ident);}
  current.slowTargets=current.slowTargets.filter(id=>match.units.get(id)?.skillState?.slows?.some(entry=>entry.source===hero.id&&entry.ability===ability(match,0).id));
 },
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target)||target.team===hero.team)return null;const actor=hero.actor??hero.team;
  if(hero.skills[1]&&target.kind!=="structure"&&within(hero,target,match.rank(hero,1).castRange)&&match.canCast(hero,1))return {actor,type:"groundCast",arg:1,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  if(hero.skills[2]&&match.canCast(hero,2)&&!hero.skillState?.drowRanger?.aura?.active&&within(hero,target,1000))return {actor,type:"cast",arg:2};
  if(hero.skills[0]&&!this.autocastState(match,hero,0).enabled)return {actor,type:"autocastOn",arg:0};return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.drowRanger,result=[];if(!current)return result;const gust=ability(match,1),projectile=gust.projectile;
  for(const wave of current.waves)result.push({kind:"unit",key:`drowRanger:${hero.id}:gust:${wave.serial}`,source:hero.id,target:0,skill:1,model:projectile.model,x:wave.proxy.x,y:wave.proxy.y,height:projectile.height,facingMilliRadians:wave.facing,sequence:projectile.nativeSequences.stand?"stand":Object.keys(projectile.nativeSequences)[0],loop:Boolean(projectile.nativeSequences.stand),scale:Number(projectile.modelScale),begin:wave.begin,nativeEmitterHistory:nativeGustHistory(match,wave),allowDead:true});
  if(projectile.nativeSequences.death)for(const corpse of current.corpses)result.push({kind:"unit",key:`drowRanger:${hero.id}:gust:${corpse.serial}:death`,source:hero.id,target:0,skill:1,model:projectile.model,x:corpse.x,y:corpse.y,height:projectile.height,facingMilliRadians:corpse.facing,sequence:"death",loop:false,scale:Number(projectile.modelScale),begin:corpse.begin,until:corpse.until,allowDead:true});
  for(const target of match.units.values())if(target.hp>0&&target.skillState?.silences?.some(entry=>entry.ability===gust.silence.ability&&entry.until>match.frame&&hasUnitAbility(match,target,entry.buff))&&current.silenceProxies.some(entry=>entry.target===target.id&&entry.until>match.frame))result.push({key:`drowRanger:${hero.id}:silence:${target.id}`,source:hero.id,target:target.id,skill:1,model:gust.silence.buff.model,attachment:gust.silence.buff.attachment,buff:gust.silence.buff.id,sequence:"stand",loop:true});
  const aura=ability(match,2);for(const target of match.units.values())if(auraRecipient(match,hero,target))result.push({key:`drowRanger:${hero.id}:trueshot:${target.id}`,source:hero.id,target:target.id,skill:2,model:aura.buff.model,attachment:aura.buff.attachment,buff:aura.buff.id,sequence:"stand",loop:true});return result;
 },
};
