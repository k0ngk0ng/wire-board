import {baseUnit,ticks}from "./simulation-units.mjs";
import {fixed}from "./navigation.mjs";
import {isPaused,isHexed}from "./status.mjs";

export const ownedUnitCommands=new Set(["unitMove","unitAttack","unitStop","unitHold"]);

export function controlledUnit(match,actor,id){const unit=match.units.get(id);return unit?.kind==="summoned"&&unit.controllable&&unit.ownerActor===actor&&unit.hp>0?unit:null;}

export function spawnSummoned(match,owner,definition,xy,options={}){
 if(!owner||!definition?.id||!Number.isSafeInteger(definition.hp)||definition.hp<=0||xy.length!==2||!xy.every(Number.isFinite))throw Error("Invalid summoned unit definition");
 const unit=baseUnit(match.nextId++,"summoned",owner.team,definition.id,xy,definition.hp,definition),duration=options.durationMs??0;if(!Number.isSafeInteger(duration)||duration<0)throw Error("Summoned duration must use integer milliseconds");
 Object.assign(unit,{definition:structuredClone(definition),ownerActor:owner.ownerActor??owner.actor??owner.team,ownerHeroId:owner.ownerHeroId??owner.id,owner:owner.ownerHeroId??owner.id,playerColor:owner.playerColor,ability:options.ability??"",controllable:options.controllable??false,expires:duration?match.frame+ticks(duration):0,bornAt:match.frame,order:{type:"hold"},idleAggro:true});
 match.units.set(unit.id,unit);match.unitBodies?.invalidate();return unit;
}

export function commandOwnedUnit(match,op){
 const unit=controlledUnit(match,op.actor,op.unit);if(!unit||match.phase!=="playing"||isPaused(match,unit))return false;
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
 const definition=match.blueprint(source),splash=definition.splash;if(definition.weaponType!=="msplash"||!splash||hit.miss||hit.secondary)return;
 const types=splash.targetTypes??[],radii=splash.radii.map(value=>value*fixed);for(const unit of match.units.values()){
  if(unit===primary||unit===source||unit.hp<=0||unit.invulnerable||unit.team===source.team&&!types.includes("ally")||unit.team!==source.team&&!types.includes("enemy"))continue;
  const target=match.blueprint(unit),air=target.movementType==="fly"||target.targetTypes?.includes("air")&&!target.targetTypes.includes("ground");
  if(unit.kind==="structure"?!types.includes("structure"):air?!types.includes("air"):!types.includes("ground"))continue;
  const dx=unit.x-primary.x,dy=unit.y-primary.y,gap=dx*dx+dy*dy,index=radii.findIndex(radius=>gap<=radius*radius);if(index<0)continue;
  const raw=Math.floor(hit.amount*splash.factorsBasisPoints[index]/10000);match.damage(source,unit,raw,"physical");
 }
}
