const cell=128;
const pitch=56*Math.PI/180;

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
 if(!values.every(Number.isSafeInteger)||left>=right||bottom>=top||values[4]!==left||values[5]!==top||values[6]!==right||values[7]!==bottom)throw Error("原版地图镜头边界无效");
 return {left,bottom,right,top};
}

export function cameraBounds(terrain){
 const [left,bottom]=terrain.environment.centerOffset;
 return {native:readBounds(terrain),left,bottom,right:left+terrain.columns*cell,top:bottom+terrain.rows*cell};
}

export function boundedCamera(terrain,bounds,point){
 const x=clamp(point[0],bounds.native.left,bounds.native.right);
 const y=clamp(point[1],bounds.native.bottom,bounds.native.top);
 return {x,y,z:terrain.height(x,y),angle:pitch};
}
