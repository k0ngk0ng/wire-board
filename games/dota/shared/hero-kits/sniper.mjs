import {distance,fixed}from "../navigation.mjs";
import {launchShrapnel,learnShrapnel,updateShrapnel}from "./sniper-shrapnel.mjs";
import {ticks}from "../simulation-units.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {applyStun}from "../status.mjs";
import {captureSpellBlock}from "../spell-protection.mjs";

export const sniperKit={
 target(slot){return slot===0?"point":slot===3?"unit":"passive";},
 canCast(match,hero,slot,target){return slot===0&&hero.charges>0||slot===3&&match.spellTarget(hero,target);},
 onCast(match,source,order,rank){
  if(order.arg===0)launchShrapnel(match,source,order,rank);
  else if(order.arg===3)launchSpellProjectile(match,source,order,rank);
 },
 onImpact(match,source,target,hit,rank){
  if(hit.blocked||captureSpellBlock(match,source,target,hit.skill))return;
  if(rank.stunMs)applyStun(match,target,rank.stunMs,match.data.abilities.A04P.stunBuff);
  match.damage(source,target,hit.amount,"magic");
  match.emit("impact",{source:source.id,target:target.id,skill:hit.skill,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)});
 },
 onLearn:learnShrapnel,
 onTick:updateShrapnel,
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
