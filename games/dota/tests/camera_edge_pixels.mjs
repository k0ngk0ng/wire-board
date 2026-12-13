import {Vector2,Vector3,Raycaster}from "three";

const terrainRanges=new WeakMap();

function bounds(terrain){
 if(terrainRanges.has(terrain))return terrainRanges.get(terrain);
 const [left,bottom]=terrain.environment.centerOffset;
 let low=Infinity,high=-Infinity;
 for(const mesh of terrain.group.children){
  const positions=mesh.geometry.attributes.position;
  for(let i=0;i<positions.count;i++){
   low=Math.min(low,positions.getZ(i));high=Math.max(high,positions.getZ(i));
  }
 }
 const box={left,bottom,right:left+128*terrain.columns,top:bottom+128*terrain.rows,low,high};
 terrainRanges.set(terrain,box);
 return box;
}

export function cameraExterior(world,buffer,width,height){
 const {camera,terrain}=world,{left,right,bottom,top,low,high}=bounds(terrain);
 const exterior=new Uint8Array(width*height),start=new Int32Array(height),end=new Int32Array(height);
 const ray=new Vector3(),eye=camera.position;
 for(let y=0;y<height;y++){
  ray.set(1,(2*y+1)/height-1,0).unproject(camera).sub(eye);
  for(const z of [low,high]){
   const scale=(z-eye.z)/ray.z,worldY=eye.y+scale*ray.y;
   const xScale=width/(2*scale*ray.x);
   if(worldY<bottom||worldY>top||scale<=0){start[y]=width;break;}
   start[y]=Math.max(start[y],Math.ceil((left-eye.x)*xScale+width/2-.5));
   end[y]=Math.max(end[y],Math.ceil((eye.x-right)*xScale+width/2-.5));
  }
 }
 const pending=[];
 function visit(x,y){
  const index=y*width+x;
  if(x<0||x>=width||y<0||y>=height||exterior[index]||buffer[index*4+3]||x>=start[y]&&x<width-end[y])return;
  exterior[index]=1;
  pending.push(index);
 }
 for(let y=0;y<height;y++){visit(0,y);visit(width-1,y);}
 for(let x=0;x<width;x++){visit(x,0);visit(x,height-1);}
 while(pending.length){
  const index=pending.pop(),x=index%width,y=Math.floor(index/width);
  visit(x-1,y);visit(x+1,y);visit(x,y-1);visit(x,y+1);
  visit(x-1,y-1);visit(x+1,y-1);visit(x-1,y+1);visit(x+1,y+1);
 }
 const cursor=new Vector2(),caster=new Raycaster();
 for(let y=0;y<height;y++)for(let x=0;x<width;x++){
  const i=y*width+x;
  if(buffer[4*i+3]||exterior[i]||x>=start[y]&&x<width-end[y])continue;
  caster.setFromCamera(cursor.set((2*x+1)/width-1,(2*y+1)/height-1),camera);
  if(!caster.intersectObjects(terrain.group.children,false).length)exterior[i]=1;
 }
 return exterior;
}
