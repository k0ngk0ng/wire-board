import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {applyStun}from "../status.mjs";
import {hasUnitAbility,isMagicImmune,captureSpellBlock}from "../spell-protection.mjs";

function state(hero){hero.skillState??={};return hero.skillState.bountyHunter??={sequence:0,shots:[],chains:[],effects:[],jinada:{registered:false,ready:false,lastProc:0,next:0,watches:[],readyAt:0},maims:[],wind:null,windWatches:[],windDamageGuard:0,tracks:[]};}
function ability(match,slot){return match.data.abilities[match.data.heroes.bountyHunter.abilities[slot]];}
function squared(a,b){const dx=a.x-b.x,dy=a.y-b.y;return dx*dx+dy*dy;}
function within(a,b,radius){const limit=radius*fixed;return squared(a,b)<=limit*limit;}
function unitType(match,unit){return match.blueprint(unit).id??unit.key;}
function classified(match,unit,kind){return Boolean(unit[kind]||match.blueprint(unit).unitTypes?.includes(kind));}
function addBuff(unit,id){unit.skillState??={};unit.skillState.buffs??=[];if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);}
function removeBuff(unit,id){for(const current of [unit,unit.skillState])if(current)for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"]){const values=current[key];if(Array.isArray(values))current[key]=values.filter(value=>value!==id);else if(values&&typeof values==="object")delete values[id];}}
function nativeVictim(match,hero,target){return Boolean(target&&target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!target.invulnerable&&!classified(match,target,"mechanical")&&!hasUnitAbility(match,target,"Aloc")&&!isMagicImmune(match,target));}
function heroOwners(match){return match.players.filter(hero=>hero?.key==="bountyHunter");}

function effect(match,hero,target,slot,art,sequence=null){
 if(!art?.model)return;
 const current=state(hero),animation=sequence??art.sequence,duration=art.nativeSequences[animation]?.durationMs??art.modelDurationMs;
 if(duration<=0)return;
 const entry={serial:++current.sequence,target:target.id,slot,art,sequence:animation,x:target.x,y:target.y,begin:match.frame,until:match.frame+ticks(duration)};current.effects.push(entry);
 match.emit("skillEffect",{source:hero.id,target:target.id,skill:slot,model:art.model,attachment:art.attachment,sequence:animation,durationMs:duration,persistent:true,phase:"bountyHunterOriginal",x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
}

function proxy(match,hero,definition,point,team=hero.team){return {id:match.nextId++,key:definition.id,kind:"proxy",team,ownerActor:team===hero.team?hero.actor??hero.team:point.actor??point.team,x:point.x,y:point.y,hp:definition.hp*100,maxHp:definition.hp*100,abilities:[...definition.nativeAbilityIds],skillState:{},definition};}
function timerDelay(from,to,speed){const distance=Math.round(Math.hypot(to.x-from.x,to.y-from.y)),milliseconds=Math.ceil(distance*1000/(fixed*speed));return Math.max(1,ticks(milliseconds));}

function shoot(match,hero,from,target,rank,blocked=false){
 const current=state(hero),definition=ability(match,0);current.shots.push({serial:++current.sequence,source:from.id===hero.id?null:from,target:target.id,targetGeneration:target.disjointGeneration??0,x:from.x,y:from.y,rank:{...rank},blocked,begin:match.frame});
}

function bounce(match,hero,chain){
 const previous=match.units.get(chain.target);if(!previous){chain.complete=true;return;}
 const definition=ability(match,0),candidates=[...match.units.values()].filter(target=>!chain.visited.includes(target.id)&&hasUnitAbility(match,target,definition.bounce.requiredBuff)&&within(previous,target,definition.bounce.radius)).sort((a,b)=>a.id-b.id);
 if(candidates.length===0){chain.complete=true;return;}
 const target=candidates[match.random(0,candidates.length-1)],source=proxy(match,hero,definition.bounce.proxy,previous);source.abilities.push(definition.id);source.abilityLevels={[definition.id]:chain.rank.rank};chain.visited.push(target.id);chain.target=target.id;chain.next=match.frame+timerDelay(previous,target,definition.bounce.timerSpeed);
 match.emit("shurikenBounce",{source:source.id,creditHero:hero.id,target:target.id,skill:0,from:previous.id});
 if(nativeVictim(match,hero,target))shoot(match,hero,source,target,chain.rank,captureSpellBlock(match,source,target,0));
}

function advanceShots(match,hero){
 const current=state(hero),definition=ability(match,0),step=Math.round(definition.projectileSpeed*fixed*50/1000);
 for(const shot of current.shots){
  if(shot.begin===match.frame)continue;
  const target=match.units.get(shot.target);if(!target){shot.complete=true;continue;}
  const dx=target.x-shot.x,dy=target.y-shot.y,distance=Math.round(Math.hypot(dx,dy));
  if(distance>step){shot.x+=Math.round(dx*step/distance);shot.y+=Math.round(dy*step/distance);continue;}
  shot.x=target.x;shot.y=target.y;shot.complete=true;
  if(!shot.blocked&&nativeVictim(match,hero,target)){applyStun(match,target,shot.rank.stunMs,definition.stunBuff.id);match.damage(shot.source??hero,target,shot.rank.damage*100,"magic",shot.source?{creditHero:hero.id}:{});}
  effect(match,hero,target,0,definition.projectile,"death");match.emit("impact",{source:shot.source?.id??hero.id,creditHero:hero.id,target:target.id,skill:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 }
 current.shots=current.shots.filter(value=>!value.complete);
}

function containers(match,hero,all=false){
 const current=state(hero),definition=ability(match,1),rank=hero.skills[1],selected=current.jinada.ready&&rank?definition.levels[rank-1].container:null;
 for(const level of definition.levels)if(all)addBuff(hero,level.container);else if(level.container!==selected)removeBuff(hero,level.container);
}

function consumeJinada(match,hero){
 const current=state(hero);if(current.jinada.ready)effect(match,hero,hero,1,ability(match,1).readyEffect,"death");current.jinada.ready=false;current.jinada.lastProc=match.frame;current.jinada.watches=[];removeBuff(hero,ability(match,1).readyEffectAbility);containers(match,hero);
}

function maim(match,hero,target){
 const definition=ability(match,1).maim,current=state(hero),until=match.frame+ticks(definition.durationMs);target.skillState??={};target.skillState.slows??=[];
 target.skillState.slows=target.skillState.slows.filter(entry=>entry.ability!==definition.ability);target.skillState.slows.push({source:hero.id,ability:definition.ability,buff:definition.buff.id,stackGroup:definition.buff.id,until,moveBasisPoints:definition.moveSlowBasisPoints,attackBasisPoints:definition.attackSlowBasisPoints});addBuff(target,definition.container);addBuff(target,definition.buff.id);current.maims=current.maims.filter(entry=>entry.target!==target.id);current.maims.push({target:target.id,until});effect(match,hero,target,1,definition.effect);
}

function clearWind(match,hero){
 const current=state(hero);if(!current.wind)return;current.wind=null;removeBuff(hero,ability(match,2).buff.id);hero.skillState.invisibility=hero.skillState.invisibility?.filter(entry=>entry.source!==hero.id||entry.ability!==ability(match,2).id)??[];containers(match,hero);
}

function windWalk(match,hero,rank){
 const current=state(hero),definition=ability(match,2);clearWind(match,hero);current.wind={begin:match.frame,fadeAt:match.frame+ticks(rank.fadeMs),guardUntil:match.frame+ticks(rank.attackGuardMs),until:match.frame+ticks(rank.durationMs)};addBuff(hero,definition.buff.id);hero.skillState.invisibility??=[];hero.skillState.invisibility.push({source:hero.id,ability:definition.id,buff:definition.buff.id,enabled:false,until:current.wind.until});containers(match,hero,true);match.emit("skillSound",{source:hero.id,target:hero.id,skill:2,key:"bountyHunterWindWalk"});
}

function syncTrackSight(match,target){
 const saved=target.skillState?.bountyHunterReward,active=Boolean(target.hp>0&&saved&&saved.until>match.frame&&hasUnitAbility(match,target,ability(match,3).buff.id));if(!target.skillState)return;
 for(const key of ["directSightReveals","trueSightReveals"]){target.skillState[key]=target.skillState[key]?.filter(entry=>entry.ability!==ability(match,3).id)??[];if(active)target.skillState[key].push({source:saved.owner,team:saved.team,ability:ability(match,3).id,from:saved.begin,until:saved.until});}
}

function aura(match,hero){
 const current=state(hero),definition=ability(match,3).aura;
 for(const target of match.units.values()){
  const applies=target.hp>0&&current.tracks.some(record=>!record.complete&&record.proxy.hp>0&&record.proxy.team!==target.team&&within(record.proxy,target,definition.radius));target.skillState??={};target.skillState.speedBonuses=target.skillState.speedBonuses?.filter(entry=>entry.source!==hero.id||entry.ability!==definition.ability)??[];
  if(applies)target.skillState.speedBonuses.push({source:hero.id,ability:definition.ability,buff:definition.buff.id,stackGroup:definition.buff.id,until:match.frame+ticks(ability(match,3).periodMs)+1,moveBasisPoints:definition.moveBasisPoints,attackBasisPoints:definition.attackBasisPoints});
 }
}

function endTrack(match,hero,record){
 if(record.complete)return;record.complete=true;const target=match.units.get(record.target);if(target)effect(match,hero,target,3,ability(match,3).effect,"death");match.killNoReward(null,record.proxy,"bounty-track-proxy");
}

function track(match,hero,target,rank,blocked){
 const current=state(hero),definition=ability(match,3),until=match.frame+ticks(rank.durationMs);target.skillState??={};target.skillState.bountyHunterReward={owner:hero.id,actor:hero.actor??hero.team,team:hero.team,rank:rank.rank,begin:match.frame,until};
 if(!blocked){addBuff(target,definition.buff.id);target.skillState.bountyHunterTrackBuffUntil=until;}
 const marker=proxy(match,hero,definition.proxy,target,target.team);marker.abilities.push(definition.aura.ability);marker.abilityLevels={[definition.aura.ability]:1};current.tracks.push({serial:++current.sequence,target:target.id,proxy:marker,begin:match.frame,next:match.frame+ticks(definition.periodMs),evaluations:0,complete:false});syncTrackSight(match,target);
}

function payout(match,victim){
 const reward=victim.skillState?.bountyHunterReward;if(victim.kind!=="hero"||!reward||reward.until<=match.frame)return;
 const owner=match.players.find(value=>(value?.actor??value?.team)===reward.actor)??match.units.get(reward.owner);if(!owner)return;
 const rank=ability(match,3).levels[reward.rank-1],definition=ability(match,3),text=definition.floatingText,grant=(hero,gold)=>{hero.gold+=gold;match.emit("bountyGold",{source:reward.owner,target:hero.id,textTarget:hero.id,skill:3,amount:gold,text:"+"+String(gold),audienceActor:hero.actor??hero.team,lifetimeMs:text.lifetimeMs,fadeMs:text.fadeMs,color:text.colorRgba,colorEncoding:"rgba",floatingText:text});};grant(owner,rank.ownerGold);
 const limit=definition.allyRadius*fixed;for(const ally of match.players)if(ally&&ally.id!==owner.id&&ally.team===reward.team&&squared(ally,victim)<limit*limit)grant(ally,rank.allyGold);
}

export const bountyHunterKit={
 target(slot){return slot===1?"passive":slot===2?"none":"unit";},
 canCast(match,hero,slot,target){if(slot===2)return true;if(slot===1||!target||!match.visibleTo(hero.team,target))return false;return slot===0?nativeVictim(match,hero,target):target.kind==="hero"&&target.hp>0&&target.team!==hero.team&&!target.invulnerable;},
 onLearn(match,hero,slot){if(slot!==1||hero.skills[1]!==1||hero.illusion||hero.isIllusion)return;const current=state(hero);if(current.jinada.registered)return;current.jinada.registered=true;current.jinada.next=match.frame+ticks(ability(match,1).periodMs);current.jinada.lastProc=match.started??0;},
 onSpellStart(match,caster){if(caster.key==="bountyHunter")clearWind(match,caster);},
 onDisjoint(match,target){for(const hero of heroOwners(match))state(hero).shots=state(hero).shots.filter(shot=>shot.target!==target.id||shot.targetGeneration===(target.disjointGeneration??0));},
 onCastStart(match,hero){clearWind(match,hero);return true;},
 onSpellEffect(match,caster,event){if(caster.key==="bountyHunter"&&event.kind==="item")clearWind(match,caster);},
 onCast(match,hero,order,rank){
  const target=match.units.get(order.target);
  if(order.arg===0&&target){const blocked=captureSpellBlock(match,hero,target,0),current=state(hero);shoot(match,hero,hero,target,rank,blocked);if(!blocked&&!hasUnitAbility(match,hero,ability(match,0).bounce.excludedCasterMarker))current.chains.push({target:target.id,visited:[target.id],rank:{...rank},next:match.frame+timerDelay(hero,target,ability(match,0).bounce.timerSpeed),complete:false});}
  else if(order.arg===2)windWalk(match,hero,rank);
  else if(order.arg===3&&target)track(match,hero,target,rank,captureSpellBlock(match,hero,target,3));
 },
 onAttackStart(match,attacker,target){
  if(attacker.key!=="bountyHunter")return;const current=state(attacker);containers(match,attacker);
  if(current.jinada.ready&&target.team!==attacker.team&&target.kind!=="structure")current.jinada.watches.push({target:target.id,until:match.frame+ticks(ability(match,1).watchMs)});
  if(current.wind&&current.wind.guardUntil<=match.frame){current.windWatches.push({target:target.id,until:match.frame+ticks(ability(match,2).watchMs)});clearWind(match,attacker);}
 },
 onAttackRoll(match,hero,target,hit){
  const current=state(hero),rank=hero.skills[1];if(!rank||!current.jinada.ready||target.team===hero.team||target.kind==="structure"||!hasUnitAbility(match,hero,ability(match,1).levels[rank-1].container))return;const multiplier=ability(match,1).levels[rank-1].criticalBasisPoints;hit.amount=Math.floor(hit.amount*multiplier/10000);hit.critical=multiplier;match.emit("critical",{source:hero.id,target:target.id,skill:1,amount:hit.amount,multiplierBasisPoints:multiplier});
 },
 onDamage(match,source,target,amount){
  for(const hero of heroOwners(match)){
   if(source.id!==hero.id)continue;const current=state(hero),definition=ability(match,1),watched=current.jinada.watches.some(entry=>entry.target===target.id&&entry.until>match.frame);
   if(current.jinada.ready&&watched&&(amount>definition.damageThreshold*100||target.kind==="structure"||definition.thresholdExceptions.includes(unitType(match,target)))){maim(match,hero,target);consumeJinada(match,hero);}
   const wind=current.windWatches.find(entry=>entry.target===target.id&&entry.until>match.frame);if(!wind)continue;current.windWatches=current.windWatches.filter(entry=>entry!==wind);
   if(current.windDamageGuard>match.frame)continue;current.windDamageGuard=match.frame+ticks(ability(match,2).damageGuardMs);
   if(target.kind==="structure"||target.team===hero.team)continue;const windDefinition=ability(match,2),damage=windDefinition.backstabPerRank*hero.skills[2]*100,text=windDefinition.floatingText;match.damage(hero,target,damage,"physical",windDefinition.damageProfile);match.emit("windWalkBackstab",{source:hero.id,target:target.id,textTarget:hero.id,skill:2,amount:damage,text:String(damage/100),color:text.colorRgba,colorEncoding:"rgba",lifetimeMs:text.lifetimeMs,fadeMs:text.fadeMs,floatingText:text});
  }
 },
 onUnitDeath(match,killer,victim){
  payout(match,victim);
  for(const hero of heroOwners(match)){
   const current=state(hero);if(hero.id===victim.id){if(current.jinada.ready)consumeJinada(match,hero);clearWind(match,hero);}
   for(const record of current.tracks)if(record.target===victim.id)endTrack(match,hero,record);current.tracks=current.tracks.filter(record=>!record.complete);
   for(const record of current.maims)if(record.target===victim.id)record.until=match.frame;
   aura(match,hero);
  }
  if(victim.skillState){removeBuff(victim,ability(match,3).buff.id);syncTrackSight(match,victim);}
 },
 onTick(match,hero){
  const current=state(hero),jinada=current.jinada,definition=ability(match,1);jinada.watches=jinada.watches.filter(entry=>entry.until>match.frame);current.windWatches=current.windWatches.filter(entry=>entry.until>match.frame);
  if(jinada.registered&&jinada.next<=match.frame){jinada.next+=ticks(definition.periodMs);const rank=hero.skills[1];if(rank&&!jinada.ready&&hero.hp>0&&unitType(match,hero)==="Naka"&&match.frame-jinada.lastProc>ticks(definition.levels[rank-1].procCooldownMs)){jinada.ready=true;jinada.readyAt=match.frame;addBuff(hero,definition.readyEffectAbility);if(!hasUnitAbility(match,hero,ability(match,2).buff.id))addBuff(hero,definition.levels[rank-1].container);}}
  for(const record of current.maims){const target=match.units.get(record.target);if(!target||target.hp<=0||record.until<=match.frame||!hasUnitAbility(match,target,definition.maim.container)||!hasUnitAbility(match,target,definition.maim.buff.id)){record.complete=true;if(target){target.skillState.slows=target.skillState.slows?.filter(entry=>entry.source!==hero.id||entry.ability!==definition.maim.ability)??[];removeBuff(target,definition.maim.container);removeBuff(target,definition.maim.buff.id);}}}current.maims=current.maims.filter(record=>!record.complete);
  if(current.wind){if(hero.hp<=0||current.wind.until<=match.frame||!hasUnitAbility(match,hero,ability(match,2).buff.id))clearWind(match,hero);else if(current.wind.fadeAt<=match.frame){const marker=hero.skillState.invisibility.find(entry=>entry.source===hero.id&&entry.ability===ability(match,2).id);if(marker)marker.enabled=true;}}
  for(const chain of current.chains)if(chain.next<=match.frame)bounce(match,hero,chain);current.chains=current.chains.filter(chain=>!chain.complete);advanceShots(match,hero);
  let auraDue=false;for(const record of current.tracks){const target=match.units.get(record.target);if(!target){endTrack(match,hero,record);auraDue=true;continue;}record.proxy.x=target.x;record.proxy.y=target.y;if(target.skillState.bountyHunterTrackBuffUntil<=match.frame)removeBuff(target,ability(match,3).buff.id);syncTrackSight(match,target);if(target.hp<=0){endTrack(match,hero,record);auraDue=true;continue;}if(record.next<=match.frame){record.next+=ticks(ability(match,3).periodMs);record.evaluations++;auraDue=true;if(record.evaluations>ability(match,3).cleanupAfterEvaluations&&!hasUnitAbility(match,target,ability(match,3).buff.id))endTrack(match,hero,record);}}
  current.tracks=current.tracks.filter(record=>!record.complete);if(auraDue)aura(match,hero);
  for(const entry of current.effects){const target=match.units.get(entry.target);if(target){entry.x=target.x;entry.y=target.y;}}current.effects=current.effects.filter(entry=>entry.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target))return null;
  for(const slot of [3,0])if(hero.skills[slot]&&match.canCast(hero,slot,target)&&within(hero,target,match.rank(hero,slot).castRange)&&(slot!==3||!hasUnitAbility(match,target,ability(match,3).buff.id)))return {actor:hero.actor??hero.team,type:"cast",arg:slot,target:target.id};
  if(hero.skills[2]&&!state(hero).wind&&match.canCast(hero,2))return {actor:hero.actor??hero.team,type:"cast",arg:2,target:0};return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.bountyHunter,result=[];if(!current)return result;
  for(const shot of current.shots){const target=match.units.get(shot.target);result.push({kind:"projectile",key:`bountyHunter:${hero.id}:shuriken:${shot.serial}`,source:hero.id,target:shot.target,skill:0,model:ability(match,0).projectile.model,sequence:"stand",loop:true,begin:shot.begin,x:shot.x,y:shot.y,height:match.blueprint(hero).weaponVisual?.launchZ??60,facingMilliRadians:target?Math.round(Math.atan2(target.y-shot.y,target.x-shot.x)*1000):0,allowDead:true});}
  if(current.jinada.ready&&hero.hp>0){const art=ability(match,1).readyEffect,birth=ticks(art.nativeSequences.birth?.durationMs??0),standing=match.frame>=current.jinada.readyAt+birth;result.push({kind:"attachment",key:`bountyHunter:${hero.id}:jinada:${current.jinada.readyAt}:${standing?"stand":"birth"}`,source:hero.id,target:hero.id,skill:1,model:art.model,attachment:art.attachment,sequence:standing?"stand":"birth",loop:standing,begin:standing?current.jinada.readyAt+birth:current.jinada.readyAt});}
  for(const record of current.tracks){const target=match.units.get(record.target);if(!target||record.complete)continue;const art=ability(match,3).effect;result.push({kind:"attachment",key:`bountyHunter:${hero.id}:track:${record.serial}`,source:hero.id,target:target.id,skill:3,model:art.model,attachment:art.attachment,sequence:"stand",loop:true,begin:record.begin,audienceTeams:[1-target.team],observers:true});}
  for(const entry of current.effects){if(entry.until<=match.frame)continue;const target=match.units.get(entry.target),ground=!target||target.hp<=0;result.push({kind:ground?"ground":"attachment",key:`bountyHunter:${hero.id}:effect:${entry.serial}`,source:hero.id,target:ground?0:entry.target,skill:entry.slot,model:entry.art.model,attachment:entry.art.attachment,sequence:entry.sequence,loop:false,begin:entry.begin,until:entry.until,x:entry.x,y:entry.y,height:0,allowDead:true,...(entry.slot===3?{audienceTeams:[target?1-target.team:hero.team],observers:true}:{})});}
  return result;
 },
};
