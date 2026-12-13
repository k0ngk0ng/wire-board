import * as THREE from "three";
import {DotaAssets}from "../web/assets.mjs";
import {NativeModels}from "../web/model.mjs";
import {DotaWorld}from "../web/world.mjs";
import {cameraExterior}from "./camera_edge_pixels.mjs";
import {cameraBounds}from "../web/camera-bounds.mjs";
import {DotaTerrain}from "../web/terrain.mjs";

const canvas=document.querySelector("canvas");
const renderer=new THREE.WebGLRenderer({canvas,alpha:true,antialias:false,preserveDrawingBuffer:true});
renderer.outputColorSpace=THREE.SRGBColorSpace;
renderer.setSize(960,720);
renderer.setClearColor(0,0);
const camera=new THREE.PerspectiveCamera(50,4/3,16,16000);
camera.up.set(0,0,1);
const targets=new Map();
function surface(width,height){
 const key=width+"x"+height;
 if(!targets.has(key))targets.set(key,{target:new THREE.WebGLRenderTarget(width,height),buffer:new Uint8Array(width*height*4)});
 return targets.get(key);
}

try{
 const manifest=await(await fetch("/manifest.json")).json();
 const assets=new DotaAssets(manifest);
 await assets.prepare();
 const scene=await(await fetch("/scene.json")).json(),bytes=await(await fetch("/scene.w3x")).arrayBuffer();
 const models=new NativeModels(assets);
 const terrain=new DotaTerrain(assets,models,bytes,scene.ramps);
 terrain.buildWater(scene.water);
 const water=terrain.group.children.find(mesh=>mesh.material===terrain.waterMaterial);
 const world=Object.assign(Object.create(DotaWorld.prototype),{camera,terrain,cameraRevision:0,cameraBounds:cameraBounds(terrain)});
 const place=(x,y,distance)=>{
  world.distance=distance;
  world.cameraTarget=[x,y];
  world.updateCamera();
 };
 function draw(view){
  const [name,x,y,distance,width,height]=view;
  place(x,y,distance);
  const {target,buffer}=surface(width,height);
  const result={name,x,y,distance,width,height,center:world.cameraTarget};
  renderer.setRenderTarget(target);
  try{
   for(const layer of ["dry","water"]){
    water.visible=layer==="water";
    renderer.render(terrain.group,camera);
    renderer.readRenderTargetPixels(target,0,0,width,height,buffer);
    const exterior=cameraExterior(world,buffer,width,height);
    let empty=0,edge=0,maxRun=0,run=0,offMap=0,first=null;
    for(let i=3;i<buffer.length;i+=4){
     if(buffer[i]!==0){run=0;continue;}
     if(exterior[i>>2]){offMap++;run=0;continue;}
     const u=(i>>2)%width,v=Math.floor((i>>2)/width);
     if(!first){
      const p=world.groundAt((u+0.5)*1600/width,1200-(v+0.5)*1200/height,true);
      first={pixel:[u,height-v-1],world:[p.x,p.y,p.z].map(Math.round)};
     }
     empty++;
     if(u===0)run=0;
     run++;
     maxRun=Math.max(maxRun,run);
     if(!u||!v||u===width-1||v===height-1)edge++;
    }
    result[layer]={offMap,empty,edge,maxRun,first,calls:renderer.info.render.calls};
   }
  }finally{
   water.visible=true;
   renderer.setRenderTarget(null);
  }
  return result;
 }
 async function scan(views){
  const samples=[];
  for(const view of views){
   samples.push(draw(view));
   if(samples.length%10===0)await new Promise(resolve=>setTimeout(resolve,8));
  }
  return samples;
 }
 function display(view){
  const result=draw(view);
  renderer.render(terrain.group,camera);
  return result;
 }
 window.terrainGaps={scan,display,info:()=>({models:models.models.size,resources:assets.bytes.size,unresolved:[...assets.unresolved],steps:terrain.steps.reduce((sum,n)=>sum+n),transitions:terrain.transitions.length,entrances:terrain.entrances.reduce((sum,n)=>sum+n),water:terrain.waterCovered.reduce((sum,n)=>sum+n)})};
 document.body.dataset.ready="1";
}catch(error){
 document.body.dataset.failed=String(error);
 throw error;
}
