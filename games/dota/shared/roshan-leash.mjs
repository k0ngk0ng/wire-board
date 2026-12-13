import {fixed}from "./navigation.mjs";
import {allowNeutralStep,neutralAcquisition,provokeNeutral,updateNeutralGuard}from "./neutral-guard.mjs";

const insideAttackRegion=(match,source)=>match.data.roshan.attackRegions.some(([left,bottom,right,top])=>
 source.x>=left*fixed&&source.x<=right*fixed&&source.y>=bottom*fixed&&source.y<=top*fixed);

export function roshanReturn(match,event){
 const unit=match.units.get(event.id);
 if(!unit||unit.kind!=="roshan"||unit.hp<=0||unit.token!==event.token)return;
 match.clearOrder(unit);
 if(unit.skillState)delete unit.skillState.roshanGuard;
 match.forcePosition(unit,event.x,event.y);
}

export function roshanAcquisition(match,source,target){
 if(source.kind!=="roshan")return insideAttackRegion(match,source);
 return neutralAcquisition(match,source,target);
}

export const provokeRoshan=provokeNeutral;
export const updateRoshanGuard=updateNeutralGuard;
export const allowRoshanStep=allowNeutralStep;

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
