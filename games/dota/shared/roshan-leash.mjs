import {fixed}from "./navigation.mjs";
import {ticks}from "./simulation-units.mjs";

const distanceFromHome=(unit,x=unit.x,y=unit.y)=>(x-unit.originX)**2+(y-unit.originY)**2;
const insideAttackRegion=(match,source)=>match.data.roshan.attackRegions.some(([left,bottom,right,top])=>
 source.x>=left*fixed&&source.x<=right*fixed&&source.y>=bottom*fixed&&source.y<=top*fixed);

function guard(unit){
 unit.skillState??={};
 return unit.skillState.roshanGuard??={returning:false,guardAt:null};
}

function eligible(match,unit,target){
 return target&&target.hp>0&&!target.hidden&&!target.removed&&target.team>=0&&match.units.get(target.id)===target&&
  match.canAttack(unit,target)&&(!match.isInvisible(target)||match.detectedTo(unit.team,target))&&
  match.vision.canSee(unit,target,match.sight(unit));
}

function walkHome(match,unit){
 const x=unit.originX/fixed,y=unit.originY/fixed,current=guard(unit);
 unit.order={type:"move",x,y};
 if(current.pathingEpoch!==match.nav.epoch||unit.cursor>=unit.route.length&&unit.nextPath<=match.frame){
  match.go(unit,x,y);
  unit.nextPath=match.frame+15;
  current.pathingEpoch=match.nav.epoch;
 }
}

function disengage(match,unit){
 match.clearOrder(unit);
 if(distanceFromHome(unit)===0){
  if(unit.skillState)delete unit.skillState.roshanGuard;
  return;
 }
 guard(unit).returning=true;
 walkHome(match,unit);
}

export function roshanReturn(match,event){
 const unit=match.units.get(event.id);
 if(!unit||unit.kind!=="roshan"||unit.hp<=0||unit.token!==event.token)return;
 match.clearOrder(unit);
 if(unit.skillState)delete unit.skillState.roshanGuard;
 match.forcePosition(unit,event.x,event.y);
}

export function roshanAcquisition(match,source,target){
 if(source.kind!=="roshan")return insideAttackRegion(match,source);
 return (target.x-source.x)**2+(target.y-source.y)**2<=(match.data.roshan.acquireRange*fixed)**2&&eligible(match,source,target);
}

export function provokeRoshan(match,unit,attacker){
 if(unit.hp<=0||unit.skillState?.roshanGuard?.returning||!eligible(match,unit,attacker))return;
 const current=guard(unit);
 if(current.guardAt!==null)current.guardAt=match.frame;
 if(!unit.target||!eligible(match,unit,match.units.get(unit.target)))unit.target=attacker.id;
}

export function attackRoshan(match,source,unit){
 if(source.illusion||source.isIllusion){
  match.killNoReward(null,source,"roshan-illusion");
  return false;
 }
 if(!insideAttackRegion(match,source)){
  match.clearOrder(source);
  const error=match.data.roshan.attackError,actor=source.actor??source.ownerActor;
  if(error&&Number.isSafeInteger(actor)){
   match.emit("interfaceError",{source:source.id,target:source.id,audienceActor:actor,text:error.text,lifetimeMs:error.durationMs,color:error.color,nativePositionHundredths:error.position});
   match.emit("skillSound",{source:source.id,target:source.id,audienceActor:actor,key:error.sound,global:true});
  }
  return false;
 }
 provokeRoshan(match,unit,source);
 return true;
}

export function updateRoshanGuard(match,unit){
 const current=unit.skillState?.roshanGuard,away=distanceFromHome(unit);
 if(current?.returning){
  if(!away)disengage(match,unit);
  else walkHome(match,unit);
  return;
 }
 const rule=match.data.roshan;
 if(away>(rule.maxGuardDistance*fixed)**2){
  disengage(match,unit);
  return;
 }
 const id=unit.windup?.target??(unit.order?.type==="attack"?unit.order.target:unit.target);
 if(!id){
  if(away&&!unit.order||current)disengage(match,unit);
  return;
 }
 const target=match.units.get(id);
 if(!eligible(match,unit,target)){
  disengage(match,unit);
  return;
 }
 if(away>=(rule.guardDistance*fixed)**2)guard(unit).guardAt??=match.frame;
 const guardAt=unit.skillState?.roshanGuard?.guardAt;
 if(Number.isSafeInteger(guardAt)&&match.frame-guardAt>=ticks(rule.guardReturnMs))disengage(match,unit);
}

export function allowRoshanStep(match,unit,x,y){
 if(unit.skillState?.roshanGuard?.returning||distanceFromHome(unit,x,y)<=(match.data.roshan.maxGuardDistance*fixed)**2)return true;
 disengage(match,unit);
 return false;
}
