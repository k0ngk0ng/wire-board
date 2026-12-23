import {appendEvent} from "./history.mjs";
import data from "./animation-data.json" with {type:"json"};
import {isHidden,tileSize} from "./catalog.mjs";
import {unitVisible} from "./abilities.mjs";
import {disabled} from "./spells.mjs";
import {retainTankGeometry} from "./target-search.mjs";
import {initializeAnimation,finishAnimationFrame,animationMovement,startAnimationAttack,stopAnimationAttack,enterAnimation,setAnimationHeading,animationFrame,animationFlipped,animationHeading,animationOffsetX,animationOffsetY,animationMoving,animationNobrk,animationSignals,consumeAnimationSignal,animationSnapshot,watchAnimationDirection,validateAnimationCheckpoint} from "./animation.mjs";

const bridges=new WeakMap();
const tankMounts=[[-1,-1],[-1,-1],[-5,-2],[-5,-2],[-9,-3],[-9,-3],[-12,-6],[-12,-6],[-13,-10],[-13,-10],[-12,-13],[-12,-13],[-9,-16],[-9,-16],[-5,-18],[-5,-18],[-1,-19]];
function directionDelta(from,to){return (to-from+384)%256-128;}
function headingOf(direction){return (direction+4>>3)&31;}
export function turnTurretDirection(current,desired,step,body,arc){
 if(!Number.isSafeInteger(current)||!Number.isSafeInteger(desired)||!Number.isSafeInteger(step)||!Number.isSafeInteger(body)||!Number.isSafeInteger(arc)||current<0||current>255||desired<0||desired>255||body<0||body>255||step<1||step>128||arc<0||arc>128)throw Error("无效炮塔整数朝向");
 if(arc===128){const delta=directionDelta(current,desired);return (current+Math.max(-step,Math.min(step,delta))+256)%256;}
 const relative=directionDelta(body,desired),goal=(body+Math.max(-arc,Math.min(arc,relative))+256)%256,delta=directionDelta(current,goal),next=(current+Math.max(-step,Math.min(step,delta))+256)%256,clamped=directionDelta(body,next);return (body+Math.max(-arc,Math.min(arc,clamped))+256)%256;
}
function headOf(unit){
 const state=unit.turret;if(!state)return null;let head=bridges.get(unit);
 if(!head){head={};bridges.set(unit,head);watchAnimationDirection(head,heading=>{unit.turret.direction=heading*8;head.heading=heading;});}
 head.id=unit.id;head.kind=unit.kind;head.actor=unit.actor;head.x=unit.x;head.y=unit.y;head.hp=unit.hp;head.cloaked=unit.cloaked;head.passiveCloak=unit.passiveCloak;head.heading=headingOf(state.direction);if(head.order?.target!==state.targetId)head.order=state.targetId?{target:state.targetId}:null;head.animation=state.animation;return head;
}
export function initializeTurret(game,unit){
 const spec=data.turrets[unit.kind];if(!spec){if(unit.turret)throw Error("非炮塔单位包含私有炮塔");return false;}
 if(unit.turret?.imageId===spec.imageId)return false;
 const previous=unit.turret;unit.turret={imageId:spec.imageId,direction:previous?.direction??(unit.heading??0)*8,lastBodyHeading:unit.heading??0,mountKind:unit.kind==="goliath"?"goliath":"siege-tank",mountFrame:unit.kind==="siege-tank-deployed"?12:animationFrame(unit)??0,mountFlipped:animationFlipped(unit),targetId:0,targetPoint:null,animation:previous?.animation};
 const head=headOf(unit);initializeAnimation(game,head,spec.imageId);unit.turret.animation=head.animation;return true;
}
export function aimTurret(game,unit,target){
 if(!unit.turret||!target||unit.actor<0||disabled(unit)||isHidden(unit)||!unitVisible(game,unit.actor,target))return false;
 unit.turret.targetId=target.id;unit.turret.targetPoint={x:target.x,y:target.y};return true;
}
export function startTurretAttack(game,unit,air){if(!unit.turret)return false;const head=headOf(unit),started=startAnimationAttack(game,head,air);unit.turret.animation=head.animation;return started;}
export function stopTurretAttack(game,unit,reason="order-exit"){
 if(!unit.turret)return false;const head=headOf(unit),stopped=stopAnimationAttack(game,head,reason);unit.turret.animation=head.animation;unit.turret.targetId=0;unit.turret.targetPoint=null;return stopped;
}
export function finishTurretFrame(game,unit){
 if(!data.turrets[unit.kind])return;initializeTurret(game,unit);const state=unit.turret,spec=data.turrets[unit.kind],head=headOf(unit);
 if(unit.hp<=0){unit.tankTransform=null;state.targetId=0;state.targetPoint=null;finishAnimationFrame(game,head);state.animation=head.animation;return;}
 if(!unit.tankTransform&&!disabled(unit)&&!isHidden(unit)&&unit.actor>=0){
  const target=state.targetId?game.get(state.targetId):null;if(target&&unitVisible(game,unit.actor,target))state.targetPoint={x:target.x,y:target.y};
  const movement=animationMoving(unit),point=state.targetPoint,desired=point?(Math.round(Math.atan2(point.x-unit.x,unit.y-point.y)*128/Math.PI)+256)%256:(unit.heading??0)*8;
  if(movement)state.direction=(state.direction+directionDelta(state.lastBodyHeading*8,(unit.heading??0)*8)+256)%256;
  if(!animationNobrk(head)){state.direction=turnTurretDirection(state.direction,desired,spec.turn,(unit.heading??0)*8,spec.arc);head.heading=headingOf(state.direction);setAnimationHeading(head,head.heading);}
  if(data.scripts[data.images[spec.imageId][0]][11])animationMovement(game,head,movement?"moving":"arrived");
 }
 state.lastBodyHeading=unit.heading??0;if(unit.kind!=="siege-tank-deployed"){state.mountFrame=animationFrame(unit)??state.mountFrame;state.mountFlipped=animationFlipped(unit);}
 finishAnimationFrame(game,head);state.animation=head.animation;
}
export function beginTankTransform(game,unit){
 if(!["siege-tank","siege-tank-deployed"].includes(unit.kind)||unit.tankTransform)throw Error("无效坦克模式切换");initializeTurret(game,unit);stopTurretAttack(game,unit);animationMovement(game,unit,"arrived");const head=headOf(unit);if(data.scripts[data.images[unit.turret.imageId][0]][12])animationMovement(game,head,"arrived");unit.turret.animation=head.animation;
 unit.tankTransform={phase:"wait",from:unit.kind,to:unit.kind==="siege-tank"?"siege-tank-deployed":"siege-tank",start:game.frame,bodyDirection:(unit.heading??0)*8};
}
function morphTank(game,unit,kind){const previousKind=unit.kind,previousGeneration=game.generation;unit.kind=kind;game.generation++;retainTankGeometry(game,unit,previousKind,previousGeneration);initializeAnimation(game,unit);initializeTurret(game,unit);}
export function advanceTankTransform(game,unit){
 const mode=unit.tankTransform;if(!mode)return false;if(disabled(unit))return true;
 const spec=data.turrets[mode.from];let head=headOf(unit);
 if(mode.phase==="wait"){
  if(animationNobrk(head)||animationMoving(unit)||animationMoving(head))return true;
  enterAnimation(game,head,13,"tank-align");unit.turret.animation=head.animation;mode.phase="align";
 }
 if(mode.phase==="align"){
  if(mode.to==="siege-tank-deployed"){mode.bodyDirection=turnTurretDirection(mode.bodyDirection,spec.bodyDirection*8,spec.bodyTurn,0,128);unit.heading=headingOf(mode.bodyDirection);setAnimationHeading(unit,unit.heading);}
  unit.turret.direction=turnTurretDirection(unit.turret.direction,spec.direction*8,spec.turn,0,128);head.heading=headingOf(unit.turret.direction);setAnimationHeading(head,head.heading);
  if(unit.turret.direction!==spec.direction*8||mode.to==="siege-tank-deployed"&&mode.bodyDirection!==spec.bodyDirection*8)return true;
  if(mode.to==="siege-tank-deployed"){
   unit.turret.mountFrame=animationFrame(unit);unit.turret.mountFlipped=animationFlipped(unit);morphTank(game,unit,mode.to);
  }else{consumeAnimationSignal(unit,1);enterAnimation(game,unit,14,"tank-undeploy");enterAnimation(game,head,14,"tank-undeploy");unit.turret.animation=head.animation;}
  mode.phase="animate";
 }
 if(mode.phase==="animate"&&animationSignals(unit)&1){
  consumeAnimationSignal(unit,1);if(mode.to==="siege-tank")morphTank(game,unit,mode.to);unit.tankTransform=null;appendEvent(game,{type:"transformed",frame:game.frame,id:unit.id,actor:unit.actor,kind:unit.kind});
 }
 return true;
}
export function turretPresentation(unit){
 if(!unit.turret||unit.hp<=0||isHidden(unit))return null;const head=headOf(unit),frame=animationFrame(head);if(frame===null)return null;const state=unit.turret,base=state.mountFrame%17,mount=unit.kind==="goliath"?[0,0]:tankMounts[base],bodyX=animationOffsetX(unit),bodyY=animationOffsetY(unit);
 return {imageId:state.imageId,frame,heading:animationHeading(head),flipped:animationFlipped(head),offsetX:bodyX+mount[0]*(state.mountFlipped?-1:1)+animationOffsetX(head),offsetY:bodyY+mount[1]+animationOffsetY(head),geometryStatus:unit.kind==="goliath"||state.mountFrame>=14?"inferred":"observed"};
}
export function turretSnapshot(unit){
 if(!unit.turret)return null;const state=unit.turret;return {...state,targetPoint:state.targetPoint?{...state.targetPoint}:null,heading:animationHeading(headOf(unit)),frameCount:data.frameCounts[state.imageId],animation:animationSnapshot(headOf(unit)),presentation:turretPresentation(unit)};
}
export function validateTurretCheckpoint(checkpoint,map){
 for(const unit of checkpoint.objects){
  const spec=data.turrets[unit.kind],state=unit.turret,mode=unit.tankTransform;if(!spec){if(state!==undefined||mode)throw Error("非炮塔对象包含额外私有状态");continue;}
  if(!state||Object.keys(state).sort().join(",")!=="animation,direction,imageId,lastBodyHeading,mountFlipped,mountFrame,mountKind,targetId,targetPoint"||state.imageId!==spec.imageId||!Number.isSafeInteger(state.direction)||state.direction<0||state.direction>255||!Number.isSafeInteger(state.lastBodyHeading)||state.lastBodyHeading<0||state.lastBodyHeading>31||!Number.isSafeInteger(state.mountFrame)||state.mountFrame<0||state.mountFrame>=(unit.kind==="goliath"?170:51)||state.mountKind!==(unit.kind==="goliath"?"goliath":"siege-tank")||typeof state.mountFlipped!=="boolean"||!Number.isSafeInteger(state.targetId)||state.targetId<0)throw Error("无效炮塔身份、朝向或挂接");
  if(state.targetPoint!==null&&(!state.targetPoint||Object.keys(state.targetPoint).sort().join(",")!=="x,y"||[state.targetPoint.x,state.targetPoint.y].some(value=>!Number.isSafeInteger(value)||value<0)||state.targetPoint.x>=map.width*tileSize||state.targetPoint.y>=map.height*tileSize))throw Error("无效炮塔目标点");
  if(mode!==undefined&&mode!==null&&(typeof mode!=="object"||Array.isArray(mode)))throw Error("无效坦克切换状态");
  validateAnimationCheckpoint({objects:[{...unit,animation:state.animation}],frame:checkpoint.frame},spec.imageId);
  if(mode){if(Object.keys(mode).sort().join(",")!=="bodyDirection,from,phase,start,to"||!["wait","align","animate"].includes(mode.phase)||!["siege-tank","siege-tank-deployed"].includes(mode.from)||mode.to!==(mode.from==="siege-tank"?"siege-tank-deployed":"siege-tank")||unit.kind!==(mode.phase==="animate"&&mode.to==="siege-tank-deployed"?mode.to:mode.from)||!Number.isSafeInteger(mode.start)||mode.start<0||mode.start>checkpoint.frame||!Number.isSafeInteger(mode.bodyDirection)||mode.bodyDirection<0||mode.bodyDirection>255)throw Error("无效坦克切换阶段");}
  if(unit.transformUntil||unit.transformKind)throw Error("不接受旧坦克切换计时器");
 }
}
