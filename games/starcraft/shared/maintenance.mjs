import {appendEvent} from "./history.mjs";
import {catalog,fixedScale,isBuilding,isHidden,isFlying,clampInteger,tileSize,squareDistance} from "./catalog.mjs";
import {footprint,pathTo,terrainFree,tileIndex} from "./pathing.mjs";
import {unitVisible} from "./abilities.mjs";
import {allied} from "./diplomacy.mjs";
import {disabled} from "./spells.mjs";
import {startAnimationWork,stopAnimationWork} from "./animation.mjs";

export function repairProfile(kind){
 const spec=catalog[kind],maximum=spec.hp*fixedScale,computed=spec.time?Math.floor((maximum-Math.floor(maximum/10)+spec.time-fixedScale)/spec.time):fixedScale,hp=computed>0?computed:fixedScale,lowest=spec.gas?Math.min(spec.minerals,spec.gas):spec.minerals;
 if(!lowest)return {hp,minerals:0,gas:0,frames:65535};
 const frames=Math.floor(maximum*3/(lowest*hp));
 if(frames)return {hp,minerals:lowest===spec.minerals?1:Math.floor(spec.minerals/spec.gas),gas:lowest===spec.minerals?Math.floor(spec.gas/spec.minerals):1,frames};
 return {hp,minerals:spec.minerals?Math.max(1,Math.floor(spec.minerals*hp/(maximum*3))):0,gas:spec.gas?Math.max(1,Math.floor(spec.gas*hp/(maximum*3))):0,frames:1};
}
export function canRepair(game,worker,target){return Boolean(worker?.kind==="scv"&&!worker.hallucination&&target&&target.hp>0&&target.id!==worker.id&&allied(game,worker.actor,target.actor)&&catalog[target.kind].race==="terran"&&catalog[target.kind].mechanical&&!target.remaining&&!target.stasisTicks&&!isHidden(target)&&unitVisible(game,worker.actor,target));}
export function builderAvailable(game,target){const worker=game.get(target?.worker);return !worker||worker.order?.type!=="construct"||worker.order.target!==target.id||worker.actor!==target.actor;}
export function canResumeConstruction(game,worker,target){return Boolean(worker?.kind==="scv"&&!worker.hallucination&&target&&target.hp>0&&target.actor===worker.actor&&isBuilding(target.kind)&&catalog[target.kind].race==="terran"&&target.remaining>0&&!target.morphFrom&&!catalog[target.kind].addonFor&&!isHidden(target)&&!target.stasisTicks&&unitVisible(game,worker.actor,target)&&(target.worker===worker.id||builderAvailable(game,target)));}
export function releaseConstruction(game,worker){const target=game.get(worker.order?.type==="construct"?worker.order.target:null);if(target?.worker===worker.id)target.worker=null;}
export function finishWorkerOrder(game,worker){stopAnimationWork(game,worker,worker.order?.type==="repair"?"repair-finished":"construction-finished");const pending=worker.orders.slice(),next=pending.shift()??{type:"stop"};game.setOrder(worker,next);worker.orders=pending;}
export function issueMaintenance(game,units,input){
 const target=game.get(input.target);
 if(input.type==="repair"){
  const eligible=units.filter(worker=>canRepair(game,worker,target));if(!eligible.length||units.some(worker=>worker.id!==target?.id&&!canRepair(game,worker,target)))return false;
  for(const worker of eligible)game.setOrder(worker,{type:"repair",target:target.id,timer:0},Boolean(input.queue));return true;
 }
 if(units.some(worker=>worker.kind!=="scv"||worker.hallucination))return false;
 const worker=units.find(unit=>canResumeConstruction(game,unit,target));if(!worker)return false;
 game.setOrder(worker,{type:"construct",target:target.id},Boolean(input.queue));if(worker.order?.type==="construct"&&worker.order.target===target.id)target.worker=worker.id;return true;
}
function repairDistance(worker,target){const a=catalog.scv.bounds,b=catalog[target.kind].bounds,ax=Math.floor(worker.x/fixedScale),ay=Math.floor(worker.y/fixedScale),bx=Math.floor(target.x/fixedScale),by=Math.floor(target.y/fixedScale),dx=Math.max(0,ax-a.left/fixedScale-bx-b.right/fixedScale,bx-b.left/fixedScale-ax-a.right/fixedScale),dy=Math.max(0,ay-a.top/fixedScale-by-b.bottom/fixedScale,by-b.top/fixedScale-ay-a.bottom/fixedScale);return Math.floor(Math.sqrt(dx*dx+dy*dy));}
export function repairApproach(game,worker,target){
 const a=catalog.scv.bounds,b=catalog[target.kind].bounds,left=target.x-b.left-a.right,right=target.x+b.right+a.left,top=target.y-b.top-a.bottom,bottom=target.y+b.bottom+a.top,point={x:clampInteger(worker.x,left,right),y:clampInteger(worker.y,top,bottom)},dx=Math.sign(worker.x-point.x),dy=Math.sign(worker.y-point.y),margin=(dx&&dy?3:5)*fixedScale;
 const choices=[{x:point.x+dx*margin,y:point.y+dy*margin},{x:left-5*fixedScale,y:point.y},{x:right+5*fixedScale,y:point.y},{x:point.x,y:top-5*fixedScale},{x:point.x,y:bottom+5*fixedScale}];
 for(let y=top;y<=bottom;y+=tileSize/2)choices.push({x:left-5*fixedScale,y},{x:right+5*fixedScale,y});
 for(let x=left;x<=right;x+=tileSize/2)choices.push({x,y:top-5*fixedScale},{x,y:bottom+5*fixedScale});
 const candidates=choices.filter(choice=>repairPositionClear(game,worker,target,choice,true)).sort((a,b)=>squareDistance(a,worker)-squareDistance(b,worker)||a.y-b.y||a.x-b.x);
 for(const choice of candidates){const goal={...choice,precise:true,repairTarget:target.id,id:target.id},route=pathTo(game,worker,goal),end=route.at(-1);if(end&&end.x===choice.x&&end.y===choice.y&&!end.partial)return goal;}
 return {...(candidates[0]??choices[0]),precise:true,repairTarget:target.id,id:target.id};
}
export function repairPointClear(worker,target,point){const a=catalog.scv.bounds,b=catalog[target.kind].bounds;return point.x+a.right<=target.x-b.left||point.x-a.left>=target.x+b.right||point.y+a.bottom<=target.y-b.top||point.y-a.top>=target.y+b.bottom;}
export function repairPositionClear(game,worker,target,point,endpoint=false){
 if(!terrainFree(game.map,point.x,point.y)||!repairPointClear(worker,target,point))return false;
 if(game.objects.some(other=>other.id!==target.id&&other.hp>0&&!isHidden(other)&&!isFlying(other)&&catalog[other.kind].w&&!(other.kind==="geyser"&&other.id===target.gasNode)&&!repairPointClear(worker,other,point)))return false;
 if(game.blockedTiles()[tileIndex(game.map,point.x,point.y)]){
  if(!isBuilding(target.kind)||isFlying(target))return false;
  const box=footprint(target);if(point.x<box.left||point.x>=box.right||point.y<box.top||point.y>=box.bottom)return false;
  if(game.objects.some(other=>other.id!==target.id&&other.hp>0&&!isHidden(other)&&!isFlying(other)&&catalog[other.kind].w&&!(other.kind==="geyser"&&other.id===target.gasNode)&&((bounds)=>point.x>=bounds.left&&point.x<bounds.right&&point.y>=bounds.top&&point.y<bounds.bottom)(footprint(other))))return false;
 }
 return !game.objects.some(other=>other.id!==worker.id&&other.id!==target.id&&other.hp>0&&!isHidden(other)&&!other.burrowed&&catalog[other.kind].solid&&!isFlying(other)&&!(catalog[other.kind].worker&&other.order?.type==="gather")&&squareDistance(point,other)<(catalog.scv.radius+catalog[other.kind].radius)**2&&(endpoint||squareDistance(point,other)<squareDistance(worker,other)));
}
export function working(game,worker,target,kind){startAnimationWork(game,worker,target,kind);if(worker.workingAt!==game.frame-1){worker.workStart=game.frame;appendEvent(game,{type:"work-start",frame:game.frame,actor:worker.actor,id:worker.id,target:target.id,kind});}else if((game.frame-worker.workStart)%24===0)appendEvent(game,{type:"work-start",frame:game.frame,actor:worker.actor,id:worker.id,target:target.id,kind});worker.workingAt=game.frame;}
export function activeBuilder(game,target){const worker=game.get(target.worker);return worker&&worker.kind==="scv"&&!worker.hallucination&&worker.actor===target.actor&&!isHidden(worker)&&!disabled(worker)&&worker.order?.type==="construct"&&worker.order.target===target.id?worker:null;}
export function advanceMaintenance(game,worker){
 const order=worker.order;if(order?.type!=="repair")return false;
 const target=game.get(order.target);if(!canRepair(game,worker,target)||target.hp>=catalog[target.kind].hp*fixedScale){finishWorkerOrder(game,worker);return true;}
 if(repairDistance(worker,target)>5){
  const current=order.approach;
  if(!current||current.targetX!==target.x||current.targetY!==target.y||current.generation!==game.generation||game.frame>=current.recheck||!repairPositionClear(game,worker,target,current,true)){
   const point=repairApproach(game,worker,target);order.approach={...point,targetX:target.x,targetY:target.y,generation:game.generation,recheck:game.frame+48};if(!current||current.x!==point.x||current.y!==point.y){worker.path=[];worker.pathAt=-100;}
  }
  game.move(worker,order.approach);return true;
 }
 const profile=repairProfile(target.kind);let minerals=0,gas=0;
 if(!order.timer){
  const wallet=game.players[worker.actor];if(wallet.minerals<profile.minerals||wallet.gas<profile.gas){appendEvent(game,{type:"repair-failed",frame:game.frame,actor:worker.actor,id:worker.id,target:target.id,reason:wallet.minerals<profile.minerals?"minerals":"gas"});finishWorkerOrder(game,worker);return true;}
  wallet.minerals-=profile.minerals;wallet.gas-=profile.gas;order.timer=profile.frames;minerals=profile.minerals;gas=profile.gas;
 }else order.timer--;
 const amount=Math.min(profile.hp,catalog[target.kind].hp*fixedScale-target.hp);target.hp+=amount;working(game,worker,target,"repair");appendEvent(game,{type:"repaired",frame:game.frame,actor:worker.actor,id:worker.id,target:target.id,amount,minerals,gas});
 if(target.hp>=catalog[target.kind].hp*fixedScale)finishWorkerOrder(game,worker);return true;
}
export function advanceConstructionOrder(game,worker){
 const target=game.get(worker.order.target);if(!target||!target.remaining){finishWorkerOrder(game,worker);return;}
 if(worker.kind==="scv"&&target.worker!==worker.id){if(!canResumeConstruction(game,worker,target)){finishWorkerOrder(game,worker);return;}target.worker=worker.id;}
 const box=footprint(target),x=clampInteger(worker.x,box.left,box.right),y=clampInteger(worker.y,box.top,box.bottom);if((worker.x-x)**2+(worker.y-y)**2>4096**2)game.move(worker,target);else if(worker.kind==="scv"&&!disabled(target)&&activeBuilder(game,target)===worker)startAnimationWork(game,worker,target,"construct");
}
export function growConstruction(building){
 const spec=catalog[building.kind],elapsed=spec.time-building.remaining;
 for(const [field,maximum]of [["hp",spec.hp*fixedScale],["shields",(spec.shields??0)*fixedScale]])if(maximum){const total=maximum-Math.floor(maximum/10),gain=Math.floor(total*(elapsed+1)/spec.time)-Math.floor(total*elapsed/spec.time);building[field]=Math.min(maximum,building[field]+gain);}
}
