import {fixed}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";
import {isAttackDisabled}from "./status.mjs";

export const creepAggroProfile=Object.freeze({radius:500,durationMs:2000,attackOrderId:851983,smartOrderId:851971,excludedUnitTypes:Object.freeze(["ebal","e026","umtw","u00R"]),excludedHeroTypes:Object.freeze(["H00M","N0MM","H00Y","H07G","H0B8"]),acquireRanges:Object.freeze({esen:500,ugho:500,edry:800,unec:600,e00V:500,u001:500,e00W:800,u002:600,ebal:800,e026:800,umtw:800,u00R:800}),nativeRuntimeObserved:false,nativeManualOrbAttackEventVerified:false,rangeProfile:"inclusive-fixed256-center-native-enumeration-boundary-pending",manualOrbProfile:"explicit-nativeAttackEvent-false-pending-original-event-emission",sourceMapSha256:"326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495",sourceScriptSha256:"0cae7bde83b19b40f810b936a923112188cb1ff9b69632bde1cb6cbded127347"});

function rawId(match,unit){return match.blueprint(unit).id??unit.key;}
function registeredHero(match,unit){return Boolean(unit?.kind==="hero"&&!unit.illusion&&!unit.isIllusion&&!creepAggroProfile.excludedHeroTypes.includes(rawId(match,unit)));}
function factionComputer(unit){return Boolean(unit&&[0,1].includes(unit.team)&&(unit.nativeOwnerKind==="faction-computer"||!Number.isSafeInteger(unit.ownerActor)&&["creep","structure"].includes(unit.kind)));}
function userData(unit){const owner=unit.skillState?.creepAggroOwner??0;return owner!==0?owner:unit.nativeUserData??unit.skillState?.nativeUserData??0;}
function within(source,target,radius){const x=source.x-target.x,y=source.y-target.y,limit=radius*fixed;return x*x+y*y<=limit*limit;}
function owners(match){const values=new Map();for(const unit of [...match.players,...match.units.values()])if(unit?.skillState?.creepAggro)values.set(unit.id,unit);return [...values.values()].sort((a,b)=>a.id-b.id);}
export function laneAcquireRange(match,unit){const definition=match.blueprint(unit),range=definition.acquisitionRange??definition.acquireRange??creepAggroProfile.acquireRanges[definition.id??unit.key];return Number.isSafeInteger(range)&&range>=0?range:null;}
function currentOrderZero(unit){return unit.nativeCurrentOrder===0||unit.nativeCurrentOrder===undefined&&!unit.order&&!unit.windup;}

export function attackTargetId(unit){
 if(unit.windup)return unit.windup.type==="attack"?unit.windup.target:0;
 if(unit.order?.type==="attack")return unit.order.target;
 if(unit.order&&!["attackMove","patrol","hold"].includes(unit.order.type))return 0;
 return unit.target;
}

function attacking(match,unit){
 const target=match.units.get(attackTargetId(unit));
 if(!target||target.hp<=0||target.hidden||unit.stunUntil>match.frame||isAttackDisabled(match,unit))return null;
 const range=unit.kind==="hero"?match.stats(unit).range:match.blueprint(unit).range??0;
 return within(unit,target,range+target.radius)?target:null;
}

export function attackPriority(match,unit,candidate){
 const target=attacking(match,candidate);
 if(target?.team===unit.team){
  if(target.kind==="hero")return 0;
  if(target===unit)return 1;
  return 2;
 }
 if(candidate.kind==="structure")return 6;
 if(candidate.role==="siege")return 5;
 if(candidate.kind==="hero")return 4;
 return 3;
}

export function reconsiderChase(match,unit,current){
 const lane=unit.kind==="creep",range=lane?laneAcquireRange(match,unit):match.blueprint(unit).acquireRange;
 if(!range)return current;
 const reach=match.blueprint(unit).range??0;
 if(within(unit,current,reach+current.radius)&&current.order?.type!=="move")return current;
 if(lane&&!within(unit,current,range)){
  match.clearMotion(unit);
  return null;
 }
 const best=match.nearest(unit,range,true);
 if(!best||best===current)return current;
 const closer=within(unit,best,reach+best.radius);
 if(!lane&&(!closer||attacking(match,best)!==unit))return current;
 if(!closer&&attacking(match,best)!==unit&&current.order?.type!=="move")return current;
 unit.target=best.id;
 unit.nextPath=0;
 return best;
}

function resume(match,unit){
 unit.skillState??={};
 unit.skillState.creepAggroOwner=0;
 if(unit.hp<=0||unit.kind==="structure"&&unit.order?.type!=="attack")return;
 match.clearOrder(unit);
 if(unit.kind==="creep"&&unit.lane)match.laneOrder(unit);
}

function release(match,defender,reason){
 const current=defender.skillState?.creepAggro;if(!current?.target)return false;const target=current.target,units=[...current.units];current.target=0;current.until=0;current.units=[];for(const id of units){const unit=match.units.get(id);if(unit)resume(match,unit);}match.emit("creepAggroEnd",{source:defender.id,target,units,reason});return true;
}

function start(match,defender,attacker,phase){
 let current=defender.skillState?.creepAggro;if(current?.target&&current.until<=match.frame)release(match,defender,"expired");const previous=current?.target?match.units.get(current.target):null;if(current?.target&&current.target!==defender.id&&previous?.hp>0)return false;
 defender.skillState??={};current=defender.skillState.creepAggro??={target:0,until:0,units:[]};if(current.target&&current.target!==attacker.id)release(match,defender,"replaced");current.target=attacker.id;
 const retained=[];for(const id of current.units){const unit=match.units.get(id);if(!unit)continue;const range=laneAcquireRange(match,unit);if(currentOrderZero(unit)&&range!==null&&!within(unit,attacker,range))resume(match,unit);else retained.push(id);}current.units=retained;
 for(const unit of [...match.units.values()].sort((a,b)=>a.id-b.id))if(unit.team!==attacker.team&&factionComputer(unit)&&userData(unit)===0&&!creepAggroProfile.excludedUnitTypes.includes(rawId(match,unit))&&within(attacker,unit,creepAggroProfile.radius)){match.forceAttack(unit,attacker);if(!current.units.includes(unit.id))current.units.push(unit.id);unit.skillState??={};unit.skillState.creepAggroOwner=defender.id;}
 current.until=match.frame+ticks(creepAggroProfile.durationMs);match.emit("creepAggroStart",{source:attacker.id,target:defender.id,units:[...current.units],until:current.until,phase});return true;
}

export function notifyCreepAggroOrder(match,issuer,order){
 if(!registeredHero(match,issuer)||!["attack","smart"].includes(order?.type))return false;const defender=match.units.get(order.target);if(!registeredHero(match,defender)||defender.team===issuer.team||!match.visibleTo(defender.team,issuer))return false;return start(match,defender,issuer,"target-order");
}

export function notifyCreepAggroAttack(match,attacker,defender,context={}){
 if(context.nativeAttackEvent===false||!attacker||factionComputer(attacker)||!registeredHero(match,defender))return false;return start(match,defender,attacker,"attacked");
}

export function updateCreepAggro(match){
 for(const defender of owners(match)){const current=defender.skillState.creepAggro;if(current.target&&current.until<=match.frame)release(match,defender,"expired");}
}
