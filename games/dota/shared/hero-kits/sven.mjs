import {distance,fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {isInvisible}from "../detection.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {applyStun}from "../status.mjs";
import {isMagicImmune,captureSpellBlock,isLocustUnit,isWardUnit}from "../spell-protection.mjs";

const commandPulse=ticks(2000);
const commandScan=commandPulse/4;
const commandLifetime=ticks(4000);

function endStrength(hero){
 delete hero.skillState.godsStrength;
 hero.strengthUntil=0;
 hero.strengthBonus=0;
}

function strengthenAlly(match,hero,unit,ability){
 unit.skillState??={};
 const current=unit.skillState.attackPercentBonuses??=[];
 const previous=current.find(entry=>entry.stackGroup===ability.buff);
 if(previous?.until>match.frame&&previous.damageBasisPoints>ability.damageBonusBasisPoints)return;
 const bonus={source:hero.id,ability:ability.id,commandAura:true,buff:ability.buff,stackGroup:ability.buff,damageBasisPoints:ability.damageBonusBasisPoints,until:match.frame+commandLifetime};
 if(previous)Object.assign(previous,bonus);
 else current.push(bonus);
}

function scanStrength(match,hero,state,ability){
 const pulse=(match.frame-state.applyAt)%commandPulse===0;
 const enabled=!hero.hidden&&!hero.burrowed&&!isInvisible(match,hero);
 const members=[];
 for(const unit of match.units.values()){
  if(unit===hero||unit.team!==hero.team||unit.hp<=0||unit.hidden||unit.removed||unit.kind==="structure"||unit.kind==="proxy")continue;
  const def=match.blueprint(unit),dx=unit.x-hero.x,dy=unit.y-hero.y;
  const range=(ability.radius+Math.max(1,def.collision??unit.radius))*fixed;
  if(dx*dx+dy*dy>=range*range||isLocustUnit(match,unit)||isWardUnit(match,unit))continue;
  if(!(def.attackMax>0)||!(def.range>0))continue;
  members.push(unit.id);
  if(enabled&&(pulse||!state.members.includes(unit.id)))strengthenAlly(match,hero,unit,ability);
 }
 state.members=members;
}

function activateStrength(match,hero,state,profile,level){
 const scepter=hero.inventory.some((item,index)=>index<profile.scepter.slots&&item?.id===profile.scepterItemId);
 const own=scepter?level.scepter:level.normal;
 state.selfBuff=own.buff;
 hero.strengthUntil=state.until;
 hero.strengthBonus=Math.trunc(own.damageBonusBasisPoints/100);
 if(scepter)state.members=[];
 const {model,attachment,sequence}=profile.effect;
 match.emit("skillEffect",{source:hero.id,target:hero.id,skill:3,model,attachment,sequence,phase:"godsStrength"});
}

export const svenKit={
 target(slot){return slot===0?"unit":slot===1?"passive":"none";},
 canCast(match,hero,slot,target){return slot===2||slot===3||slot===0&&match.spellTarget(hero,target);},
 onCast(match,source,order,rank){
  if(order.arg===2){
   for(const ally of match.units.values())if(ally.team===source.team&&ally.hp>0&&ally.kind!=="structure"&&distance(source,ally)<=rank.aoe){
    ally.warcryUntil=match.frame+ticks(rank.durationMs);ally.warcryArmor=rank.armorBonus;
   }
  }else if(order.arg===3){
   const profile=match.data.abilities.A1WH.godStrength;
   if(match.blueprint(source).id!==profile.casterType)return;
   source.skillState.godsStrength={rank:rank.rank,begin:match.frame,transformAt:match.frame+ticks(profile.transformMs),applyAt:match.frame+ticks(profile.delayMs),until:match.frame+ticks(profile.durationMs)};
  }else if(order.arg===0){
   launchSpellProjectile(match,source,order,rank,{homing:true,stepMs:35,impactSteps:2,blocked:captureSpellBlock(match,source,match.units.get(order.target),order.arg)});
  }
 },
 unitDefinition(match,hero,base){
  const state=hero.skillState?.godsStrength;
  if(!state||match.frame<state.transformAt||match.frame>=state.until)return base;
  const ability=match.data.abilities.A1WH;
  return {...base,...ability.transform,id:ability.godStrength.transformType};
 },
 onTick(match,hero){
  const state=hero.skillState?.godsStrength;
  if(!state)return;
  if(hero.hp<=0||match.frame>=state.until){endStrength(hero);return;}
  if(match.frame<state.applyAt)return;
  const profile=match.data.abilities.A1WH.godStrength,level=profile.levels[state.rank-1];
  if(!state.selfBuff)activateStrength(match,hero,state,profile,level);
  else if(state.members&&(match.frame-state.applyAt)%commandScan===0)scanStrength(match,hero,state,level.ally);
 },
 onUnitDeath(match,killer,unit){
  if(unit.skillState?.godsStrength)endStrength(unit);
  const buffs=unit.skillState?.attackPercentBonuses;
  if(buffs?.some(entry=>entry.commandAura))unit.skillState.attackPercentBonuses=buffs.filter(entry=>!entry.commandAura);
 },
 onImpact(match,source,target,hit,rank){
  for(const victim of match.units.values()){
   if(hit.blocked||victim.team===source.team||victim.hp<=0||victim.kind==="structure"||isMagicImmune(match,victim)||distance(victim,target)>rank.aoe)continue;
   if(rank.stunMs)applyStun(match,victim,rank.stunMs,match.data.abilities.A190.stunBuff);
   match.damage(source,victim,hit.amount,"magic");
  }
  match.emit("impact",{source:source.id,target:target.id,skill:hit.skill,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 },
 onAttackHit(match,source,target,hit){
  if(!source.skills[1]||source.team===target.team||target.kind==="structure")return;
  const rank=match.rank(source,1);
  for(const other of match.units.values())if(other!==target&&other.team===target.team&&other.hp>0&&other.kind!=="structure"&&distance(other,target)<=rank.aoe)
   match.damage(source,other,Math.round(hit.amount*rank.damageBasisPoints/10000),"cleave");
 },
 aiOrder(match,hero,target){
  if(!target)return null;
  const op=(arg=0)=>({type:"cast",actor:hero.team,arg,...(arg===0?{target:target.id}:{})});
  if(target.kind!=="structure"&&match.canCast(hero,0,target)&&distance(hero,target)<=match.rank(hero,0).castRange)return op();
  if(distance(hero,target)<550&&match.canCast(hero,3))return op(3);
  if(distance(hero,target)<700&&match.canCast(hero,2))return op(2);
  return null;
 },
};
