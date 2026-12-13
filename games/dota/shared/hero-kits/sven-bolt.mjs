import {fixed}from "../navigation.mjs";
import {launchSpellProjectile}from "../spell-projectiles.mjs";
import {captureSpellBlock,hasUnitAbility,isLocustUnit,isMagicImmune,nativeTargetClassAllowed}from "../spell-protection.mjs";
import {applyStun}from "../status.mjs";

export function launchSvenBolt(match,source,order,rank){
 const profile=match.data.abilities.A190.stormBolt;
 const target=match.units.get(order.target);
 return launchSpellProjectile(match,source,order,rank,{
  homing:true,stepMs:profile.periodMs,impactSteps:profile.impactSteps,disjointable:false,
  blocked:captureSpellBlock(match,source,target,order.arg),
 });
}

export function stepSvenBolt(match,_,target,hit){
 if(hit.blocked||!target)return;
 const key=match.data.abilities.A190.stormBolt.dodgeKey;
 const marker=target.skillState?.nativeIntegers?.[key]??target.nativeIntegers?.[key];
 if(marker===1||hit.targetGeneration!==(target.disjointGeneration??0))hit.blocked=true;
}

function splashTarget(match,source,unit,profile){
 if(unit.team===source.team||unit.hp<=0||unit.removed||unit.kind==="structure"||isLocustUnit(match,unit)||hasUnitAbility(match,unit,profile.excludedMarker))return false;
 const definition=match.blueprint(unit);
 if(unit.structure||definition.unitTypes?.includes("structure"))return false;
 return !(unit.ancient||definition.unitTypes?.includes("ancient"))||profile.allowedAncientTypes.includes(definition.id??unit.key);
}

export function impactSvenBolt(match,source,target,hit,rank){
 if(hit.blocked)return;
 const ability=match.data.abilities.A190,profile=ability.stormBolt;
 const {x,y}=target,radius=rank.aoe*fixed;
 const victims=new Set();
 for(const unit of match.units.values()){
  const dx=unit.x-x,dy=unit.y-y;
  if(dx*dx+dy*dy<=radius*radius&&splashTarget(match,source,unit,profile))victims.add(unit);
 }
 victims.add(target);
 const stun={targetTypes:profile.stunTargets};
 for(const unit of victims){
  if(unit.hp<=0||unit.removed||unit.invulnerable||isMagicImmune(match,unit))continue;
  if(unit.kind!=="structure"&&nativeTargetClassAllowed(match,unit,stun))applyStun(match,unit,rank.stunMs,ability.stunBuff);
  match.damage(source,unit,hit.amount,rank.damageType,profile.damageProfile);
 }
 match.emit("impact",{source:source.id,target:target.id,skill:hit.skill,ability:hit.ability,x:Math.round(x/fixed),y:Math.round(y/fixed)});
}
