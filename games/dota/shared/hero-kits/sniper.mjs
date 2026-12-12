import {distance,fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {applyStun}from "../status.mjs";
import {captureSpellBlock,nativeTargetClassAllowed,isMagicImmune}from "../spell-protection.mjs";

export const sniperKit={
 target(slot){return slot===0?"point":slot===3?"unit":"passive";},
 canCast(match,hero,slot,target){return slot===0&&hero.charges>0||slot===3&&match.spellTarget(hero,target);},
 onCast(match,source,order,rank){
  if(order.arg===0){
   source.charges--;
   if(!source.chargeAt)source.chargeAt=match.frame+ticks(match.data.abilities.A2ZO.chargeRestoreMs);
   match.zones.push({source:source.id,...worldPoint(order.x,order.y),first:match.frame+ticks(rank.initialDelayMs),next:match.frame+ticks(rank.initialDelayMs),remaining:rank.ticks,rank:source.skills[0]});
  }else if(order.arg===3)launchSpellProjectile(match,source,order,rank);
 },
 onImpact(match,source,target,hit,rank){
  if(hit.blocked||captureSpellBlock(match,source,target,hit.skill))return;
  if(rank.stunMs)applyStun(match,target,rank.stunMs,match.data.abilities.A04P.stunBuff);
  match.damage(source,target,hit.amount,"magic");
  match.emit("impact",{source:source.id,target:target.id,skill:hit.skill,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 },
 onTick(match,hero){
  if(hero.chargeAt&&match.frame>=hero.chargeAt){
   hero.charges++;hero.chargeAt=hero.charges>=3?0:match.frame+ticks(match.data.abilities.A2ZO.chargeRestoreMs);
  }
  for(const zone of match.zones){
   if(zone.source!==hero.id||zone.next>match.frame)continue;
   const rank=match.rank(hero,0,zone.rank);
   for(const unit of match.units.values()){
    if(unit.team===hero.team||unit.hp<=0||unit.kind==="structure"||distance(unit,zone)>rank.aoe)continue;
    if(!nativeTargetClassAllowed(match,unit,match.data.abilities.A2ZO,zone.rank)||isMagicImmune(match,unit))continue;
    if(!unit.shrapnelAt||match.frame>=unit.shrapnelAt+20){match.damage(hero,unit,rank.damagePerSecond*100,"magic");unit.shrapnelAt=match.frame;}
    unit.slowUntil=match.frame+20;unit.slowPercent=Math.round(rank.moveSlowBasisPoints/100);
   }
   if(zone.remaining>1)match.emit("shrapnelPulse",{source:hero.id,skill:0,x:Math.round(zone.x/fixed),y:Math.round(zone.y/fixed)});
   zone.remaining--;zone.next+=20;
  }
  match.zones=match.zones.filter(zone=>zone.remaining>0);
 },
 onAttackHit(match,source,target){
  if(!source.skills[1]||source.team===target.team||target.kind==="structure")return;
  const rank=match.rank(source,1);
  if(match.random(1,100)>Math.floor(rank.chanceBasisPoints/100))return;
  match.damage(source,target,rank.damage*100,"physical");
  target.slowUntil=match.frame+ticks(rank.durationMs);target.slowPercent=Math.round(rank.moveSlowBasisPoints/100);target.attackSlowUntil=match.frame+ticks(rank.durationMs);
 },
 modifyStats(match,hero,stats){
  if(hero.skills[2])stats.range+=match.rank(hero,2).rangeBonus??0;
 },
 aiOrder(match,hero,target){
  if(!target)return null;
  if(target.kind==="hero"&&match.canCast(hero,3,target)&&(target.hp<50000||distance(hero,target)>750))return {actor:hero.team,type:"cast",arg:3,target:target.id};
  if(target.kind!=="structure"&&match.canCast(hero,0)&&!match.zones.some(zone=>zone.source===hero.id&&distance(zone,target)<450))return {actor:hero.team,type:"groundCast",arg:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  return null;
 },
};
