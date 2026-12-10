import *as THREE from "three";
import {DotaAssets}from "../web/assets.mjs";
import {NativeModels}from "../web/model.mjs";

const assets=new DotaAssets(await(await fetch("/manifest.json")).json());
await assets.prepare();
const records=await(await fetch("/models.json")).json();
const renderer=new THREE.WebGLRenderer({canvas:document.querySelector("canvas"),antialias:true,preserveDrawingBuffer:true});
renderer.setPixelRatio(1);renderer.setSize(1100,760);renderer.setClearColor(0x26352b);renderer.outputColorSpace=THREE.SRGBColorSpace;
const camera=new THREE.PerspectiveCamera(40,1100/760,1,5000);camera.up.set(0,0,1);camera.position.set(480,-720,600);camera.lookAt(0,0,120);
const snapshots=new Map();
window.towerPose={
 async render(index,alternate,staticMode,birth=false){
  const factory=new NativeModels(assets),scene=new THREE.Scene();scene.add(new THREE.AmbientLight(0xffffff,1.1));
  const sun=new THREE.DirectionalLight(0xffefdc,1.15);sun.position.set(-3000,-5000,8000);scene.add(sun);
  const plane=new THREE.Mesh(new THREE.PlaneGeometry(2000,2000),new THREE.MeshLambertMaterial({color:0x36492a}));scene.add(plane);
  const path=records[index].path;
  const instance=staticMode?factory.createStatic(path,0,{},null,alternate?["alternate"]:[]):factory.create(path,0);
  if(!staticMode){
   instance.alternate=alternate;instance.sequence(/^stand\b/i);
   if(birth){instance.sequenceIndex=instance.source.model.sequences.findIndex(sequence=>/^birth\b/i.test(sequence.name));const interval=instance.source.model.sequences[instance.sequenceIndex].interval;instance.effectOneShot=true;instance.elapsed=interval[1]-interval[0];}
   instance.updateAnimation(0,camera);scene.add(instance);
  }
  else factory.attachStatic(scene);
  scene.updateMatrixWorld(true);factory.updateStatic(camera,1,0,{});renderer.render(scene,camera);
  const pixels=new Uint8Array(1100*760*4),gl=renderer.getContext();gl.readPixels(0,0,1100,760,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  const key=index+":"+alternate+":"+staticMode+(birth?":birth":"");snapshots.set(key,pixels);
  return {key,sequence:staticMode?factory.inspectStatic(path).sequence:instance.source.model.sequences[instance.sequenceIndex].name};
 },
 difference(left,right){const a=snapshots.get(left),b=snapshots.get(right);let pixels=0,total=0;for(let i=0;i<a.length;i+=4){const delta=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));if(delta>8)pixels++;total+=delta;}return {pixels,total};},
 async pair(index){
  const canvas=document.createElement("canvas");canvas.width=2200;canvas.height=800;const context=canvas.getContext("2d");
  context.fillStyle="#26352b";context.fillRect(0,0,2200,800);context.fillStyle="white";context.font="24px sans-serif";context.fillText("Original MDX: Stand",30,30);context.fillText("Original MDX: Alternate",1130,30);
  await window.towerPose.render(index,false,false);context.drawImage(renderer.domElement,0,40);
  await window.towerPose.render(index,true,false);context.drawImage(renderer.domElement,1100,40);return canvas.toDataURL("image/png").split(",")[1];
 },
};
document.body.dataset.ready="true";
