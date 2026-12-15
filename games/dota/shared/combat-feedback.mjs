import {bonusCandidate}from "./experience.mjs";

function capturedPosition(unit){return Number.isSafeInteger(unit?.x)&&Number.isSafeInteger(unit?.y)?{x:unit.x/256,y:unit.y/256}:null;}

export function showCriticalStrike(match,source,target,hit){
 const profile=match.data.attackRules.criticalText;
 if(!profile||hit.secondary||hit.miss||hit.amount<=0||target.hp<=0||target.invulnerable||source.hidden)return;
 const text=profile.textFormat.replace("%d",String(Math.trunc(hit.amount/100)));
 match.emit("criticalStrike",{source:source.id,target:target.id,textTarget:source.id,...capturedPosition(source),
  amount:hit.amount,text,floatingText:profile});
}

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
  if(unit.team===victim.team||!bonusCandidate(match,unit)||!capturedPosition(unit))continue;
  const definition=match.blueprint(unit),dx=unit.x-victim.x,dy=unit.y-victim.y;
  if(dx*dx+dy*dy>radius*radius)continue;
  recipients.push({unit,melee:definition.weaponType==="normal"});
 }
 return recipients.map(({unit,melee})=>({target:unit.id,experience:Math.floor((melee?rules.meleePool:rules.rangedPool)/recipients.length)}));
}
