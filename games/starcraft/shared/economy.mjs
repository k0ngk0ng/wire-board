import {appendEvent} from "./history.mjs";
import {catalog,isWorker,isHidden,isFlying,fixedScale,tileSize,squareDistance,clampInteger} from "./catalog.mjs";
import {footprint,tileIndex} from "./pathing.mjs";
import {disabled} from "./spells.mjs";
import {startAnimationWork,stopAnimationWork} from "./animation.mjs";

function distance(unit,target){const box=footprint(target),x=clampInteger(unit.x,box.left,box.right),y=clampInteger(unit.y,box.top,box.bottom);return (unit.x-x)**2+(unit.y-y)**2;}
function valid(game,worker,target){return Boolean(worker&&worker.hp>0&&isWorker(worker.kind)&&!worker.cargo&&!worker.transporter&&!worker.docked&&!worker.infesterHost&&!disabled(worker)&&worker.order?.type==="gather"&&worker.order.target===target.id&&worker.gatherActor===worker.actor&&distance(worker,target)<=4096**2&&(!catalog[target.kind].gasBuilding||target.actor===worker.actor&&!target.remaining));}
export function releaseGathering(game,worker){
 if(worker.gatherTarget)stopAnimationWork(game,worker,"gather-exit");
 const target=game.get(worker.gatherTarget);
 if(target){if(target.gatherer===worker.id)target.gatherer=null;target.gatherQueue=(target.gatherQueue??[]).filter(id=>id!==worker.id);}
 worker.gatherTarget=null;worker.gatherUntil=0;worker.gasHidden=false;
}
export function maintainGathering(game){
 for(const target of game.objects)if(target.gatherer||target.gatherQueue?.length){
  const active=game.get(target.gatherer);
  if(active&&!valid(game,active,target)||target.hp<=0||target.kind==="mineral"&&!target.amount){if(active)releaseGathering(game,active);target.gatherer=null;}
  if(!active)target.gatherer=null;
  target.gatherQueue=(target.gatherQueue??[]).filter(id=>{const worker=game.get(id);if(valid(game,worker,target)&&target.hp>0&&(target.kind!=="mineral"||target.amount))return true;if(worker)releaseGathering(game,worker);return false;});
 }
}
function nearbyMineral(game,unit,range,freeOnly){
 return game.visible(unit.actor).filter(target=>target.kind==="mineral"&&target.amount>0&&(!freeOnly||!target.gatherer)&&squareDistance(unit,target)<=(range*tileSize)**2).sort((a,b)=>squareDistance(a,unit)-squareDistance(b,unit)||a.id-b.id)[0];
}
function gasExit(game,unit,target){
 const box=footprint(target),points=[],blocked=game.blockedTiles();
 for(let row=Math.max(0,box.top/tileSize-1);row<=Math.min(game.map.height-1,box.bottom/tileSize);row++)for(let col=Math.max(0,box.left/tileSize-1);col<=Math.min(game.map.width-1,box.right/tileSize);col++){
  const at=row*game.map.width+col,point={x:col*tileSize+tileSize/2,y:row*tileSize+tileSize/2};if(!game.map.walk[at]||blocked[at]||distance(point,target)>4096**2)continue;
  if(game.objects.some(other=>other.id!==unit.id&&other.hp>0&&!isHidden(other)&&!isFlying(other)&&!other.burrowed&&catalog[other.kind].solid&&squareDistance(other,point)<(catalog[unit.kind].radius+catalog[other.kind].radius)**2))continue;points.push(point);
 }
 return points.sort((a,b)=>squareDistance(a,unit)-squareDistance(b,unit)||a.y-b.y||a.x-b.x)[0];
}
export function advanceHarvest(game,unit){
 let target=game.get(unit.order.target);
 if(unit.cargo){
  const base=game.owned(unit.actor).filter(other=>catalog[other.kind].depot&&!isFlying(other)&&(!other.remaining||other.morphFrom)).sort((a,b)=>squareDistance(unit,a)-squareDistance(unit,b)||a.id-b.id)[0];if(!base)return;
  if(distance(unit,base)<=4096**2){const amount=unit.cargo,resource=unit.cargoKind;game.players[unit.actor][resource]+=amount;unit.cargo=0;unit.path=[];appendEvent(game,{type:"harvest",frame:game.frame,actor:unit.actor,id:unit.id,amount,resource});}else game.move(unit,base);return;
 }
 if(unit.order.target===0){game.setOrder(unit,{type:"stop"});return;}
 if(!target||target.kind==="mineral"&&!target.amount){releaseGathering(game,unit);target=nearbyMineral(game,unit,12,false);if(!target){game.setOrder(unit,{type:"stop"});return;}unit.order.target=target.id;unit.path=[];}
 if(catalog[target.kind].gasBuilding&&(target.actor!==unit.actor||target.remaining||!game.get(target.gasNode))){releaseGathering(game,unit);game.setOrder(unit,{type:"stop"});return;}
 if(distance(unit,target)>4096**2){game.move(unit,target);return;}
 target.gatherQueue??=[];target.gatherer??=null;
 if(!unit.gatherTarget&&target.gatherer&&target.kind==="mineral"){
  const other=nearbyMineral(game,unit,8,true);if(other&&other.id!==target.id){unit.order.target=other.id;unit.path=[];game.move(unit,other);return;}
 }
 if(unit.gatherTarget!==target.id){releaseGathering(game,unit);unit.gatherTarget=target.id;unit.gatherActor=unit.actor;target.gatherQueue.push(unit.id);}
 if(!target.gatherer&&target.gatherQueue[0]===unit.id){target.gatherQueue.shift();target.gatherer=unit.id;unit.gatherUntil=game.frame+(catalog[target.kind].gasBuilding?37:75);unit.gasHidden=Boolean(catalog[target.kind].gasBuilding);unit.path=[];appendEvent(game,{type:"gather-start",frame:game.frame,actor:unit.actor,id:unit.id,target:target.id,resource:unit.gasHidden?"gas":"minerals"});}
 if(target.gatherer===unit.id)startAnimationWork(game,unit,target,unit.gasHidden?"gas":"gather");
 if(target.gatherer!==unit.id||game.frame<unit.gatherUntil)return;
 const gas=Boolean(catalog[target.kind].gasBuilding),node=gas?game.get(target.gasNode):target;if(!node){releaseGathering(game,unit);return;}
 if(gas){const exit=gasExit(game,unit,target);if(!exit){unit.gatherUntil=game.frame+18;return;}unit.x=exit.x;unit.y=exit.y;}
 const amount=gas&&node.amount<8?2:Math.min(8,node.amount);node.amount=Math.max(0,node.amount-(gas&&node.amount<8?node.amount:amount));unit.cargo=amount;unit.cargoKind=gas?"gas":"minerals";unit.cargoRace=gas?catalog[target.kind].race:null;unit.path=[];
 releaseGathering(game,unit);appendEvent(game,{type:"gathered",frame:game.frame,actor:unit.actor,id:unit.id,target:target.id,amount,resource:unit.cargoKind});if(!node.amount)game.generation++;
}
