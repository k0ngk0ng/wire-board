import {appendEvent} from "./history.mjs";
import {catalog,fixedScale,tileSize,isBuilding,isFlying,isHidden,canMove,attackWeapon,clampInteger} from "./catalog.mjs";
import {footprint} from "./pathing.mjs";
import {unitVisible,rectangleDistance} from "./abilities.mjs";
import {formationDestinations} from "./formation.mjs";
import {abandonAddon} from "./operations.mjs";
import data from "./spell-data.json" with {type:"json"};

function validPoint(game,point){return Number.isSafeInteger(point.x)&&Number.isSafeInteger(point.y)&&point.x>=0&&point.y>=0&&point.x<game.map.width*tileSize&&point.y<game.map.height*tileSize;}
function finish(unit){unit.order=unit.orders.shift()??{type:"stop"};unit.path=[];unit.pathAt=-100;}
function overlap(a,b){return a.left<b.right&&a.right>b.left&&a.top<b.bottom&&a.bottom>b.top;}
function bounds(unit){if(catalog[unit.kind].w)return footprint(unit);const box=catalog[unit.kind].bounds;return {left:unit.x-box.left,right:unit.x+box.right,top:unit.y-box.top,bottom:unit.y+box.bottom};}
export function canRally(unit){return Boolean(unit&&catalog[unit.kind].rallyBuilding&&!isFlying(unit)&&!unit.hallucination);}
export function canLift(game,unit){return Boolean(unit&&unit.hp>0&&catalog[unit.kind].liftable&&!unit.lifted&&!unit.remaining&&!unit.queue.length&&!unit.research&&!unit.hallucination&&!unit.stasisTicks&&!unit.lockdownTicks&&!unit.maelstromTicks&&!game.get(unit.addon)?.remaining);}
export function airPoint(game,unit,point){const box=catalog[unit.kind].bounds;return {...point,x:clampInteger(point.x,box.left,game.map.width*tileSize-box.right-1),y:clampInteger(point.y,box.top,game.map.height*tileSize-box.bottom-1)};}
export function prepareLanding(game,unit,knownOnly=false){
 let explored;return point=>{
 if(!unit?.lifted||!catalog[unit.kind].liftable||unit.hallucination||!validPoint(game,point))return false;
 const box=footprint({kind:unit.kind,...point});explored??=new Set(game.explored[unit.actor]);if(box.left<0||box.top<0||box.right>game.map.width*tileSize||box.bottom>game.map.height*tileSize||box.left%tileSize||box.top%tileSize)return false;
 for(let y=box.top/tileSize;y<box.bottom/tileSize;y++)for(let x=box.left/tileSize;x<box.right/tileSize;x++){const at=y*game.map.width+x;if(!explored.has(at)||!game.map.build[at])return false;if(catalog[unit.kind].race!=="zerg"&&(knownOnly?game.knownCreep[unit.actor][at]:game.ecology.creep[at]))return false;}
 if(catalog[unit.kind].depot){const expanded={left:box.left-3*tileSize,right:box.right+3*tileSize,top:box.top-3*tileSize,bottom:box.bottom+3*tileSize};if(game.objects.some(other=>other.hp>0&&["mineral","geyser"].includes(other.kind)&&overlap(expanded,footprint(other))))return false;}
 for(const other of game.objects){
  if(other.id===unit.id||other.hp<=0||isHidden(other)||other.kind==="mineral"&&!other.amount)continue;
  if(knownOnly&&other.actor!==unit.actor&&!unitVisible(game,unit.actor,other))continue;
  if(other.landingSite&&overlap(box,footprint({kind:other.kind,...other.landingSite})))return false;
  if(isFlying(other))continue;
  if(overlap(box,bounds(other)))return false;
 }
 return true;
 };
}
export function canLand(game,unit,point,knownOnly=false){return prepareLanding(game,unit,knownOnly)(point);}
function startLift(game,unit){
 abandonAddon(game,unit);game.setOrder(unit,{type:"lift"});if(catalog[unit.kind].rallyBuilding)unit.rally={x:unit.x,y:unit.y,target:unit.id};const target=airPoint(game,unit,{x:unit.x,y:unit.y-42*fixedScale}),trace=data.flight[unit.kind].lift;
 unit.lifted=true;unit.landingSite=null;unit.flight={phase:"lift",start:game.frame,fromY:unit.y,targetY:target.y,height:0,signalAt:game.frame+trace.signals.find(signal=>signal.value&16).at};game.generation++;appendEvent(game,{type:"lift-start",frame:game.frame,actor:unit.actor,id:unit.id});
}
function connectAddon(game,unit){
 const child=game.objects.filter(other=>other.hp>0&&other.actor===-1&&other.neutralStructure&&!other.remaining&&!other.parent&&catalog[other.kind].addonFor===unit.kind).find(other=>other.x===unit.x+(catalog[unit.kind].w+catalog[other.kind].w)*tileSize/2&&other.y===unit.y+(catalog[unit.kind].h-catalog[other.kind].h)*tileSize/2);if(!child)return;
 child.actor=unit.actor;child.parent=unit.id;child.neutralStructure=false;unit.addon=child.id;const missile=game.get(child.nuke);if(missile)missile.actor=unit.actor;game.generation++;appendEvent(game,{type:"addon-connected",frame:game.frame,actor:unit.actor,id:child.id,parent:unit.id});
}
export function issueNavigation(game,units,input){
 if(input.type==="lift"){if(units.some(unit=>!canLift(game,unit)))return false;for(const unit of units)startLift(game,unit);return true;}
 if(input.type==="land"){
  if(units.length!==1||!canLand(game,units[0],input,true))return false;game.setOrder(units[0],{type:"land",x:input.x,y:input.y},Boolean(input.queue));return true;
 }
 if(input.type==="rally"){
  if(units.some(unit=>!canRally(unit)))return false;const target=input.target===undefined?null:game.get(input.target),point=target??input;if(input.target!==undefined&&(!target||!unitVisible(game,units[0].actor,target))||!validPoint(game,point))return false;
  for(const unit of units){unit.rally={x:point.x,y:point.y,target:target?.id??null};appendEvent(game,{type:"rally-set",frame:game.frame,actor:unit.actor,id:unit.id,...unit.rally});}return true;
 }
 if(input.type==="follow"){
  const target=game.get(input.target);if(!target||isHidden(target)||units.some(unit=>!canMove(unit)||unit.id===target.id||!unitVisible(game,unit.actor,target)))return false;for(const unit of units)game.setOrder(unit,{type:"follow",target:target.id},Boolean(input.queue));return true;
 }
 if(input.type==="patrol"){
  if(!validPoint(game,input)||units.some(unit=>!canMove(unit)||unit.burrowed))return false;const destinations=formationDestinations(game,units,{x:input.x,y:input.y});for(const unit of units)game.setOrder(unit,{type:"patrol",...destinations.get(unit.id),precise:true,patrolReady:false},Boolean(input.queue));return true;
 }
 return false;
}
export function advanceFlight(game,unit){
 if(!unit.lifted)return false;
 const flight=unit.flight;
 if(flight.phase==="lift"||flight.phase==="land"){
  const delta=flight.targetY-unit.y;unit.y+=Math.sign(delta)*Math.min(fixedScale,Math.abs(delta));flight.height=flight.phase==="lift"?flight.fromY-unit.y:flight.targetY-unit.y;
  if(game.frame<flight.signalAt||unit.y!==flight.targetY)return true;
  if(flight.phase==="lift"){unit.flight={phase:"air",height:42*fixedScale};if(unit.order?.type==="lift")finish(unit);appendEvent(game,{type:"lifted",frame:game.frame,actor:unit.actor,id:unit.id});game.updateVisibility();return true;}
  const box=footprint({kind:unit.kind,...unit.landingSite});for(const other of game.objects)if(other.hp>0&&other.id!==unit.id&&!isHidden(other)&&!isFlying(other)&&other.actor===unit.actor&&(other.burrowed||!canMove(other)&&catalog[other.kind].damage)&&overlap(box,bounds(other)))game.destroy(other);
  unit.x=unit.landingSite.x;unit.y=unit.landingSite.y;unit.lifted=false;unit.flight=null;unit.landingSite=null;unit.path=[];unit.order={type:"stop"};game.generation++;connectAddon(game,unit);appendEvent(game,{type:"landed",frame:game.frame,actor:unit.actor,id:unit.id});
  const pending=unit.orders.slice();unit.orders=[];if(pending.length&&["move","follow"].includes(pending[0].type)){startLift(game,unit);unit.orders=pending;}game.updateVisibility();return true;
 }
 if(unit.order?.type!=="land"){if(flight.phase==="approach")unit.flight={phase:"air",height:42*fixedScale};return false;}
 flight.phase="approach";const point={x:unit.order.x,y:unit.order.y},goal=airPoint(game,unit,{x:point.x,y:point.y-42*fixedScale,precise:true});if(!game.move(unit,goal))return true;
 if(!canLand(game,unit,point)){unit.flight={phase:"air",height:42*fixedScale};finish(unit);appendEvent(game,{type:"land-blocked",frame:game.frame,actor:unit.actor,id:unit.id});return true;}
 unit.landingSite=point;unit.flight={phase:"land",start:game.frame,fromY:unit.y,targetY:point.y,height:point.y-unit.y,signalAt:game.frame+data.flight[unit.kind].land.signals.find(signal=>signal.value&16).at};unit.path=[];game.generation++;return true;
}
export function applyRally(game,unit,source){
 const rally=source?.rally;if(!rally||rally.target===source.id||!rally.x||catalog[unit.kind].special||catalog[unit.kind].fighter)return;const target=game.get(rally.target);
 if(target&&target.actor===unit.actor&&!isHidden(target))game.setOrder(unit,{type:"follow",target:target.id});else game.setOrder(unit,{type:"move",x:rally.x,y:rally.y,precise:true});
}
export function advanceFollow(game,unit){
 if(unit.order?.type!=="follow")return false;const target=game.get(unit.order.target);if(!target||isHidden(target)||!unitVisible(game,unit.actor,target)||target.actor!==unit.actor&&target.actor>=0&&attackWeapon(unit,target)){finish(unit);return true;}
 if(rectangleDistance(unit,target)<=(3*tileSize)**2){unit.path=[];if(isBuilding(target.kind)&&!isFlying(target)||unit.orders.length)finish(unit);return true;}game.move(unit,target);return true;
}
export function preparePatrol(unit){const order=unit.order;if(order?.type==="patrol"&&!order.patrolReady){if(unit.orders[0]?.type!=="patrol")unit.orders=[{type:"patrol",x:unit.x,y:unit.y,precise:true,patrolReady:true}];order.patrolReady=true;}}
export function advancePatrol(game,unit){
 const order=unit.order;if(order?.type!=="patrol")return false;
 preparePatrol(unit);
 if(!game.move(unit,order))return true;
 unit.orders.push({type:"patrol",x:unit.x,y:unit.y,precise:true,patrolReady:true});appendEvent(game,{type:"patrol-turn",frame:game.frame,actor:unit.actor,id:unit.id,x:unit.x,y:unit.y});finish(unit);return true;
}
export function forgetNavigationTarget(game,target){
 for(const unit of game.objects)if(unit.hp>0&&unit.rally?.target===target.id)unit.rally={x:target.x,y:target.y,target:null};target.landingSite=null;
}
