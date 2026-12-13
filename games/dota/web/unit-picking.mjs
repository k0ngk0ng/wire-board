import * as THREE from "three";

const volumes=new WeakMap();
const extentSpheres=new WeakMap();
const center=new THREE.Vector3();
const projected=new THREE.Vector3();
const localRay=new THREE.Ray();
const inverse=new THREE.Matrix4();
const placed=new THREE.Matrix4();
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

export function bodyDepth(ray,instance,parts=shapes(instance.source.model),placement){
 let depth=Infinity;
 for(const part of parts){
  const node=instance.bones[part.id]??instance;
  const matrix=placement?placed.multiplyMatrices(placement.matrixWorld,node.matrixWorld):node.matrixWorld;
  if(part.box){
   if(!localRay.copy(ray).applyMatrix4(inverse.copy(matrix).invert()).intersectBox(part.box,projected))continue;
   projected.applyMatrix4(matrix);
  }else{
   center.copy(part.origin).applyMatrix4(matrix);
   ray.closestPointToPoint(center,projected);
   const radius=part.radius*(placement??instance).scale.x;
   if(Math.round(projected.distanceToSquared(center)*squaredScale)>Math.round(radius*radius*squaredScale))continue;
  }
  depth=Math.min(depth,pickDepth(ray.origin.distanceTo(projected)));
 }
 return depth;
}

export function placedBodyDepth(ray,placement){
 const pose=placement.nativePose;
 if(!pose)return null;
 const parts=shapes(pose.source.model);
 return parts.length?bodyDepth(ray,pose,parts,placement):null;
}

export function selectionVolume(world,bounds){
 const left=pickDepth(bounds.left),top=pickDepth(bounds.top),right=pickDepth(bounds.right),bottom=pickDepth(bounds.bottom);
 const width=world.frameWidth*depthScale,height=world.frameHeight*depthScale;
 const dx=Math.max(1,right-left),dy=Math.max(1,bottom-top);
 const view=new THREE.Matrix4().makeScale(width/dx,height/dy,1);
 view.setPosition((width-left-right)/dx,(top+bottom-height)/dy,0);
 view.multiply(world.camera.projectionMatrix).multiply(world.camera.matrixWorldInverse);
 const local=new THREE.Matrix4(),volume=new THREE.Frustum(),body=new THREE.Sphere();
 return item=>{
  const instance=item.instance;
  if(!instance.visible||item.unit.hidden||item.unit.hp<=0)return false;
  const [x,y]=world.project(item,0);
  if(pickDepth(x)>=left&&pickDepth(x)<=right&&pickDepth(y)>=top&&pickDepth(y)<=bottom)return true;
  instance.updateWorldMatrix(true,true);
  const parts=shapes(instance.source.model);
  for(const part of parts){
   const bone=instance.bones[part.id]??instance;
   volume.setFromProjectionMatrix(local.multiplyMatrices(view,bone.matrixWorld));
   if(part.box?volume.intersectsBox(part.box):volume.intersectsSphere(body.set(part.origin,part.radius)))return true;
  }
  if(parts.length)return false;
  for(const binding of instance.bindings){
   const mesh=binding.mesh;
   if(!mesh.visible||mesh.material.opacity<=0||instance.source.model.geosets[binding.geosetIndex].selectionFlags&4)continue;
   volume.setFromProjectionMatrix(local.multiplyMatrices(view,mesh.matrixWorld));
   if(mesh.isSkinnedMesh)mesh.computeBoundingBox();
   else if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();
   if(volume.intersectsBox(mesh.isSkinnedMesh?mesh.boundingBox:mesh.geometry.boundingBox))return true;
  }
  return false;
 };
}

export function shopInSelection(world,bounds){
 const middleX=(bounds.left+bounds.right)/2,middleY=(bounds.top+bounds.bottom)/2;
 const direct=world.pick(middleX,middleY);
 if(direct?.shop)return direct;
 const projection=new THREE.Matrix4().multiplyMatrices(world.camera.projectionMatrix,world.camera.matrixWorldInverse);
 const box=new THREE.Box3(),model=new THREE.Matrix4(),region=new THREE.Box3();
 let selected=null,best=Infinity;
 for(const item of world.objects){
  const instance=item.instance;
  if(!item.shop||!instance.visible)continue;
  const pose=instance.nativePose,parts=pose&&shapes(pose.source.model);
  region.makeEmpty();
  if(parts?.length){
   for(const part of parts){
    const node=pose.bones[part.id]??pose;
    model.multiplyMatrices(instance.matrixWorld,node.matrixWorld);
    if(part.box)box.copy(part.box);
    else box.setFromCenterAndSize(part.origin,center.setScalar(part.radius*2));
    region.union(box.applyMatrix4(model));
   }
  }else region.copy(instance.nativeBounds).applyMatrix4(instance.matrixWorld);
  region.applyMatrix4(projection);
  if(region.min.z>1||region.max.z< -1)continue;
  const left=pickDepth((1+region.min.x)*world.frameWidth/2),right=pickDepth((1+region.max.x)*world.frameWidth/2);
  const top=pickDepth((1-region.max.y)*world.frameHeight/2),bottom=pickDepth((1-region.min.y)*world.frameHeight/2);
  if(left>pickDepth(bounds.right)||right<pickDepth(bounds.left)||top>pickDepth(bounds.bottom)||bottom<pickDepth(bounds.top))continue;
  const gap=(left+right-2*pickDepth(middleX))**2+(top+bottom-2*pickDepth(middleY))**2;
  if(gap<best){selected=item;best=gap;}
 }
 return selected;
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
