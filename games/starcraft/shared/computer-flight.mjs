import {catalog,tileSize,squareDistance,isFlying,isHidden} from "./catalog.mjs";
import {canLift,prepareLanding} from "./navigation.mjs";
import {footprint,economyAccess,preservesEconomyBounds} from "./pathing.mjs";
import {computerPlans} from "./computer-plan.mjs";
import {groundComponent,groundRegions} from "./computer-navigation.mjs";
import {tileIndex} from "./pathing.mjs";

function groundArmy(context){return context.own.filter(unit=>{const spec=catalog[unit.kind];return !spec.worker&&!spec.building&&!spec.special&&!spec.fighter&&spec.speed&&!isFlying(unit)&&!isHidden(unit)&&!unit.burrowed&&!unit.hallucination&&context.ready(unit);});}
function armyRoutes(context,units){
 const routes=[];for(const unit of units){const goal=Number.isSafeInteger(unit.order?.x)&&Number.isSafeInteger(unit.order?.y)?unit.order:context.game.get(unit.order?.target);if(!goal)continue;const from=groundComponent(context,unit),to=groundComponent(context,goal);if(from&&to)routes.push({unit,goal,from,to});}return routes;
}
function alternate(context,objects){const game=Object.assign(Object.create(Object.getPrototypeOf(context.game)),context.game,{objects,generation:context.game.generation+1,blockedGeneration:-1});return {...context,game};}
function adjacentRegions(context,parent,regions){const box=footprint(parent),map=context.game.map,groups=new Set();for(let y=Math.max(0,Math.floor(box.top/tileSize)-1);y<=Math.min(map.height-1,Math.floor(box.bottom/tileSize));y++)for(let x=Math.max(0,Math.floor(box.left/tileSize)-1);x<=Math.min(map.width-1,Math.floor(box.right/tileSize));x++){const group=regions.labels[y*map.width+x];if(group)groups.add(group);}return groups;}
function preservesArmyRoutes(context,parent,point,addonKind){
 const units=groundArmy(context);if(!units.length)return true;const routes=armyRoutes(context,units).filter(route=>route.from===route.to),objects=context.game.objects.filter(unit=>unit.id!==parent.id),added=[{kind:parent.kind,x:point.x,y:point.y,hp:1}];if(addonKind){const spec=catalog[parent.kind],child=catalog[addonKind];added.push({kind:addonKind,x:point.x+(spec.w+child.w)*tileSize/2,y:point.y+(spec.h-child.h)*tileSize/2,hp:1});}objects.push(...added);const before=groundRegions(context),after=alternate(context,objects),next=groundRegions(after),lost=new Map(),cells=new Set(),map=context.game.map;for(const unit of added){const box=footprint(unit);for(let y=Math.max(0,Math.floor(box.top/tileSize));y<Math.min(map.height,Math.ceil(box.bottom/tileSize));y++)for(let x=Math.max(0,Math.floor(box.left/tileSize));x<Math.min(map.width,Math.ceil(box.right/tileSize));x++){const at=y*map.width+x;if(cells.has(at))continue;cells.add(at);const group=before.labels[at];lost.set(group,(lost.get(group)??0)+1);}}
 return units.every(unit=>{const at=tileIndex(map,unit.x,unit.y),group=before.labels[at];return !group||next.sizes[next.labels[at]]>=before.sizes[group]-(lost.get(group)??0);})&&routes.every(route=>{const from=groundComponent(after,route.unit);return from&&from===groundComponent(after,route.goal);});
}
function releaseGroundArmy(context){
 const depots=context.own.filter(unit=>catalog[unit.kind].depot&&!isFlying(unit)&&!unit.remaining).length,parents=context.own.filter(parent=>context.ready(parent)&&canLift(context.game,parent)&&(!catalog[parent.kind].depot||depots>1));if(!parents.length)return;const units=groundArmy(context);if(!units.length)return;const before=groundRegions(context),map=context.game.map,groups=new Set(units.map(unit=>before.labels[tileIndex(map,unit.x,unit.y)]));groups.delete(0);
 let choice=null,best=0;for(const parent of parents){const adjacent=adjacentRegions(context,parent,before);if(adjacent.size<2||![...adjacent].some(group=>groups.has(group)))continue;const after=groundRegions(alternate(context,context.game.objects.filter(unit=>unit.id!==parent.id))),area=catalog[parent.kind].w*catalog[parent.kind].h;let score=0;for(const unit of units){const at=tileIndex(map,unit.x,unit.y),group=before.labels[at];if(group)score+=Math.max(0,after.sizes[after.labels[at]]-before.sizes[group]-area);}if(score>best||score===best&&score>0&&parent.id<choice.id){choice=parent;best=score;}}
 if(choice)context.emit({type:"lift",units:[choice.id]});
}

function desiredAddon(context,parent){
 const plan=computerPlans[catalog[parent.kind].race];return plan?.addons.find(kind=>{const spec=catalog[kind],wanted=["machine-shop","control-tower"].includes(kind)?context.own.filter(unit=>unit.kind===spec.addonFor).length:1;return spec.addonFor===parent.kind&&context.count(kind)<wanted&&context.game.hasRequirements(context.actor,kind);})??null;
}
export function computerLanding(context,parent,kind=desiredAddon(context,parent)){
 const {game,actor}=context,spec=catalog[parent.kind],air={...parent,lifted:true},before=economyAccess(game,actor),orphans=context.visible.filter(unit=>unit.actor===-1&&catalog[unit.kind].addonFor===parent.kind&&!unit.remaining&&(!kind||unit.kind===kind)).sort((a,b)=>squareDistance(a,parent)-squareDistance(b,parent)||a.id-b.id),canLand=prepareLanding(game,air,true);
 function candidate(point,addonKind=kind,orphan=null){
  if(!canLand(point))return null;const box=footprint({kind:parent.kind,...point});
  if(addonKind){const child=catalog[addonKind],site={x:point.x+(spec.w+child.w)*tileSize/2,y:point.y+(spec.h-child.h)*tileSize/2};if(!orphan&&!game.canBuild(actor,addonKind,site.x,site.y,true))return null;const area=footprint({kind:addonKind,...site});box.left=Math.min(box.left,area.left);box.right=Math.max(box.right,area.right);box.top=Math.min(box.top,area.top);box.bottom=Math.max(box.bottom,area.bottom);}
  return preservesEconomyBounds(game,actor,box,before)&&preservesArmyRoutes(context,parent,point,addonKind)?{point,addon:orphan}:null;
 }
 for(const child of orphans){const addon=catalog[child.kind],point={x:child.x-(spec.w+addon.w)*tileSize/2,y:child.y-(spec.h-addon.h)*tileSize/2},choice=candidate(point,child.kind,child);if(choice)return choice;}
 const origin={x:parent.x,y:parent.y+(parent.flight?.height??0)},anchors=[origin,...context.own.filter(unit=>catalog[unit.kind].depot&&!isFlying(unit)&&unit.id!==parent.id)],visited=new Set();
 for(const anchor of anchors)for(let radius=0;radius<=12;radius++)for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){if(radius&&Math.abs(dx)!==radius&&Math.abs(dy)!==radius)continue;const point=game.snapBuild(parent.kind,anchor.x+dx*tileSize,anchor.y+dy*tileSize),key=point.x+":"+point.y;if(visited.has(key))continue;visited.add(key);const choice=candidate(point);if(choice)return choice;}
 return null;
}
export function recoverComputerFlight(context){
 for(const parent of context.own){if(!catalog[parent.kind].building||!isFlying(parent)||!context.ready(parent)||["land","move","follow","patrol"].includes(parent.order?.type))continue;const choice=computerLanding(context,parent);if(!choice||!context.emit({type:"land",units:[parent.id],x:choice.point.x,y:choice.point.y}))continue;context.reserveBuilding(parent.kind,choice.point);context.adjust(parent.kind,-1);if(choice.addon)context.adjust(choice.addon.kind,1);}
 releaseGroundArmy(context);
}
export function relocateForAddon(context,parent,kind){
 if(catalog[parent.kind].depot&&context.own.filter(unit=>catalog[unit.kind].depot&&!isFlying(unit)&&!unit.remaining).length<=1)return false;
 return Boolean(context.ready(parent)&&canLift(context.game,parent)&&computerLanding(context,parent,kind)&&context.emit({type:"lift",units:[parent.id]}));
}
