import {fixed}from "./navigation.mjs";
import {OpenCells}from "./movement.mjs";

const cellSize=128*fixed;
const turns=[[1024,0],[946,392],[724,724],[392,946],[0,1024]];

function cellKey(column,row){
 return column>=-128&&column<128?row*256+column:column+":"+row;
}

export class UnitBodies{
 constructor(match){this.match=match;this.invalidate();}
 invalidate(){this.frame=-1;this.cells=new Map();this.keys=new Map();}
 active(unit){return unit.hp>0&&unit.kind!=="structure"&&unit.kind!=="proxy"&&!unit.pathingDisabled&&unit.radius>0&&this.match.blueprint(unit).movementType!=="fly";}
 phased(unit){const until=unit.skillState?.unitCollisionPhasingUntil;return Number.isSafeInteger(until)&&until>this.match.frame;}
 cellKeys(x,y,radius){const result=[];for(let row=Math.floor((y-radius)/cellSize);row<=Math.floor((y+radius)/cellSize);row++)for(let column=Math.floor((x-radius)/cellSize);column<=Math.floor((x+radius)/cellSize);column++)result.push(cellKey(column,row));return result;}
 insert(unit){if(!this.active(unit)||this.phased(unit))return;const keys=this.cellKeys(unit.x,unit.y,Math.round(unit.radius*fixed));this.keys.set(unit.id,keys);for(const key of keys){if(!this.cells.has(key))this.cells.set(key,new Set());this.cells.get(key).add(unit);}}
 refresh(){if(this.frame===this.match.frame)return;this.cells.clear();this.keys.clear();for(const unit of this.match.units.values())this.insert(unit);this.frame=this.match.frame;}
 update(unit){for(const key of this.keys.get(unit.id)??[])this.cells.get(key)?.delete(unit);this.keys.delete(unit.id);this.insert(unit);}
 blocked(unit,fromX,fromY,x,y,placing=false){
  if(this.phased(unit))return false;
  this.refresh();
  const radius=Math.round(unit.radius*fixed),dx=x-fromX,dy=y-fromY,length=dx*dx+dy*dy;
  const left=Math.min(x,fromX),right=Math.max(x,fromX),bottom=Math.min(y,fromY),top=Math.max(y,fromY);
  const minColumn=Math.floor((left-radius)/cellSize),maxColumn=Math.floor((right+radius)/cellSize);
  const minRow=Math.floor((bottom-radius)/cellSize),maxRow=Math.floor((top+radius)/cellSize);
  for(let row=minRow;row<=maxRow;row++)for(let column=minColumn;column<=maxColumn;column++){
   const occupants=this.cells.get(cellKey(column,row));
   if(!occupants)continue;
   for(const other of occupants){
    if(other===unit)continue;
    const span=radius+Math.round(other.radius*fixed),ox=other.x,oy=other.y;
    if(ox<=left-span||ox>=right+span||oy<=bottom-span||oy>=top+span)continue;
    const vx=ox-fromX,vy=oy-fromY,projection=vx*dx+vy*dy;
    if(!placing&&projection<=0)continue;
    const along=Math.min(length,projection);
    const gapX=(length?Math.round(fromX+dx*along/length):fromX)-ox;
    const gapY=(length?Math.round(fromY+dy*along/length):fromY)-oy;
    if(gapX*gapX+gapY*gapY<span*span&&!this.phased(other)&&this.active(other))return true;
   }
  }
  return false;
 }
 placeAtFountain(hero){
  if(this.match.playerTeams.length<=2)return;
  this.invalidate();
  const x=hero.x,y=hero.y;
  if(this.standable(hero,x,y))return;
  const enter=(dx,dy)=>{
   const px=x+dx*fixed,py=y+dy*fixed;
   if(!this.standable(hero,px,py))return false;
   hero.x=px;hero.y=py;
   this.update(hero);
   return true;
  };
  for(const offset of [48,-48,96,-96])if(enter(offset,-offset))return;
  for(let radius=32;radius<=128;radius+=32){
   for(let dy=-radius;dy<=radius;dy+=32)for(let dx=-radius;dx<=radius;dx+=32){
    if(Math.max(Math.abs(dx),Math.abs(dy))===radius&&enter(dx,dy))return;
   }
  }
 }
 standable(unit,x,y){
  if(!this.match.nav.walkable(x/fixed,y/fixed))return false;
  return !this.blocked(unit,x,y,x,y,true);
 }
 move(unit,x,y){
  if(!this.active(unit)){
   if(unit.pathingDisabled||this.match.blueprint(unit).movementType!=="fly"){unit.x=x;unit.y=y;return;}
   const startX=unit.x,startY=unit.y,dx=x-startX,dy=y-startY,length=Math.round(Math.hypot(dx,dy)),steps=Math.max(1,Math.ceil(length/(8*fixed)));for(let index=1;index<=steps;index++){const nextX=startX+Math.round(dx*index/steps),nextY=startY+Math.round(dy*index/steps);if(!this.match.nav.walkableFor(unit,nextX/fixed,nextY/fixed,this.match.blueprint(unit)))break;unit.x=nextX;unit.y=nextY;}return;
  }
  this.refresh();const startX=unit.x,startY=unit.y,dx=x-startX,dy=y-startY,length=Math.round(Math.hypot(dx,dy)),steps=Math.max(1,Math.ceil(length/(8*fixed))),budget=Math.ceil(length/steps),sign=unit.id%2?1:-1;
  for(let index=0;index<steps;index++){
   const gapX=x-unit.x,gapY=y-unit.y,gap=Math.round(Math.hypot(gapX,gapY));if(!gap)break;const step=Math.min(budget,gap),stepX=Math.round(gapX*step/gap),stepY=Math.round(gapY*step/gap);let moved=false;
   for(const side of [sign,-sign]){
    for(const [cosine,sine]of turns){
     if(!sine&&side!==sign)continue;
     const nextX=unit.x+Math.round((stepX*cosine-stepY*sine*side)/1024),nextY=unit.y+Math.round((stepX*sine*side+stepY*cosine)/1024);
     if(!this.match.nav.walkable(nextX/fixed,nextY/fixed)||this.blocked(unit,unit.x,unit.y,nextX,nextY))continue;
     unit.x=nextX;unit.y=nextY;moved=true;break;
    }if(moved)break;
   }
   if(!moved)break;
  }
  const moved=Math.round(Math.hypot(unit.x-startX,unit.y-startY)),left=Math.round(Math.hypot(x-unit.x,y-unit.y)),progress=length-left;
  if(length>0&&(moved<Math.floor(length/4)||progress<Math.floor(length/4))){unit.skillState??={};unit.skillState.bodyMotion??={blockedFrames:0,nextPath:0};unit.skillState.bodyMotion.blockedFrames++;}else if(unit.skillState?.bodyMotion)unit.skillState.bodyMotion.blockedFrames=0;
  this.update(unit);
 }

 routeAround(unit,point){
  const cell=16*fixed,radius=24,width=radius*2+1,start=radius*width+radius,originX=unit.x,originY=unit.y,gapX=point[0]-originX,gapY=point[1]-originY,gap=Math.round(Math.hypot(gapX,gapY)),span=Math.min(gap,320*fixed),goalX=gap?originX+Math.round(gapX*span/gap):originX,goalY=gap?originY+Math.round(gapY*span/gap):originY,goalColumn=Math.round((goalX-originX)/cell)+radius,goalRow=Math.round((goalY-originY)/cell)+radius;
  const queue=new OpenCells(),costs=new Map([[start,0]]),parents=new Map(),closed=new Set(),staticCells=new Map(),directions=[[1,0],[0,1],[-1,0],[0,-1],[1,1],[-1,1],[-1,-1],[1,-1]];queue.push(start,0);let end=-1,searched=0;
  while(queue.items.length&&searched++<2048){
   const current=queue.pop();if(closed.has(current))continue;closed.add(current);const column=current%width,row=Math.floor(current/width),x=originX+(column-radius)*cell,y=originY+(row-radius)*cell,dx=goalX-x,dy=goalY-y;
   if(dx*dx+dy*dy<=cell*cell){end=current;break;}
   for(const [dc,dr]of directions){
    const nextColumn=column+dc,nextRow=row+dr;if(nextColumn<0||nextColumn>=width||nextRow<0||nextRow>=width)continue;const next=nextRow*width+nextColumn;if(closed.has(next))continue;
    const cost=costs.get(current)+(dc&&dr?1414:1000);
    if(cost>=(costs.get(next)??0xffffffff))continue;
    const nx=originX+(nextColumn-radius)*cell,ny=originY+(nextRow-radius)*cell;if(!staticCells.has(next))staticCells.set(next,this.match.nav.walkable(nx/fixed,ny/fixed));if(!staticCells.get(next)||this.blocked(unit,x,y,nx,ny))continue;
    costs.set(next,cost);parents.set(next,current);const gx=Math.abs(nextColumn-goalColumn),gy=Math.abs(nextRow-goalRow),estimate=Math.min(gx,gy)*1414+Math.abs(gx-gy)*1000;queue.push(next,cost+estimate);
   }
  }
  if(end<0||end===start)return [];const route=[];for(let current=end;current!==start;current=parents.get(current))route.push([originX+(current%width-radius)*cell,originY+(Math.floor(current/width)-radius)*cell]);return route.reverse();
 }

 repath(unit){
  if(!unit.pathingDisabled&&this.match.nav.epoch>0&&unit.cursor<unit.route.length&&unit.skillState?.bodyMotion?.pathingEpoch!==this.match.nav.epoch){unit.skillState??={};unit.skillState.bodyMotion??={blockedFrames:0,nextPath:0};const motion=unit.skillState.bodyMotion,goal=unit.route.at(-1);motion.pathingEpoch=this.match.nav.epoch;motion.blockedFrames=0;unit.route=this.match.nav.routeFor(unit,goal[0]/fixed,goal[1]/fixed,this.match.blueprint(unit));unit.cursor=0;return;}
  const motion=unit.skillState?.bodyMotion;if(!this.active(unit)||!motion||motion.blockedFrames<6||motion.nextPath>this.match.frame||unit.cursor>=unit.route.length)return;
  motion.nextPath=this.match.frame+15;let point=[unit.x,unit.y],budget=192*fixed,index=unit.cursor;
  for(;index<unit.route.length;index++){const next=unit.route[index],dx=next[0]-point[0],dy=next[1]-point[1],gap=Math.round(Math.hypot(dx,dy));if(gap>=budget&&gap>0){point=[point[0]+Math.round(dx*budget/gap),point[1]+Math.round(dy*budget/gap)];break;}point=next;budget-=gap;}
  index=Math.min(index,unit.route.length-1);let goal=this.standable(unit,...point)?point:null;
  for(let radius=16*fixed;radius<=96*fixed&&!goal;radius+=16*fixed)for(const [dx,dy]of [[1,0],[0,1],[-1,0],[0,-1],[1,1],[-1,1],[-1,-1],[1,-1]]){const candidate=[point[0]+dx*radius,point[1]+dy*radius];if(this.standable(unit,...candidate)){goal=candidate;break;}}
  if(!goal)return;const route=this.routeAround(unit,goal);if(!route.length)return;unit.route=[...route,...unit.route.slice(index)];unit.cursor=0;motion.blockedFrames=0;
 }
}
