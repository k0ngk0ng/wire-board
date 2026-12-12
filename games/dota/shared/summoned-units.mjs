import {activeBattle}from "./opening.mjs";
import {baseUnit}from "./simulation-units.mjs";
import {fixed}from "./navigation.mjs";
import {isPaused,isHexed}from "./status.mjs";
import {weaponTargetAllowed}from "./weapon-attacks.mjs";
import {updateUnitEntry,applyTimedLife}from "./unit-entry.mjs";

import {ownedAbilityTypes}from "./movement.mjs";

export const ownedUnitCommands=new Set(["unitMove","unitAttack","unitStop","unitHold","unitPickup",...ownedAbilityTypes]);

export function controlledUnit(match,actor,id){
 const unit=match.units.get(id),hero=match.hero(actor);
 return hero&&unit?.kind==="summoned"&&unit.controllable&&unit.ownerActor===actor&&unit.ownerHeroId===hero.id&&unit.team===hero.team&&unit.hp>0?unit:null;
}

export function spawnSummoned(match,owner,definition,xy,options={}){
 if(!owner||!definition?.id||!Number.isSafeInteger(definition.hp)||definition.hp<=0||xy.length!==2||!xy.every(Number.isFinite))throw Error("Invalid summoned unit definition");
 const unit=baseUnit(match.nextId++,"summoned",owner.team,definition.id,xy,definition.hp,definition),duration=options.durationMs??0;if(!Number.isSafeInteger(duration)||duration<0)throw Error("Summoned duration must use integer milliseconds");
 Object.assign(unit,{definition:structuredClone(definition),ownerActor:owner.ownerActor??owner.actor??owner.team,ownerHeroId:owner.ownerHeroId??owner.id,owner:owner.ownerHeroId??owner.id,playerColor:owner.playerColor,ability:options.ability??"",controllable:options.controllable??false,expires:0,bornAt:match.frame,order:{type:"hold"},idleAggro:true});
 updateUnitEntry(match,unit);if(duration)applyTimedLife(match,unit,duration,options.timedLifeBuff??definition.timedLifeBuff??"",{source:"spawn-duration"});
 match.units.set(unit.id,unit);match.unitBodies?.invalidate();return unit;
}

export function commandOwnedUnit(match,op){
 const unit=controlledUnit(match,op.actor,op.unit);if(!unit||!activeBattle(match)||isPaused(match,unit))return false;
 if(op.type==="unitMove"&&(!Number.isSafeInteger(op.x)||!Number.isSafeInteger(op.y)||op.x< -8192||op.x>8191||op.y< -8192||op.y>8191||match.stats(unit).speed<=0))return false;
 if(op.type==="unitAttack"&&(isHexed(match,unit)||!match.canAttack(unit,match.units.get(op.target),true)||!match.visibleTo(unit.team,match.units.get(op.target))))return false;
 const taunt=match.tauntTarget(unit,{...op,type:op.type==="unitAttack"?"attack":"move"});if(taunt&&(op.type!=="unitAttack"||op.target!==taunt.id))return false;
 if(op.type==="unitAttack"&&unit.order?.type==="attack"&&unit.order.target===op.target)return true;
 match.clearOrder(unit);unit.idleAggro=true;
 if(op.type==="unitHold")unit.order={type:"hold"};
 if(op.type==="unitAttack")unit.order={type:"attack",target:op.target};
 if(op.type==="unitMove"){unit.order={type:"move",x:op.x,y:op.y};match.go(unit,op.x,op.y);}
 return true;
}

export function weaponSplash(match,source,primary,hit){
 const definition=Object.hasOwn(hit,"weapon")?hit.weapon:match.blueprint(source),splash=definition?.splash;if(definition?.weaponType!=="msplash"||!splash||hit.miss||hit.secondary)return;
 const types=(splash.targetTypes??[]).map(value=>value==="friendly"?"ally":value),radii=splash.radii.map(value=>value*fixed);for(const unit of match.units.values()){
  if(unit===primary||unit===source||unit.hp<=0||unit.invulnerable||!weaponTargetAllowed(match,source,unit,types))continue;
  const dx=unit.x-primary.x,dy=unit.y-primary.y,gap=dx*dx+dy*dy,index=radii.findIndex(radius=>gap<=radius*radius);if(index<0)continue;
  const raw=Math.floor(hit.amount*splash.factorsBasisPoints[index]/10000);match.damage(source,unit,raw,"physical",{attackType:definition.attackType??hit.attackType});
 }
}
