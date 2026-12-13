import {distance,fixed}from "../navigation.mjs";
import {launchShrapnel,learnShrapnel,updateShrapnel}from "./sniper-shrapnel.mjs";
import {clearHeadshot,learnHeadshot,triggerHeadshot,updateHeadshot,watchHeadshot}from "./sniper-headshot.mjs";
import {assassinateDeath,assassinateVisuals,beginAssassinate,endAssassinate,impactAssassinate,launchAssassinate,updateAssassinate}from "./sniper-assassinate.mjs";

export const sniperKit={
 target(slot){return slot===0?"point":slot===3?"unit":"passive";},
 canCast(match,hero,slot,target){return slot===0&&hero.charges>0||slot===3&&match.spellTarget(hero,target);},
 onCastStart:beginAssassinate,
 onCast(match,source,order,rank){
  if(order.arg===0)launchShrapnel(match,source,order,rank);
  else if(order.arg===3)launchAssassinate(match,source,order,rank);
 },
 onImpact:impactAssassinate,
 onSpellEndCast:endAssassinate,
 visuals:assassinateVisuals,
 onLearn(match,hero,slot){learnShrapnel(match,hero,slot);learnHeadshot(match,hero,slot);},
 onTick(match,hero){updateHeadshot(match,hero);updateShrapnel(match,hero);updateAssassinate(match,hero);},
 onAttackStart:watchHeadshot,
 onBeforeLifeDamage:triggerHeadshot,
 onUnitDeath(match,killer,target){clearHeadshot(match,killer,target);assassinateDeath(match,target);},
 modifyStats(match,hero,stats){
  const aim=match.data.abilities.A03U.takeAim;
  stats.acquireRange=aim?.acquireRange??950;
  stats.rangeBuffer=aim?.rangeBuffer??250;
  if(hero.skills[2])stats.range+=match.rank(hero,2).rangeBonus??0;
 },
 aiOrder(match,hero,target){
  if(!target)return null;
  if(target.kind==="hero"&&match.canCast(hero,3,target)&&(target.hp<50000||distance(hero,target)>750))return {actor:hero.team,type:"cast",arg:3,target:target.id};
  if(target.kind!=="structure"&&match.canCast(hero,0)&&!match.zones.some(zone=>zone.source===hero.id&&distance(zone,target)<450))return {actor:hero.team,type:"groundCast",arg:0,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  return null;
 },
};
