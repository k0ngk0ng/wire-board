import {cameraExterior}from "./camera_edge_pixels.mjs";

function placeCamera(x,y,distance){
 world.distance=distance;
 world.cameraTarget=[x,y];
 world.updateCamera();
}

function cameraInfo(){
 const [x,y]=world.cameraTarget;
 const eye=world.camera.position;
 const axis=world.frameWidth*(1-world.camera.projectionMatrix.elements[8])/2;
 const ground=world.groundAt(axis,600);
 return {
  center:[x,y],axis,distance:world.distance,fov:world.camera.fov,aspect:world.camera.aspect,zoom:world.camera.zoom,
  eye:[eye.x,eye.y,eye.z],angle:Math.acos(Math.max(-1,Math.min(1,(y-eye.y)/world.distance)))*180/Math.PI,
  groundError:Math.hypot(x-ground.x,y-ground.y),height:world.height(x,y),
 };
}

function borderPixels(renderer,target,buffer){
 renderer.setRenderTarget(target);
 renderer.setViewport(0,0,target.width,target.height);
 renderer.setScissorTest(false);
 renderer.setClearColor(0x00ffef,0);
 renderer.clear();
 renderer.render(world.terrain.group,world.camera);
 renderer.readRenderTargetPixels(target,0,0,target.width,target.height,buffer);
 const {width,height}=target;
 const outer=cameraExterior(world,buffer,width,height);
 const edges=[0,0,0,0];
 let empty=0,uncovered=0,external=0;
 const {columns,rows,environment}=world.terrain;
 const [left,bottom]=environment.centerOffset;
 let closest=null;
 for(let i=3;i<buffer.length;i+=4)if(buffer[i]===0){
  if(outer[i>>2]){external++;continue;}
  empty++;
  const x=(i>>2)%width,y=Math.floor(i/(4*width));
  if(x===0)edges[0]++;
  if(y===0)edges[1]++;
  if(x===width-1)edges[2]++;
  if(y===height-1)edges[3]++;
  const p=world.groundAt((x+0.5)*world.frameWidth/width,1200-(y+0.5)*1200/height,true);
  const margin=Math.min(p.x-left,left+columns*128-p.x,p.y-bottom,bottom+rows*128-p.y);
  if(!closest||margin<closest.margin)closest={x:p.x,y:p.y,z:p.z,margin};
  if(margin<=0)uncovered++;
 }
 return {empty,edges,closest,uncovered,external};
}

function cameraViews(){
 const values=[
  ["middle",0,0],["initial",-7000,6500],["southwest",-8192,-8192],["southeast",8192,-8192],
  ["northwest",-8192,8192],["northeast",8192,8192],["north",0,8192],["south",0,-8192],
  ["west",-8192,0],["east",8192,0],["southSpawn",-6864,-6784],["northSpawn",6400,6096],
 ];
 for(const building of world.battle.data.fountains)values.push(["well"+building.id,...building.xy,true]);
 for(const object of world.objects)if(object.seller||object.isTavern)values.push([object.sourceId,object.x,object.y,true]);
 return values;
}

function cameraSweep(distance,extra){
 const renderer=world.renderer,prior=renderer.getRenderTarget(),clear=renderer.getClearColor(new THREE.Color()),alpha=renderer.getClearAlpha();
 const viewport=renderer.getViewport(new THREE.Vector4()),scissor=renderer.getScissor(new THREE.Vector4()),test=renderer.getScissorTest();
 const size=extra?100:Math.max(1,Math.round(world.canvas.width/4));
 const target=new THREE.WebGLRenderTarget(size*4,Math.max(1,Math.round(size*4/world.camera.aspect)));
 const rgba=new Uint8Array(target.width*target.height*4);
 const views=cameraViews(),records=[];
 if(extra)for(let point=-7808;point<=7808;point+=256){
  for(const [edge,x,y]of [["W",-9000,point],["E",9000,point],["S",point,-9000],["N",point,9000]])views.push([edge+point,x,y]);
 }
 for(const delta of [-1,0,1]){
  for(const [edge,x,y]of [["left",-7040+delta,0],["right",7040+delta,0],["bottom",0,-7680+delta],["top",0,7168+delta]])views.push([edge+delta,x,y]);
 }
 const before=stream.state.checksum();
 try{
  for(const [id,x,y,critical]of views){
   placeCamera(x,y,distance);
   const camera=cameraInfo();
   const spot=world.project({x,y},0);
   const screen=world.clientPoint(...spot);
   const logical=world.framePoint(Math.round(screen.x),Math.round(screen.y));
   const hit=critical&&world.containsFramePoint(logical)?world.pick(logical.x,logical.y):null;
   const uncovered=borderPixels(renderer,target,rgba);
   if(extra&&uncovered.empty){
    const nativeSize=new THREE.WebGLRenderTarget(world.canvas.width,world.canvas.height);
    try{
     const pixels=new Uint8Array(nativeSize.width*nativeSize.height*4);
     uncovered.display={width:nativeSize.width,height:nativeSize.height,...borderPixels(renderer,nativeSize,pixels)};
    }finally{nativeSize.dispose();}
   }
   const mini=world.battle.minimapView,polygon=mini.footprint(mini.bounds(stream.state)).clippedMapFixed;
   const clipped=polygon.length>=3&&polygon.every(point=>point.every(n=>n>=0&&n<=65536));
   const area=Math.abs(polygon.reduce((sum,[a,b],i)=>sum+a*polygon[(i+1)%polygon.length][1]-b*polygon[(i+1)%polygon.length][0],0));
   world.updateCamera();
   const shift=Math.hypot(world.cameraTarget[0]-camera.center[0],world.cameraTarget[1]-camera.center[1]);
   records.push({id,clipped,area,point:[x,y],camera,critical:Boolean(critical),spot,pick:hit?.sourceId??null,shift,...uncovered});
  }
 }finally{
  renderer.setRenderTarget(prior);
  renderer.setViewport(viewport);
  renderer.setScissor(scissor);
  renderer.setScissorTest(test);
  renderer.setClearColor(clear,alpha);
  target.dispose();
 }
 if(stream.state.checksum()!==before)throw Error("Camera sweep changed the simulation");
 return {width:target.width,height:target.height,checksum:before,records};
}

function zoomAndPan(){
 placeCamera(-960,832,1650);
 const screen=[world.frameWidth/2+70,540],before=world.groundAt(...screen);
 world.zoomAt(...screen,0.85);
 const after=world.groundAt(...screen),delta=before.distanceTo(after);
 world.zoomAt(world.frameWidth/2,600,0.01);
 const minimum=world.distance;
 world.zoomAt(world.frameWidth/2,600,100);
 const maximum=world.distance;
 world.panByPixels(100000,-100000);
 const first=cameraInfo();
 for(let i=0;i<10;i++)world.panByPixels(100,-100);
 const second=cameraInfo();
 world.panByPixels(-50,50);
 const inward=cameraInfo();
 return {minimum,maximum,delta,first,second,inward};
}

async function cameraFrame(id,distance){
 const row=cameraViews().find(view=>view[0]===id);
 if(!row)throw Error("Missing camera view "+id);
 placeCamera(row[1],row[2],distance);
 sync();
 await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
 const point=clientPoint(row[1],row[2],0);
 return {id,camera:cameraInfo(),point,pick:window.dota.inspectPick(...point),layout:window.dota.inspectLayout()};
}

async function outsideClick(){
 placeCamera(-7040,0,3000);
 const rgba=new Uint8Array(4),gl=world.renderer.getContext();
 for(let i=0;i<2;i++)await new Promise(resolve=>requestAnimationFrame(()=>{
  gl.readPixels(Math.floor(world.canvas.width/16),Math.floor(world.canvas.height*7/12),1,1,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
  resolve();
 }));
 const point=world.clientPoint(world.frameWidth/16,500);
 const raw=world.groundAt(world.frameWidth/16,500,true);
 return {rgba:[...rgba],client:[Math.round(point.x),Math.round(point.y)],raw:[raw.x,raw.y],outside:!world.groundAt(world.frameWidth/16,500)};
}

window.cameraBoundsProbe={outsideClick,info:cameraInfo,frame:cameraFrame,sweep:cameraSweep,zoomAndPan};
