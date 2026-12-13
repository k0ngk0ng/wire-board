import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {hasUnitAbility,isLocustUnit,isMagicImmune,nativeTargetClassAllowed}from "../spell-protection.mjs";

export function learnShrapnel(match,hero,slot){
 if(slot!==0||hero.skills[0]!==1||hero.illusion||hero.isIllusion)return;
 hero.skillState.shrapnelLearnedAt=match.frame;
 hero.charges=match.data.abilities.A2ZO.maxCharges;
 hero.chargeAt=0;
}

export function launchShrapnel(match,source,order,rank){
 const ability=match.data.abilities.A2ZO,profile=ability.shrapnel;
 const point=worldPoint(order.x,order.y);
 source.charges--;
 if(!source.chargeAt){
  const anchor=source.skillState.shrapnelLearnedAt??match.frame,period=ticks(profile.chargePeriodMs);
  const last=anchor+Math.floor((match.frame-anchor)/period)*period;
  source.chargeAt=last+ticks(ability.chargeRestoreMs);
 }
 match.reveal(source,point,profile.visionRadius,profile.visionMs,{ability:ability.id,precise:true});
 const first=match.frame+ticks(rank.initialDelayMs);
 match.zones.push({source:source.id,...point,first,next:first,remaining:rank.ticks,rank:rank.rank});
}

function eligible(match,source,unit,zone,radius,profile){
 if(unit.team===source.team||unit.hp<=0||unit.kind==="structure"||unit.removed||unit.hidden)return false;
 const dx=unit.x-zone.x,dy=unit.y-zone.y;
 if(dx*dx+dy*dy>radius*radius||isLocustUnit(match,unit)||hasUnitAbility(match,unit,profile.excludedMarker))return false;
 const definition=match.blueprint(unit);
 if(unit.structure||definition.unitTypes?.includes("structure"))return false;
 if((unit.ancient||definition.unitTypes?.includes("ancient"))&&!profile.allowedAncientTypes.includes(definition.id??unit.key))return false;
 const previous=unit.skillState?.shrapnelHit;
 return !previous||previous.source===zone.source&&previous.first===zone.first||(match.frame-previous.frame)*50>profile.overlapMs;
}

function pulse(match,hero,unit,zone,rank,profile){
 unit.skillState??={};
 unit.skillState.shrapnelHit={source:hero.id,first:zone.first,frame:match.frame};
 match.damage(hero,unit,rank.damagePerSecond*100,rank.damageType,profile.damageProfile);
 if(unit.hp<=0||unit.invulnerable||isMagicImmune(match,unit)||!nativeTargetClassAllowed(match,unit,profile,zone.rank))return;
 const buff=profile.slowBuff;
 const slows=unit.skillState.slows=(unit.skillState.slows??[]).filter(e=>e.buff!==buff);
 slows.push({source:hero.id,ability:profile.slowId,buff,stackGroup:buff,moveBasisPoints:rank.moveSlowBasisPoints,until:match.frame+ticks(rank.slowDurationMs)});
}

export function updateShrapnel(match,hero){
 const ability=match.data.abilities.A2ZO;
 if(hero.chargeAt&&match.frame>=hero.chargeAt){
  hero.charges++;
  hero.chargeAt=hero.charges>=ability.maxCharges?0:hero.chargeAt+ticks(ability.chargeRestoreMs);
 }
 if(!match.zones.length)return;
 for(const zone of match.zones){
  if(zone.source!==hero.id||zone.next>match.frame)continue;
  if(zone.first===zone.next&&hero.skills[0]>0)zone.rank=hero.skills[0];
  const rank=match.rank(hero,0,zone.rank),radius=rank.aoe*fixed;
  const victims=[];
  for(const unit of match.units.values())if(eligible(match,hero,unit,zone,radius,ability.shrapnel))victims.push(unit);
  for(const unit of victims)pulse(match,hero,unit,zone,rank,ability.shrapnel);
  if(zone.remaining>1)match.emit("shrapnelPulse",{source:hero.id,skill:0,x:Math.round(zone.x/fixed),y:Math.round(zone.y/fixed)});
  zone.remaining--;
  zone.next+=ticks(rank.tickPeriodMs);
 }
 match.zones=match.zones.filter(zone=>zone.remaining>0);
}
