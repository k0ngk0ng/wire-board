import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {hasUnitAbility,isMagicImmune}from "../spell-protection.mjs";

function state(hero){hero.skillState??={};return hero.skillState.ursa??={sequence:0,effects:[],shockSlows:[],overpowers:[],overpowerEffect:0,furyRegistered:false,furyGuardUntil:0,furyWatches:[],furyTargets:[],furyResets:[],enrages:[],enrageUntil:0,enrageEffects:[],bitValues:{}};}
function ability(match,slot){return match.data.abilities[match.data.heroes.ursa.abilities[slot]];}
function owners(match){return match.players.filter(hero=>hero?.key==="ursa");}
function within(a,b,radius){const dx=a.x-b.x,dy=a.y-b.y,limit=radius*fixed;return dx*dx+dy*dy<=limit*limit;}
function classified(match,unit,kind){return Boolean(unit[kind]||match.blueprint(unit).unitTypes?.includes(kind));}
function addBuff(unit,id){unit.skillState??={};unit.skillState.buffs??=[];if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);}
function removeBuff(unit,id){for(const current of [unit,unit.skillState])if(current)for(const key of ["buffs","nativeBuffs","abilities","nativeAbilities"]){const values=current[key];if(Array.isArray(values))current[key]=values.filter(value=>value!==id);else if(values&&typeof values==="object")delete values[id];}}

function effect(match,hero,target,slot,art,until=null,point=null,attachment=null){
 if(!art?.model)return 0;const current=state(hero),position=point??target,entry={serial:++current.sequence,target:point?0:target.id,x:position.x,y:position.y,slot,art,attachment:attachment??art.attachment,begin:match.frame,until:until??match.frame+ticks(art.modelDurationMs),sustained:until!==null,releaseAt:null};current.effects.push(entry);
 match.emit("skillEffect",{source:hero.id,target:entry.target,skill:slot,model:art.model,attachment:entry.attachment,sequence:art.sequence,durationMs:(entry.until-match.frame)*50,persistent:true,phase:"ursaOriginal",x:Math.round(entry.x/fixed),y:Math.round(entry.y/fixed)});return entry.serial;
}

function releaseEffect(match,hero,serial){const entry=state(hero).effects.find(value=>value.serial===serial);if(!entry||entry.releaseAt!==null)return;entry.releaseAt=match.frame;entry.until=match.frame+ticks(entry.art.nativeSequences.death?.durationMs??0);}
function extendEffect(hero,serial,until){const entry=state(hero).effects.find(value=>value.serial===serial&&value.releaseAt===null);if(entry)entry.until=until;}

function damageBits(match,hero,group,raw){
 const current=state(hero),encoded=raw>0?raw&group.mask:0;current.bitValues[group.helper]={raw,encoded};
 for(const bit of group.bits)if(encoded&bit.damage)addBuff(hero,bit.id);else removeBuff(hero,bit.id);
 hero.skillState.attackBonuses??=[];hero.skillState.attackBonuses=hero.skillState.attackBonuses.filter(entry=>entry.source!==hero.id||entry.ability!==group.helper);if(encoded)hero.skillState.attackBonuses.push({source:hero.id,ability:group.helper,stackGroup:group.helper,until:Number.MAX_SAFE_INTEGER,damageHundredths:encoded*100});
}

function groundVictim(match,hero,target){const definition=match.blueprint(target);return target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!target.invulnerable&&!classified(match,target,"mechanical")&&!hasUnitAbility(match,target,"Aloc")&&!isMagicImmune(match,target)&&definition.movementType!=="fly"&&!(definition.targetTypes?.includes("air")&&!definition.targetTypes.includes("ground"));}

function endShock(match,hero,entry){if(entry.complete)return;entry.complete=true;const target=match.units.get(entry.target);if(target){target.skillState.slows=target.skillState.slows?.filter(value=>value.source!==hero.id||value.ability!==ability(match,0).id)??[];removeBuff(target,ability(match,0).buff.id);}releaseEffect(match,hero,entry.effect);}

function earthshock(match,hero,rank){
 const current=state(hero),definition=ability(match,0);effect(match,hero,hero,0,definition.effect,null,{x:hero.x,y:hero.y});
 for(const target of match.units.values())if(groundVictim(match,hero,target)&&within(hero,target,rank.aoe)){
  for(const old of current.shockSlows)if(old.target===target.id)endShock(match,hero,old);const until=match.frame+ticks(rank.durationMs);target.skillState??={};target.skillState.slows??=[];target.skillState.slows.push({source:hero.id,ability:definition.id,buff:definition.buff.id,stackGroup:definition.buff.id,until,moveBasisPoints:rank.moveSlowBasisPoints,attackBasisPoints:rank.attackSlowBasisPoints});addBuff(target,definition.buff.id);current.shockSlows.push({target:target.id,until,effect:effect(match,hero,target,0,definition.buff,until)});match.damage(hero,target,rank.damage*100,"magic");
 }
}

function endOverpower(match,hero,entry,reason,remove=true){
 if(entry.complete)return;entry.complete=true;const current=state(hero),definition=ability(match,1);if(remove){for(const id of [...definition.abilityIds,definition.buff.id])removeBuff(hero,id);hero.skillState.speedBonuses=hero.skillState.speedBonuses?.filter(value=>value.source!==hero.id||value.ability!==definition.abilityIds[0])??[];releaseEffect(match,hero,current.overpowerEffect);current.overpowerEffect=0;}match.emit("overpowerEnd",{source:hero.id,skill:1,reason,attacks:entry.count});
}

function overpower(match,hero,rank){
 const current=state(hero),definition=ability(match,1),until=match.frame+ticks(definition.durationMs);for(const id of [...definition.abilityIds,definition.buff.id])addBuff(hero,id);hero.skillState.speedBonuses??=[];hero.skillState.speedBonuses=hero.skillState.speedBonuses.filter(value=>value.source!==hero.id||value.ability!==definition.abilityIds[0]);hero.skillState.speedBonuses.push({source:hero.id,ability:definition.abilityIds[0],stackGroup:definition.abilityIds[0],until,attackBasisPoints:definition.attackBasisPoints,moveBasisPoints:0});
 current.overpowers.push({rank:rank.rank,limit:rank.attacks,count:0,until,recastAfter:match.frame+ticks(definition.recastDetachAfterMs),complete:false});if(current.overpowerEffect)extendEffect(hero,current.overpowerEffect,until);else current.overpowerEffect=effect(match,hero,hero,1,definition.effect,until);
}

function woundState(target){target.skillState??={};return target.skillState.ursaFury??={count:0,expires:0,owner:0};}
function saveWound(match,target,wound){const definition=ability(match,2);target.skillState.nativeIntegers??={};target.skillState.nativeIntegers[definition.countNativeKey]=wound.count;target.skillState.nativeExpiryFrames??={};target.skillState.nativeExpiryFrames[definition.expiryNativeKey]=wound.expires;}

function endWound(match,hero,entry){if(entry.complete)return;entry.complete=true;const target=match.units.get(entry.target);if(target){const wound=woundState(target);wound.count=0;saveWound(match,target,wound);}releaseEffect(match,hero,entry.effect);}

function temporaryFury(match,hero,damage){const definition=ability(match,2);damageBits(match,hero,definition.damageGroup,Math.min(damage,definition.damageCap));state(hero).furyResets.push(match.frame+ticks(definition.temporaryDamageMs));}

function woundEffectUntil(match,entry,wound){const period=ticks(ability(match,2).woundPollMs);return entry.next>wound.expires?entry.next:entry.next+(Math.floor((wound.expires-entry.next)/period)+1)*period;}

function furyStack(match,hero,target,amount){
 const current=state(hero),definition=ability(match,2),wound=woundState(target),previous=wound.count,step=definition.damageBase+definition.damagePerRank*hero.skills[2];wound.count++;wound.expires=match.frame+ticks(definition.woundDurationMs);
 if(previous===0){wound.count=definition.firstCount;wound.owner=hero.id;const entry={target:target.id,next:match.frame+ticks(definition.woundPollMs),effect:0,complete:false};entry.effect=effect(match,hero,target,2,definition.effect,woundEffectUntil(match,entry,wound));current.furyTargets.push(entry);temporaryFury(match,hero,step);}else{const entry=current.furyTargets.find(value=>value.target===target.id&&!value.complete);if(entry)extendEffect(hero,entry.effect,woundEffectUntil(match,entry,wound));}
 saveWound(match,target,wound);match.emit("furyStack",{source:hero.id,target:target.id,skill:2,count:wound.count,damageEventAmount:amount,first:previous===0,expires:wound.expires});
}

function endEnrage(match,hero,entry){if(entry.complete)return;entry.complete=true;removeBuff(hero,ability(match,3).buff.id);damageBits(match,hero,ability(match,3).damageGroup,0);const current=state(hero);for(const serial of current.enrageEffects)releaseEffect(match,hero,serial);current.enrageEffects=[];}

function refreshEnrage(match,hero,entry){
 if(!hasUnitAbility(match,hero,ability(match,3).buff.id)){endEnrage(match,hero,entry);return;}
 const definition=ability(match,3),factor=Math.fround(Math.fround(definition.baseCoefficientBasisPoints/10000)+Math.fround(Math.fround(definition.perRankCoefficientBasisPoints/10000)*hero.skills[3])),raw=Math.trunc(Math.fround(Math.fround(hero.hp/100)*factor));if(raw!==entry.lastRaw){entry.lastRaw=raw;damageBits(match,hero,definition.damageGroup,raw);}
}

function enrage(match,hero,rank){
 const current=state(hero),definition=ability(match,3);current.enrageUntil=match.frame+ticks(rank.durationMs);for(const id of [definition.buff.id,...definition.secondaryBuffs.map(value=>value.id)])addBuff(hero,id);current.enrages.push({next:match.frame+ticks(definition.pollMs),lastRaw:0,complete:false});if(current.enrageEffects.length)for(const serial of current.enrageEffects)extendEffect(hero,serial,current.enrageUntil);else current.enrageEffects=definition.buff.attachments.map(attachment=>effect(match,hero,hero,3,definition.buff,current.enrageUntil,null,attachment));
}

export const ursaKit={
 target(slot){return slot===2?"passive":"none";},
 canCast(match,hero,slot){return slot!==2;},
 onLearn(match,hero,slot){if(slot===2&&hero.skills[2]===1&&!hero.illusion&&!hero.isIllusion)state(hero).furyRegistered=true;},
 onCast(match,hero,order,rank){if(order.arg===0)earthshock(match,hero,rank);else if(order.arg===1)overpower(match,hero,rank);else if(order.arg===3)enrage(match,hero,rank);},
 onSpellEffect(match,caster,event){
  for(const hero of owners(match)){
   const current=state(hero),purge=event.target===hero.id&&ability(match,1).dispelAbilities.includes(event.ability);
   for(const entry of current.overpowers){if(caster.id===hero.id&&event.ability===ability(match,1).id&&match.frame>entry.recastAfter)endOverpower(match,hero,entry,"recast-detach",false);else if(purge)endOverpower(match,hero,entry,"dispel");}current.overpowers=current.overpowers.filter(entry=>!entry.complete);
   for(const entry of current.enrages)if(purge)endEnrage(match,hero,entry);else refreshEnrage(match,hero,entry);current.enrages=current.enrages.filter(entry=>!entry.complete);
  }
 },
 onAttackStart(match,attacker,target){
  if(attacker.key!=="ursa")return;const current=state(attacker),definition=ability(match,2);for(const entry of current.overpowers){entry.count++;if(entry.count>=entry.limit)endOverpower(match,attacker,entry,"attacks");}current.overpowers=current.overpowers.filter(entry=>!entry.complete);
  for(const entry of current.furyTargets)if(entry.target===target.id&&!entry.complete){const wound=woundState(target);if(wound.expires<match.frame)endWound(match,attacker,entry);else temporaryFury(match,attacker,(definition.damageBase+definition.damagePerRank*attacker.skills[2])*wound.count);}current.furyTargets=current.furyTargets.filter(entry=>!entry.complete);
  if(current.furyRegistered&&attacker.skills[2]&&target.kind!=="structure"&&target.team!==attacker.team&&current.furyGuardUntil<=match.frame){current.furyGuardUntil=match.frame+ticks(definition.attackGuardMs);attacker.skillState.nativeIntegers??={};attacker.skillState.nativeIntegers[definition.attackGuardNativeInteger]=1;current.furyWatches.push({target:target.id,until:match.frame+ticks(definition.damageWatchMs)});}
 },
 onDamage(match,source,target,amount){for(const hero of owners(match)){if(source.id!==hero.id)continue;const current=state(hero),matched=current.furyWatches.filter(entry=>entry.target===target.id&&entry.until>match.frame);current.furyWatches=current.furyWatches.filter(entry=>!matched.includes(entry));for(const entry of matched)furyStack(match,hero,target,amount);}},
 onUnitDeath(match,killer,victim){for(const hero of owners(match)){const current=state(hero);if(hero.id===victim.id){for(const entry of current.overpowers)endOverpower(match,hero,entry,"death");current.overpowers=[];for(const entry of current.enrages)endEnrage(match,hero,entry);current.enrages=[];for(const buff of ability(match,3).secondaryBuffs)removeBuff(hero,buff.id);}for(const entry of current.furyTargets)if(entry.target===victim.id)endWound(match,hero,entry);current.furyTargets=current.furyTargets.filter(entry=>!entry.complete);for(const entry of current.shockSlows)if(entry.target===victim.id)endShock(match,hero,entry);current.shockSlows=current.shockSlows.filter(entry=>!entry.complete);}},
 onTick(match,hero){
  const current=state(hero),fury=ability(match,2);if(current.enrageUntil&&current.enrageUntil<=match.frame){removeBuff(hero,ability(match,3).buff.id);for(const buff of ability(match,3).secondaryBuffs)removeBuff(hero,buff.id);current.enrageUntil=0;}
  for(const entry of current.enrages)if(!hasUnitAbility(match,hero,ability(match,3).buff.id))endEnrage(match,hero,entry);else if(entry.next<=match.frame){entry.next+=ticks(ability(match,3).pollMs);refreshEnrage(match,hero,entry);}current.enrages=current.enrages.filter(entry=>!entry.complete);
  for(const entry of current.overpowers)if(entry.until<=match.frame)endOverpower(match,hero,entry,"timer");current.overpowers=current.overpowers.filter(entry=>!entry.complete);
  for(const at of current.furyResets)if(at<=match.frame)damageBits(match,hero,fury.damageGroup,0);current.furyResets=current.furyResets.filter(at=>at>match.frame);current.furyWatches=current.furyWatches.filter(entry=>entry.until>match.frame);if(current.furyGuardUntil<=match.frame&&hero.skillState.nativeIntegers)hero.skillState.nativeIntegers[fury.attackGuardNativeInteger]=0;
  for(const entry of current.furyTargets)if(entry.next<=match.frame){entry.next+=ticks(fury.woundPollMs);const target=match.units.get(entry.target);if(!target||target.hp<=0||woundState(target).expires<match.frame)endWound(match,hero,entry);}current.furyTargets=current.furyTargets.filter(entry=>!entry.complete);
  for(const entry of current.shockSlows){const target=match.units.get(entry.target);if(!target||target.hp<=0||entry.until<=match.frame||!hasUnitAbility(match,target,ability(match,0).buff.id))endShock(match,hero,entry);}current.shockSlows=current.shockSlows.filter(entry=>!entry.complete);
  for(const entry of current.effects){const target=match.units.get(entry.target);if(target){entry.x=target.x;entry.y=target.y;}}current.effects=current.effects.filter(entry=>entry.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target))return null;
  if(hero.skills[3]&&match.canCast(hero,3)&&!hasUnitAbility(match,hero,ability(match,3).buff.id)&&within(hero,target,600))return {actor:hero.actor??hero.team,type:"cast",arg:3,target:0};
  if(hero.skills[1]&&match.canCast(hero,1)&&!hasUnitAbility(match,hero,ability(match,1).abilityIds[0])&&within(hero,target,600))return {actor:hero.actor??hero.team,type:"cast",arg:1,target:0};
  if(hero.skills[0]&&match.canCast(hero,0)&&within(hero,target,match.rank(hero,0).aoe))return {actor:hero.actor??hero.team,type:"cast",arg:0,target:0};return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.ursa,result=[];if(!current)return result;for(const entry of current.effects){if(entry.until<=match.frame)continue;const target=match.units.get(entry.target),ground=!target||target.hp<=0;let sequence=entry.art.sequence,begin=entry.begin,phase="birth",loop=false;if(entry.releaseAt!==null){sequence="death";begin=entry.releaseAt;phase="death";}else if(entry.sustained){const birth=ticks(entry.art.nativeSequences.birth?.durationMs??0);if(entry.art.nativeSequences.stand&&match.frame>=entry.begin+birth){sequence="stand";begin=entry.begin+birth;phase="stand";loop=true;}}result.push({kind:ground?"ground":"attachment",key:`ursa:${hero.id}:effect:${entry.serial}:${phase}`,source:hero.id,target:ground?0:entry.target,skill:entry.slot,model:entry.art.model,attachment:entry.attachment,sequence,loop,begin,until:entry.until,x:entry.x,y:entry.y,height:0,allowDead:true});}return result;
 },
};
