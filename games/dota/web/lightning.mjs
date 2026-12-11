import * as THREE from "three";
import {fixed}from "../shared/navigation.mjs";

const from=new THREE.Vector3(),to=new THREE.Vector3(),direction=new THREE.Vector3(),side=new THREE.Vector3(),normal=new THREE.Vector3(),point=new THREE.Vector3(),cameraDirection=new THREE.Vector3();
const noise=(seed,index,frame)=>{
 let value=Math.imul(seed^index,1597334677)^Math.imul(frame+1,3812015801);
 value^=value>>>16;value=Math.imul(value,2246822519);value^=value>>>13;
 return (value>>>0)/2147483648-1;
};

export class NativeLightning{
 constructor(world){this.world=world;this.links=new Map();this.frame=-1;this.time=0;}

 create(definition){
  const settings=definition.settings,map=this.world.models.texture(definition.texture,1);
  if(!map)return null;
  const color=settings.color;
  const material=new THREE.MeshBasicMaterial({map,color:new THREE.Color(color[0]/255,color[1]/255,color[2]/255),opacity:color[3]/255,transparent:true,blending:THREE.AdditiveBlending,side:THREE.DoubleSide,depthWrite:false,toneMapped:false});
  const mesh=new THREE.Mesh(new THREE.BufferGeometry(),material);mesh.frustumCulled=false;mesh.renderOrder=12;mesh.userData.nativeLightning=true;
  const link={kind:"lightning",mesh,key:definition.key,definition,segments:0,painted:-1,seed:2166136261};
  for(const letter of definition.key)link.seed=Math.imul(link.seed^letter.charCodeAt(0),16777619)>>>0;
  mesh.onAfterRender=()=>{link.painted=this.world.frame;};
  this.world.scene.add(mesh);this.geometry(link);return link;
 }

 release(link){this.world.scene.remove(link.mesh);link.mesh.geometry.dispose();link.mesh.material.dispose();}

 prime(data){
  const settings=new Map();
  for(const ability of Object.values(data.abilities))for(const value of ability.lightning?.type?[ability.lightning]:Object.values(ability.lightning??{}))settings.set(value.type,value);
  return [...settings.values()].map(value=>this.create({key:"prime:"+value.type,type:value.type,texture:value.texture,settings:value,x:0,y:0,tx:100*fixed,ty:0,sourceHeight:100,targetHeight:100})).filter(Boolean);
 }

 sync(match,team,definitions){
  if(this.frame!==match.frame){this.frame=match.frame;this.time=performance.now();}
  const active=new Set();
  for(const definition of definitions){
   if(definition.kind!=="lightning"||definition.until<=match.frame)continue;
   if(match.vision.stateAt(team,definition.x,definition.y)!==2&&match.vision.stateAt(team,definition.tx,definition.ty)!==2)continue;
   const source=match.units.get(definition.source),target=match.units.get(definition.target);
   if(source&&target&&!match.visibleTo(team,source)&&!match.visibleTo(team,target))continue;
   active.add(definition.key);
   let link=this.links.get(definition.key);
   if(!link&&this.links.size<512){link=this.create(definition);if(link)this.links.set(definition.key,link);}
   if(link)link.definition=definition;
  }
  for(const [key,link]of this.links)if(!active.has(key)){this.release(link);this.links.delete(key);}
 }

 geometry(link){
  const definition=link.definition,settings=definition.settings;
  from.set(definition.x/fixed,definition.y/fixed,0);to.set(definition.tx/fixed,definition.ty/fixed,0);
  from.z=this.world.height(from.x,from.y)+(definition.sourceHeight??0);to.z=this.world.height(to.x,to.y)+(definition.targetHeight??0);
  direction.subVectors(to,from);const length=direction.length(),segments=Math.max(1,Math.min(128,Math.ceil(length/Math.max(1,settings.segmentLength))));
  if(segments!==link.segments){
   link.mesh.geometry.dispose();const geometry=new THREE.BufferGeometry();
   geometry.setAttribute("position",new THREE.BufferAttribute(new Float32Array((segments+1)*6),3).setUsage(THREE.DynamicDrawUsage));
   geometry.setAttribute("uv",new THREE.BufferAttribute(new Float32Array((segments+1)*4),2).setUsage(THREE.DynamicDrawUsage));
   const indices=[];for(let index=0;index<segments;index++){const vertex=index*2;indices.push(vertex,vertex+1,vertex+2,vertex+2,vertex+1,vertex+3);}
   geometry.setIndex(indices);link.mesh.geometry=geometry;link.segments=segments;
  }
  this.world.camera.getWorldDirection(cameraDirection);side.crossVectors(direction,cameraDirection);
  if(side.lengthSq()<0.000001)side.set(1,0,0);else side.normalize();
  normal.crossVectors(direction,side);if(normal.lengthSq()>0.000001)normal.normalize();else normal.set(0,0,1);
  const positions=link.mesh.geometry.attributes.position,uv=link.mesh.geometry.attributes.uv,half=settings.width/2;
  const amplitude=settings.segmentLength*settings.noiseBasisPoints/10000,frame=Math.floor((Math.max(0,this.frame)*50+Math.min(50,performance.now()-this.time))/50);
  for(let index=0;index<=segments;index++){
   const fraction=index/segments;point.lerpVectors(from,to,fraction);
   if(index&&index!==segments){point.addScaledVector(side,noise(link.seed,index,frame)*amplitude);point.addScaledVector(normal,noise(link.seed^49157,index,frame)*amplitude);}
   positions.setXYZ(index*2,point.x-side.x*half,point.y-side.y*half,point.z-side.z*half);positions.setXYZ(index*2+1,point.x+side.x*half,point.y+side.y*half,point.z+side.z*half);
   const u=length*fraction/Math.max(1,settings.segmentLength)*(settings.uvScaleBasisPoints??10000)/10000;uv.setXY(index*2,u,0);uv.setXY(index*2+1,u,1);
  }
  positions.needsUpdate=true;uv.needsUpdate=true;link.mesh.geometry.computeBoundingSphere();link.from=from.toArray();link.to=to.toArray();
 }

 animate(){for(const link of this.links.values())this.geometry(link);}
 reset(){for(const link of this.links.values())this.release(link);this.links.clear();}
 inspect(){return [...this.links.values()].map(link=>({key:link.key,kind:"lightning",type:link.definition.type,texture:link.definition.texture,width:link.definition.settings.width,segments:link.segments,source:link.definition.source,target:link.definition.target,from:link.from,to:link.to,finite:link.mesh.geometry.attributes.position.array.every(Number.isFinite),painted:link.painted>=this.world.frame-2}));}
}
