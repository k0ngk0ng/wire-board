import {tileSize,clampInteger,catalog,isWorker,isHidden,isFlying} from "./catalog.mjs";
import {createPathRegion,changePathRegion} from "./path-regions.mjs";

const searches=new WeakMap(),span=4*tileSize,candidateLimit=256,referenceLimit=8192;
function clearCandidates(entry){entry.candidates.clear();entry.candidateReferences=0;}
function cellKey(entry,unit){return Math.floor(unit.y/span)*entry.columns+Math.floor(unit.x/span);}
function insert(entry,unit,key){let cell=entry.cells.get(key);if(!cell){cell=new Map();entry.cells.set(key,cell);}let group=cell.get(unit.actor);if(!group){group=new Set();cell.set(unit.actor,group);}group.add(unit);entry.positions.set(unit,{key,actor:unit.actor});}
function rebuild(game,entry){clearCandidates(entry);entry.cells=new Map();entry.positions=new Map();for(const unit of game.objects)if(unit.hp>0)insert(entry,unit,cellKey(entry,unit));entry.generation=game.generation;}
function pathBlocker(unit){const spec=catalog[unit.kind],type=unit.order?.type;return unit.hp>0&&!isHidden(unit)&&!unit.burrowed&&spec.solid&&!isFlying(unit)&&!(isWorker(unit.kind)&&type==="gather")&&!(spec.speed&&type&&type!=="stop"&&type!=="hold"&&type!=="construct");}
export function beginTargetSearch(game){searches.set(game,{columns:Math.ceil(game.map.width/4),rows:Math.ceil(game.map.height/4),generation:-1,cells:null,positions:null,obstacleGeneration:-1,obstacles:null,shapes:new WeakMap(),obstacleGeometry:new WeakMap(),regions:new Map(),candidates:new Map(),candidateReferences:0});}
export function endTargetSearch(game){searches.delete(game);}
export function invalidateTargetSearch(game){const entry=searches.get(game);if(entry){entry.generation=-1;entry.obstacleGeneration=-1;entry.regions.clear();clearCandidates(entry);}}
export function retainTankGeometry(game,unit,previousKind,previousGeneration){
 if(!["siege-tank","siege-tank-deployed"].includes(previousKind)||unit.kind!==(previousKind==="siege-tank"?"siege-tank-deployed":"siege-tank"))return false;const before=catalog[previousKind],after=catalog[unit.kind];for(const key of ["radius","w","h","solid","flying"])if(before[key]!==after[key])return false;
 if(game.blockedGeneration===previousGeneration)game.blockedGeneration=game.generation;const entry=searches.get(game);if(entry){if(entry.generation===previousGeneration)entry.generation=game.generation;if(entry.obstacleGeneration===previousGeneration)entry.obstacleGeneration=game.generation;}return true;
}
export function pathObstacles(game){const entry=searches.get(game);if(!entry)return game.objects;if(!entry.obstacles||entry.obstacleGeneration!==game.generation){entry.obstacles=new Set(game.objects.filter(pathBlocker));entry.obstacleGeometry=new WeakMap();for(const unit of entry.obstacles)entry.obstacleGeometry.set(unit,{x:unit.x,y:unit.y,kind:unit.kind});entry.regions.clear();entry.obstacleGeneration=game.generation;}return entry.obstacles;}
export function pathObstacleTiles(game,unit,radius){
 const entry=searches.get(game);if(!entry)return null;let shapes=entry.shapes.get(unit);if(!shapes){shapes=new Map();entry.shapes.set(unit,shapes);}const prior=shapes.get(radius);if(prior&&prior.x===unit.x&&prior.y===unit.y)return prior.tiles;const map=game.map,tiles=[];
 for(let y=Math.max(0,Math.floor((unit.y-radius)/tileSize));y<=Math.min(map.height-1,Math.floor((unit.y+radius)/tileSize));y++)for(let x=Math.max(0,Math.floor((unit.x-radius)/tileSize));x<=Math.min(map.width-1,Math.floor((unit.x+radius)/tileSize));x++){const dx=x*tileSize+tileSize/2-unit.x,dy=y*tileSize+tileSize/2-unit.y;if(dx*dx+dy*dy<radius*radius)tiles.push(y*map.width+x);}shapes.set(radius,{x:unit.x,y:unit.y,tiles});return tiles;
}
function updatePathObstacles(game,entry,unit){
 if(!entry.obstacles||entry.obstacleGeneration!==game.generation)return;const blocking=pathBlocker(unit),prior=entry.obstacleGeometry.get(unit);if(blocking&&prior?.x===unit.x&&prior.y===unit.y&&prior.kind===unit.kind||!blocking&&!prior)return;for(const [radius,region]of entry.regions)changePathRegion(region,unit,blocking?pathObstacleTiles(game,unit,radius+catalog[unit.kind].radius):null);if(blocking){entry.obstacles.add(unit);entry.obstacleGeometry.set(unit,{x:unit.x,y:unit.y,kind:unit.kind});}else{entry.obstacles.delete(unit);entry.obstacleGeometry.delete(unit);}
}
export function pathObstacleRegion(game,unit){
 const entry=searches.get(game);if(!entry||pathBlocker(unit))return null;pathObstacles(game);updatePathObstacles(game,entry,unit);const radius=catalog[unit.kind].radius;let region=entry.regions.get(radius);if(!region){region=createPathRegion(game.map,game.blockedTiles());for(const object of entry.obstacles)changePathRegion(region,object,pathObstacleTiles(game,object,radius+catalog[object.kind].radius));entry.regions.set(radius,region);}return region;
}
export function updateTargetSearch(game,unit){
 const entry=searches.get(game);if(!entry)return;updatePathObstacles(game,entry,unit);if(!entry.cells||entry.generation!==game.generation)return;const key=cellKey(entry,unit),prior=entry.positions.get(unit);if(prior?.key===key&&prior.actor===unit.actor)return;clearCandidates(entry);if(prior)entry.cells.get(prior.key)?.get(prior.actor)?.delete(unit);if(unit.hp>0)insert(entry,unit,key);else entry.positions.delete(unit);
}
export function nearbyTargets(game,left,right,top,bottom,mask){
 const entry=searches.get(game);if(!entry)return game.objects;if(entry.generation!==game.generation)rebuild(game,entry);const found=[],x1=clampInteger(Math.floor(left/span),0,entry.columns-1),x2=clampInteger(Math.floor(right/span),0,entry.columns-1),y1=clampInteger(Math.floor(top/span),0,entry.rows-1),y2=clampInteger(Math.floor(bottom/span),0,entry.rows-1);
 for(let y=y1;y<=y2;y++)for(let x=x1;x<=x2;x++){const cell=entry.cells.get(y*entry.columns+x);if(!cell)continue;for(const [actor,units]of cell)if(mask===undefined||actor>=0&&mask&(1<<actor))for(const unit of units)found.push(unit);}return found;
}
export function movementTargets(game,left,right,top,bottom){
 const entry=searches.get(game);if(!entry)return game.objects;if(entry.generation!==game.generation)rebuild(game,entry);const x1=clampInteger(Math.floor(left/span),0,entry.columns-1),x2=clampInteger(Math.floor(right/span),0,entry.columns-1),y1=clampInteger(Math.floor(top/span),0,entry.rows-1),y2=clampInteger(Math.floor(bottom/span),0,entry.rows-1),key=((x1*entry.columns+x2)*entry.rows+y1)*entry.rows+y2,cached=entry.candidates.get(key);if(cached)return cached;const found=nearbyTargets(game,left,right,top,bottom);if(found.length>referenceLimit)return found;
 while(entry.candidates.size&&(entry.candidates.size>=candidateLimit||entry.candidateReferences+found.length>referenceLimit)){const oldest=entry.candidates.keys().next().value;entry.candidateReferences-=entry.candidates.get(oldest).length;entry.candidates.delete(oldest);}entry.candidates.set(key,found);entry.candidateReferences+=found.length;return found;
}
