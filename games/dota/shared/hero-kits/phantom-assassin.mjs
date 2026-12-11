import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {isOrganicUnit,hasUnitAbility,isMagicImmune,captureSpellBlock}from "../spell-protection.mjs";
import {uniformDraw}from "../evasion.mjs";

function state(hero){hero.skillState??={};return hero.skillState.phantomAssassin??={sequence:0,daggers:[],slows:[],strikes:[],effects:[],coupFailures:0,aggregateEvasionRank:0,inventoryCounts:[0,0,0],pendingAggregateAt:0,sightSignature:"[]",blur:{registered:false,next:0,counter:0,hidden:false,opacityByte:255,minimapHiddenForEnemies:false}};}
function ability(match,slot){return match.data.abilities[match.data.heroes.phantomAssassin.abilities[slot]];}
function owners(match){return match.players.filter(hero=>hero?.key==="phantomAssassin");}
function squared(a,b){const dx=a.x-b.x,dy=a.y-b.y;return dx*dx+dy*dy;}
function within(a,b,radius){const limit=radius*fixed;return squared(a,b)<=limit*limit;}
function classified(match,unit,kind){return Boolean(unit[kind]||match.blueprint(unit).unitTypes?.includes(kind));}
function unitType(match,unit){return match.blueprint(unit).id??unit.key;}
function addBuff(unit,id){unit.skillState??={};unit.skillState.buffs??=[];if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);}
function removeBuff(unit,id){for(const current of [unit,unit.skillState])if(current)for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"]){const values=current[key];if(Array.isArray(values))current[key]=values.filter(value=>value!==id);else if(values&&typeof values==="object")delete values[id];}}
function organic(match,target){return target.kind!=="structure"&&isOrganicUnit(match,target)&&!hasUnitAbility(match,target,"Aloc");}

function effect(match,hero,target,slot,art,point=null,until=null,destroyed=false){
 if(!art?.model)return 0;
 const current=state(hero),position=point??target,sequence=destroyed&&art.nativeSequences.death?"death":art.sequence,duration=art.nativeSequences[sequence]?.durationMs??art.modelDurationMs;
 const entry={serial:++current.sequence,target:point?0:target.id,x:position.x,y:position.y,slot,art,sequence,begin:match.frame,until:until??match.frame+ticks(duration),sustained:until!==null,releaseAt:null};current.effects.push(entry);
 match.emit("skillEffect",{source:hero.id,target:entry.target,skill:slot,model:art.model,attachment:art.attachment,sequence,durationMs:(entry.until-match.frame)*50,persistent:true,phase:slot===0?"stiflingSlow":"phantomStrikeOriginal",x:Math.round(entry.x/fixed),y:Math.round(entry.y/fixed)});return entry.serial;
}

function releaseEffect(match,hero,serial){const entry=state(hero).effects.find(value=>value.serial===serial);if(!entry||entry.releaseAt!==null)return;entry.releaseAt=match.frame;entry.sequence="death";entry.until=match.frame+ticks(entry.art.nativeSequences.death?.durationMs??0);}

function daggerSight(match,hero){
 const current=state(hero),definition=ability(match,0).projectile,records=current.daggers.filter(entry=>entry.active).map(entry=>({source:hero.id,ability:ability(match,0).id,proxy:entry.proxy.id,team:hero.team,x:entry.x,y:entry.y,radius:definition.sight[match.isNight()?"night":"day"],fly:definition.movementType==="fly",from:entry.begin,until:match.frame+2})),signature=JSON.stringify(records.map(({until,...entry})=>entry));
 match.reveals=match.reveals.filter(entry=>entry.source!==hero.id||entry.ability!==ability(match,0).id).concat(records);if(signature!==current.sightSignature&&match.vision){match.vision.updated=-1;match.vision.cached=null;}current.sightSignature=signature;
}

function proxy(match,hero,definition,point){return {id:match.nextId++,key:definition.id,kind:"proxy",team:hero.team,ownerActor:hero.actor??hero.team,x:point.x,y:point.y,hp:definition.hp*100,maxHp:definition.hp*100,abilities:[...definition.nativeAbilityIds],skillState:{},definition};}

function launchDagger(match,hero,target,rank){
 if(captureSpellBlock(match,hero,target,0))return;
 const current=state(hero),definition=ability(match,0).projectile;current.daggers.push({serial:++current.sequence,target:target.id,targetGeneration:target.disjointGeneration??0,x:hero.x,y:hero.y,facingMilliRadians:hero.facing??0,begin:match.frame,carryMs:0,rank:{...rank},proxy:proxy(match,hero,definition,hero),active:true,deathAt:null,until:null});daggerSight(match,hero);
}

function stopDagger(match,hero,entry){if(!entry.active)return;entry.active=false;entry.deathAt=match.frame;entry.until=match.frame+ticks(ability(match,0).projectile.deathMs);entry.proxy.x=entry.x;entry.proxy.y=entry.y;match.killNoReward(null,entry.proxy,"pa-dagger-proxy");}

function applySlow(match,hero,target,rank){
 const current=state(hero),definition=ability(match,0).slow,until=match.frame+ticks(rank.slowMs),dummy=proxy(match,hero,definition.proxy,target);dummy.abilities.push(definition.ability);dummy.abilityLevels={[definition.ability]:rank.rank};
 for(const old of current.slows)if(old.target===target.id){old.complete=true;releaseEffect(match,hero,old.effect);}
 target.skillState??={};target.skillState.slows??=[];target.skillState.slows=target.skillState.slows.filter(entry=>entry.ability!==definition.ability);target.skillState.slows.push({source:hero.id,ability:definition.ability,buff:definition.buff.id,stackGroup:definition.buff.id,until,moveBasisPoints:rank.moveSlowBasisPoints,attackBasisPoints:rank.attackSlowBasisPoints});addBuff(target,definition.buff.id);current.slows.push({target:target.id,until,proxy:dummy,effect:effect(match,hero,target,0,definition.buff,null,until)});
 match.emit("nativeSlow",{source:dummy.id,creditHero:hero.id,target:target.id,skill:0,ability:definition.ability,rank:rank.rank,durationMs:rank.slowMs});
}

function impactDagger(match,hero,target,entry){
 const definition=ability(match,0);if(target.hp<=0||target.invulnerable||isMagicImmune(match,target))return;
 let amount=(target.kind==="hero"?entry.rank.heroDamage:entry.rank.damage)*100;const ultimate=hero.skills[3],critical=definition.critical;
 if(ultimate&&uniformDraw(match,critical.drawScale+1)<Math.floor(critical.drawScale*critical.chanceBasisPoints/10000)){
  const multiplier=critical.baseMultiplierBasisPoints+critical.perRankMultiplierBasisPoints*ultimate;amount=Math.floor(amount*multiplier/10000);const text=definition.floatingText;match.emit("daggerCritical",{source:hero.id,target:target.id,textTarget:target.id,skill:0,amount,multiplierBasisPoints:multiplier,text:String(Math.floor(amount/100))+"!",color:text.colorRgba,colorEncoding:"rgba",floatingText:text,lifetimeMs:text.lifetimeMs,fadeMs:text.fadeMs});
 }
 applySlow(match,hero,target,entry.rank);match.damage(hero,target,amount,"pure",definition.damageProfile);match.emit("impact",{source:hero.id,target:target.id,skill:0,amount,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
}

function advanceDagger(match,hero,entry){
 if(!entry.active||entry.begin===match.frame)return;
 const definition=ability(match,0).projectile,step=definition.stepWorld*fixed;entry.carryMs+=50;
 while(entry.active&&entry.carryMs>=definition.periodMs){
  entry.carryMs-=definition.periodMs;const target=match.units.get(entry.target),point=target??{x:0,y:0},dx=point.x-entry.x,dy=point.y-entry.y,distance=Math.round(Math.hypot(dx,dy));entry.facingMilliRadians=Math.round(Math.atan2(dy,dx)*1000);
  if(distance===0)entry.x+=step;else{entry.x+=Math.round(dx*step/distance);entry.y+=Math.round(dy*step/distance);}entry.proxy.x=entry.x;entry.proxy.y=entry.y;
  const flag=target?.skillState?.nativeIntegers?.[definition.disjointNativeInteger]??target?.nativeIntegers?.[definition.disjointNativeInteger]??0;
  if(!target||target.hp<=0||definition.disjointable&&(entry.targetGeneration!==(target.disjointGeneration??0)||flag===1))stopDagger(match,hero,entry);
  else if(squared(entry,target)<=step*step){stopDagger(match,hero,entry);impactDagger(match,hero,target,entry);}
 }
}

function endStrike(match,hero,entry,reason){
 if(entry.complete)return;entry.complete=true;const definition=ability(match,1);removeBuff(hero,definition.speedAbility);hero.skillState.speedBonuses=hero.skillState.speedBonuses?.filter(bonus=>bonus.source!==hero.id||bonus.ability!==definition.speedAbility)??[];match.emit("phantomStrikeEnd",{source:hero.id,target:entry.target,skill:1,reason});
}

function phantomStrike(match,hero,target){
 const current=state(hero),definition=ability(match,1);effect(match,hero,hero,1,definition.effect,{x:hero.x,y:hero.y},null,true);match.transport(hero,target.x,target.y,{pathing:false});
 if(target.team===hero.team)return;
 const until=match.frame+ticks(definition.durationMs);addBuff(hero,definition.speedAbility);hero.skillState.speedBonuses??=[];hero.skillState.speedBonuses.push({source:hero.id,ability:definition.speedAbility,stackGroup:definition.speedAbility,until,attackBasisPoints:definition.attackBasisPoints,moveBasisPoints:0});current.strikes.push({target:target.id,until,attacks:0,complete:false});match.forceAttack(hero,target);
}

function blurEnemy(match,hero,target){const definition=ability(match,2);return target.kind==="hero"&&target.hp>0&&target.team!==hero.team&&!hasUnitAbility(match,target,definition.excludedMarker)&&(!classified(match,target,"ancient")||definition.allowedAncientTypes.includes(unitType(match,target)))&&within(hero,target,definition.radius);}

function pollBlur(match,hero){
 const current=state(hero).blur,definition=ability(match,2);current.counter++;if(hero.hp<=0||!hero.skills[2])return;
 const near=[...match.units.values()].some(target=>blurEnemy(match,hero,target));
 if(near){if(current.hidden&&current.counter>=definition.transitionEvaluations){current.hidden=false;current.counter=0;}if(!current.hidden){current.counter=0;removeBuff(hero,definition.auraAbility);removeBuff(hero,definition.buff.id);current.opacityByte=255;hero.skillState.nativeIntegers??={};hero.skillState.nativeIntegers[definition.nativeInteger]=2;if(!hasUnitAbility(match,hero,definition.smokeContainer))current.minimapHiddenForEnemies=false;}}
 else{if(!current.hidden&&current.counter>=definition.transitionEvaluations){current.hidden=true;current.counter=0;}if(current.hidden){current.counter=0;addBuff(hero,definition.auraAbility);addBuff(hero,definition.buff.id);current.opacityByte=definition.opacityByte;current.minimapHiddenForEnemies=true;hero.skillState.nativeIntegers??={};hero.skillState.nativeIntegers[definition.nativeInteger]=1;}}
}

function inventoryCounts(match,hero){return ability(match,2).stacking.items.map(item=>(hero.inventory??[]).filter(entry=>entry&&item.inventoryIds.includes(entry.id)&&item.nativeItems[entry.id].class==="Permanent").length);}

function aggregateEvasion(match,hero){
 const current=state(hero),definition=ability(match,2),stacking=definition.stacking,rank=hero.skills[2];let remaining=Math.fround(1);
 if(rank)remaining=Math.fround(remaining*Math.fround((10000-definition.levels[rank-1].evasionBasisPoints)/10000));
 const other=hero.skillState?.nativeAbilityLevels?.[stacking.otherAbility]??hero.abilityLevels?.[stacking.otherAbility]??0;if(other){const chance=Math.fround(Math.fround(0.05)+Math.fround(Math.fround(0.05)*other));remaining=Math.fround(remaining*Math.fround(1-chance));}
 for(const entry of hero.inventory??[]){const item=entry&&stacking.items.find(value=>value.inventoryIds.includes(entry.id));if(item)remaining=Math.fround(remaining*Math.fround(item.remainingBasisPoints/10000));}
 const level=Math.trunc(Math.fround(Math.fround(1-remaining)/Math.fround(stacking.quantumBasisPoints/10000)));current.aggregateEvasionRank=Math.max(0,Math.min(stacking.chanceBasisPoints.length,level));hero.skillState.nativeAbilityLevels??={};hero.skillState.nativeAbilityLevels[stacking.ability]=current.aggregateEvasionRank;
 if(current.aggregateEvasionRank){addBuff(hero,stacking.container);addBuff(hero,stacking.ability);}else{removeBuff(hero,stacking.container);removeBuff(hero,stacking.ability);}
}

export const phantomAssassinKit={
 target(slot){return slot<2?"unit":"passive";},
 canCast(match,hero,slot,target){if(slot>1||!target||target.id===hero.id||target.hp<=0||target.invulnerable||!organic(match,target)||!match.visibleTo(hero.team,target))return false;return slot===1||target.team!==hero.team&&!isMagicImmune(match,target);},
 onLearn(match,hero,slot){if(slot!==2||hero.skills[2]!==1||hero.illusion||hero.isIllusion)return;const current=state(hero).blur;if(!current.registered){current.registered=true;current.next=match.frame+ticks(ability(match,2).periodMs);}},
 onInventorySync(match,hero){
  if(hero.key!=="phantomAssassin")return;const current=state(hero),counts=inventoryCounts(match,hero);if(counts.every((count,index)=>count===current.inventoryCounts[index]))return;const before=current.inventoryCounts.reduce((sum,count)=>sum+count,0),after=counts.reduce((sum,count)=>sum+count,0);current.inventoryCounts=counts;if(after<before)current.pendingAggregateAt=match.frame+1;else aggregateEvasion(match,hero);
 },
 evasionBasisPoints(match,hero){
  const definition=ability(match,2),rank=hero.skills[2],current=hero.skillState?.phantomAssassin;let chance=rank?definition.levels[rank-1].evasionBasisPoints:0;chance=Math.max(chance,definition.stacking.chanceBasisPoints[(current?.aggregateEvasionRank??0)-1]??0);for(const entry of hero.inventory??[]){const item=entry&&definition.stacking.items.find(value=>value.inventoryIds.includes(entry.id));if(item&&item.nativeItems[entry.id].class==="Permanent")chance=Math.max(chance,10000-item.remainingBasisPoints);}return chance;
 },
 onCast(match,hero,order,rank){const target=match.units.get(order.target);if(!target)return;if(order.arg===0)launchDagger(match,hero,target,rank);else if(order.arg===1)phantomStrike(match,hero,target);},
 onAttackStart(match,attacker,target){
  if(attacker.key!=="phantomAssassin")return;const current=state(attacker);for(const entry of current.strikes){if(entry.target!==target.id)endStrike(match,attacker,entry,"target-switch");else{entry.attacks++;if(entry.attacks===ability(match,1).attackLimit)endStrike(match,attacker,entry,"four-attacks");}}current.strikes=current.strikes.filter(entry=>!entry.complete);
 },
 onAttackRoll(match,hero,target,hit){
  const rank=hero.skills[3];if(!rank||target.hp<=0||target.team===hero.team||target.kind==="structure"||hit.secondary)return;const current=state(hero),definition=ability(match,3),profile=definition.simulationPrd,threshold=Math.floor(Math.fround(Math.fround(profile.coefficientBasisPoints/10000)*(current.coupFailures+1))*profile.drawScale);if(uniformDraw(match,profile.drawScale)>threshold){current.coupFailures++;return;}
  current.coupFailures=0;const level=definition.levels[rank-1],baseAmount=hit.amount;hit.amount=Math.floor(baseAmount*level.criticalBasisPoints/10000);hit.critical=level.criticalBasisPoints;if(level.neverMiss)hit.neverMiss=true;match.emit("critical",{source:hero.id,target:target.id,skill:3,baseAmount,amount:hit.amount,multiplierBasisPoints:level.criticalBasisPoints});
 },
 onUnitDeath(match,killer,victim){for(const hero of owners(match)){const current=state(hero);for(const entry of current.strikes)if(hero.id===victim.id||entry.target===victim.id)endStrike(match,hero,entry,"death");current.strikes=current.strikes.filter(entry=>!entry.complete);}},
 onTick(match,hero){
  const current=state(hero);if(current.pendingAggregateAt&&current.pendingAggregateAt<=match.frame){current.pendingAggregateAt=0;aggregateEvasion(match,hero);}
  if(current.blur.registered&&current.blur.next<=match.frame){current.blur.next+=ticks(ability(match,2).periodMs);pollBlur(match,hero);}
  for(const entry of current.daggers)advanceDagger(match,hero,entry);current.daggers=current.daggers.filter(entry=>entry.active||entry.until>match.frame);daggerSight(match,hero);
  for(const entry of current.strikes)if(entry.until<=match.frame)endStrike(match,hero,entry,"timer");current.strikes=current.strikes.filter(entry=>!entry.complete);
  for(const entry of current.slows){const target=match.units.get(entry.target);if(entry.complete)continue;if(!target||target.hp<=0||entry.until<=match.frame||!hasUnitAbility(match,target,ability(match,0).slow.buff.id)){entry.complete=true;releaseEffect(match,hero,entry.effect);if(target){target.skillState.slows=target.skillState.slows?.filter(slow=>slow.source!==hero.id||slow.ability!==ability(match,0).slow.ability)??[];removeBuff(target,ability(match,0).slow.buff.id);}}}current.slows=current.slows.filter(entry=>!entry.complete);
  for(const entry of current.effects){const target=match.units.get(entry.target);if(target){entry.x=target.x;entry.y=target.y;}}current.effects=current.effects.filter(entry=>entry.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target))return null;
  if(hero.skills[1]&&match.canCast(hero,1,target)&&within(hero,target,match.rank(hero,1).castRange)&&!within(hero,target,(match.blueprint(hero).range??128)+50))return {actor:hero.actor??hero.team,type:"cast",arg:1,target:target.id};
  if(hero.skills[0]&&match.canCast(hero,0,target)&&within(hero,target,match.rank(hero,0).castRange))return {actor:hero.actor??hero.team,type:"cast",arg:0,target:target.id};return null;
 },
 presentation(match,hero){const current=hero.skillState?.phantomAssassin?.blur;return {opacityByte:current?.opacityByte??255,minimapHiddenForEnemies:current?.minimapHiddenForEnemies??false};},
 visuals(match,hero){
  const current=hero.skillState?.phantomAssassin,result=[];if(!current)return result;
  for(const entry of current.daggers){if(!entry.active&&entry.until<=match.frame)continue;const definition=ability(match,0).projectile;result.push({kind:"projectile",key:`phantomAssassin:${hero.id}:dagger:${entry.serial}:${entry.active?"flight":"death"}`,source:hero.id,target:0,skill:0,model:definition.model,x:entry.x,y:entry.y,height:definition.height,facingMilliRadians:entry.facingMilliRadians,sequence:entry.active?"stand":"death",loop:entry.active,begin:entry.active?entry.begin:entry.deathAt,until:entry.active?null:entry.until,allowDead:true});}
  for(const entry of current.effects){if(entry.until<=match.frame)continue;const target=match.units.get(entry.target),ground=!target||target.hp<=0;let sequence=entry.sequence,begin=entry.releaseAt??entry.begin,loop=false;if(entry.sustained&&entry.releaseAt===null){const birth=ticks(entry.art.nativeSequences.birth?.durationMs??0);if(entry.art.nativeSequences.stand&&match.frame>=entry.begin+birth){sequence="stand";begin=entry.begin+birth;loop=true;}}result.push({kind:ground?"ground":"attachment",key:`phantomAssassin:${hero.id}:effect:${entry.serial}:${entry.releaseAt===null?"active":"death"}`,source:hero.id,target:ground?0:entry.target,skill:entry.slot,model:entry.art.model,attachment:entry.art.attachment,sequence,loop,begin,until:entry.until,x:entry.x,y:entry.y,height:0,allowDead:true});}
  return result;
 },
};
