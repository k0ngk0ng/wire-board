import {catalog,tileSize,isWorker,isHidden,isFlying,clampInteger,squareDistance} from "./catalog.mjs";
import {footprint,tileIndex} from "./pathing.mjs";
import {labelTerrain,terrainRuns,preservesTerrainConnections} from "./connectivity.mjs";

const contacts=new WeakMap(),topologies=new WeakMap(),stepX=[0,1,0,-1,1,1,-1,-1],stepY=[-1,0,1,0,-1,1,1,-1];

function contactNeighbors(map){
 let entry=topologies.get(map);if(entry?.width===map.width&&entry.height===map.height)return entry.neighbors;const neighbors=new Int32Array(map.width*map.height*4).fill(-1);for(let y=0;y<map.height;y++)for(let x=0;x<map.width;x++){const at=y*map.width+x,offset=at*4;if(y>0)neighbors[offset]=at-map.width;if(x+1<map.width)neighbors[offset+1]=at+1;if(y+1<map.height)neighbors[offset+2]=at+map.width;if(x>0)neighbors[offset+3]=at-1;}entry={width:map.width,height:map.height,neighbors};topologies.set(map,entry);return neighbors;
}
function ignored(unit){const spec=catalog[unit.kind];return unit.hp<=0||isHidden(unit)||unit.burrowed||!spec.solid||isFlying(unit)||isWorker(unit.kind)&&unit.order?.type==="gather"||spec.speed&&unit.order&&!["stop","hold","construct"].includes(unit.order.type);}
function contactDistance(point,box){const dx=Math.max(0,box.left-point.x,point.x-box.right),dy=Math.max(0,box.top-point.y,point.y-box.bottom);return dx*dx+dy*dy;}
function contactGrid(context,worker,terrainOnly=false){
 const game=context.game,map=game.map,key=terrainOnly?"terrain":worker.kind+":shared";let entry=contacts.get(context);if(!entry||entry.generation!==game.generation){entry={generation:game.generation,grids:new Map()};contacts.set(context,entry);}let grid=entry.grids.get(key);
 if(!grid){const base=game.blockedTiles(),blocked=new Uint8Array(base),counts=terrainOnly?null:new Uint32Array(base.length),shapes=new Map();if(!terrainOnly)for(const object of game.objects){if(ignored(object))continue;const radius=catalog[worker.kind].radius+catalog[object.kind].radius,tiles=[];for(let y=Math.max(0,Math.floor((object.y-radius)/tileSize));y<=Math.min(map.height-1,Math.floor((object.y+radius)/tileSize));y++)for(let x=Math.max(0,Math.floor((object.x-radius)/tileSize));x<=Math.min(map.width-1,Math.floor((object.x+radius)/tileSize));x++){const dx=x*tileSize+tileSize/2-object.x,dy=y*tileSize+tileSize/2-object.y;if(dx*dx+dy*dy>=radius*radius)continue;const at=y*map.width+x;blocked[at]=1;counts[at]++;tiles.push(at);}shapes.set(object.id,tiles);}const {labels,sizes}=labelTerrain(map,blocked);grid={base,blocked,labels,sizes,counts,shapes,targets:new Map(),scopes:new Map()};entry.grids.set(key,grid);}
 if(terrainOnly||!grid.shapes.has(worker.id))return grid;const ownKey=worker.kind+":"+worker.id;if(entry.grids.has(ownKey))return entry.grids.get(ownKey);
 const removed=new Map(),parents=new Map();for(const at of grid.shapes.get(worker.id))if(!grid.base[at]&&grid.counts[at]===1&&map.walk[at]){const label=grid.sizes.length+removed.size;removed.set(at,label);parents.set(label,label);}
 if(!removed.size)return grid;
 function root(label){let found=label;while(parents.has(found)&&parents.get(found)!==found)found=parents.get(found);while(parents.has(label)&&parents.get(label)!==found){const next=parents.get(label);parents.set(label,found);label=next;}return found;}
 function join(first,second){const a=root(first),b=root(second);if(a!==b)parents.set(Math.max(a,b),Math.min(a,b));}
 const neighbors=contactNeighbors(map);for(const [at,label]of removed)for(let direction=0;direction<4;direction++){const next=neighbors[at*4+direction];if(next<0)continue;const other=removed.get(next)??grid.labels[next];if(other)join(label,other);}
 const individual={...grid,labelAt(at){const label=removed.get(at)??grid.labels[at];return label?root(label):0;},blockedAt(at){return grid.blocked[at]&&!removed.has(at);},targets:new Map(),scopes:new Map()};entry.grids.set(ownKey,individual);return individual;
}
export function groundRegions(context){return contactGrid(context,null,true);}
export function groundComponent(context,point){const map=context.game.map;if(point.x<0||point.y<0||point.x>=map.width*tileSize||point.y>=map.height*tileSize)return 0;return contactGrid(context,point,true).labels[tileIndex(map,point.x,point.y)];}
export function groundScoutMap(context,unit){const grid=contactGrid(context,unit,true),group=groundComponent(context,unit);if(!group)return null;if(!grid.scopes.has(group)){const walk=new Uint8Array(grid.labels.length);for(let at=0;at<walk.length;at++)walk[at]=Number(grid.labels[at]===group);grid.scopes.set(group,{...context.game.map,walk});}return grid.scopes.get(group);}
export function preservesGroundAccess(context,kind,point){
 const map=context.game.map,box=footprint({kind,...point}),left=box.left/tileSize,right=box.right/tileSize,top=box.top/tileSize,bottom=box.bottom/tileSize;if(![left,right,top,bottom].every(Number.isSafeInteger)||left<0||top<0||right>map.width||bottom>map.height)return false;const grid=contactGrid(context,null,true),groups=new Map(),neighbors=contactNeighbors(map);
 for(let y=Math.max(0,top-1);y<=Math.min(map.height-1,bottom);y++)for(let x=Math.max(0,left-1);x<=Math.min(map.width-1,right);x++){if(x>=left&&x<right&&y>=top&&y<bottom)continue;const at=y*map.width+x,label=grid.labels[at];if(!label)continue;let cells=groups.get(label);if(!cells){cells=[];groups.set(label,cells);}cells.push(at);}
 function joined(cells,label,x0,y0,x1,y1){
  const width=x1-x0+1,height=y1-y0+1,seen=new Uint8Array(width*height),queue=new Int32Array(seen.length),pending=new Set(cells);queue[0]=cells[0];seen[(Math.floor(cells[0]/map.width)-y0)*width+cells[0]%map.width-x0]=1;pending.delete(cells[0]);let head=0,tail=1;
  while(head<tail&&pending.size){const at=queue[head++];for(let direction=0;direction<4;direction++){const next=neighbors[at*4+direction];if(next<0||grid.labels[next]!==label)continue;const x=next%map.width,y=Math.floor(next/map.width);if(x<x0||y<y0||x>x1||y>y1||x>=left&&x<right&&y>=top&&y<bottom)continue;const index=(y-y0)*width+x-x0;if(seen[index])continue;seen[index]=1;queue[tail++]=next;pending.delete(next);}}
  return pending.size===0;
 }
 for(const [label,cells]of groups)if(cells.length>1&&!joined(cells,label,Math.max(0,left-2),Math.max(0,top-2),Math.min(map.width-1,right+1),Math.min(map.height-1,bottom+1))&&!preservesTerrainConnections(grid.runs??=terrainRuns(map,grid.labels),cells,{left,right,top,bottom}))return false;return true;
}
function targetContacts(grid,map,box,target,padding){
 const key=target.kind+":"+target.x+":"+target.y+":"+padding;if(grid.targets.has(key))return grid.targets.get(key);const groups=new Map();
 for(let y=Math.max(0,Math.floor(box.top/tileSize)-1);y<=Math.min(map.height-1,Math.floor(box.bottom/tileSize)+1);y++)for(let x=Math.max(0,Math.floor(box.left/tileSize)-1);x<=Math.min(map.width-1,Math.floor(box.right/tileSize)+1);x++){const at=y*map.width+x,group=grid.labelAt?grid.labelAt(at):grid.labels[at];if(!group)continue;const point={x:clampInteger(target.x,x*tileSize+padding,(x+1)*tileSize-padding),y:clampInteger(target.y,y*tileSize+padding,(y+1)*tileSize-padding)};if(contactDistance(point,box)>4096**2)continue;let points=groups.get(group);if(!points){points=[];groups.set(group,points);}points.push(point);}
 grid.targets.set(key,groups);return groups;
}
export function workerApproach(context,worker,target){
 const box=footprint(target);if(contactDistance(worker,box)<=4096**2)return {x:worker.x,y:worker.y};const map=context.game.map,start=tileIndex(map,worker.x,worker.y);if(start<0||start>=map.walk.length)return null;const grid=contactGrid(context,worker),{base,blocked,labels}=grid,roots=[],labelAt=at=>grid.labelAt?grid.labelAt(at):labels[at],blockedAt=at=>grid.blockedAt?grid.blockedAt(at):blocked[at],startLabel=labelAt(start);
 if(startLabel)roots.push(startLabel);else{const cx=start%map.width,cy=Math.floor(start/map.width);for(let direction=0;direction<8;direction++){const dx=stepX[direction],dy=stepY[direction],x=cx+dx,y=cy+dy,next=y*map.width+x;if(x<0||y<0||x>=map.width||y>=map.height||!labelAt(next)||dx&&dy&&(!map.walk[cy*map.width+x]||!map.walk[y*map.width+cx]||blockedAt(cy*map.width+x)||blockedAt(y*map.width+cx)))continue;const label=labelAt(next);if(!roots.includes(label))roots.push(label);}}
 const padding=Math.min(catalog[worker.kind].radius,tileSize/2-1,["gather","construct"].includes(worker.order?.type)?Math.floor(Math.sqrt(tileSize*tileSize/8)):tileSize),groups=targetContacts(grid,map,box,target,padding);let best=null,distance=Number.MAX_SAFE_INTEGER;
 function consider(point){const score=squareDistance(worker,point);if(score<distance||score===distance&&(!best||point.y<best.y||point.y===best.y&&point.x<best.x)){best=point;distance=score;}}
 if(!startLabel&&!base[start]&&map.walk[start]){const x=start%map.width,y=Math.floor(start/map.width),point={x:clampInteger(target.x,x*tileSize+padding,(x+1)*tileSize-padding),y:clampInteger(target.y,y*tileSize+padding,(y+1)*tileSize-padding)};if(contactDistance(point,box)<=4096**2)consider(point);}for(const root of roots)for(const point of groups.get(root)??[])consider(point);
 return best;
}
