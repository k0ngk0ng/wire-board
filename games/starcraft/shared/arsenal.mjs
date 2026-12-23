import {appendEvent} from "./history.mjs";
import {catalog,fixedScale,tileSize,squareDistance,clampInteger,isHidden,attackWeapon,isFlying} from "./catalog.mjs";
import {upgradeLevel} from "./research.mjs";
import {rectangleDistance,unitVisible} from "./abilities.mjs";
import {hostile} from "./diplomacy.mjs";
import {randomInteger} from "./random.mjs";
import {launchAttack} from "./combat.mjs";
import {terrainFree,containsPoint} from "./pathing.mjs";
import data from "./spell-data.json" with {type:"json"};

export function fighters(game,parent){return game.objects.filter(unit=>unit.hp>0&&unit.fighterParent===parent.id);}
export function fighterCapacity(game,parent){return parent.kind==="carrier"?(upgradeLevel(game,parent.actor,"carrier-capacity")?8:4):parent.kind==="reaver"?(upgradeLevel(game,parent.actor,"reaver-capacity")?10:5):0;}
export function arsenalState(game,parent){const children=fighters(game,parent),inside=children.filter(unit=>unit.docked).length,outside=children.length-inside;return {count:children.length,inside,outside,capacity:fighterCapacity(game,parent),queued:parent.queue.filter(entry=>catalog[entry.kind].fighter).length};}
export function canManufacture(game,parent,kind){const spec=catalog[kind],state=arsenalState(game,parent);return Boolean(spec?.fighter&&catalog[parent.kind].fighterKind===kind&&!parent.hallucination&&(parent.kind==="carrier"?state.count:state.inside)+state.queued<state.capacity);}
export function stopFighters(game,parent){
 parent.fighterTarget=null;parent.fighterReleaseAt=game.frame+7;
 for(const child of fighters(game,parent))if(!child.docked){if(child.kind==="interceptor"){child.fighterPhase="return";child.path=[];}else child.expires=game.frame+1;}
}
export function destroyFighters(game,parent){
 for(const child of fighters(game,parent)){
  if(child.docked)game.destroy(child);
  else{child.fighterParent=null;if(child.kind==="interceptor")child.expires=Math.min(child.expires??Number.MAX_SAFE_INTEGER,game.frame+15+randomInteger(game,31));}
 }
}
export function maintainFighters(game,parent){
 if(parent.kind!=="carrier"||parent.queue.length)return;
 const child=fighters(game,parent).filter(unit=>unit.docked&&unit.hp<catalog.interceptor.hp*fixedScale).sort((a,b)=>b.id-a.id)[0];if(child)child.hp=Math.min(catalog.interceptor.hp*fixedScale,child.hp+128);
}
function finishOrder(unit){unit.order=unit.orders.shift()??{type:"stop"};unit.path=[];}
function candidate(game,parent,unit){return Boolean(unit&&unit.hp>0&&!isHidden(unit)&&!unit.stasisTicks&&!catalog[unit.kind].invincible&&unit.actor>=0&&attackWeapon(parent,unit)&&unitVisible(game,parent.actor,unit));}
function launchFighter(game,parent,target){
 if(game.frame<(parent.fighterReleaseAt??0)||parent.kind==="reaver"&&fighters(game,parent).some(unit=>!unit.docked))return;
 const child=fighters(game,parent).filter(unit=>unit.docked&&(unit.kind!=="interceptor"||unit.hp>=20*fixedScale)).sort((a,b)=>b.hp-a.hp||b.id-a.id)[0];if(!child)return;
 const dx=target.x-parent.x,dy=target.y-parent.y,length=Math.max(1,Math.floor(Math.sqrt(dx*dx+dy*dy)));parent.heading=(Math.round(Math.atan2(dx,-dy)*16/Math.PI)+32)%32;
 Object.assign(child,{docked:false,x:parent.x+(child.kind==="scarab"?Math.trunc(dx*25*fixedScale/length):0),y:parent.y+(child.kind==="scarab"?Math.trunc(dy*25*fixedScale/length):0),fighterTarget:target.id,fighterGoal:{x:target.x,y:target.y},fighterPhase:child.kind==="interceptor"?"depart":"chase",fighterUntil:game.frame+15,fighterLaunched:game.frame,fighterOrigin:parent.id,fighterWaypoint:null,path:[],heading:parent.heading});
 if(child.kind==="interceptor")child.shields=40*fixedScale;else child.expires=Math.min(child.expires??Number.MAX_SAFE_INTEGER,game.frame+90);
 parent.fighterReleaseAt=game.frame+(parent.kind==="carrier"?7:60);game.generation++;appendEvent(game,{type:"fighter-launched",frame:game.frame,actor:parent.actor,parent:parent.id,id:child.id,kind:child.kind,target:target.id});
}
export function advanceArsenal(game,parent){
 if(!catalog[parent.kind].fighterKind)return false;
 const order=parent.order;if(order&&!["stop","hold","attack","attack-move","patrol"].includes(order.type))return false;
 const children=fighters(game,parent);
 if(!children.length){
  if(order?.type==="patrol")return false;
  if(order?.type==="attack-move"){if(game.move(parent,order)){if(order.formation)parent.settledMove={formationKey:order.formationKey,anchorX:order.anchorX,anchorY:order.anchorY,x:parent.x,y:parent.y};finishOrder(parent);}}
  else if(order?.type==="attack")finishOrder(parent);return true;
 }
 let target=order?.type==="attack"?game.get(order.target):null;if(!candidate(game,parent,target))target=null;
 const range=catalog[parent.kind].seek*tileSize;
 if(!target)target=game.visible(parent.actor).filter(unit=>hostile(game,parent.actor,unit.actor)&&candidate(game,parent,unit)&&rectangleDistance(parent,unit)<=range*range).sort((a,b)=>Number(Boolean(catalog[b.kind].damage))-Number(Boolean(catalog[a.kind].damage))||squareDistance(parent,a)-squareDistance(parent,b)||a.id-b.id)[0];
 if(target){
  parent.fighterTarget=target.id;
  if(rectangleDistance(parent,target)<=range*range){parent.path=[];launchFighter(game,parent,target);}
  else if(order?.type!=="hold")game.move(parent,target);
  return true;
 }
 parent.fighterTarget=null;
 if(order?.type==="patrol")return false;
 if(order?.type==="attack-move"){if(game.move(parent,order))finishOrder(parent);}else if(order?.type==="attack")finishOrder(parent);
 return true;
}
function waypoint(game,unit,target,multiplier){
 const dx=(randomInteger(game,256)-127)*multiplier*fixedScale,dy=(randomInteger(game,256)-127)*multiplier*fixedScale,bounds=catalog[unit.kind].bounds,width=game.map.width*tileSize,height=game.map.height*tileSize;
 let x=target.x+dx,y=target.y+dy;if(x<bounds.left||x>=width-bounds.right)x=target.x-dx;if(y<bounds.top||y>=height-bounds.bottom)y=target.y-dy;
 unit.fighterWaypoint={x:clampInteger(x,bounds.left,width-bounds.right-1),y:clampInteger(y,bounds.top,height-bounds.bottom-1)};
}
function returnFighter(game,unit,parent){
 if(!parent){game.destroy(unit);return;}
 if(squareDistance(unit,parent)<=(10*fixedScale)**2){unit.docked=true;unit.x=parent.x;unit.y=parent.y;unit.fighterPhase="docked";unit.fighterWaypoint=null;unit.path=[];game.generation++;appendEvent(game,{type:"fighter-docked",frame:game.frame,actor:unit.actor,parent:parent.id,id:unit.id});}
 else game.move(unit,parent);
}
function scarabMove(game,unit,goal,target){
 const near=target?rectangleDistance(unit,target)<=(2*tileSize)**2:squareDistance(unit,goal)<=(2*tileSize)**2;if(!near){game.move(unit,{...goal,id:target?.id});return;}
 const dx=goal.x-unit.x,dy=goal.y-unit.y,length=Math.max(1,Math.floor(Math.sqrt(dx*dx+dy*dy))),speed=Math.min(length,catalog.scarab.speed),x=unit.x+Math.trunc(dx*speed/length),y=unit.y+Math.trunc(dy*speed/length),steps=Math.max(1,Math.ceil(speed/(4*fixedScale)));
 for(let step=1;step<=steps;step++){const px=unit.x+Math.trunc((x-unit.x)*step/steps),py=unit.y+Math.trunc((y-unit.y)*step/steps);if(!terrainFree(game.map,px,py))return;}
 const noCollide=game.frame-unit.fighterLaunched<7;
 for(const other of game.objects){
  if(other.hp<=0||other.id===unit.id||other.id===unit.fighterParent||other.id===target?.id||isHidden(other)||other.burrowed||isFlying(other))continue;
  if(other.kind==="geyser"&&game.get(other.occupiedBy))continue;
  if(noCollide&&!catalog[other.kind].w)continue;
  if(catalog[other.kind].w?containsPoint(other,x,y):catalog[other.kind].solid&&squareDistance({x,y},other)<(catalog.scarab.radius+catalog[other.kind].radius)**2)return;
 }
 unit.x=x;unit.y=y;unit.heading=(Math.round(Math.atan2(dx,-dy)*16/Math.PI)+32)%32;
}
export function advanceFighter(game,unit){
 if(!catalog[unit.kind].fighter)return false;
 const parent=game.get(unit.fighterParent);
 if(unit.docked){if(!parent){game.destroy(unit);return true;}unit.x=parent.x;unit.y=parent.y;return true;}
 let target=game.get(unit.fighterTarget);
 if(unit.kind==="scarab"){
  if(target&&!isHidden(target)&&!target.stasisTicks&&!isFlying(target))unit.fighterGoal={x:target.x,y:target.y};else target=null;
  const goal=unit.fighterGoal;if(!goal){game.destroy(unit);return true;}
  const reached=target?rectangleDistance(unit,target)<=(catalog.scarab.groundWeapon.innerSplash/2)**2:squareDistance(unit,goal)<=(4*fixedScale)**2;
  if(unit.fighterPhase!=="detonate"&&reached){unit.fighterPhase="detonate";unit.fighterUntil=game.frame+(data.arsenal.scarabDetonation.fireAt??0);unit.path=[];}
  if(unit.fighterPhase==="detonate"){
   if(game.frame>=unit.fighterUntil){launchAttack(game,unit,target??goal,catalog.scarab.groundWeapon,{source:parent?.id??unit.fighterOrigin});game.destroy(unit);}return true;
  }
  scarabMove(game,unit,goal,target);return true;
 }
 if(unit.fighterPhase==="return"){returnFighter(game,unit,parent);return true;}
 if(parent&&parent.fighterTarget&&parent.fighterTarget!==unit.fighterTarget){const next=game.get(parent.fighterTarget);if(candidate(game,unit,next)){target=next;unit.fighterTarget=next.id;unit.fighterPhase="approach";unit.path=[];}}
 if(!candidate(game,unit,target)){unit.fighterPhase="return";returnFighter(game,unit,parent);return true;}
 if(parent&&(unit.shields<10*fixedScale||rectangleDistance(parent,target)>((catalog.carrier.seek+2)*tileSize)**2)){unit.fighterPhase="return";unit.path=[];return true;}
 if(unit.fighterPhase==="depart"){
  if(!parent){game.destroy(unit);return true;}if(!unit.fighterWaypoint)waypoint(game,unit,target,3);game.move(unit,unit.fighterWaypoint);if(game.frame>=unit.fighterUntil)unit.fighterPhase="approach";
 }else if(unit.fighterPhase==="approach"){
  const weapon=catalog.interceptor.groundWeapon;if(rectangleDistance(unit,target)<=weapon.range**2)game.attack(unit,target);
  if(rectangleDistance(unit,target)<=(50*fixedScale)**2){waypoint(game,unit,target,1);unit.fighterPhase="sweep-one";}else game.move(unit,target);
 }else if(unit.fighterPhase==="sweep-one"||unit.fighterPhase==="sweep-two"){
  game.move(unit,unit.fighterWaypoint);if(squareDistance(unit,unit.fighterWaypoint)<=(50*fixedScale)**2){if(unit.fighterPhase==="sweep-one"){waypoint(game,unit,target,2);unit.fighterPhase="sweep-two";}else{unit.fighterPhase="approach";unit.fighterWaypoint=null;}}
 }
 return true;
}
export function canRecharge(game,unit,battery){return Boolean(unit&&battery&&unit.hp>0&&battery.hp>0&&battery.kind==="shield-battery"&&unit.actor===battery.actor&&!isHidden(unit)&&!unit.remaining&&!unit.summon&&!unit.stasisTicks&&!unit.lockdownTicks&&!unit.maelstromTicks&&catalog[unit.kind].race==="protoss"&&!catalog[unit.kind].building&&!catalog[unit.kind].fighter&&catalog[unit.kind].speed&&catalog[unit.kind].shields&&unit.shields<catalog[unit.kind].shields*fixedScale&&!battery.remaining&&!battery.stasisTicks&&battery.energy>0&&game.powered(battery.actor,battery));}
export function issueRecharge(game,units,input){
 const selected=units[0],battery=units.length===1&&selected.kind==="shield-battery"?selected:game.get(input.target);let targets=units;
 if(selected===battery){const target=game.get(input.target);if(target)targets=[target];else{if(!Number.isSafeInteger(input.x)||!Number.isSafeInteger(input.y)||input.x<0||input.y<0||input.x>=game.map.width*tileSize||input.y>=game.map.height*tileSize)return false;targets=game.owned(selected.actor).filter(unit=>Math.abs(unit.x-input.x)<=128*fixedScale&&Math.abs(unit.y-input.y)<=128*fixedScale&&canRecharge(game,unit,battery));}}
 if(!targets.length||targets.some(unit=>!canRecharge(game,unit,battery)))return false;for(const unit of targets)game.setOrder(unit,{type:"recharge",target:battery.id},Boolean(input.queue));return true;
}
export function advanceRecharge(game,unit){
 if(unit.order?.type!=="recharge")return false;
 const battery=game.get(unit.order.target);if(!canRecharge(game,unit,battery)){finishOrder(unit);return true;}
 if(rectangleDistance(unit,battery)>(128*fixedScale)**2){game.move(unit,battery);return true;}
 unit.path=[];let amount=Math.min(5*fixedScale,catalog[unit.kind].shields*fixedScale-unit.shields),cost=Math.floor(amount/2);if(cost>battery.energy){cost=battery.energy;amount=cost*2;}
 unit.shields+=amount;battery.energy-=cost;unit.rechargedAt=game.frame;battery.rechargingAt=game.frame;appendEvent(game,{type:"recharged",frame:game.frame,actor:unit.actor,source:battery.id,target:unit.id,amount,cost});if(unit.shields>=catalog[unit.kind].shields*fixedScale||!battery.energy)finishOrder(unit);return true;
}
