import {tileSize,catalog,isWorker,clampInteger,isHidden,isFlying} from "./catalog.mjs";
import {pathObstacles,pathObstacleTiles,pathObstacleRegion} from "./target-search.mjs";
import {pathRegionMinimum,pathRegionRoute} from "./path-regions.mjs";
import {labelTerrain} from "./connectivity.mjs";

const stepX=[0,1,0,-1,1,1,-1,-1],stepY=[-1,0,1,0,-1,1,1,-1],sideX=[1,1,3,3],sideY=[0,2,2,0],routeGrids=new WeakMap(),routeCaches=new WeakMap();

function routeGrid(map){
 let grid=routeGrids.get(map);if(grid?.width===map.width&&grid.height===map.height)return grid;
 const count=map.width*map.height,neighbors=new Int32Array(count*8).fill(-1),columns=new Int32Array(count),rows=new Int32Array(count);
 for(let y=0;y<map.height;y++)for(let x=0;x<map.width;x++){const at=y*map.width+x;columns[at]=x;rows[at]=y;for(let direction=0;direction<8;direction++){const nx=x+stepX[direction],ny=y+stepY[direction];if(nx>=0&&ny>=0&&nx<map.width&&ny<map.height)neighbors[at*8+direction]=ny*map.width+nx;}}
 grid={width:map.width,height:map.height,neighbors,columns,rows,parent:new Int32Array(count),queue:new Int32Array(count),seen:new Uint32Array(count),serial:0};routeGrids.set(map,grid);return grid;
}

function routeStep(map,blocked,at,direction){const cx=at%map.width,cy=Math.floor(at/map.width),dx=stepX[direction],dy=stepY[direction],x=cx+dx,y=cy+dy,next=y*map.width+x;if(x<0||y<0||x>=map.width||y>=map.height||!map.walk[next]||blocked[next]||dx&&dy&&(!map.walk[cy*map.width+x]||!map.walk[y*map.width+cx]||blocked[cy*map.width+x]||blocked[y*map.width+cx]))return -1;return next;}
function fastRoute(map,blocked,start,target){
 const tx=target%map.width,ty=Math.floor(target/map.width),distance=at=>Math.max(Math.abs(at%map.width-tx),Math.abs(Math.floor(at/map.width)-ty)),direct=[start];let current=start,remaining=distance(start);
 while(remaining){let chosen=-1;for(let direction=0;direction<8;direction++){const next=routeStep(map,blocked,current,direction);if(next>=0&&distance(next)===remaining-1){chosen=next;break;}}if(chosen<0)break;direct.push(chosen);current=chosen;remaining--;}
 if(current===target)return direct;
 return null;
}
function pointDistanceBound(map,blocked,start,target){
 if(blocked[start]||!map.walk[start])return {minimum:0};const tx=target%map.width,ty=Math.floor(target/map.width),excluded=new Set();
 function closest(){let best=null;for(let radius=0;radius<=8;radius++){for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){if(radius&&Math.abs(dx)!==radius&&Math.abs(dy)!==radius)continue;const x=tx+dx,y=ty+dy,at=y*map.width+x;if(x<0||y<0||x>=map.width||y>=map.height||!map.walk[at]||blocked[at]||excluded.has(at))continue;const distance=dx*dx+dy*dy;if(!best||distance<best.distance||distance===best.distance&&at<best.at)best={at,distance};}if(best&&best.distance<=(radius+1)**2)return best;}return {at:-1,distance:81};}
 let allowance=128;for(let attempt=0;attempt<4&&allowance>0;attempt++){const candidate=closest();if(candidate.at<0)return {minimum:candidate.distance};let exits=0;for(let direction=0;direction<8;direction++)if(routeStep(map,blocked,candidate.at,direction)>=0)exits++;if(exits>2&&(candidate.at!==target||Math.max(Math.abs(start%map.width-tx),Math.abs(Math.floor(start/map.width)-ty))>8))return {minimum:candidate.distance};const distances=new Map([[candidate.at,0]]),queue=[candidate.at];let head=0,limited=false;
  while(head<queue.length){const at=queue[head++];if(at===start){if(candidate.at!==target)return {minimum:candidate.distance};const route=[start];let current=start;while(current!==target){let next=-1;for(let direction=0;direction<8;direction++){const choice=routeStep(map,blocked,current,direction);if(choice>=0&&distances.get(choice)===distances.get(current)-1){next=choice;break;}}if(next<0)return {minimum:0};route.push(next);current=next;}return {minimum:0,route};}
   for(let direction=0;direction<8;direction++){const next=routeStep(map,blocked,at,direction);if(next<0||distances.has(next))continue;distances.set(next,distances.get(at)+1);queue.push(next);if(distances.size>allowance){limited=true;break;}}if(limited)break;
  }
  if(limited)return {minimum:candidate.distance};allowance-=distances.size;for(const at of distances.keys())excluded.add(at);
 }
 return {minimum:closest().distance};
}

export function tileIndex(map,x,y){return Math.floor(y/tileSize)*map.width+Math.floor(x/tileSize);}
export function footprint(object){
 const spec=catalog[object.kind],width=(spec.w??1)*tileSize,height=(spec.h??1)*tileSize;
 return {left:object.x-width/2,top:object.y-height/2,right:object.x+width/2,bottom:object.y+height/2};
}
export function containsPoint(object,x,y){
 const box=footprint(object);
 return x>=box.left&&x<box.right&&y>=box.top&&y<box.bottom;
}
export function terrainFree(map,x,y){
 return x>=0&&y>=0&&x<map.width*tileSize&&y<map.height*tileSize&&map.walk[tileIndex(map,x,y)]===1;
}
function borderTiles(map,box){
 const result=[];
 for(let y=Math.max(0,box.top/tileSize-1);y<=Math.min(map.height-1,box.bottom/tileSize);y++)for(let x=Math.max(0,box.left/tileSize-1);x<=Math.min(map.width-1,box.right/tileSize);x++){
  const px=x*tileSize+tileSize/2,py=y*tileSize+tileSize/2,dx=Math.max(box.left-px,0,px-box.right),dy=Math.max(box.top-py,0,py-box.bottom);if(dx*dx+dy*dy<=4096**2)result.push(y*map.width+x);
 }
 return result;
}
export function economyAccess(game,actor,extra){
 const map=game.map,blocked=new Uint8Array(game.blockedTiles()),seen=new Uint8Array(map.width*map.height);
 if(extra)for(let y=extra.top/tileSize;y<extra.bottom/tileSize;y++)for(let x=extra.left/tileSize;x<extra.right/tileSize;x++)blocked[y*map.width+x]=1;
 const {labels,sizes}=labelTerrain(map,blocked),groups=new Uint8Array(sizes.length);
 for(const base of game.owned(actor).filter(unit=>catalog[unit.kind].depot&&!isFlying(unit)&&(!unit.remaining||unit.morphFrom)))for(const at of borderTiles(map,footprint(base)))if(map.walk[at]&&!blocked[at])groups[labels[at]]=1;
 for(let at=0;at<seen.length;at++)seen[at]=groups[labels[at]];
 return seen;
}
function connectedBoundary(game,box,before){
 const map=game.map,left=box.left/tileSize,right=box.right/tileSize,top=box.top/tileSize,bottom=box.bottom/tileSize;if(![left,right,top,bottom].every(Number.isSafeInteger)||left<0||top<0||right>map.width||bottom>map.height)return false;const x0=Math.max(0,left-2),x1=Math.min(map.width-1,right+1),y0=Math.max(0,top-2),y1=Math.min(map.height-1,bottom+1),width=x1-x0+1,height=y1-y0+1,seen=new Uint8Array(width*height),queue=new Int32Array(seen.length),boundary=[],blocked=game.blockedTiles();
 function open(x,y){return x>=x0&&x<=x1&&y>=y0&&y<=y1&&before[y*map.width+x]&&map.walk[y*map.width+x]&&!blocked[y*map.width+x]&&!(x>=left&&x<right&&y>=top&&y<bottom);}
 for(let y=Math.max(0,top-1);y<=Math.min(map.height-1,bottom);y++)for(let x=Math.max(0,left-1);x<=Math.min(map.width-1,right);x++)if(open(x,y))boundary.push((y-y0)*width+x-x0);if(boundary.length<2)return true;let head=0,tail=1;queue[0]=boundary[0];seen[boundary[0]]=1;
 while(head<tail){const at=queue[head++],cx=at%width+x0,cy=Math.floor(at/width)+y0;for(let direction=0;direction<8;direction++){const dx=stepX[direction],dy=stepY[direction],x=cx+dx,y=cy+dy,next=(y-y0)*width+x-x0;if(!open(x,y)||seen[next]||dx&&dy&&(!open(cx+dx,cy)||!open(cx,cy+dy)))continue;seen[next]=1;queue[tail++]=next;}}
 return boundary.every(at=>seen[at]);
}
export function preservesEconomyAccess(game,actor,kind,point,before){
 return preservesEconomyBounds(game,actor,footprint({kind,...point}),before);
}
export function preservesEconomyBounds(game,actor,box,before){
 if(!before.some(Boolean))return true;
 const removesSeed=game.owned(actor).some(unit=>catalog[unit.kind].depot&&!isFlying(unit)&&(!unit.remaining||unit.morphFrom)&&borderTiles(game.map,footprint(unit)).some(at=>{const x=at%game.map.width*tileSize+tileSize/2,y=Math.floor(at/game.map.width)*tileSize+tileSize/2;return before[at]&&x>=box.left&&x<box.right&&y>=box.top&&y<box.bottom;})),local=!removesSeed&&connectedBoundary(game,box,before),after=local?new Uint8Array(before):economyAccess(game,actor,box),touches=(area,reachable)=>borderTiles(game.map,area).some(at=>reachable[at]);if(local)for(let y=box.top/tileSize;y<box.bottom/tileSize;y++)for(let x=box.left/tileSize;x<box.right/tileSize;x++)after[y*game.map.width+x]=0;
 if(!touches(box,after))return false;
 for(const unit of game.owned(actor)){
  if(isFlying(unit)||isHidden(unit)&&!unit.gasHidden)continue;
  if(catalog[unit.kind].w){const area=footprint(unit);if(touches(area,before)&&!touches(area,after))return false;}
  else if(catalog[unit.kind].speed){const at=tileIndex(game.map,unit.x,unit.y);if(before[at]&&!after[at])return false;}
 }
 for(const unit of game.visible(actor).filter(unit=>unit.kind==="mineral"&&unit.amount>0||unit.kind==="geyser")){const area=footprint(unit);if(touches(area,before)&&!touches(area,after))return false;}
 return true;
}
export function pathTo(game,unit,destination){
 const map=game.map,start=tileIndex(map,unit.x,unit.y);
 const target=tileIndex(map,clampInteger(destination.x,0,map.width*tileSize-1),clampInteger(destination.y,0,map.height*tileSize-1));
 let best=start,bestDistance=Number.MAX_SAFE_INTEGER;
 const goalBox=catalog[destination.kind]?.w?footprint(destination):null,boxRegion=goalBox&&!destination.repairTarget?pathObstacleRegion(game,unit):null;let routeCache=null,routeKey;
 if(boxRegion){routeCache=routeCaches.get(boxRegion);if(!routeCache||routeCache.revision!==boxRegion.revision){routeCache={revision:boxRegion.revision,entries:new Map(),points:0};routeCaches.set(boxRegion,routeCache);}routeKey=JSON.stringify([unit.kind,unit.order?.type,start,destination.kind,destination.id,destination.x,destination.y,goalBox.left,goalBox.right,goalBox.top,goalBox.bottom]);const cached=routeCache.entries.get(routeKey);if(cached)return cached.map(point=>({...point}));}
 const tx=target%map.width,ty=Math.floor(target/map.width),region=!goalBox&&destination.id===undefined&&destination.repairTarget===undefined?pathObstacleRegion(game,unit):null,base=game.blockedTiles(),blocked=region&&region.blocked[start]===base[start]?region.blocked:new Uint8Array(region?.blocked??base);if(region&&blocked!==region.blocked)blocked[start]=base[start];
 const repairTarget=destination.repairTarget?game.get(destination.repairTarget):null;
 if(repairTarget&&catalog[repairTarget.kind].w){const box=footprint(repairTarget);if(destination.x>=box.left&&destination.x<box.right&&destination.y>=box.top&&destination.y<box.bottom)blocked[target]=0;}
 if(!region)for(const object of pathObstacles(game)){
  if(object.id===unit.id||object.id===destination.id||object.hp<=0||isHidden(object)||object.burrowed||!catalog[object.kind].solid||isFlying(object)||isWorker(object.kind)&&object.order?.type==="gather")continue;
  if(catalog[object.kind].speed&&object.order&&!["stop","hold","construct"].includes(object.order.type))continue;
  const radius=catalog[unit.kind].radius+catalog[object.kind].radius;
  const tiles=pathObstacleTiles(game,object,radius);if(tiles){for(const at of tiles)if(at!==start)blocked[at]=1;continue;}
  for(let y=Math.max(0,Math.floor((object.y-radius)/tileSize));y<=Math.min(map.height-1,Math.floor((object.y+radius)/tileSize));y++)for(let x=Math.max(0,Math.floor((object.x-radius)/tileSize));x<=Math.min(map.width-1,Math.floor((object.x+radius)/tileSize));x++){
   const at=y*map.width+x,dx=x*tileSize+tileSize/2-object.x,dy=y*tileSize+tileSize/2-object.y;
   if(at!==start&&dx*dx+dy*dy<radius*radius)blocked[at]=1;
  }
 }
 let minimumDistance=0;if(goalBox){let lowest=Number.MAX_SAFE_INTEGER;for(let y=Math.max(0,Math.floor(goalBox.top/tileSize)-1);y<=Math.min(map.height-1,Math.floor(goalBox.bottom/tileSize)+1);y++)for(let x=Math.max(0,Math.floor(goalBox.left/tileSize)-1);x<=Math.min(map.width-1,Math.floor(goalBox.right/tileSize)+1);x++){const at=y*map.width+x;if(at!==start&&(!map.walk[at]||blocked[at]))continue;const px=x*tileSize+tileSize/2,py=y*tileSize+tileSize/2,dx=Math.max(0,goalBox.left-px,px-goalBox.right),dy=Math.max(0,goalBox.top-py,py-goalBox.bottom);lowest=Math.min(lowest,dx*dx+dy*dy);}if(lowest<=tileSize*tileSize)minimumDistance=lowest;}else if(blocked[target]||!map.walk[target]){let lowest=Number.MAX_SAFE_INTEGER;for(let y=Math.max(0,ty-1);y<=Math.min(map.height-1,ty+1);y++)for(let x=Math.max(0,tx-1);x<=Math.min(map.width-1,tx+1);x++){const at=y*map.width+x;if(at!==start&&(!map.walk[at]||blocked[at]))continue;lowest=Math.min(lowest,(x-tx)**2+(y-ty)**2);}if(lowest<=2)minimumDistance=lowest;}
 let quick=null,regional=null;if(!goalBox){const separated=region?.valid&&region.labels[start]&&region.labels[target]&&region.labels[start]!==region.labels[target];quick=map.walk[target]&&!blocked[target]&&!separated?fastRoute(map,blocked,start,target):null;if(!quick){const exact=region?pathRegionMinimum(region,start,target):null,bound=exact===null?pointDistanceBound(map,blocked,start,target):{minimum:exact};minimumDistance=Math.max(minimumDistance,bound.minimum);quick=bound.route;if(exact!==null)regional=pathRegionRoute(region,blocked,start,target,minimumDistance);}}
 const route=[];
 if(quick){best=target;for(let index=1;index<quick.length;index++){const at=quick[index];route.push({x:(at%map.width)*tileSize+tileSize/2,y:Math.floor(at/map.width)*tileSize+tileSize/2});}}
 else if(regional){best=regional.best;for(let index=1;index<regional.cells.length;index++){const at=regional.cells[index];route.push({x:(at%map.width)*tileSize+tileSize/2,y:Math.floor(at/map.width)*tileSize+tileSize/2});}}
 else{
 const grid=routeGrid(map),{parent,queue,neighbors,seen,columns,rows}=grid;grid.serial=(grid.serial+1)>>>0;if(!grid.serial){seen.fill(0);grid.serial=1;}const serial=grid.serial;seen[start]=serial;parent[start]=start;queue[0]=start;let head=0,tail=1;
 while(head<tail){
  const cell=queue[head++],cx=columns[cell],cy=rows[cell],dx=goalBox?Math.max(goalBox.left-cx*tileSize-tileSize/2,0,cx*tileSize+tileSize/2-goalBox.right):cx-tx,dy=goalBox?Math.max(goalBox.top-cy*tileSize-tileSize/2,0,cy*tileSize+tileSize/2-goalBox.bottom):cy-ty,distance=dx*dx+dy*dy;
  if(distance<bestDistance){best=cell;bestDistance=distance;}
  if(cell===target||distance===minimumDistance)break;
  for(let direction=0;direction<8;direction++){
   const offset=cell*8,next=neighbors[offset+direction];
   if(next<0||seen[next]===serial||!map.walk[next]||blocked[next])continue;
   if(direction>=4){const horizontal=neighbors[offset+sideX[direction-4]],vertical=neighbors[offset+sideY[direction-4]];if(!map.walk[horizontal]||!map.walk[vertical]||blocked[horizontal]||blocked[vertical])continue;}
   seen[next]=serial;parent[next]=cell;queue[tail++]=next;
  }
 }
 for(let next=best;next!==start;next=parent[next])route.push({x:(next%map.width)*tileSize+tileSize/2,y:Math.floor(next/map.width)*tileSize+tileSize/2});
 route.reverse();
 }
 if(repairTarget&&best===target&&route.length)route.pop();
 if(best===target&&terrainFree(map,destination.x,destination.y)&&!blocked[target])route.push({x:destination.x,y:destination.y});
 else{
  const padding=Math.min(catalog[unit.kind].radius,tileSize/2-1,isWorker(unit.kind)&&["gather","construct"].includes(unit.order?.type)?Math.floor(Math.sqrt(tileSize*tileSize/8)):tileSize),left=(best%map.width)*tileSize,top=Math.floor(best/map.width)*tileSize;
  route.push({x:clampInteger(destination.x,left+padding,left+tileSize-padding),y:clampInteger(destination.y,top+padding,top+tileSize-padding),partial:true});
 }
 if(routeCache&&route.length<=8192){while(routeCache.entries.size&&(routeCache.entries.size>=256||routeCache.points+route.length>8192)){const oldest=routeCache.entries.keys().next().value;routeCache.points-=routeCache.entries.get(oldest).length;routeCache.entries.delete(oldest);}routeCache.entries.set(routeKey,route.map(point=>({...point})));routeCache.points+=route.length;}
 return route;
}
