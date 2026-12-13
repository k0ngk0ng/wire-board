import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {hasUnitAbility,isMagicImmune,captureSpellBlock,spellBlockIndicator}from "../spell-protection.mjs";
import {clearAbilityCooldown}from "../cooldowns.mjs";

function state(hero){hero.skillState??={};return hero.skillState.axe??={sequence:0,calls:[],hungers:[],speedNext:null,helixFailures:0,helixUntil:0,animationResets:[],cullingBuffs:[],effects:[]};}
function ability(match,slot){return match.data.abilities[match.data.heroes.axe.abilities[slot]];}
function within(a,b,radius){const dx=a.x-b.x,dy=a.y-b.y,limit=radius*fixed;return dx*dx+dy*dy<=limit*limit;}
function unitType(match,unit){return match.blueprint(unit).id??unit.key;}
function classified(match,unit,kind){return Boolean(unit[kind]||match.blueprint(unit).unitTypes?.includes(kind));}
function addBuff(unit,id){unit.skillState??={};unit.skillState.buffs??=[];if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);}
function removeBuff(unit,id){
 for(const container of [unit,unit.skillState])if(container)for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"]){const values=container[key];if(Array.isArray(values))container[key]=values.filter(value=>value!==id);else if(values&&typeof values==="object")delete values[id];}
}
function ancientEligible(match,unit,definition){return !classified(match,unit,"ancient")||definition.allowedAncientTypes.includes(unitType(match,unit));}
function enemyEligible(match,hero,target,definition){return target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!hasUnitAbility(match,target,definition.excludedMarker)&&ancientEligible(match,target,definition);}
function upgraded(match,hero){return hero.inventory?.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id))??false;}

function effect(match,hero,target,slot,art,until=null){
 if(!art?.model)return 0;
 const current=state(hero),entry={serial:++current.sequence,target:target.id,slot,art,begin:match.frame,until:until??match.frame+ticks(art.modelDurationMs),sustained:until!==null,releaseAt:null,x:target.x,y:target.y};
 current.effects.push(entry);match.emit("skillEffect",{source:hero.id,target:target.id,skill:slot,model:art.model,attachment:art.attachment,sequence:art.sequence,durationMs:until===null?art.modelDurationMs:(until-match.frame)*50,persistent:true,phase:"axeOriginal",x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});return entry.serial;
}

function releaseEffect(match,hero,serial){
 const entry=state(hero).effects.find(value=>value.serial===serial);if(!entry||entry.releaseAt!==null)return;
 entry.releaseAt=match.frame;entry.until=match.frame+ticks(entry.art.nativeSequences?.death?.durationMs??0);
}

function forceGroup(match,hero,call){for(const id of call.targets){const target=match.units.get(id);if(target){match.wakeUp(target);match.forceAttack(target,hero);}}}

function endCall(match,hero,call){
 hero.skillState.armorBonuses=hero.skillState.armorBonuses?.filter(value=>value.ability!==ability(match,0).armorAbility)??[];
 for(const id of call.targets){const target=match.units.get(id);if(target?.skillState?.taunts)target.skillState.taunts=target.skillState.taunts.filter(value=>value.source!==hero.id||value.serial!==call.serial);}
 for(const serial of call.effects)releaseEffect(match,hero,serial);call.complete=true;
}

function berserkersCall(match,hero,rank){
 const current=state(hero),definition=ability(match,0),until=match.frame+ticks(rank.durationMs),call={serial:++current.sequence,until,next:match.frame+ticks(definition.periodMs),targets:[],effects:[]};
 hero.skillState.armorBonuses??=[];hero.skillState.armorBonuses=hero.skillState.armorBonuses.filter(value=>value.ability!==definition.armorAbility);hero.skillState.armorBonuses.push({source:hero.id,ability:definition.armorAbility,stackGroup:definition.armorAbility,armorHundredths:rank.armorHundredths,until});
 for(const target of match.units.values())if(enemyEligible(match,hero,target,definition)&&!definition.excludedBuffs.some(id=>hasUnitAbility(match,target,id))&&within(hero,target,definition.radius)){
  target.skillState??={};target.skillState.taunts??=[];target.skillState.taunts.push({source:hero.id,ability:definition.id,serial:call.serial,until});call.targets.push(target.id);call.effects.push(effect(match,hero,target,0,definition.effect,until));
 }
 current.calls.push(call);forceGroup(match,hero,call);effect(match,hero,hero,0,definition.casterEffect);
}

function endHunger(match,hero,hunger,remove=true){
 if(hunger.complete)return;
 hunger.complete=true;releaseEffect(match,hero,hunger.effect);
 if(!remove)return;
 const target=match.units.get(hunger.target);if(!target)return;
 removeBuff(target,ability(match,1).buff);removeBuff(target,ability(match,1).containerAbility);
 if(target.skillState?.slows)target.skillState.slows=target.skillState.slows.filter(value=>value.buff!==ability(match,1).buff);
}

function hungerSpellEvent(match,hero,slot,target,blocked){
 for(const hunger of state(hero).hungers){
  if(hunger.complete)continue;
  hunger.evalCount++;
  if(hunger.evalCount>1&&slot===1&&target?.id===hunger.target&&!blocked)endHunger(match,hero,hunger,false);
 }
 state(hero).hungers=state(hero).hungers.filter(value=>!value.complete);
}

function battleHunger(match,hero,target,rank){
 const current=state(hero),definition=ability(match,1),until=match.frame+ticks(definition.periodMs*definition.ticks);
 addBuff(target,definition.buff);target.skillState.slows??=[];target.skillState.slows=target.skillState.slows.filter(value=>value.buff!==definition.buff);target.skillState.slows.push({source:hero.id,ability:definition.id,buff:definition.buff,stackGroup:definition.buff,stacking:"multiply",until,moveBasisPoints:definition.slowBasisPoints,attackBasisPoints:0});
 current.hungers.push({serial:++current.sequence,target:target.id,rank:rank.rank,damage:rank.damage,next:match.frame+ticks(definition.periodMs),ticks:0,evalCount:definition.evaluationProfile.createdSpellEffectCount,effect:effect(match,hero,target,1,definition.effect,until)});effect(match,hero,target,1,definition.initialEffect);
}

function advanceHungerSpeed(match,hero,current){
 if(current.speedNext===null||current.speedNext>match.frame)return;
 const definition=ability(match,1),speed=definition.speed;current.speedNext+=ticks(speed.periodMs);
 const center=worldPoint(...speed.center),count=[...match.units.values()].filter(target=>enemyEligible(match,hero,target,definition)&&hasUnitAbility(match,target,definition.buff)&&within(center,target,speed.radius)).length;
 hero.skillState.speedBonuses??=[];hero.skillState.speedBonuses=hero.skillState.speedBonuses.filter(value=>value.ability!==definition.id);
 if(!count){removeBuff(hero,speed.buff);return;}
 const rank=speed.levels[Math.min(count,speed.levels.length)-1];addBuff(hero,speed.buff);hero.skillState.speedBonuses.push({source:hero.id,ability:definition.id,buff:speed.buff,stackGroup:speed.buff,until:current.speedNext+1,moveBasisPoints:rank.moveBasisPoints,attackBasisPoints:0});
}

function removeCullingBuff(match,hero,record){
 if(record.complete)return;
 record.complete=true;const definition=ability(match,3).allyBuff,target=match.units.get(record.target);
 if(target){removeBuff(target,definition.buff.id);removeBuff(target,definition.containerAbility);target.skillState.speedBonuses=target.skillState.speedBonuses?.filter(value=>value.ability!==definition.containerAbility)??[];}
 for(const serial of record.effects)releaseEffect(match,hero,serial);
}

function cullingBlade(match,hero,target,rank){
 const definition=ability(match,3);
 if(target.hp>rank.threshold*100){if(!isMagicImmune(match,target))match.damage(hero,target,rank.damage*100,"magic");return;}
 if(target.kind==="hero")clearAbilityCooldown(hero,3,match.frame);
 match.emit("skillSound",{source:hero.id,target:target.id,skill:3,key:"axeCulling",global:!definition.sound.is3d});
 effect(match,hero,target,3,definition.targetEffect);
 match.executeUnit(hero,target,{purge:true,removeAbilities:definition.removeAbilities,nativeDamageProfile:{...definition.nativeExecuteDamageProfile,damage:definition.executeDamage}});
 effect(match,hero,hero,3,definition.casterEffect);
 const buff=definition.allyBuff,current=state(hero),until=match.frame+ticks(rank.scepter?buff.scepterDurationMs:buff.durationMs);
 for(const friend of match.units.values())if(friend.kind==="hero"&&friend.team===hero.team&&friend.hp>0&&!hasUnitAbility(match,friend,buff.excludedMarker)&&ancientEligible(match,friend,buff)&&within(hero,friend,buff.radius)){
  addBuff(friend,buff.buff.id);friend.skillState.speedBonuses??=[];friend.skillState.speedBonuses=friend.skillState.speedBonuses.filter(value=>value.ability!==buff.containerAbility);friend.skillState.speedBonuses.push({source:hero.id,ability:buff.containerAbility,buff:buff.buff.id,stackGroup:buff.buff.id,until,moveBasisPoints:buff.moveBasisPoints,attackBasisPoints:buff.attackBasisPoints});
  const existing=current.cullingBuffs.find(value=>value.target===friend.id&&value.effects.some(serial=>current.effects.some(entry=>entry.serial===serial&&entry.releaseAt===null&&entry.until>match.frame)));
  const effects=existing?existing.effects:[effect(match,hero,friend,3,buff.buff,until),effect(match,hero,friend,3,buff.auxiliaryEffect,until)];
  if(existing)for(const serial of effects){const entry=current.effects.find(value=>value.serial===serial);if(entry)entry.until=until;}
  current.cullingBuffs.push({target:friend.id,until,effects});
 }
}

function resolvedKiller(match,killer){
 if(!killer||!hasUnitAbility(match,killer,ability(match,1).excludedMarker))return killer;
 const actor=killer.ownerActor??killer.actor??(killer.kind==="hero"?match.players.indexOf(killer):null);
 return Number.isInteger(actor)&&actor>=0&&match.players[actor]?match.players[actor]:killer;
}

export const axeKit={
 target(slot){return slot===0?"none":slot===2?"passive":"unit";},
 canCast(match,hero,slot,target){
  if(slot===0)return true;
  if(slot===2)return false;
  if(!target||target.hp<=0||target.team===hero.team||target.kind==="structure"||target.invulnerable||classified(match,target,"mechanical")||!match.visibleTo(hero.team,target))return false;
  return slot===3||!classified(match,target,"ancient")&&!isMagicImmune(match,target);
 },
 modifyRank(match,hero,slot,rank){return slot===3&&upgraded(match,hero)?{...rank,...ability(match,3).scepter.levels[rank.rank-1],scepter:true}:rank;},
 onLearn(match,hero,slot){
  const current=state(hero);
  if(slot===1&&hero.skills[1]===1&&!hero.illusion&&current.speedNext===null)current.speedNext=match.frame+ticks(ability(match,1).speed.periodMs);
  if(slot===2)addBuff(hero,ability(match,2).buff);
 },
 onRespawn(match,hero){if(hero.skills[2])addBuff(hero,ability(match,2).buff);},
 onCast(match,hero,order,rank){
  const target=match.units.get(order.target),blocked=(order.arg===1||order.arg===3)&&captureSpellBlock(match,hero,target,order.arg);
  if(blocked)return;
  if(order.arg===0)berserkersCall(match,hero,rank);
  else if(order.arg===1&&target)battleHunger(match,hero,target,rank);
  else if(order.arg===3&&target)cullingBlade(match,hero,target,rank);
 },
 onSpellEffect(match,hero,event){
  if(hero.key!=="axe")return;
  const target=match.units.get(event.target),slot=event.kind==="hero"&&event.ability===ability(match,1).id?1:-1;
  hungerSpellEvent(match,hero,slot,target,Boolean(target&&spellBlockIndicator(match,target)));
 },
 tauntOrderOverride(match,hero,target,op){return !(target.sleepUntil>match.frame||target.skillState?.sleeps?.some(value=>value.until>match.frame)||hasUnitAbility(match,target,"Bslp")||hasUnitAbility(match,target,"B008")||op?.nativeOrderId===ability(match,0).internalOrderBypass||op?.nativeFsiBypass===true);},
 onAttackStart(match,attacker,target){
  if(target.key!=="axe"||!hasUnitAbility(match,target,ability(match,2).buff)||attacker.team===target.team||attacker.kind==="structure"||classified(match,attacker,"mechanical")||hasUnitAbility(match,attacker,ability(match,2).excludedMarker))return;
  const current=state(target),definition=ability(match,2);if(current.helixUntil>match.frame)return;
  const draw=match.random(0,100*definition.prd.drawScale),threshold=(current.helixFailures+1)*definition.prd.coefficientMillionths/10;
  if(draw>=threshold){current.helixFailures++;return;}
  const rank=target.skills[2]?definition.levels[target.skills[2]-1]:{damage:65,procCooldownMs:500};
  current.helixFailures=0;
  for(const victim of match.units.values())if(victim.hp>0&&victim.team!==target.team&&victim.kind!=="structure"&&(!hasUnitAbility(match,victim,definition.excludedMarker)||definition.siegeMarkerExceptions.includes(unitType(match,victim)))&&within(target,victim,definition.radius)){
   effect(match,target,victim,2,definition.effect);match.damage(target,victim,rank.damage*100,"physical");
  }
  target.animationOverride={sequence:definition.animation,begin:match.frame,until:match.frame+ticks(definition.animationResetMs)};current.animationResets.push(match.frame+ticks(definition.animationResetMs));current.helixUntil=match.frame+ticks(rank.procCooldownMs);
 },
 onUnitDeath(match,killer,victim){
  const credited=resolvedKiller(match,killer);
  for(const hero of match.players){
   if(hero?.key!=="axe")continue;
   const current=state(hero);
   for(const hunger of current.hungers){hunger.evalCount++;if(hunger.target===victim.id||hunger.target===credited?.id)endHunger(match,hero,hunger);}
   current.hungers=current.hungers.filter(value=>!value.complete);
   for(const record of current.cullingBuffs)if(record.target===victim.id)removeCullingBuff(match,hero,record);
   current.cullingBuffs=current.cullingBuffs.filter(value=>!value.complete);
   if(hero.id===victim.id)removeBuff(hero,ability(match,2).buff);
  }
 },
 onTick(match,hero){
  const current=state(hero);
  for(const call of current.calls)if(call.next<=match.frame){if(call.until<=match.frame||hero.hp<=0)endCall(match,hero,call);else{forceGroup(match,hero,call);call.next+=ticks(ability(match,0).periodMs);}}
  current.calls=current.calls.filter(value=>!value.complete);
  for(const hunger of current.hungers){
   if(hunger.complete||hunger.next>match.frame)continue;
   hunger.evalCount++;hunger.ticks++;hunger.next+=ticks(ability(match,1).periodMs);const target=match.units.get(hunger.target);
   if(!target){endHunger(match,hero,hunger);continue;}
   if(hunger.ticks===ability(match,1).ticks||!hasUnitAbility(match,target,ability(match,1).buff)||isMagicImmune(match,target))endHunger(match,hero,hunger);
   if(!isMagicImmune(match,target))match.damage(hero,target,hunger.damage*100,"magic");
  }
  current.hungers=current.hungers.filter(value=>!value.complete);advanceHungerSpeed(match,hero,current);
  for(const at of current.animationResets)if(at<=match.frame)hero.animationOverride={sequence:"stand",begin:match.frame,until:match.frame+1};
  current.animationResets=current.animationResets.filter(at=>at>match.frame);
  for(const record of current.cullingBuffs)if(record.until<=match.frame||match.units.get(record.target)?.hp<=0)removeCullingBuff(match,hero,record);
  current.cullingBuffs=current.cullingBuffs.filter(value=>!value.complete);
  for(const entry of current.effects){const target=match.units.get(entry.target);if(target){entry.x=target.x;entry.y=target.y;}}
  current.effects=current.effects.filter(value=>value.until>match.frame);
 },
 modifyStats(match,hero,stats){if(hasUnitAbility(match,hero,ability(match,2).buff))stats.manaRegen+=ability(match,2).nativeAuraManaRegenHundredths;return stats;},
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target))return null;
  if(hero.skills[3]&&target.hp<=match.rank(hero,3).threshold*100&&match.canCast(hero,3,target)&&within(hero,target,match.rank(hero,3).castRange))return {actor:hero.team,type:"cast",arg:3,target:target.id};
  if(hero.skills[0]&&within(hero,target,ability(match,0).radius)&&match.canCast(hero,0))return {actor:hero.team,type:"cast",arg:0};
  if(hero.skills[1]&&!hasUnitAbility(match,target,ability(match,1).buff)&&match.canCast(hero,1,target)&&within(hero,target,match.rank(hero,1).castRange))return {actor:hero.team,type:"cast",arg:1,target:target.id};
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.axe,result=[];if(!current)return result;
  if(hero.hp>0&&hasUnitAbility(match,hero,ability(match,2).buff)){const art=ability(match,2).aura;result.push({key:`axe:${hero.id}:helixAura`,source:hero.id,target:hero.id,skill:2,model:art.model,attachment:art.attachment,sequence:"stand",loop:true});}
  for(const entry of current.effects){
   if(entry.until<=match.frame)continue;
   const target=match.units.get(entry.target),ground=!target||target.hp<=0,art=entry.art;let sequence=art.sequence,begin=entry.begin,phase="initial",loop=false;
   if(entry.releaseAt!==null){sequence="death";begin=entry.releaseAt;phase="release";}
   else if(entry.sustained){const birth=ticks(art.nativeSequences?.birth?.durationMs??0);if(art.nativeSequences?.stand&&match.frame>=entry.begin+birth){sequence="stand";begin=entry.begin+birth;phase="stand";loop=true;}}
   result.push({kind:ground?"ground":"attachment",key:`axe:${hero.id}:effect:${entry.serial}:${phase}`,source:hero.id,target:ground?0:entry.target,skill:entry.slot,model:art.model,attachment:art.attachment,sequence,loop,begin,until:entry.until,x:entry.x,y:entry.y,height:0,allowDead:true});
  }
  return result;
 },
};
