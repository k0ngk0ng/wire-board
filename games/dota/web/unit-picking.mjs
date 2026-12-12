import * as THREE from "three";

const volumes=new WeakMap();
const extentSpheres=new WeakMap();
const center=new THREE.Vector3();
const projected=new THREE.Vector3();
const localRay=new THREE.Ray();
const inverse=new THREE.Matrix4();
const spriteSphere=new THREE.Sphere();
const depthScale=256;
const squaredScale=depthScale*depthScale;

export function pickDepth(distance){
 return Math.round(distance*depthScale);
}

function extentSphere(extent){
 if(!extent)return null;
 let sphere=extentSpheres.get(extent);
 if(!sphere){
  const low=new THREE.Vector3().fromArray(extent.min);
  const high=new THREE.Vector3().fromArray(extent.max);
  const radius=extent.boundsRadius||low.distanceTo(high)/2;
  sphere=new THREE.Sphere(low.lerp(high,0.5),radius);
  extentSpheres.set(extent,sphere);
 }
 return sphere;
}

function shapes(model){
 if(volumes.has(model))return volumes.get(model);
 const result=[];
 for(const shape of model.collisionShapes??[]){
  const origin=new THREE.Vector3().fromArray(shape.vertices[0]);
  if(shape.type===2&&shape.boundsRadius>0){
   result.push({id:shape.objectId,origin,radius:shape.boundsRadius});
  }else if(shape.type===0||shape.type===1){
   const end=new THREE.Vector3().fromArray(shape.vertices[1]);
   result.push({id:shape.objectId,box:new THREE.Box3().setFromPoints([origin,end])});
  }
 }
 volumes.set(model,result);
 return result;
}

function bodyDepth(ray,instance,parts){
 let depth=Infinity;
 for(const part of parts){
  const node=instance.bones[part.id]??instance;
  const matrix=node.matrixWorld;
  if(part.box){
   if(!localRay.copy(ray).applyMatrix4(inverse.copy(matrix).invert()).intersectBox(part.box,projected))continue;
   projected.applyMatrix4(matrix);
  }else{
   center.copy(part.origin).applyMatrix4(matrix);
   ray.closestPointToPoint(center,projected);
   const radius=part.radius*instance.scale.x;
   if(Math.round(projected.distanceToSquared(center)*squaredScale)>Math.round(radius*radius*squaredScale))continue;
  }
  depth=Math.min(depth,pickDepth(ray.origin.distanceTo(projected)));
 }
 return depth;
}

function meshDepth(caster,instance){
 const meshes=[];
 for(const binding of instance.bindings){
  if(!binding.mesh.visible||binding.mesh.material.opacity<=0)continue;
  if(instance.source.model.geosets[binding.geosetIndex].selectionFlags&4)continue;
  meshes.push(binding.mesh);
 }
 return pickDepth(caster.intersectObjects(meshes,false)[0]?.distance??Infinity);
}

export function unitCandidate(caster,item){
 const instance=item.instance,model=instance.source.model;
 const extent=model.sequences[instance.sequenceIndex]?.extent;
 const sphere=extentSphere(extent?.boundsRadius?extent:model.extent?.boundsRadius?model.extent:extent??model.extent);
 instance.updateWorldMatrix(true,false);
 if(sphere&&sphere.radius>0&&!caster.ray.intersectsSphere(spriteSphere.copy(sphere).applyMatrix4(instance.matrixWorld)))return null;
 instance.updateMatrixWorld(true);
 const parts=shapes(model);
 if(!parts.length){
  const depth=meshDepth(caster,instance);
  return Number.isFinite(depth)?{item,depth,mesh:depth}:null;
 }
 const depth=bodyDepth(caster.ray,instance,parts);
 return Number.isFinite(depth)?{item,depth}:null;
}

export function resolveUnit(caster,units){
 if(units.length===1)return units[0];
 let best=null;
 for(const candidate of units){
  candidate.mesh??=meshDepth(caster,candidate.item.instance);
  if(!best||candidate.mesh<best.mesh||candidate.mesh===best.mesh&&candidate.depth<best.depth)best=candidate;
 }
 return best;
}
