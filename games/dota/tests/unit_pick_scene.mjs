import {DotaInput} from "../web/input.mjs";

const pickInputs={hover:null};
document.addEventListener("pointerdown",event=>{
  if(event.target!==world?.canvas)return;
  pickInputs.click={trusted:event.isTrusted,kind:event.pointerType,button:event.button,x:Math.round(event.clientX),y:Math.round(event.clientY)};
},true);
const updatePickHover=DotaInput.prototype.updateHover;
DotaInput.prototype.updateHover=function(){
  const result=updatePickHover.call(this);
  pickInputs.hover=this.hovered?.object.battleId??null;
  pickInputs.input=this;
  return result;
};
const pickUnits=new Map();
const pickFrames=async()=>{for(let n=0;n<3;n++)await new Promise(resolve=>requestAnimationFrame(resolve));};
function pickRay(point){
  const {x,y}=world.framePoint(...point),caster=new THREE.Raycaster();
  caster.setFromCamera(new THREE.Vector2(x*2/world.frameWidth-1,1-y*2/world.frameHeight),world.camera);
  return caster;
}
function pickShapes(object){
  const instance=object.instance;
  instance.updateMatrixWorld(true);
  return instance.source.model.collisionShapes.filter(shape=>shape.type===2).map(shape=>({
    node:shape.objectId,
    center:new THREE.Vector3().fromArray(shape.vertices[0]).applyMatrix4(instance.bones[shape.objectId].matrixWorld),
    radius:shape.boundsRadius*object.scale
  }));
}
function pickMeshes(object){
  return object.instance.bindings.map(binding=>binding.mesh).filter(mesh=>mesh.visible&&mesh.material.opacity>0);
}
function intersectFaces(ray,meshes){
  const hit=new THREE.Vector3();
  let tested=0;
  for(const mesh of meshes){
    const triangles=mesh.geometry.index.array;
    const points=Array.from({length:mesh.geometry.attributes.position.count},(_,index)=>mesh.getVertexPosition(index,new THREE.Vector3()).applyMatrix4(mesh.matrixWorld));
    for(let index=0;index<triangles.length;index+=3){
      if(ray.intersectTriangle(points[triangles[index]],points[triangles[index+1]],points[triangles[index+2]],false,hit))return null;
      tested++;
    }
  }
  return tested;
}
function pickLocation(role){
  const unit=pickUnits.get(role),object=field.dynamic.get(unit.id);
  if(!object?.instance.visible)throw Error("Missing test model "+role+" "+unit.id);
  const others=[...pickUnits.values()].filter(entry=>entry!==unit).map(entry=>field.dynamic.get(entry.id)).filter(entry=>entry?.instance.visible);
  const rivals=others.flatMap(pickShapes);
  const meshes=[object,...others].flatMap(pickMeshes);
  const shapes=pickShapes(object);
  for(const shape of shapes){
    const c=shape.center.clone().project(world.camera);
    const origin=world.clientPoint((1+c.x)*world.frameWidth/2,(1-c.y)*world.frameHeight/2);
    const pixels=shape.radius*world.canvas.getBoundingClientRect().height/(2*Math.tan(world.camera.fov*Math.PI/360)*world.camera.position.distanceTo(shape.center));
    for(const size of [.68,.78,.55,.87,.92,.4,.25]){
      for(let i=0;i<32;i++){
        const angle=i*Math.PI/16;
        const point=[Math.round(origin.x+Math.cos(angle)*pixels*size),Math.round(origin.y+Math.sin(angle)*pixels*size)];
        if(document.elementFromPoint(...point)!==world.canvas)continue;
        const caster=pickRay(point),gap=caster.ray.distanceToPoint(shape.center);
        if(gap>=shape.radius*.96||rivals.some(other=>caster.ray.distanceToPoint(other.center)<=other.radius+2))continue;
        const triangles=caster.intersectObjects(meshes,false).length;
        if(triangles)continue;
        const tested=intersectFaces(caster.ray,meshes);
        if(!tested)continue;
        return {role,point,id:unit.id,team:unit.team,name:object.displayName,model:object.instance.source.path,scale:object.scale,node:shape.node,center:shape.center.toArray(),radius:shape.radius,gap,triangles,tested};
      }
    }
  }
  throw Error("No exclusive CLID-only sample for "+role);
}
function placePickUnit(role,x,y){
  const unit=pickUnits.get(role);
  Object.assign(unit,worldPoint(x,y),{nextAttack:100000,action:"stand",idleAggro:false,order:{type:"hold"},facing:0,route:[],cursor:0});
}
function overlapSample(first,second){
  const models=[first,second].map(name=>field.dynamic.get(pickUnits.get(name).id));
  const volumes=models.map(pickShapes);
  for(const a of volumes[0])for(const b of volumes[1]){
    const candidate=a.center.clone().lerp(b.center,a.radius/(a.radius+b.radius)).project(world.camera);
    const screen=world.clientPoint((1+candidate.x)*world.frameWidth/2,(1-candidate.y)*world.frameHeight/2);
    const point=[Math.round(screen.x),Math.round(screen.y)];
    const caster=pickRay(point);
    const gaps=[a,b].map(volume=>volume.radius-caster.ray.distanceToPoint(volume.center));
    if(gaps.every(value=>value>1))return {point,ids:models.map(model=>model.battleId),inside:gaps,meshHits:models.map(model=>caster.intersectObjects(pickMeshes(model),false).length)};
  }
  throw Error("No intersecting original volumes for "+first+" and "+second);
}
function pickRim(){
  const role="scourge-melee",unit=pickUnits.get(role),object=field.dynamic.get(unit.id);
  const [shape]=pickShapes(object);
  const c=shape.center.clone().project(world.camera);
  const origin=world.clientPoint((1+c.x)*world.frameWidth/2,(1-c.y)*world.frameHeight/2);
  const others=[...pickUnits.values()].filter(entry=>entry!==unit).map(entry=>field.dynamic.get(entry.id));
  const rivals=others.flatMap(pickShapes),meshes=[object,...others].flatMap(pickMeshes);
  for(const [x,y] of [[1,0],[-1,0],[0,1],[0,-1]]){
    let inside;
    for(let offset=0;offset<world.canvas.clientHeight;offset++){
      const point=[Math.round(origin.x)+x*offset,Math.round(origin.y)+y*offset];
      if(document.elementFromPoint(...point)!==world.canvas)break;
      const ray=pickRay(point).ray,gap=ray.distanceToPoint(shape.center);
      if(rivals.some(rival=>ray.distanceToPoint(rival.center)<=rival.radius))break;
      if(gap<=shape.radius){
        inside={point,gap,role,id:unit.id,name:object.displayName};
        continue;
      }
      if(inside&&intersectFaces(ray,meshes)&&intersectFaces(pickRay(inside.point).ray,meshes)){
        return {inside,outside:{point,gap,id:null,name:null},center:shape.center.toArray(),radius:shape.radius,node:shape.node};
      }
      break;
    }
  }
  throw Error("Missing adjacent inside and outside pixels");
}
function pickSamples(close=false){
  return {zoom:world.distance,targets:Object.fromEntries([...pickUnits.keys()].map(role=>[role,pickLocation(role)])),ground:clientPoint(-668,859),
    overlaps:close?[overlapSample("sniper","scourge-melee"),overlapSample("sniper","sentinel-melee")]:[]};
}
async function pickLayout(zoom=1650,close=false){
  const match=stream.state;
  if(![...match.units.values()].some(u=>u.kind==="creep"&&u.hp>0))match.spawnWave();
  pickUnits.clear();
  pickUnits.set("sven",match.hero(0));pickUnits.set("sniper",match.hero(1));
  for(const team of [0,1])for(const role of ["melee","ranged"]){
    const creep=[...match.units.values()].find(u=>u.kind==="creep"&&u.team===team&&u.role===role&&u.hp>0);
    if(!creep)throw Error("Missing lane unit "+role);
    pickUnits.set((team?"scourge-":"sentinel-")+role,creep);
  }
  placePickUnit("sven",-800,960);placePickUnit("sniper",-500,960);
  placePickUnit("sentinel-melee",close?-584:-950,close?960:1150);
  placePickUnit("sentinel-ranged",-740,1150);
  placePickUnit("scourge-melee",close?-416:-520,close?960:1150);
  placePickUnit("scourge-ranged",-305,1150);
  match.unitBodies.invalidate();match.vision.update(match,true);
  world.distance=zoom;center(-633,1024);
  for(const unit of pickUnits.values()){
    const object=field.dynamic.get(unit.id);
    if(!object)throw Error("Hidden "+unit.id+" "+unit.key);
    object.x=object.goalX;object.y=object.goalY;
    object.instance.position.set(object.x,object.y,world.height(object.x,object.y)+object.flyHeight);
    object.instance.timeScaleMilli=0;object.instance.elapsed=0;
  }
  field.animate(0);
  await pickFrames();
  return pickSamples(close);
}
async function pickRead(point){
  await pickFrames();
  const inspect=window.dota.inspect(),tip=document.querySelector(".dota-unit-tip");
  const input=pickInputs.input;
  const mode=input.root.dataset.targetMode,index=input.targeting.frame;
  const atlas=world.assets.image("ui\\cursor\\nightelfcursor.blp"),definition=world.sceneData.cursors[mode];
  const [x,y,width,height]=definition.frames[index];
  const scale=world.canvas.getBoundingClientRect().width/world.frameWidth;
  const hotspot=definition.hotspot.map(value=>Math.round(value*scale));
  const frame=document.createElement("canvas"),raster=document.createElement("canvas");
  frame.width=width;frame.height=height;
  frame.getContext("2d").drawImage(atlas,x,y,width,height,0,0,width,height);
  raster.width=Math.max(1,Math.round(width*scale));raster.height=Math.max(1,Math.round(height*scale));
  raster.getContext("2d").drawImage(frame,0,0,raster.width,raster.height);
  const style=getComputedStyle(world.canvas).cursor;
  const cursor={mode,index,hotspot,atlas:style.includes(raster.toDataURL()),position:style.includes(" "+hotspot.join(" ")+",")};
  return {hover:pickInputs.hover,tip:tip.hidden?null:tip.textContent,hit:window.dota.inspectPick(...point)?.battleId??null,selection:inspect.selection?.battleId??null,targeting:inspect.targeting,operations:operations.length,last:operations.at(-1),pointer:inspect.input.pointer,frame:stream.state.frame,camera:inspect.camera,cursor,click:pickInputs.click};
}
function pickGeometry(point,role){
  const unit=pickUnits.get(role),object=field.dynamic.get(unit.id),match=stream.state;
  if(!object?.instance.visible)return {id:unit.id,visible:false,hp:unit.hp,hidden:unit.hidden,registered:match.units.has(unit.id),order:unit.order?.type,x:unit.x/fixed,y:unit.y/fixed,frame:match.frame,vision:match.vision.stateAt(0,unit.x,unit.y),revealed:match.visibleTo(0,unit)};
  const caster=pickRay(point);
  const instance=object.instance;
  const sequence=instance.source.model.sequences[instance.sequenceIndex];
  const shapes=pickShapes(object).map(shape=>({node:shape.node,center:shape.center.toArray(),radius:shape.radius,gap:caster.ray.distanceToPoint(shape.center)}));
  return {id:unit.id,visible:true,frame:stream.state.frame,point,x:object.x,y:object.y,facing:unit.facing,order:unit.order?.type,sequence:sequence?.name,shapes,inside:shapes.some(shape=>shape.gap<=shape.radius),triangles:caster.intersectObjects(pickMeshes(object),false).length};
}
async function pickVisibility(kind,point){
  const match=stream.state,owner=match.hero(0),enemy=match.hero(1);
  if(kind==="invisible")enemy.invisible=true;
  else if(kind==="fog"){
    for(const unit of pickUnits.values())if(unit.team===owner.team)match.forcePosition(unit,-6200*fixed,-6200*fixed);
  }else if(kind==="dead")match.damage(owner,enemy,enemy.hp,"pure");
  else if(kind==="visible")enemy.invisible=false;
  else throw Error("Unknown visibility "+kind);
  match.unitBodies.invalidate();match.vision.update(match,true);sync();
  const sample=await pickRead(point);
  return {...sample,rendered:field.dynamic.has(enemy.id),alive:enemy.hp>0,visible:match.visibleTo(owner.team,enemy),vision:match.vision.stateAt(owner.team,enemy.x,enemy.y)};
}
Object.assign(window.registeredEffects,{pickLayout,pickRead,pickVisibility,pickSamples,pickGeometry,pickLocation,pickRim});
