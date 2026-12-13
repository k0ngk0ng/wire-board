const cell=128;
const pitch=56*Math.PI/180;
const normalDistance=1650;

function clamp(value,low,high){
 return Math.max(low,Math.min(high,value));
}

function readBounds(terrain){
 const info=terrain.map.get("war3map.w3i").bytes();
 const fields=new DataView(info.buffer,info.byteOffset,info.byteLength);
 let offset=fields.getInt32(0,true)>27?28:12;
 for(let index=0;index<4;index++){
  offset=info.indexOf(0,offset)+1;
  if(!offset)throw Error("原版地图镜头边界缺失");
 }
 const values=Array.from({length:8},(_,index)=>fields.getFloat32(offset+index*4,true));
 const [left,bottom,right,top]=values;
 if(!values.every(Number.isFinite)||left>=right||bottom>=top||values[4]!==left||values[5]!==top||values[6]!==right||values[7]!==bottom)throw Error("原版地图镜头边界无效");
 return {left,bottom,right,top};
}

export function cameraBounds(terrain){
 const [left,bottom]=terrain.environment.centerOffset;
 const {columns,rows,surfaceZ}=terrain,width=columns+1;
 const west=new Float32Array(rows),east=new Float32Array(rows);
 for(let i=0;i<rows;i++){
  const index=i*width;
  west[i]=Math.min(surfaceZ[index],surfaceZ[index+width]);
  east[i]=Math.min(surfaceZ[index+columns],surfaceZ[index+width+columns]);
 }
 return {
  native:readBounds(terrain),left,bottom,right:left+columns*cell,top:bottom+rows*cell,west,east,
  southLow:Math.min(...surfaceZ.subarray(0,width)),southHigh:Math.max(...surfaceZ.subarray(0,width)),north:Math.min(...surfaceZ.subarray(rows*width)),
 };
}

function cameraPitch(bounds,x,distance,horizontal,vertical){
 if(distance<=normalDistance)return pitch;
 const extra=vertical/(Math.tan(pitch)-vertical);
 const half=horizontal*distance;
 const edge=Math.min(x-bounds.left,bounds.right-x);
 const mix=clamp((half*(1+2*extra)-edge)/(half*extra),0,1);
 const steep=Math.atan(vertical*(1+distance/(normalDistance*extra)));
 return pitch+(steep-pitch)*mix*mix*(3-2*mix);
}

function sideDepth(edge,origin,y,z,distance,sine,cosine,vertical){
 let farthest=0;
 for(let i=0;i<edge.length;i++){
  const lower=origin+i*cell-y;
  const elevation=edge[i]-z;
  const upper=Math.min(lower+cell,(distance*vertical-elevation*(cosine+sine*vertical))/(sine-cosine*vertical));
  if(upper>=lower)farthest=Math.max(farthest,distance+cosine*upper-sine*elevation);
 }
 return farthest;
}

export function boundedCamera(terrain,bounds,point,distance,camera){
 const vertical=Math.tan(camera.fov*Math.PI/360)/camera.zoom;
 const full=vertical*camera.aspect,horizontal=vertical*Math.min(camera.aspect,4/3);
 let x=clamp(point[0],bounds.native.left,bounds.native.right);
 let y=clamp(point[1],bounds.native.bottom,bounds.native.top);
 for(let index=0;index<12;index++){
  const angle=cameraPitch(bounds,x,distance,horizontal,vertical);
  const z=terrain.height(x,y),sine=Math.sin(angle),cosine=Math.cos(angle);
  const north=(distance*vertical+(z-bounds.north)*(cosine+sine*vertical))/(sine-cosine*vertical);
  const southEdge=cosine>=sine*vertical?bounds.southHigh:bounds.southLow;
  const south=(distance*vertical+(southEdge-z)*(cosine-sine*vertical))/(sine+cosine*vertical);
  const nextY=clamp(y,bounds.bottom+south+1,bounds.top-north-1);
  const west=sideDepth(bounds.west,bounds.bottom,nextY,z,distance,sine,cosine,vertical)*horizontal;
  const east=sideDepth(bounds.east,bounds.bottom,nextY,z,distance,sine,cosine,vertical)*horizontal;
  const nextX=clamp(x,bounds.left+west+1,bounds.right-east-1);
  if(x===nextX&&y===nextY)break;
  x=nextX;
  y=nextY;
 }
 const z=terrain.height(x,y),angle=cameraPitch(bounds,x,distance,horizontal,vertical);
 if(full<=horizontal)return {x,y,z,angle,offset:0};
 const sine=Math.sin(angle),cosine=Math.cos(angle);
 const west=sideDepth(bounds.west,bounds.bottom,y,z,distance,sine,cosine,vertical);
 const east=sideDepth(bounds.east,bounds.bottom,y,z,distance,sine,cosine,vertical);
 const left=west?(x-bounds.left-1)/west:full;
 const right=east?(bounds.right-x-1)/east:full;
 const margin=full-horizontal;
 const half=(bounds.right-bounds.left)/2;
 const edge=Math.min(x-bounds.left,bounds.right-x);
 const start=Math.min(half/2,horizontal*distance*2.5);
 const length=Math.min(half-start,Math.max(2*horizontal,3*margin)*distance);
 const weight=clamp((start+length-edge)/length,0,1);
 const shift=margin*weight*weight*(3-2*weight)*(x-bounds.left<bounds.right-x?1:-1);
 const offset=clamp(shift,full-left,right-full)/(2*full);
 return {x,y,z,angle,offset};
}
