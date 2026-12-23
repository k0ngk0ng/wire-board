import {tileSize,clampInteger,squareDistance} from "./catalog.mjs";
import {tileIndex} from "./pathing.mjs";

const stepX=[0,1,0,-1,1,1,-1,-1],stepY=[-1,0,1,0,-1,1,1,-1];
function pointAt(map,at){return {x:(at%map.width)*tileSize+tileSize/2,y:Math.floor(at/map.width)*tileSize+tileSize/2};}
function reachableTiles(map,origin,flying=false){
 const seen=new Uint8Array(map.width*map.height),queue=new Int32Array(seen.length),start=tileIndex(map,origin.x,origin.y);seen[start]=1;queue[0]=start;let head=0,tail=1;
 while(head<tail){const at=queue[head++],cx=at%map.width,cy=Math.floor(at/map.width);for(let direction=0;direction<8;direction++){const dx=stepX[direction],dy=stepY[direction],x=cx+dx,y=cy+dy,next=y*map.width+x;if(x<0||y<0||x>=map.width||y>=map.height||seen[next]||!flying&&(!map.walk[next]||dx&&dy&&(!map.walk[cy*map.width+x]||!map.walk[y*map.width+cx])))continue;seen[next]=1;queue[tail++]=next;}}
 return {seen,queue:queue.subarray(0,tail)};
}
function startPoint(map,start,reachable,known,flying){
 const target={x:clampInteger(start.x+tileSize,0,map.width*tileSize-1),y:clampInteger(start.y+tileSize,0,map.height*tileSize-1)},at=tileIndex(map,target.x,target.y);if(reachable[at]&&(flying||map.walk[at])&&!known.has(at))return target;
 const cx=Math.floor(start.x/tileSize),cy=Math.floor(start.y/tileSize);for(let radius=0;radius<=4;radius++)for(let dy=-radius;dy<=radius;dy++)for(let dx=-radius;dx<=radius;dx++){if(Math.abs(dx)!==radius&&Math.abs(dy)!==radius)continue;const x=cx+dx,y=cy+dy,next=y*map.width+x;if(x>=0&&y>=0&&x<map.width&&y<map.height&&reachable[next]&&(flying||map.walk[next])&&!known.has(next))return pointAt(map,next);}
 return null;
}
function patrolPoint(map,reachable,origin,flying,spacing){
 const sectors=new Map(),span=Math.max(3,spacing+1),centre=Math.floor(span/2);for(const at of reachable){if(!flying&&!map.walk[at])continue;const x=at%map.width,y=Math.floor(at/map.width),sx=Math.floor(x/span),sy=Math.floor(y/span),key=sy*Math.ceil(map.width/span)+sx,distance=(x-sx*span-centre)**2+(y-sy*span-centre)**2,prior=sectors.get(key);if(!prior||distance<prior.distance||distance===prior.distance&&at<prior.at)sectors.set(key,{at,sx,sy,distance});}
 const points=[...sectors.values()].sort((a,b)=>a.sy-b.sy||(a.sy%2?b.sx-a.sx:a.sx-b.sx)).map(row=>pointAt(map,row.at));if(points.length<2)return null;let closest=0;for(let index=1;index<points.length;index++)if(squareDistance(points[index],origin)<squareDistance(points[closest],origin))closest=index;
 for(let offset=1;offset<points.length;offset++){const point=points[(closest+offset)%points.length];if(squareDistance(point,origin)>(spacing*tileSize)**2)return point;}return null;
}
export function scoutDestination(map,explored,actor,origin,flying=false,spacing=2){
 const known=new Set(explored),reachable=reachableTiles(map,origin,flying);
 for(let offset=1;offset<=map.starts.length;offset++){const start=map.starts[(actor+offset)%map.starts.length];if(known.has(tileIndex(map,start.x,start.y)))continue;const point=startPoint(map,start,reachable.seen,known,flying);if(point)return point;}
 for(const at of reachable.queue)if((flying||map.walk[at])&&!known.has(at))return pointAt(map,at);
 return patrolPoint(map,reachable.queue,origin,flying,spacing);
}
export function groundConnected(map,first,second){return Boolean(reachableTiles(map,first).seen[tileIndex(map,second.x,second.y)]);}
