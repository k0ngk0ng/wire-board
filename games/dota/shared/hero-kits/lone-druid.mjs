import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {applyRoot,isHexed,isPaused}from "../status.mjs";
import {isSilenced}from "../silence.mjs";
import {hasUnitAbility,isLocustUnit,isOrganicUnit}from "../spell-protection.mjs";
import {setAbilityCooldown}from "../cooldowns.mjs";
import {bearInventoryStats,initializeBearInventory,isSpiritBear,spiritBearFor,storeBearInventory}from "../bear-inventory.mjs";

function state(hero){
 hero.skillState??={};
 return hero.skillState.loneDruid??={sequence:0,bearId:0,storage:null,formed:false,morph:null,bonuses:[],effects:[],nextPulse:0,roots:[],watches:[]};
}
function ability(match,slot){return match.data.abilities[slot===5?"A1EC":match.data.heroes.loneDruid.abilities[slot]];}
function alive(unit){return Boolean(unit&&unit.hp>0&&!unit.removed);}
function illusion(unit){return Boolean(unit.illusion||unit.isIllusion);}
function squared(a,b){const dx=a.x-b.x,dy=a.y-b.y;return dx*dx+dy*dy;}
function within(a,b,distance){return squared(a,b)<=(distance*fixed)**2;}
function activeForm(hero){return Boolean(hero.skillState?.loneDruid?.formed&&hero.skills[3]);}
function battleCryId(match,hero){return ability(match,3).battleCry[hero.skills[3]-1];}
function synergy(match,hero){return ability(match,2).levels[hero.skills[2]-1];}
function marker(unit,id){
 unit.skillState??={};
 unit.skillState.buffs??=[];
 if(!unit.skillState.buffs.includes(id))unit.skillState.buffs.push(id);
}
function removeMarker(unit,id){if(unit?.skillState?.buffs)unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!==id);}
function effect(match,hero,target,slot){
 const current=state(hero),art=slot===0?ability(match,0).art:ability(match,5).casterArt;
 current.effects.push({source:hero.id,target:target.id,slot,serial:++current.sequence,begin:match.frame,until:match.frame+ticks(art.modelDurationMs)});
}
function proxy(match,hero,target,code,rank){
 const unit=match.spawnSummoned(hero,ability(match,0).proxy,[target.x/fixed,target.y/fixed],{ability:code});
 unit.idleAggro=false;
 unit.nativeAbilities=[code];
 unit.skillState??={};
 unit.skillState.nativeAbilityLevels={[code]:rank};
 return unit;
}
function applySynergy(match,hero,bear){
 if(!bear)return;
 const source=ability(match,0).bears[bear.skillState.spiritBear.rank-1],level=synergy(match,hero);
 bear.definition.attackMin=source.attackMin+(level?.extraDamage??0);
 bear.definition.attackMax=source.attackMax+(level?.extraDamage??0);
 bear.definition.moveSpeed=source.moveSpeed+(level?.extraSpeed??0);
}
function createBear(match,hero,rank,previous=null){
 const current=state(hero),definition=ability(match,0),original=definition.bears[rank-1];
 const point=previous??hero,xy=[point.x/fixed,point.y/fixed];
 const hp=previous?.hp,maximum=previous?.maxHp;
 if(previous){
  previous.hidden=true;
  match.killNoReward(null,previous,"spirit-bear-upgrade");
 }
 const unit=match.spawnSummoned(hero,original,xy,{ability:definition.id,controllable:true});
 unit.facing=Math.round(3*Math.PI*500);
 unit.cooldowns=[0];
 unit.skillState??={};
 unit.skillState.nativeIntegers??={};
 unit.skillState.spiritBear={rank,damageAt:null,nextPoll:match.frame+ticks(definition.damagePollMs),locks:[]};
 current.bearId=unit.id;
 initializeBearInventory(match,hero,unit);
 applySynergy(match,hero,unit);
 if(previous)unit.hp=Math.max(1,Math.round(hp*unit.maxHp/maximum));
 effect(match,hero,unit,0);
 match.emit("spiritBearSummon",{source:hero.id,target:unit.id,skill:0,rank,unitType:unit.key,previous:previous?.id??0});
 return unit;
}
function resummon(match,hero,rank){
 const bear=spiritBearFor(match,hero.actor);
 if(!bear){createBear(match,hero,rank.rank);return;}
 effect(match,hero,bear,0);
 bear.hp=bear.maxHp;
 match.transport(bear,hero.x,hero.y);
 match.emit("spiritBearRecall",{source:hero.id,target:bear.id,skill:0,rank:rank.rank});
}
function bearDied(match,hero,bear,killer){
 const current=state(hero),definition=ability(match,0),level=definition.levels[hero.skills[0]-1];
 if(current.bearId!==bear.id)return;
 storeBearInventory(match,hero,bear);
 current.bearId=0;
 current.watches=current.watches.filter(entry=>entry.bear!==bear.id);
 const loss=Math.floor(hero.xp/level.xpDivisor);
 hero.xp-=loss;
 const damage=killer&&alive(hero)?match.damage(killer,hero,Math.floor(hero.maxHp*definition.deathLossBasisPoints/10000),"pure",definition.deathDamageProfile):0;
 match.emit("spiritBearDeath",{source:killer?.id??0,target:hero.id,skill:0,bear:bear.id,xpLoss:loss,damage});
}
function injured(match,bear){
 return Boolean(bear&&bear.skillState?.nativeIntegers?.[ability(match,0).returnKey]===1);
}
function checkDamage(match,unit){
 const definition=ability(match,0),record=unit.skillState.spiritBear;
 const blocked=record.damageAt!==null&&match.frame<=record.damageAt+ticks(definition.damageLockMs);
 if(blocked!==injured(match,unit))unit.skillState.nativeIntegers[definition.returnKey]=blocked?1:2;
}
function damageReceived(match,source,target,amount){
 if(!isSpiritBear(target))return;
 const actor=source?.ownerActor??source?.actor;
 if(source?.team>=0&&source.team!==target.team){
  target.lastPlayerDamageAtMs=(match.frame-match.started)*50;
  if(target.itemRegeneration?.breakOnDamage)delete target.itemRegeneration;
  delete target.teleport;
 }
 if(Number.isSafeInteger(actor)&&match.hero(actor)&&source!==target&&amount>ability(match,0).damageThresholdHundredths)target.skillState.spiritBear.damageAt=match.frame;
 checkDamage(match,target);
}
function ownedAbility(match,hero,unit,includeCooldown=false){
 const definition=ability(match,0);
 if(!alive(hero)||unit!==spiritBearFor(match,hero.actor)||!hasUnitAbility(match,unit,definition.returnAbility)||injured(match,unit)||!includeCooldown&&unit.cooldowns[0]>match.frame)return null;
 return {abilityId:definition.returnAbility,command:0};
}
function returnBear(match,hero,unit){
 if(!ownedAbility(match,hero,unit)||isPaused(match,unit)||isHexed(match,unit)||isSilenced(match,unit)||match.isSleeping(unit)||unit.stunUntil>match.frame)return false;
 const definition=ability(match,0),recall=match.data.abilities[definition.returnAbility];
 const [minimum,maximum,start,end]=definition.returnOffset;
 const offset=fn=>Math.round(match.random(minimum*fixed,maximum*fixed)*fn(match.random(start*1000000,end*1000000)/1000000));
 const x=hero.x+offset(Math.cos),y=hero.y+offset(Math.sin);
 match.clearOrder(unit);
 if(!match.forcePosition(unit,x,y))return false;
 setAbilityCooldown(unit,0,match.frame,match.frame+ticks(recall.levels[0].cooldownMs));
 unit.action=recall.animation;
 unit.actionAt=match.frame;
 match.emit("spiritBearReturn",{source:unit.id,target:hero.id,ability:recall.id,x,y});
 return true;
}
function gate(match,bear,key,duration){
 bear.skillState.nativeIntegers[key]=1;
 bear.skillState.spiritBear.locks.push({key,until:match.frame+ticks(duration)});
}
function beginBearAttack(match,bear,target){
 if(!isSpiritBear(bear))return;
 const hero=match.hero(bear.ownerActor),summon=ability(match,0),definition=summon.entangle;
 if(bear!==spiritBearFor(match,bear.ownerActor)||!alive(hero)||squared(bear,hero)>=summon.leashSquared*fixed*fixed){
  match.clearOrder(bear);
  bear.idleAggro=false;
  return;
 }
 if(!definition.unitTypes.includes(bear.key))return;
 const stored=bear.skillState.nativeIntegers;
 if(stored[definition.attackLockKey]===1||stored[definition.procLockKey]===1||match.random(definition.rollMinimum,definition.rollMaximum)>=definition.threshold)return;
 gate(match,bear,definition.attackLockKey,definition.attackLockMs);
 state(hero).watches.push({bear:bear.id,target:target.id,until:match.frame+ticks(definition.watchMs)});
}
function clearRoot(match,entry){
 if(entry.complete)return;
 entry.complete=true;
 const target=match.units.get(entry.target),definition=ability(match,0).entangle;
 if(!target?.skillState)return;
 target.skillState.roots=(target.skillState.roots??[]).filter(value=>value.ability!==definition.ability||value.source!==entry.bear);
 if(!target.skillState.roots.some(value=>value.buff===definition.buff))removeMarker(target,definition.buff);
}
function bearDamage(match,bear,target){
 if(!isSpiritBear(bear))return;
 const hero=match.hero(bear.ownerActor),current=hero?.skillState?.loneDruid;
 if(!current?.watches.length)return;
 const watch=current.watches.find(entry=>entry.bear===bear.id&&entry.target===target.id&&entry.until>match.frame);
 if(!watch)return;
 current.watches=current.watches.filter(entry=>entry!==watch);
 const definition=ability(match,0).entangle;
 gate(match,bear,definition.procLockKey,definition.procLockMs);
 const caster=proxy(match,hero,target,definition.ability,1);
 if(target.kind==="structure"||target.team===hero.team||target.invulnerable||isLocustUnit(match,target))return;
 const duration=target.kind==="hero"?definition.heroMs:definition.unitMs;
 for(const entry of current.roots)if(entry.target===target.id)clearRoot(match,entry);
 if(!applyRoot(match,target,duration,definition.buff,{source:bear.id,ability:definition.ability,disableAttack:true}))return;
 current.roots.push({serial:++current.sequence,slot:0,bear:bear.id,target:target.id,begin:match.frame,until:match.frame+ticks(duration),complete:false});
 match.emit("spiritBearEntangle",{source:bear.id,target:target.id,proxy:caster.id,skill:0,duration});
}
function pulse(match,hero,current){
 const definition=ability(match,0).entangle;
 if(!current.nextPulse)current.nextPulse=match.frame+ticks(definition.pulseMs);
 if(current.nextPulse>match.frame)return;
 current.nextPulse+=ticks(definition.pulseMs);
 for(const unit of match.units.values()){
  if(!alive(unit)||unit.team===hero.team||unit.kind==="structure"||!within(hero,unit,definition.radius)||!hasUnitAbility(match,unit,definition.buff)||hasUnitAbility(match,unit,definition.excludedMarker))continue;
  const original=match.blueprint(unit);
  if((unit.ancient||original.unitTypes?.includes("ancient"))&&!definition.allowedAncients.includes(original.id))continue;
  const amount=match.damage(hero,unit,definition.damage*100,"physical",definition.damageProfile);
  match.emit("spiritBearEntangleDamage",{source:hero.id,target:unit.id,skill:0,damageHundredths:definition.damage*100,amount});
 }
}
function removeBonus(match,entry){
 entry.complete=true;
 const target=match.units.get(entry.target);
 if(!target?.skillState)return;
 removeMarker(target,entry.buff);
 for(const name of ["speedBonuses","armorBonuses","attackBonuses"])if(target.skillState[name])target.skillState[name]=target.skillState[name].filter(value=>value.buff!==entry.buff||value.source!==entry.source);
}
function bonus(match,hero,target,slot,rank){
 const current=state(hero),definition=match.data.abilities[rank.nativeAbility];
 for(const entry of current.bonuses)if(!entry.complete&&entry.target===target.id&&entry.buff===definition.buff)removeBonus(match,entry);
 const entry={serial:++current.sequence,slot,source:hero.id,target:target.id,begin:match.frame,until:match.frame+ticks(rank.durationMs),buff:definition.buff,ability:definition.id,scale:rank.scaleBonusBasisPoints??0,complete:false};
 current.bonuses.push(entry);
 marker(target,definition.buff);
 const fields={source:hero.id,ability:definition.id,buff:definition.buff,stackGroup:definition.buff,until:entry.until};
 if(slot===1){
  target.skillState.speedBonuses??=[];
  target.skillState.speedBonuses.push({...fields,attackBasisPoints:rank.attackBasisPoints,moveBasisPoints:rank.moveBasisPoints});
 }else{
  target.skillState.attackBonuses??=[];
  target.skillState.attackBonuses.push({...fields,damageHundredths:rank.damage*100});
  target.skillState.armorBonuses??=[];
  target.skillState.armorBonuses.push({...fields,armorHundredths:rank.armor*100});
 }
}
function rabid(match,hero,rank){
 const definition=match.data.abilities[rank.nativeAbility],bear=spiritBearFor(match,hero.actor);
 const caster=proxy(match,hero,hero,definition.proxyAbility,rank.rank);
 bonus(match,hero,hero,1,rank);
 if(bear)bonus(match,hero,bear,1,rank);
 match.emit("loneDruidRabid",{source:hero.id,target:bear?.id??0,proxy:caster.id,skill:1,ability:definition.id,durationMs:rank.durationMs});
}
function battleCry(match,hero,rank){
 effect(match,hero,hero,5);
 for(const unit of match.units.values()){
  if(!alive(unit)||unit!==hero&&unit.ownerActor!==hero.actor||unit.team!==hero.team||unit.kind==="structure"||!within(hero,unit,rank.aoe)||isLocustUnit(match,unit)||!isOrganicUnit(match,unit))continue;
  bonus(match,hero,unit,5,rank);
 }
}
function refreshForm(match,hero){
 if(!alive(hero))return;
 match.updateVitals(hero);
 hero.hp=Math.max(100,hero.hp);
 match.unitBodies.invalidate();
}
function morph(match,hero,rank){
 const current=state(hero);
 current.morph={formed:!current.formed,until:match.frame+ticks(rank.durationMs)};
 hero.animationOverride={sequence:"morph",begin:match.frame,until:current.morph.until,loop:false};
}
function finishMorph(match,hero,current){
 if(!current.morph||current.morph.until>match.frame)return;
 current.formed=current.morph.formed;
 current.morph=null;
 delete hero.animationOverride;
 hero.action="stand";
 hero.actionAt=match.frame;
 refreshForm(match,hero);
 match.emit("loneDruidForm",{source:hero.id,skill:3,formed:current.formed,unitType:match.blueprint(hero).id});
}
function visual(match,hero,entry,art,sustained=false){
 const birth=ticks(art.nativeSequences.birth?.durationMs??0);
 const stand=Boolean(sustained&&art.nativeSequences.stand&&match.frame>=entry.begin+birth);
 const sequence=stand?"stand":art.sequence;
 return {kind:"attachment",source:hero.id,target:entry.target,skill:entry.slot,model:art.model,attachment:art.attachment,sequence,key:["loneDruid",hero.id,entry.serial,art.attachment,sequence].join(":"),loop:stand,begin:entry.begin+(stand?birth:0),until:entry.until,deathOnRemove:Boolean(stand&&art.nativeSequences.death)};
}
function updateBear(match,unit){
 const current=unit.skillState.spiritBear;
 if(match.frame>=current.nextPoll){
  current.nextPoll+=ticks(ability(match,0).damagePollMs);
  checkDamage(match,unit);
 }
 for(const gate of current.locks)if(match.frame>=gate.until)unit.skillState.nativeIntegers[gate.key]=2;
 if(current.locks.length)current.locks=current.locks.filter(gate=>gate.until>match.frame);
}
export const loneDruidKit={
 target(slot){return slot===2?"passive":"none";},
 ownedAbility,
 ownedAbilities(match,hero,unit){
  const recall=ownedAbility(match,hero,unit,true);
  return recall?[{...recall,target:"none",rank:1,until:unit.cooldowns[0]}]:[];
 },
 onOwnedAbilityOrder(match,hero,unit,command){return command===0&&returnBear(match,hero,unit);},
 abilityAvailable(match,hero,slot){return slot!==5||activeForm(hero);},
 canCast(match,hero,slot,target){
  if(target||hero.skillState?.loneDruid?.morph||illusion(hero))return false;
  if(slot===0)return !injured(match,spiritBearFor(match,hero.actor));
  return slot===1||slot===3||slot===5&&activeForm(hero);
 },
 controlOrder(match,hero,op){if(hero.skillState?.loneDruid?.morph&&!["learn","buy","sell"].includes(op.type))return false;},
 unitDefinition(match,hero,base){
  if(!activeForm(hero))return base;
  const definition=ability(match,3),index=hero.skills[3]-1,form=definition.forms[index],rank=definition.levels[index];
  return {...base,...form,baseHp:base.baseHp+rank.bonusLife+(synergy(match,hero)?.extraLife??0),armorBaseHundredths:base.armorBaseHundredths+rank.bonusArmor*100};
 },
 modifyRank(match,hero,slot,rank){
  if(!rank.rank||slot!==1&&slot!==5)return rank;
  const nativeAbility=slot===1?ability(match,1).aliases[hero.skills[2]]:battleCryId(match,hero);
  if(!nativeAbility)return rank;
  const nativeRank=slot===1?rank.rank:1;
  return {...match.data.abilities[nativeAbility].levels[nativeRank-1],nativeAbility,nativeRank};
 },
 abilityPresentation(match,hero,slot){
  if(slot===3&&activeForm(hero)){
   const definition=ability(match,3);
   return {name:definition.unname,icon:definition.unicon,hotkey:definition.hotkey};
  }
  if(slot!==1&&slot!==5)return;
  const id=slot===1?ability(match,1).aliases[hero.skills[2]]:battleCryId(match,hero),native=match.data.abilities[id];
  if(native)return {icon:native.icon,name:native.name,description:native.description,hotkey:native.hotkey};
 },
 modifyUnitStats(match,hero,unit,stats){
  if(unit!==hero&&unit.ownerHeroId!==hero.id)return stats;
  if(isSpiritBear(unit))bearInventoryStats(match,unit,stats);
  const active=hero.skillState?.loneDruid?.bonuses?.find(value=>value.target===unit.id&&value.slot===1&&!value.complete&&value.until>match.frame);
  if(active)stats.modelScaleBasisPoints=(stats.modelScaleBasisPoints??10000)+active.scale;
  return stats;
 },
 onLearn(match,hero,slot){
  if(illusion(hero))return;
  const bear=spiritBearFor(match,hero.actor);
  if(slot===0){
   if(hero.skills[0]===1)state(hero).nextPulse=match.frame+ticks(ability(match,0).entangle.pulseMs);
   if(bear&&hero.skills[0]>bear.skillState.spiritBear.rank)createBear(match,hero,hero.skills[0],bear);
  }
  if(slot===2)applySynergy(match,hero,bear);
  if((slot===2||slot===3)&&activeForm(hero))refreshForm(match,hero);
 },
 onCast(match,hero,order,rank){
  if(order.arg===0)resummon(match,hero,rank);
  if(order.arg===1)rabid(match,hero,rank);
  if(order.arg===3)morph(match,hero,rank);
  if(order.arg===5)battleCry(match,hero,rank);
 },
 onAttackStart(match,attacker,target){beginBearAttack(match,attacker,target);},
 onOwnedAttackRoll(match,hero,unit,target,hit){
  if(!isSpiritBear(unit)||target.kind!=="structure"||target.team===hero.team||hit.secondary)return;
  const definition=ability(match,0).demolish;
  if(!hasUnitAbility(match,unit,definition.ability))return;
  hit.spiritBearBaseDamage=hit.amount;
  hit.amount=Math.round(hit.amount*definition.multiplierBasisPoints/10000);
 },
 onBeforeLifeDamage(match,source,target,amount){
  damageReceived(match,source,target,amount);
  bearDamage(match,source,target);
 },
 onUnitDeath(match,killer,unit){
  for(const hero of match.players){
   if(hero?.key!=="loneDruid")continue;
   const current=hero.skillState?.loneDruid;
   if(!current)continue;
   for(const entry of current.bonuses)if(entry.target===unit.id&&!entry.complete)removeBonus(match,entry);
   for(const entry of current.roots)if(entry.target===unit.id)clearRoot(match,entry);
   if(unit===hero&&!illusion(hero)){
    current.morph=null;
    delete hero.animationOverride;
    const bear=spiritBearFor(match,hero.actor);
    if(bear)match.killNoReward(null,bear,"lone-druid-owner-death");
   }else if(isSpiritBear(unit)&&unit.ownerHeroId===hero.id&&!illusion(unit))bearDied(match,hero,unit,killer);
  }
 },
 onTick(match,hero){
  const current=state(hero),bear=spiritBearFor(match,hero.actor);
  if(bear)updateBear(match,bear);
  finishMorph(match,hero,current);
  if(hero.skills[0]&&!illusion(hero))pulse(match,hero,current);
  for(const entry of current.roots){
   if(entry.complete)continue;
   const target=match.units.get(entry.target);
   if(!alive(target)||entry.until<=match.frame||!hasUnitAbility(match,target,ability(match,0).entangle.buff))clearRoot(match,entry);
  }
  for(const entry of current.bonuses){
   if(entry.complete)continue;
   const target=match.units.get(entry.target);
   if(!alive(target)||entry.until<=match.frame||!hasUnitAbility(match,target,entry.buff))removeBonus(match,entry);
  }
  for(const key of ["effects","watches"])if(current[key].length)current[key]=current[key].filter(value=>value.until>match.frame);
  for(const key of ["roots","bonuses"])if(current[key].length)current[key]=current[key].filter(value=>!value.complete);
 },
 aiOrder(match,hero,target){
  if(!alive(hero)||hero.windup||isPaused(match,hero)||isHexed(match,hero))return null;
  const bear=spiritBearFor(match,hero.actor);
  if((!bear||bear.hp*3<bear.maxHp)&&match.canCast(hero,0))return {actor:hero.actor,type:"cast",arg:0,target:0};
  if(!alive(target))return null;
  if(!activeForm(hero)&&within(hero,target,600)&&match.canCast(hero,3))return {actor:hero.actor,type:"cast",arg:3,target:0};
  for(const slot of [1,5])if(match.canCast(hero,slot))return {actor:hero.actor,type:"cast",arg:slot,target:0};
  if(bear&&!bear.windup&&bear.order?.target!==target.id&&within(hero,target,950)&&match.canAttack(bear,target,true)&&match.visibleTo(hero.team,target))return {actor:hero.actor,type:"unitAttack",unit:bear.id,target:target.id};
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.loneDruid;
  if(!current)return [];
  const result=current.effects.map(entry=>visual(match,hero,entry,entry.slot===0?ability(match,0).art:ability(match,5).casterArt));
  for(const entry of current.roots)if(!entry.complete)result.push(visual(match,hero,entry,ability(match,0).entangle.art,true));
  for(const entry of current.bonuses)if(!entry.complete){
   const arts=entry.slot===1?ability(match,1).arts:[match.data.abilities[entry.ability].art];
   for(const art of arts)result.push(visual(match,hero,entry,art,true));
  }
  return result;
 }
};
