import {fixed}from "../navigation.mjs";
import {ticks,worldPoint}from "../simulation-units.mjs";
import {applyStun}from "../status.mjs";
import {isOrganicUnit,hasUnitAbility,isMagicImmune,captureSpellBlock}from "../spell-protection.mjs";

function state(hero){hero.skillState??={};return hero.skillState.antiMage??={sequence:0,shadows:[],pendingShadow:0,effects:[],sightSignature:""};}
function ability(match,slot){return match.data.abilities[match.data.heroes.antiMage.abilities[slot]];}
function squared(a,b){const dx=a.x-b.x,dy=a.y-b.y;return dx*dx+dy*dy;}
function within(a,b,radius){const limit=radius*fixed;return squared(a,b)<=limit*limit;}
function classified(match,unit,kind){return Boolean(unit[kind]||match.blueprint(unit).unitTypes?.includes(kind));}
function unitType(match,unit){return match.blueprint(unit).id??unit.key;}
function organicTarget(match,hero,target){return Boolean(target&&target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!target.invulnerable&&isOrganicUnit(match,target)&&!hasUnitAbility(match,target,"Aloc"));}

function effect(match,hero,target,slot,art,point=null,destroyed=false){
 if(!art?.model)return;
 const current=state(hero),sequence=destroyed&&art.nativeSequences.death?"death":art.sequence,duration=art.nativeSequences[sequence]?.durationMs??art.modelDurationMs;
 if(duration<=0)return;
 const position=point??target,entry={serial:++current.sequence,target:point?0:target.id,x:position.x,y:position.y,slot,art,sequence,begin:match.frame,until:match.frame+ticks(duration)};current.effects.push(entry);
 match.emit("skillEffect",{source:hero.id,target:entry.target,skill:slot,model:art.model,attachment:art.attachment,sequence,durationMs:duration,persistent:true,phase:slot===0?"feedback":"manaVoidOriginal",x:Math.round(entry.x/fixed),y:Math.round(entry.y/fixed)});
}

function shadowSight(match,hero){
 const current=state(hero),definition=ability(match,1).shadow,records=current.shadows.filter(shadow=>!shadow.hidden&&shadow.removeAt>match.frame).map(shadow=>({source:hero.id,ability:ability(match,1).id,shadow:shadow.id,team:hero.team,x:shadow.x,y:shadow.y,radius:definition.sight[match.isNight()?"night":"day"],fly:definition.movementType==="fly",from:shadow.castAt,until:shadow.effectAt===null?shadow.removeAt:Math.min(shadow.removeAt,shadow.effectAt+ticks((definition.evaluations+1)*definition.periodMs))})),signature=JSON.stringify(records);
 match.reveals=match.reveals.filter(entry=>entry.source!==hero.id||entry.ability!==ability(match,1).id).concat(records);if(signature!==current.sightSignature&&match.vision){match.vision.updated=-1;match.vision.cached=null;}current.sightSignature=signature;
}

function beginShadow(match,hero,order){
 const current=state(hero),definition=ability(match,1).shadow,point=worldPoint(order.x,order.y),angle=Math.round(Math.atan2(point.y-hero.y,point.x-hero.x)*1000),entry={serial:++current.sequence,id:match.nextId++,x:hero.x,y:hero.y,castAt:match.frame,effectAt:null,removeAt:match.frame+ticks(definition.removeAfterMs),active:false,hidden:false,alpha:0,timeScaleMilli:1000,facingMilliRadians:angle,abilities:[...new Set([...definition.nativeAbilityIds,...definition.addedAbilities])],pathingDisabled:true};current.shadows.push(entry);current.pendingShadow=entry.serial;shadowSight(match,hero);return entry;
}

function blink(match,hero,order,rank){
 const current=state(hero),definition=ability(match,1),point=worldPoint(order.x,order.y),shadow=current.shadows.find(value=>value.serial===current.pendingShadow)??beginShadow(match,hero,order),dx=point.x-hero.x,dy=point.y-hero.y,distance=Math.round(Math.hypot(dx,dy)),length=Math.max(rank.minRange*fixed,Math.min(rank.maxRange*fixed,distance));
 let x,y;if(distance===0){x=hero.x+Math.round(Math.cos(hero.facing/1000)*length);y=hero.y+Math.round(Math.sin(hero.facing/1000)*length);}else{x=hero.x+Math.round(dx*length/distance);y=hero.y+Math.round(dy*length/distance);}
 shadow.x=hero.x;shadow.y=hero.y;shadow.effectAt=match.frame;shadow.active=true;shadow.alpha=definition.shadow.initialAlpha;shadow.timeScaleMilli=definition.shadow.timeScaleMilli;hero.skillState.nativeVertexColor=[255,255,255,definition.shadow.heroInitialAlpha];current.pendingShadow=0;
 match.disjoint(hero);match.transport(hero,x,y);shadowSight(match,hero);hero.action=definition.animation;hero.actionAt=match.frame;match.emit("blink",{source:hero.id,x:hero.x,y:hero.y,shadow:shadow.id,generation:hero.disjointGeneration});
}

function voidVictim(match,hero,target){const definition=ability(match,3);return target.hp>0&&target.team!==hero.team&&target.kind!=="structure"&&!hasUnitAbility(match,target,definition.excludedMarker)&&(!classified(match,target,"ancient")||definition.allowedAncientTypes.includes(unitType(match,target)));}

function manaVoid(match,hero,target,rank){
 if(captureSpellBlock(match,hero,target,3))return;
 const definition=ability(match,3),missing=Math.max(0,(target.maxMana??0)-(target.mana??0)),amount=Math.floor(missing*rank.missingManaDamageBasisPoints/10000),point={x:target.x,y:target.y};
 applyStun(match,target,rank.stunMs,definition.stun.buff.id);match.emit("nativeStun",{source:match.nextId++,creditHero:hero.id,target:target.id,skill:3,proxy:definition.stun.proxy.id,proxyTeam:target.team,ability:definition.stun.ability,rank:definition.stun.rank,durationMs:rank.stunMs});
 effect(match,hero,target,3,definition.nativeTargetEffect);for(const art of definition.scriptEffects)effect(match,hero,target,3,art,art.attachment==="origin"?point:null,true);
 for(const victim of match.units.values())if(voidVictim(match,hero,victim)&&within(point,victim,definition.enumerationRadius)&&!isMagicImmune(match,victim))match.damage(hero,victim,amount,"magic",definition.damageProfile);
 match.emit("manaVoid",{source:hero.id,target:target.id,skill:3,missingMana:missing,amount});match.emit("skillSound",{source:hero.id,target:target.id,skill:3,key:"antiMageManaVoid",volumePercent:100});
}

export const antiMageKit={
 target(slot){return slot===0||slot===2?"passive":slot===1?"point":"unit";},
 canCast(match,hero,slot,target){return slot===1||slot===3&&organicTarget(match,hero,target)&&match.visibleTo(hero.team,target);},
 onCastStart(match,hero,order){if(order.arg===1)beginShadow(match,hero,order);return true;},
 onCast(match,hero,order,rank){if(order.arg===1)blink(match,hero,order,rank);else if(order.arg===3){const target=match.units.get(order.target);if(target)manaVoid(match,hero,target,rank);}},
 onAttackHit(match,hero,target,hit){
  const rank=hero.skills[0];if(!rank||hit.miss||hit.secondary||target.hp<=0||target.team===hero.team||target.kind==="structure"||target.invulnerable||hasUnitAbility(match,target,"Aloc")||isMagicImmune(match,target))return;
  const definition=ability(match,0),level=definition.levels[rank-1],cap=target.kind==="hero"?level.heroManaBurn:level.unitManaBurn,ratio=target.kind==="hero"?level.heroDamageBasisPoints:level.unitDamageBasisPoints,burned=Math.min(Math.max(0,target.mana??0),cap*100);if(burned<=0)return;
  target.mana-=burned;const amount=Math.floor(burned*ratio/10000),damage=match.damage(hero,target,amount,"physical",definition.damageProfile);effect(match,hero,target,0,definition.effect);match.emit("manaBreak",{source:hero.id,target:target.id,skill:0,burned,amount,damage});
 },
 modifyIncomingDamage(match,source,target,amount,type){const rank=target.skills[2];return type==="magic"&&rank?Math.floor(amount*ability(match,2).levels[rank-1].damageTakenBasisPoints/10000):amount;},
 onTick(match,hero){
  const current=state(hero),definition=ability(match,1).shadow;
  for(const shadow of current.shadows){if(!shadow.active)continue;const count=Math.floor((match.frame-shadow.effectAt)*50/definition.periodMs);if(count>definition.evaluations){shadow.active=false;shadow.hidden=true;shadow.alpha=0;hero.skillState.nativeVertexColor=[255,255,255,255];}else{shadow.alpha=Math.max(0,definition.initialAlpha-definition.alphaStep*count);hero.skillState.nativeVertexColor=[255,255,255,Math.min(255,definition.heroAlphaStep*count)];}}
  current.shadows=current.shadows.filter(shadow=>shadow.removeAt>match.frame);shadowSight(match,hero);
  for(const entry of current.effects){const target=match.units.get(entry.target);if(target){entry.x=target.x;entry.y=target.y;}}current.effects=current.effects.filter(entry=>entry.until>match.frame);
 },
 aiOrder(match,hero,target){
  if(!target||!match.visibleTo(hero.team,target))return null;
  if(hero.skills[3]&&match.canCast(hero,3,target)&&within(hero,target,match.rank(hero,3).castRange)&&(target.mana??0)<(target.maxMana??0))return {actor:hero.actor??hero.team,type:"cast",arg:3,target:target.id};
  if(hero.skills[1]&&match.canCast(hero,1)&&!within(hero,target,match.blueprint(hero).range??128)&&within(hero,target,match.rank(hero,1).maxRange+(match.blueprint(hero).range??128)))return {actor:hero.actor??hero.team,type:"groundCast",arg:1,x:Math.round(target.x/fixed),y:Math.round(target.y/fixed)};
  return null;
 },
 presentation(match,hero){return {opacityByte:hero.skillState?.nativeVertexColor?.[3]??255,timeScaleMilli:1000};},
 visuals(match,hero){
  const current=hero.skillState?.antiMage,result=[];if(!current)return result;
  for(const shadow of current.shadows){if(!shadow.active||shadow.alpha<=0)continue;const definition=ability(match,1).shadow;result.push({kind:"unit",phase:"blinkShadow",key:`antiMage:${hero.id}:blink:${shadow.serial}`,source:hero.id,target:0,skill:1,model:definition.model,x:shadow.x,y:shadow.y,height:0,scale:Number(definition.nativeModelScale),opacityByte:shadow.alpha,timeScaleMilli:shadow.timeScaleMilli,sequence:definition.sequence,begin:shadow.castAt,until:shadow.removeAt,elapsedMs:(shadow.effectAt-shadow.castAt)*50+Math.floor((match.frame-shadow.effectAt)*50*shadow.timeScaleMilli/1000),facingMilliRadians:shadow.facingMilliRadians,loop:false,allowDead:true});}
  for(const entry of current.effects){if(entry.until<=match.frame)continue;const target=match.units.get(entry.target),ground=!target||target.hp<=0;result.push({kind:ground?"ground":"attachment",key:`antiMage:${hero.id}:effect:${entry.serial}`,source:hero.id,target:ground?0:entry.target,skill:entry.slot,model:entry.art.model,attachment:entry.art.attachment,sequence:entry.sequence,begin:entry.begin,until:entry.until,loop:false,x:entry.x,y:entry.y,height:0,allowDead:true});}
  return result;
 },
};
