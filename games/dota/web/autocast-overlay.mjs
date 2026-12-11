import * as THREE from "three";
import {NativeModels}from "./model.mjs";
import {EffectEmitters}from "./effect-emitters.mjs";
import {resourcePath}from "./assets.mjs";

function frameBounds(model){
 const bounds=new THREE.Box3();
 for(const node of model.particleEmitters2){
  const pivot=model.pivotPoints[node.objectId]??[0,0,0],positions=node.animations.find(value=>value.name==="KGTR")?.values??[[0,0,0]],size=Math.max(...node.segmentScaling);
  for(const position of positions)for(const direction of [-1,1])bounds.expandByPoint(new THREE.Vector3(pivot[0]+position[0]+direction*size,pivot[1]+position[1]+direction*size,pivot[2]+position[2]));
 }
 if(bounds.isEmpty())throw Error("原版自动施法模型缺少可绘制的发射器");return bounds;
}

export class AutocastOverlay {
 constructor(root,commands,assets,model){
  Object.assign(this,{root,commands,model:model?resourcePath(model):null,records:new Map(),frame:0,serial:0,previous:null,destroyed:false,errors:new Set()});
  this.canvas=document.createElement("canvas");this.canvas.className="dota-autocast-overlay";this.canvas.setAttribute("aria-hidden","true");Object.assign(this.canvas.style,{position:"absolute",pointerEvents:"none",zIndex:"4"});this.canvas.hidden=true;root.append(this.canvas);this.context=this.canvas.getContext("2d",{willReadFrequently:true});
  if(!this.model)return;
  this.models=new NativeModels(assets);this.source=this.models.load(this.model);if(!this.source)throw Error("缺少原版自动施法按钮模型 "+this.model);
  for(const texture of this.source.model.textures)if(texture.path&&!this.models.texture(texture.path,texture.wrapMode))throw Error("缺少原版自动施法模型材质 "+texture.path);
  this.bounds=frameBounds(this.source.model);this.camera=new THREE.OrthographicCamera(this.bounds.min.x,this.bounds.max.x,this.bounds.max.y,this.bounds.min.y,0.001,10);this.camera.position.set(0,0,1);this.camera.lookAt(0,0,0);this.camera.updateMatrixWorld();
  this.renderer=new THREE.WebGLRenderer({alpha:true,antialias:true});this.renderer.setPixelRatio(1);this.renderer.setClearColor(0x000000,0);this.renderer.outputColorSpace=THREE.SRGBColorSpace;this.renderer.toneMapping=THREE.NoToneMapping;
 }

 create(command){
  const scene=new THREE.Scene(),world={scene,camera:this.camera,models:this.models,frame:this.frame},instance=this.models.create(this.model);instance.sequence(/^stand\b/i);scene.add(instance);const emitters=new EffectEmitters(world),record={command,world,instance,emitters,serial:++this.serial,enabled:false,gpuPaints:0,painted:-1,rect:null,node:null};this.records.set(command,record);return record;
 }

 release(record){
  record.emitters.reset();for(const batch of record.emitters.batches.values()){record.world.scene.remove(batch.mesh);batch.geometry.dispose();batch.material.dispose();}record.instance.skeleton.dispose();for(const binding of record.instance.bindings)binding.mesh.material.dispose();this.records.delete(record.command);
 }

 sync(){
  if(this.destroyed)return;const active=new Set();
  for(const node of this.commands.querySelectorAll("[data-autocast]")){
   if(!this.model)throw Error("未配置原版自动施法按钮模型");const command=node.dataset.command;if(!command)continue;active.add(command);const record=this.records.get(command)??this.create(command),enabled=node.dataset.autocast==="true";record.node=node;
   if(record.enabled!==enabled){record.enabled=enabled;record.emitters.reset();record.instance.elapsed=0;record.instance.updateAnimation(0,this.camera);if(enabled)record.emitters.bind(record.instance);record.painted=-1;record.gpuPaints=0;}
  }
  for(const record of [...this.records.values()])if(!active.has(record.command))this.release(record);
 }

 render(time){
  if(this.destroyed)return;const now=Math.round(time),elapsed=this.previous===null?0:Math.max(0,Math.min(50,now-this.previous));this.previous=now;this.frame++;
  const group=this.commands.getBoundingClientRect(),root=this.root.getBoundingClientRect(),scaleX=root.width?this.root.offsetWidth/root.width:1,scaleY=root.height?this.root.offsetHeight/root.height:1,width=Math.max(1,Math.round(group.width*scaleX)),height=Math.max(1,Math.round(group.height*scaleY));if(this.canvas.width!==width)this.canvas.width=width;if(this.canvas.height!==height)this.canvas.height=height;Object.assign(this.canvas.style,{left:(group.left-root.left)*scaleX+"px",top:(group.top-root.top)*scaleY+"px",width:group.width*scaleX+"px",height:group.height*scaleY+"px"});this.context.clearRect(0,0,width,height);this.canvas.hidden=true;
  for(const record of this.records.values()){
   const button=record.node.getBoundingClientRect(),rect={x:Math.round((button.left-group.left)*scaleX),y:Math.round((button.top-group.top)*scaleY),width:Math.max(0,Math.round(button.width*scaleX)),height:Math.max(0,Math.round(button.height*scaleY))};record.rect=rect;if(!record.enabled||rect.width===0||rect.height===0)continue;this.canvas.hidden=false;record.world.frame=this.frame;record.instance.updateAnimation(elapsed,this.camera);record.emitters.update(elapsed);this.renderer.setSize(rect.width,rect.height,false);this.renderer.clear();this.renderer.render(record.world.scene,this.camera);this.context.drawImage(this.renderer.domElement,rect.x,rect.y,rect.width,rect.height);
   if([...record.emitters.batches.values()].some(batch=>batch.painted===this.frame)){record.painted=this.frame;record.gpuPaints++;}for(const error of record.emitters.errors)this.errors.add(error);
  }
 }

 inspect(command){
  if(command===undefined)return {model:this.model,frames:this.frame,commands:[...this.records.keys()].map(value=>this.inspect(value)),errors:[...this.errors],destroyed:this.destroyed};const key=typeof command==="number"?"cast-"+command:command,record=this.records.get(key),rect=record?.rect;let pixels=0,hash=2166136261;
  if(record?.enabled&&rect?.width&&rect.height){const data=this.context.getImageData(rect.x,rect.y,rect.width,rect.height).data;for(let index=0;index<data.length;index+=4){if(data[index+3]>0)pixels++;for(let channel=0;channel<4;channel++)hash=Math.imul(hash^data[index+channel],16777619)>>>0;}}
  const model=record?.instance.source.model;return {model:this.model,enabled:record?.enabled??false,painted:Boolean(record?.enabled&&record.painted>=this.frame-1&&pixels>0),pixels,pixelChecksum:hash.toString(16).padStart(8,"0"),instance:record?.serial??null,sequence:model?.sequences[record.instance.sequenceIndex]?.name??null,animationMs:Math.round(record?.instance.elapsed??0),sourceEmitters:model?.particleEmitters2.length??0,texturePaths:model?.textures.map(value=>resourcePath(value.path))??[],emitted:record?.emitters.emitted??0,gpuPaints:record?.gpuPaints??0,button:rect??null,frames:this.frame,absent:!record,errors:[...this.errors]};
 }

 destroy(){
  if(this.destroyed)return;this.destroyed=true;for(const record of [...this.records.values()])this.release(record);for(const texture of this.models?.textures.values()??[])texture.dispose();for(const source of this.models?.models.values()??[])for(const geometry of source.geometries)geometry.dispose();this.renderer?.dispose();this.renderer?.forceContextLoss();this.canvas.remove();
 }
}
