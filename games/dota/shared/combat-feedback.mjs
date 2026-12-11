import {hasUnitAbility}from "./spell-protection.mjs";

function capturedPosition(unit){return Number.isSafeInteger(unit?.x)&&Number.isSafeInteger(unit?.y)?{x:unit.x/256,y:unit.y/256}:null;}

function nativeArmyOwner(profile,unit){
 if(unit.nativeOwnerKind!==undefined)return unit.nativeOwnerKind===profile.victimOwnerKind;
 if(Number.isSafeInteger(unit.nativePlayerId))return [...profile.nativeArmyPlayerIds,...profile.observerArmyPlayerIds].includes(unit.nativePlayerId);
 return ["creep","structure"].includes(unit.kind)&&!Number.isSafeInteger(unit.ownerActor)&&!Number.isSafeInteger(unit.ownerHeroId)&&!Number.isSafeInteger(unit.owner);
}

export function bountyFeedback(match,killer,victim,recipient,settledGold){
 const profile=match.data.combatFeedback?.bounty,position=capturedPosition(victim);
 if(!profile||!position||!killer||recipient?.kind!=="hero"||!Number.isSafeInteger(recipient.actor)||recipient.team!==killer.team||victim.team===killer.team||!Number.isSafeInteger(settledGold)||settledGold<=0)return null;
 return {kind:"bountyGold",source:killer.id,target:victim.id,textTarget:victim.id,recipient:recipient.id,gold:settledGold,text:profile.textFormat.replace("%d",String(settledGold)),...position,origin:"victim-captured",floatingText:structuredClone(profile.floatingText),effect:structuredClone(profile.effect),audienceActor:recipient.actor,observers:false};
}

export function denyFeedback(match,killer,victim){
 const profile=match.data.combatFeedback?.deny,position=capturedPosition(victim);
 if(!profile||!position||!killer||killer.team!==victim.team||!nativeArmyOwner(profile,victim))return null;
 const owner=match.units.get(killer.ownerHeroId??killer.owner),color=profile.colorRgbaByPlayerColor[killer.playerColor??owner?.playerColor];
 if(!color)return null;
 return {kind:"deny",source:killer.id,target:victim.id,textTarget:victim.id,text:profile.text,...position,origin:"victim-captured",floatingText:{...structuredClone(profile.floatingText),colorRgba:[...color]}};
}
export function denyExperience(match,killer,victim){
 const profile=match.data.combatFeedback?.deny;
 if(!profile||!capturedPosition(victim)||!killer||killer.team!==victim.team||!nativeArmyOwner(profile,victim))return [];
 const rules=profile.experience,radius=rules.enumerationRadius*256,recipients=[];
 for(const unit of match.units.values()){
  if(unit.kind!=="hero"||unit.hp<=0||unit.team===victim.team||!capturedPosition(unit))continue;
  const definition=match.blueprint(unit),types=definition.unitTypes??[],ancient=unit.ancient||types.includes("ancient")||definition.targetTypes?.includes("ancient"),dx=unit.x-victim.x,dy=unit.y-victim.y;
  if(types.includes("structure")||hasUnitAbility(match,unit,rules.excludedMarker)||ancient&&!rules.allowedAncientTypes.includes(definition.id)||dx*dx+dy*dy>radius*radius)continue;
  recipients.push({unit,melee:definition.weaponType==="normal"});
 }
 return recipients.map(({unit,melee})=>({target:unit.id,experience:Math.floor((melee?rules.meleePool:rules.rangedPool)/recipients.length)}));
}
