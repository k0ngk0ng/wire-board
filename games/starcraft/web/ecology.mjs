import {catalog,fixedScale} from "../shared/catalog.mjs";

const directions=[[1,1],[0,1],[-1,1],[1,0],[-1,0],[1,-1],[0,-1],[-1,-1]];
export class ClassicEcology{
 constructor(images,data){
  this.images=images;this.data=data;let seed=1161;const random=()=>{seed=(Math.imul(seed,22695477)+1)>>>0;return seed>>>16&32767;};this.variants=Array.from({length:256*256},()=>random()%100<4?6+random()%7:random()%6);
 }
 draw(context,game,camera,width,height,record=true,actor=0){
  const result=[],map=game.map,grid=game.knownCreep[actor],seen=game.visibility[actor],size=32*camera.zoom,left=Math.max(0,Math.floor((camera.x-width/(2*camera.zoom))/32)),right=Math.min(map.width,Math.ceil((camera.x+width/(2*camera.zoom))/32)),top=Math.max(0,Math.floor((camera.y-height/(2*camera.zoom))/32)),bottom=Math.min(map.height,Math.ceil((camera.y+height/(2*camera.zoom))/32));
  if(!game.ecology.creep.some(Boolean)&&!grid.some(Boolean))return result;
  const has=(x,y)=>x>=0&&y>=0&&x<map.width&&y<map.height&&Boolean(seen.has(y*map.width+x)?game.ecology.creep[y*map.width+x]:grid[y*map.width+x]);
  for(let y=top;y<bottom;y++)for(let x=left;x<right;x++){
   const at=y*map.width+x,interior=has(x,y);let entry,frame;
   if(interior){entry=this.data.tiles;frame=this.variants[at];}
   else{let mask=0;for(const [index,[dx,dy]]of directions.entries())if(has(x+dx,y+dy))mask|=1<<index;const value=this.data.edgeFrames[mask];if(!value)continue;entry=this.data.edges;frame=value-1;}
   const [sx,sy]=entry.frames[frame],px=(x*32-camera.x)*camera.zoom+width/2,py=(y*32-camera.y)*camera.zoom+height/2;context.drawImage(this.images[entry.image],sx,sy,32,32,px,py,size,size);
   if(record)result.push({at,kind:interior?"interior":"edge",frame,x:px,y:py,visible:seen.has(at)});
  }
  return result;
 }
 damage(game,unit,frame){
  const data=this.data.damage[unit.kind];if(!data||unit.remaining)return [];
  const base=data.offsets[0].map((point,slot)=>({point,slot})).filter(entry=>entry.point[0]!==127||entry.point[1]!==127),count=base.length;if(!count)return [];
  const max=catalog[unit.kind].hp*fixedScale,third=Math.floor(max/3),twoThirds=max-third,per=Math.max(1,Math.floor(twoThirds/(count*2+1))),state=Math.max(0,Math.min(count*2,Math.trunc((unit.hp-twoThirds%per-third-1)/per))),missing=count*2-state,offsets=data.offsets[frame]??data.offsets[0],result=[];
  for(let index=0;index<count&&index*2<missing;index++){
   const slot=base[(index+unit.id)%count].slot,offset=offsets[slot];if(!offset||offset[0]===127&&offset[1]===127)continue;
   const imageId=(missing>=index*2+2?472:450)+slot,trace=this.data.flames[imageId],age=(game.frame+unit.id*3+slot*7)%trace.delay,frameIndex=trace.frames.findLast(entry=>entry.at<=age)?.frame??0;
   result.push({slot,imageId,weapon:"damage-"+imageId,frameIndex,x:unit.x+offset[0]*fixedScale,y:unit.y+offset[1]*fixedScale,heading:0});
  }
  return result;
 }
}
