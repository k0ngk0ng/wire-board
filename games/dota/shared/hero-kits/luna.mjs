import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {launchAttackBounce}from "../attack-projectiles.mjs";
import {applyStun}from "../status.mjs";

function state(hero){hero.skillState??={};return hero.skillState.luna??={sequence:0,glaives:[],eclipses:[],visualEffects:[],nightUntil:0,nightBegin:0};}
function ability(match,slot){return match.data.abilities[match.data.heroes.luna.abilities[slot]];}
function within(a,b,radius){const dx=a.x-b.x,dy=a.y-b.y,limit=radius*fixed;return dx*dx+dy*dy<=limit*limit;}
function squared(a,b){const dx=a.x-b.x,dy=a.y-b.y;return dx*dx+dy*dy;}
function unitType(match,unit){return match.blueprint(unit).id??unit.key;}
function hasAbility(match,unit,id){return Boolean(unit.abilities?.includes?.(id)||unit.abilities?.[id]||unit.buffs?.includes?.(id)||unit.skillState?.buffs?.includes?.(id)||match.blueprint(unit).nativeAbilityIds?.includes(id));}
function classified(match,unit,kind){return Boolean(unit[kind]||match.blueprint(unit).unitTypes?.includes(kind));}
function blocked(match,unit){const definition=ability(match,3);return Boolean(unit.magicImmune||definition.blockedAbilityIds.some(id=>hasAbility(match,unit,id))||unit.skillState?.flags?.[definition.blockedHashtableFlag]===1);}
function upgraded(match,hero){return hero.inventory?.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id))??false;}

function addVisual(match,hero,target,slot,holdMs,point){
 const current=state(hero),definition=ability(match,3),until=match.frame+ticks(holdMs);
 const record={serial:++current.sequence,target:target?.id??0,skill:slot,begin:match.frame,until,releaseUntil:until+ticks(definition.effect.releaseMs),x:target?.x??point.x,y:target?.y??point.y,ground:!target};
 if(target?.hp<=0){record.ground=true;record.until=match.frame;record.releaseUntil=match.frame+ticks(definition.effect.releaseMs);}
 current.visualEffects.push(record);
 match.emit("skillEffect",{source:hero.id,target:record.target,skill:slot,model:definition.effect.model,attachment:definition.effect.attachment,sequence:definition.effect.sequence,durationMs:holdMs,phase:slot===0?"beam":"eclipse",persistent:true,x:Math.round(record.x/fixed),y:Math.round(record.y/fixed)});
 return record;
}

function refreshBlessing(match,hero){
 const definition=ability(match,2),rank=hero.skills[2];
 for(const target of match.units.values())if(target.skillState?.attackBonuses)target.skillState.attackBonuses=target.skillState.attackBonuses.filter(value=>value.source!==hero.id||value.ability!==definition.id);
 if(!rank||hero.hp<=0)return;
 const parameters=definition.levels[rank-1];
 for(const target of match.units.values()){
  if(target.kind!=="hero"||target.hp<=0||target.team!==hero.team||!within(hero,target,parameters.aoe))continue;
  target.skillState??={};target.skillState.attackBonuses??=[];
  target.skillState.attackBonuses.push({source:hero.id,ability:definition.id,stackGroup:definition.buff.id,damageHundredths:parameters.damageBonus*100,until:match.frame+2});
 }
}

function eclipseTargets(match,hero,eclipse){
 const definition=ability(match,3);
 return [...match.units.values()].filter(target=>{
  if(!within(hero,target,definition.radius)||(eclipse.hits[target.id]??0)>=eclipse.limit)return false;
  if(unitType(match,target)===definition.ignoredUnitType)return true;
  return target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!blocked(match,target)&&!hasAbility(match,target,definition.excludedMarker)&&match.visibleTo(hero.team,target)&&(!classified(match,target,"ancient")||definition.allowedAncientUnitTypes.includes(unitType(match,target)));
 }).sort((a,b)=>a.id-b.id);
}

function evaluateEclipse(match,hero,eclipse,explicit=false){
 const definition=ability(match,3),profile=eclipse.counterProfile,increment=!explicit||profile.incrementOnExplicitEvaluation;
 if(increment&&profile.incrementBeforeCondition)eclipse.evaluations++;
 for(const [minimum,maximum]of definition.unusedRandomRanges)match.random(minimum,maximum);
 const candidates=eclipseTargets(match,hero,eclipse),target=candidates.length?candidates[match.random(0,candidates.length-1)]:null;
 let actualTarget=0;
 if(hero.hp>0&&target&&unitType(match,target)!==definition.ignoredUnitType){
  actualTarget=target.id;eclipse.hits[target.id]=(eclipse.hits[target.id]??0)+1;
  addVisual(match,hero,target,3,definition.unitEffectMs);
  match.damage(hero,target,eclipse.beamRank*definition.beamDamagePerRank*100,"magic");
 }else if(hero.hp>0){
  const [minimum,maximum]=definition.groundRandomRange;
  addVisual(match,hero,null,3,definition.groundEffectMs,{x:hero.x+match.random(minimum,maximum)*fixed,y:hero.y+match.random(minimum,maximum)*fixed});
 }
 match.emit("eclipsePulse",{source:hero.id,target:actualTarget,skill:3,serial:eclipse.serial,beamRank:eclipse.beamRank,evaluationCount:eclipse.evaluations,explicit});
 if(eclipse.evaluations+1===eclipse.maximum||hero.hp<=0)eclipse.complete=true;
 if(increment&&!profile.incrementBeforeCondition)eclipse.evaluations++;
}

function releaseVisuals(match,hero,target){
 const current=hero.skillState?.luna;if(!current)return;
 for(const visual of current.visualEffects)if(visual.target===target.id&&!visual.ground){
  visual.x=target.x;visual.y=target.y;
  if(target.hp<=0&&visual.until>match.frame){visual.until=match.frame;visual.releaseUntil=match.frame+ticks(ability(match,3).effect.releaseMs);visual.ground=true;}
 }
}

function nextGlaive(match,hero,previous,hit,chain){
 const definition=ability(match,1);
 if(chain.index+1>=chain.maximum)return false;
 const candidates=[...match.units.values()].filter(target=>!chain.visited.includes(target.id)&&!target.invulnerable&&match.canAttack(hero,target,false)&&match.visibleTo(hero.team,target)&&within(previous,target,definition.radius));
 candidates.sort((a,b)=>squared(previous,a)-squared(previous,b)||a.id-b.id);
 const target=candidates[0];if(!target)return false;
 const index=chain.index+1;
 const shot=launchAttackBounce(match,hero,previous,target,hit,{damageBasisPoints:definition.retainedDamageBasisPoints,speed:definition.speed,bounce:{serial:chain.serial,index,visited:[...chain.visited],maximum:chain.maximum}});
 chain.pendingAt=shot.at;chain.pendingTarget=target.id;
 return true;
}

export const lunaKit={
 target(slot){return slot===0?"unit":slot===3?"none":"passive";},
 canCast(match,hero,slot,target){
  if(slot===3)return true;
  return slot===0&&Boolean(target&&target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!target.invulnerable&&!classified(match,target,"mechanical")&&!classified(match,target,"ancient")&&!blocked(match,target)&&match.visibleTo(hero.team,target));
 },
 modifyRank(match,hero,slot,rank){return slot===3&&upgraded(match,hero)?{...rank,...ability(match,3).scepter.levels[rank.rank-1],scepter:true}:rank;},
 onLearn(match,hero,slot){
  const current=state(hero);
  if(slot===1)current.glaiveResearch=ability(match,1).levels[hero.skills[1]-1].additionalTargets;
  if(slot===2){current.sightResearched=true;refreshBlessing(match,hero);}
 },
 onCast(match,hero,order,rank){
  if(order.arg===0){
   const target=match.units.get(order.target);if(!target)return;
   addVisual(match,hero,target,0,ability(match,3).effect.nativeSequences.birth.durationMs);
   applyStun(match,target,rank.stunMs,ability(match,0).stunBuff);match.damage(hero,target,rank.damage*100,"magic");
   match.emit("impact",{source:hero.id,target:target.id,skill:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
  }else if(order.arg===3){
   const current=state(hero),definition=ability(match,3);
   let beamRank=hero.skillState?.abilityLevels?.A042??(hero.key==="luna"?hero.skills[0]:0);
   if(beamRank===0&&unitType(match,hero)!=="E005")beamRank=definition.nonLunaFallbackBeamRank;
   const eclipse={serial:++current.sequence,beamRank,maximum:rank.beams,limit:rank.scepter?definition.scepter.perTargetLimit:definition.perTargetLimit,hits:{},next:match.frame+ticks(definition.periodMs),counterProfile:{...definition.evaluationCounterProfile},evaluations:definition.evaluationCounterProfile.initial};
   current.eclipses.push(eclipse);evaluateEclipse(match,hero,eclipse,true);current.eclipses=current.eclipses.filter(value=>!value.complete);
   current.nightBegin=match.frame;current.nightUntil=Math.max(current.nightUntil,match.frame+ticks(definition.night.durationMs));
  }
 },
 onTick(match,hero){
  const current=state(hero);refreshBlessing(match,hero);
  current.glaives=current.glaives.filter(chain=>chain.pendingAt>=match.frame||match.effects.some(hit=>hit.source===hero.id&&hit.bounce?.serial===chain.serial));
  for(const eclipse of current.eclipses)while(!eclipse.complete&&eclipse.next<=match.frame){evaluateEclipse(match,hero,eclipse);eclipse.next+=ticks(ability(match,3).periodMs);}
  current.eclipses=current.eclipses.filter(eclipse=>!eclipse.complete);
  for(const visual of current.visualEffects){
   const target=match.units.get(visual.target);
   if(!visual.ground&&target?.hp>0){visual.x=target.x;visual.y=target.y;}
   else if(!visual.ground&&visual.until>match.frame){visual.ground=true;visual.until=match.frame;visual.releaseUntil=match.frame+ticks(ability(match,3).effect.releaseMs);}
  }
  current.visualEffects=current.visualEffects.filter(visual=>visual.releaseUntil>match.frame);
 },
 onAttackImpact(match,hero,target,hit){
  const current=state(hero),serial=hit.bounce?.serial;
  let chain=hit.secondary?current.glaives.find(value=>value.serial===serial):null;
  if(hit.miss){if(chain)current.glaives=current.glaives.filter(value=>value!==chain);return;}
  if(hit.secondary){
   if(!chain||hit.bounce.index!==chain.index+1)return;
   chain.index=hit.bounce.index;chain.visited.push(target.id);
  }else{
   const count=current.glaiveResearch??(hero.skills[1]?ability(match,1).levels[hero.skills[1]-1].additionalTargets:0);
   if(!count)return;
   chain={serial:++current.sequence,index:0,maximum:count+1,visited:[target.id]};current.glaives.push(chain);
  }
  if(!nextGlaive(match,hero,target,hit,chain))current.glaives=current.glaives.filter(value=>value!==chain);
 },
 onDamage(match,source,target){if(target.hp<=0)for(const hero of match.players)if(hero?.key==="luna")releaseVisuals(match,hero,target);},
 modifySight(match,unit,baseSight,isNight){
  if(unitType(match,unit)!=="E005")return baseSight;
  const researched=unit.skillState?.luna?.sightResearched||match.players.some(hero=>hero?.key==="luna"&&(hero.actor??hero.team)===(unit.actor??unit.team)&&hero.skillState?.luna?.sightResearched);
  return researched&&isNight?Math.min(match.blueprint(unit).sight.day,baseSight+ability(match,2).sightUpgrade.bonus):baseSight;
 },
 timeOfDay(match,hero){const current=hero.skillState?.luna;return current?.nightUntil>match.frame?{phase:"night",until:current.nightUntil,begin:current.nightBegin}:null;},
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target))return null;
  if(hero.skills[3]&&match.canCast(hero,3)&&within(hero,target,ability(match,3).radius))return {actor:hero.team,type:"cast",arg:3};
  if(hero.skills[0]&&match.canCast(hero,0,target)&&within(hero,target,match.rank(hero,0).castRange))return {actor:hero.team,type:"cast",arg:0,target:target.id};
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.luna,result=[];if(!current)return result;
  const blessing=ability(match,2),definition=ability(match,3);
  if(hero.hp>0&&hero.skills[2])result.push({key:`luna:${hero.id}:blessing:owner`,source:hero.id,target:hero.id,skill:2,model:blessing.ownerEffect.model,attachment:blessing.ownerEffect.attachment,buff:blessing.buff.id,sequence:"stand",loop:true});
  for(const target of match.units.values())if(target.hp>0&&target.skillState?.attackBonuses?.some(value=>value.source===hero.id&&value.ability===blessing.id&&value.until>match.frame))result.push({key:`luna:${hero.id}:blessing:${target.id}`,source:hero.id,target:target.id,skill:2,model:blessing.buff.model,attachment:blessing.buff.attachment,buff:blessing.buff.id,sequence:"stand",loop:true});
  for(const visual of current.visualEffects){
   if(visual.releaseUntil<=match.frame)continue;
   const released=visual.until<=match.frame,target=match.units.get(visual.target),ground=visual.ground||!target||target.hp<=0;
   result.push({kind:ground?"ground":"attachment",key:`luna:${hero.id}:effect:${visual.serial}:${released?"death":"birth"}`,source:hero.id,target:ground?0:visual.target,skill:visual.skill,model:definition.effect.model,attachment:definition.effect.attachment,sequence:released?definition.effect.releaseSequence:definition.effect.sequence,releaseSequence:definition.effect.releaseSequence,releaseMs:definition.effect.releaseMs,begin:released?visual.until:visual.begin,until:released?visual.releaseUntil:visual.until,loop:false,x:target?.hp>0?target.x:visual.x,y:target?.hp>0?target.y:visual.y,height:0,allowDead:true});
  }
  return result;
 },
};
