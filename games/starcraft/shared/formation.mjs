import {catalog,tileSize,squareDistance,isHidden,isFlying} from "./catalog.mjs";
import {terrainFree,tileIndex} from "./pathing.mjs";

function assign(units,slots){
 const count=units.length,costs=units.map(unit=>slots.map(slot=>squareDistance(unit,slot))),rowPotential=Array(count+1).fill(0),columnPotential=Array(count+1).fill(0),matched=new Int32Array(count+1),previous=new Int32Array(count+1);
 for(let row=1;row<=count;row++){
  matched[0]=row;let column=0;
  const minimum=Array(count+1).fill(Number.MAX_SAFE_INTEGER),used=Array(count+1).fill(false);
  do{
   used[column]=true;const currentRow=matched[column];let delta=Number.MAX_SAFE_INTEGER,nextColumn=0;
   for(let next=1;next<=count;next++)if(!used[next]){
    const cost=costs[currentRow-1][next-1]-rowPotential[currentRow]-columnPotential[next];
    if(cost<minimum[next]){minimum[next]=cost;previous[next]=column;}
    if(minimum[next]<delta){delta=minimum[next];nextColumn=next;}
   }
   for(let next=0;next<=count;next++)if(used[next]){rowPotential[matched[next]]+=delta;columnPotential[next]-=delta;}else minimum[next]-=delta;
   column=nextColumn;
  }while(matched[column]);
  do{const next=previous[column];matched[column]=matched[next];column=next;}while(column);
 }
 return new Map(Array.from({length:count},(value,index)=>[units[matched[index+1]-1].id,slots[index]]));
}
export function formationDestinations(game,units,destination){
 const selected=new Set(units.map(unit=>unit.id)),ground=units.filter(unit=>!isFlying(unit)).sort((a,b)=>a.id-b.id),result=new Map(units.filter(unit=>isFlying(unit)).map(unit=>[unit.id,{...destination,precise:true}]));
 if(!ground.length)return result;
 const formationKey=[...selected].sort((a,b)=>a-b).join(","),decorate=point=>({...point,precise:true,formation:true,anchorX:destination.x,anchorY:destination.y,formationKey});
 if(ground.every(unit=>unit.order?.type==="stop"&&unit.settledMove?.formationKey===formationKey&&unit.settledMove.anchorX===destination.x&&unit.settledMove.anchorY===destination.y&&unit.x===unit.settledMove.x&&unit.y===unit.settledMove.y)){
  for(const unit of ground)result.set(unit.id,decorate({x:unit.x,y:unit.y}));
  return result;
 }
 const radius=Math.max(...ground.map(unit=>catalog[unit.kind].radius)),blocked=game.blockedTiles(),span=4*tileSize,columns=Math.ceil(game.map.width/4),cells=new Map();let maximumRadius=0;
 function insert(point,clearance){
  const key=Math.floor(point.y/span)*columns+Math.floor(point.x/span);let cell=cells.get(key);
  if(!cell){cell=[];cells.set(key,cell);}cell.push({x:point.x,y:point.y,clearance});
 }
 for(const object of game.objects){
  if(object.hp<=0||isHidden(object)||object.burrowed||selected.has(object.id)||isFlying(object)||!catalog[object.kind].solid)continue;
  const otherRadius=catalog[object.kind].radius;maximumRadius=Math.max(maximumRadius,otherRadius);insert(object,radius+otherRadius);
  if(object.actor===ground[0].actor&&object.order?.formation&&["move","attack-move"].includes(object.order.type))insert(object.order,radius+otherRadius);
 }
 function available(point){
  if(point.x-radius<0||point.y-radius<0||point.x+radius>=game.map.width*tileSize||point.y+radius>=game.map.height*tileSize||!terrainFree(game.map,point.x,point.y)||blocked[tileIndex(game.map,point.x,point.y)])return false;
  const reach=radius+maximumRadius;
  for(let y=Math.floor((point.y-reach)/span);y<=Math.floor((point.y+reach)/span);y++)for(let x=Math.floor((point.x-reach)/span);x<=Math.floor((point.x+reach)/span);x++)for(const obstacle of cells.get(y*columns+x)??[])if(squareDistance(point,obstacle)<obstacle.clearance*obstacle.clearance)return false;
  return true;
 }
 if(ground.length===1&&available(destination)){result.set(ground[0].id,decorate(destination));return result;}
 const center={x:Math.floor(destination.x/tileSize)*tileSize+tileSize/2,y:Math.floor(destination.y/tileSize)*tileSize+tileSize/2},step=Math.max(tileSize,Math.ceil(radius*2/tileSize)*tileSize),slots=[];
 for(let ring=0;ring<=12;ring++){
  for(let y=-ring;y<=ring;y++)for(let x=-ring;x<=ring;x++){
   if(ring&&Math.abs(x)!==ring&&Math.abs(y)!==ring)continue;
   const point={x:center.x+x*step,y:center.y+y*step};if(available(point))slots.push(point);
  }
  if(slots.length>=ground.length)break;
 }
 slots.sort((a,b)=>squareDistance(a,destination)-squareDistance(b,destination)||a.y-b.y||a.x-b.x);
 if(slots.length>=ground.length)for(const [id,point]of assign(ground,slots.slice(0,ground.length)))result.set(id,decorate(point));
 else for(let index=0;index<ground.length;index++)result.set(ground[index].id,decorate(slots[index]??destination));
 return result;
}
