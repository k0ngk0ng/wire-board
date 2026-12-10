import {fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {applyStun}from "../status.mjs";

function state(match,hero){
 hero.skillState??={};
 return hero.skillState.lich??={shields:[],chains:[],sequence:0,lastFrame:match.frame};
}

function ability(match,slot){return match.data.abilities[match.data.heroes.lich.abilities[slot]];}
function within(a,b,radius){const dx=a.x-b.x,dy=a.y-b.y,limit=radius*fixed;return dx*dx+dy*dy<=limit*limit;}
function unitType(match,unit){return match.blueprint(unit).id??unit.key;}
function classified(match,unit,kind){return Boolean(unit[kind]||match.blueprint(unit).unitTypes?.includes(kind));}
function hasAbility(match,unit,id){return Boolean(unit.abilities?.includes?.(id)||unit.abilities?.[id]||unit.buffs?.includes?.(id)||unit.skillState?.buffs?.includes?.(id)||match.blueprint(unit).nativeAbilityIds?.includes(id));}
function organic(match,unit){return !classified(match,unit,"mechanical");}
function immune(match,unit){return Boolean(unit.magicImmune||ability(match,0).magicImmuneBuffs.some(id=>hasAbility(match,unit,id)));}
function spellVictim(match,source,target){return Boolean(target&&target.hp>0&&target.team!==source.team&&target.kind!=="structure"&&!target.invulnerable&&organic(match,target)&&!immune(match,target));}
function upgraded(match,hero){return hero.inventory?.some(entry=>entry&&ability(match,3).scepter.itemIds.includes(entry.id))??false;}

function effect(match,hero,target,slot,art,durationMs,phase){
 if(art?.model)match.emit("skillEffect",{source:hero.id,target:target.id,skill:slot,model:art.model,attachment:art.attachment??"origin",durationMs,phase,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
}

function addSlow(match,hero,target,slot,buff,until,moveBasisPoints,attackBasisPoints){
 target.skillState??={};target.skillState.slows??=[];
 target.skillState.slows=target.skillState.slows.filter(value=>value.buff!==buff);
 target.skillState.slows.push({source:hero.id,ability:match.data.heroes.lich.abilities[slot],buff,stackGroup:buff,stacking:"multiply",until,moveBasisPoints,attackBasisPoints});
}

function cold(match,hero,target,slot,rank){
 addSlow(match,hero,target,slot,ability(match,0).coldBuff.id,match.frame+ticks(rank.durationMs),rank.moveSlowBasisPoints,rank.attackSlowBasisPoints);
}

function nova(match,hero,target,rank){
 const definition=ability(match,0),victims=[...match.units.values()].filter(value=>spellVictim(match,hero,value)&&within(target,value,rank.aoe));
 for(const victim of victims){
  cold(match,hero,victim,0,rank);
  match.damage(hero,victim,(rank.novaDamage+(victim.id===target.id?rank.targetDamage:0))*100,"magic");
 }
 effect(match,hero,target,0,definition.effect,0,"nova");
 match.emit("impact",{source:hero.id,target:target.id,skill:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
}

function shield(match,hero,target,rank){
 const current=state(match,hero),definition=ability(match,1);
 let record=current.shields.find(value=>value.target===target.id);
 if(!record){record={target:target.id,firstPoll:match.frame+ticks(definition.pollMs),serial:++current.sequence};current.shields.push(record);}
 record.deadline=match.frame+ticks(rank.shieldMs);
 record.until=record.firstPoll+(Math.floor((record.deadline-record.firstPoll)/ticks(definition.pollMs))+1)*ticks(definition.pollMs);
 record.nativeUntil=match.frame+ticks(rank.nativeBuffMs);
 record.rank=rank.rank;
 target.skillState??={};target.skillState.armorBonuses??=[];
 target.skillState.armorBonuses=target.skillState.armorBonuses.filter(value=>value.stackGroup!==definition.armorAbility);
 target.skillState.armorBonuses.push({source:hero.id,ability:"A08R",stackGroup:definition.armorAbility,armorHundredths:rank.armorHundredths,until:record.until,serial:record.serial});
}

function experienceValue(match,target){
 const definition=match.blueprint(target),rules=ability(match,2).experience;
 const level=Math.min(rules.maximumUnitLevel,Math.max(1,target.unitLevel??definition.level??1));
 const amount=rules.unitOverrides[unitType(match,target)]??definition.experience??rules.levelValues[level-1];
 return target.kind==="summoned"||target.summoned?Math.floor(amount/rules.summonedDenominator):amount;
}

function sacrifice(match,hero,target,rank){
 const definition=ability(match,2),rules=definition.experience,converted=Math.floor(target.hp*rank.manaConversionBasisPoints/10000),experience=experienceValue(match,target);
 hero.mana=Math.min(hero.maxMana,hero.mana+converted);
 for(const friendly of [false,true]){
  const group=[...match.units.values()].filter(value=>value.kind==="hero"&&value.hp>0&&(value.team===target.team)===friendly&&!hasAbility(match,value,rules.excludedMarker)&&(!classified(match,value,"ancient")||rules.allowedAncientHeroTypes.includes(unitType(match,value)))&&within(target,value,rules.radius));
  const count=group.filter(value=>!rules.excludedCountHeroTypes.includes(unitType(match,value))).length;
  if(count>0)for(const recipient of group)match.giveExperience(recipient,Math.floor(experience/count));
 }
 effect(match,hero,hero,2,definition.casterEffect,0,"ritualCaster");effect(match,hero,target,2,definition.targetEffect,0,"ritualTarget");
 match.emit("skillText",{source:hero.id,target:target.id,skill:2,text:`+${Math.floor(converted/100)} ${definition.manaText.label}`,amount:converted,...definition.manaText});
 match.killNoReward(hero,target,"dark-ritual");
}

function bounceCandidates(match,hero,target){
 const definition=ability(match,3);
 return [...match.units.values()].filter(value=>value.id!==target.id&&value.hp>0&&value.team!==hero.team&&value.kind!=="structure"&&!hasAbility(match,value,definition.excludedMarker)&&match.visibleTo(hero.team,value)&&within(target,value,definition.bounceRadius)).sort((a,b)=>a.id-b.id);
}

function chainStep(match,hero,chain){
 const definition=ability(match,3),target=match.units.get(chain.target);
 if(!target){chain.complete=true;return;}
 chain.elapsedMs+=definition.stepMs;
 if(chain.pause>0){chain.pause--;return;}
 const dx=target.x-chain.x,dy=target.y-chain.y;
 if(dx*dx+dy*dy>definition.arrivalDistanceFixed*definition.arrivalDistanceFixed){
  const distance=Math.round(Math.hypot(dx,dy));
  chain.facingMilliRadians=Math.round(Math.atan2(dy,dx)*1000);
  chain.x+=Math.round(dx*definition.stepDistanceFixed/distance);chain.y+=Math.round(dy*definition.stepDistanceFixed/distance);return;
 }
 if(spellVictim(match,hero,target)){
  cold(match,hero,target,3,chain.parameters);match.damage(hero,target,chain.parameters.damage*100,"magic");
  effect(match,hero,target,3,definition.effect,0,"chainFrost");
 }
 match.emit("impact",{source:hero.id,target:target.id,skill:3,bounce:chain.counter,elapsedMs:chain.elapsedMs,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 if(chain.counter>chain.limit){chain.complete=true;return;}
 const candidates=bounceCandidates(match,hero,target);
 if(!candidates.length){chain.complete=true;return;}
 chain.target=candidates[match.random(0,candidates.length-1)].id;chain.counter++;chain.pause=definition.pauseTicks;
}

function advanceRetaliation(match,hero){
 const definition=ability(match,1).retaliation;
 for(const unit of match.units.values()){
  const status=unit.skillState?.lichRetaliation;
  if(!status)continue;
  let remove=unit.hp<=0;
  for(const timer of status.timers)if(timer.source===hero.id&&timer.at<=match.frame&&status.stampMs<timer.at*50)remove=true;
  status.timers=status.timers.filter(timer=>timer.source!==hero.id||timer.at>match.frame);
  if(remove)unit.skillState.slows=unit.skillState.slows?.filter(value=>value.buff!==definition.buff.id)??[];
  if(!status.timers.length||unit.hp<=0)delete unit.skillState.lichRetaliation;
 }
}

export const lichKit={
 target(){return "unit";},
 canCast(match,hero,slot,target){
  if(!target||target.hp<=0||!match.visibleTo(hero.team,target))return false;
  if(slot===1)return target.team===hero.team&&!target.invulnerable;
  if(slot===2)return target.team===hero.team&&target.kind!=="hero"&&target.kind!=="structure"&&!target.invulnerable&&organic(match,target)&&!classified(match,target,"ancient")&&!ability(match,2).excludedUnitTypes.includes(unitType(match,target));
  return (slot===0||slot===3)&&spellVictim(match,hero,target);
 },
 modifyRank(match,hero,slot,rank){return slot===3&&upgraded(match,hero)?{...rank,...ability(match,3).scepter.levels[rank.rank-1],scepter:true}:rank;},
 onCast(match,hero,order,rank){
  const target=match.units.get(order.target);if(!target)return;
  if(order.arg===0)nova(match,hero,target,rank);
  else if(order.arg===1)shield(match,hero,target,rank);
  else if(order.arg===2)sacrifice(match,hero,target,rank);
  else if(order.arg===3){
   applyStun(match,target,rank.nativeInterruptMs,null);
   const current=state(match,hero),definition=ability(match,3);
   current.chains.push({serial:++current.sequence,source:hero.id,target:target.id,x:hero.x,y:hero.y,begin:match.frame,carryMs:0,elapsedMs:0,pause:0,counter:definition.counterInitial,limit:rank.scepter?definition.scepter.bounceLimit:definition.bounceLimit,parameters:{...rank},facingMilliRadians:hero.facing??0});
  }
 },
 onTick(match,hero){
  const current=state(match,hero),elapsedMs=(match.frame-current.lastFrame)*50;current.lastFrame=match.frame;
  for(const target of match.units.values())if(target.skillState?.slows)target.skillState.slows=target.skillState.slows.filter(value=>value.source!==hero.id||value.until>match.frame);
  for(const record of current.shields){
   const target=match.units.get(record.target);
   if(target&&record.until<=match.frame&&target.skillState?.armorBonuses)target.skillState.armorBonuses=target.skillState.armorBonuses.filter(value=>value.source!==hero.id||value.serial!==record.serial||value.stackGroup!==ability(match,1).armorAbility);
  }
  current.shields=current.shields.filter(record=>record.until>match.frame&&match.units.has(record.target));
  advanceRetaliation(match,hero);
  for(const chain of current.chains){
   chain.carryMs+=elapsedMs;
   while(!chain.complete&&chain.carryMs>=ability(match,3).stepMs){chain.carryMs-=ability(match,3).stepMs;chainStep(match,hero,chain);}
  }
  current.chains=current.chains.filter(chain=>!chain.complete);
 },
 onAttackStart(match,attacker,target){
  const definition=ability(match,1),armor=target.skillState?.armorBonuses?.find(value=>value.stackGroup===definition.armorAbility&&value.until>match.frame);
  if(!armor||attacker.hp<=0)return;
  const owner=match.units.get(armor.source);if(!owner)return;
  const duration=attacker.kind==="hero"?definition.retaliation.heroDurationMs:definition.retaliation.unitDurationMs;
  attacker.skillState??={};
  const status=attacker.skillState.lichRetaliation??={stampMs:0,timers:[]};
  status.stampMs=match.frame*50+duration-definition.retaliation.expiryStampLeadMs;
  status.timers.push({at:match.frame+ticks(duration),source:owner.id});
  const until=Math.min(...status.timers.filter(timer=>timer.at*50>status.stampMs).map(timer=>timer.at));
  addSlow(match,owner,attacker,1,definition.retaliation.buff.id,until,definition.retaliation.moveSlowBasisPoints,definition.retaliation.attackSlowBasisPoints);
 },
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target))return null;
  for(const slot of [3,0]){
   if(!hero.skills[slot]||!match.canCast(hero,slot,target)||!within(hero,target,match.rank(hero,slot).castRange))continue;
   if(slot===3&&bounceCandidates(match,hero,target).length===0&&target.hp>match.rank(hero,slot).damage*75)continue;
   return {actor:hero.team,type:"cast",arg:slot,target:target.id};
  }
  if(hero.skills[1]&&match.canCast(hero,1,hero)&&!hero.skillState?.armorBonuses?.some(value=>value.ability==="A08R"&&value.until>match.frame))return {actor:hero.team,type:"cast",arg:1,target:hero.id};
  if(hero.skills[2]&&hero.maxMana-hero.mana>=10000){
   const victim=[...match.units.values()].filter(value=>match.canCast(hero,2,value)&&within(hero,value,match.rank(hero,2).castRange)).sort((a,b)=>a.hp-b.hp||a.id-b.id)[0];
   if(victim)return {actor:hero.team,type:"cast",arg:2,target:victim.id};
  }
  return null;
 },
 visuals(match,hero){
  const current=hero.skillState?.lich,result=[];if(!current)return result;
  for(const chain of current.chains)result.push({kind:"projectile",key:`lich:${hero.id}:chain:${chain.serial}`,source:hero.id,target:chain.target,skill:3,model:ability(match,3).projectile.model,x:chain.x,y:chain.y,height:ability(match,3).projectile.height,facingMilliRadians:chain.facingMilliRadians,begin:chain.begin,sequence:"stand",loop:true});
  for(const shield of current.shields){
   const target=match.units.get(shield.target),buff=ability(match,1).nativeBuff;
   if(target?.hp>0&&shield.nativeUntil>match.frame)result.push({key:`lich:${hero.id}:shield:${shield.target}`,source:hero.id,target:shield.target,skill:1,model:buff.model,attachment:buff.attachment,buff:buff.id,sequence:"stand",loop:true});
  }
  for(const target of match.units.values()){
   if(target.hp<=0)continue;
   for(const slow of target.skillState?.slows??[]){
    if(slow.source!==hero.id||slow.until<=match.frame)continue;
    const definition=slow.buff===ability(match,0).coldBuff.id?ability(match,0).coldBuff:slow.buff===ability(match,1).retaliation.buff.id?ability(match,1).retaliation.buff:null;
    if(definition?.model)result.push({key:`lich:${hero.id}:buff:${slow.buff}:${target.id}`,source:hero.id,target:target.id,skill:slow.ability==="A08R"?1:slow.ability==="A05T"?3:0,model:definition.model,attachment:definition.attachment,buff:slow.buff,sequence:"stand",loop:true});
   }
  }
  return result;
 },
};
