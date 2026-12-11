import {distance,fixed}from "../navigation.mjs";
import {ticks}from "../simulation-units.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {applyStun}from "../status.mjs";
import {isMagicImmune,captureSpellBlock}from "../spell-protection.mjs";

export const svenKit={
 target(slot){return slot===0?"unit":slot===1?"passive":"none";},
 canCast(match,hero,slot,target){return slot===2||slot===3||slot===0&&match.spellTarget(hero,target);},
 onCast(match,source,order,rank){
  if(order.arg===2){
   for(const ally of match.units.values())if(ally.team===source.team&&ally.hp>0&&ally.kind!=="structure"&&distance(source,ally)<=rank.aoe){
    ally.warcryUntil=match.frame+ticks(rank.durationMs);ally.warcryArmor=rank.armorBonus;
   }
  }else if(order.arg===3){
   source.strengthUntil=match.frame+ticks(rank.durationMs);source.strengthBonus=Math.round(rank.damageBonusBasisPoints/100);
  }else if(order.arg===0){
   launchSpellProjectile(match,source,order,rank,{homing:true,stepMs:35,impactSteps:2,blocked:captureSpellBlock(match,source,match.units.get(order.target),order.arg)});
  }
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
