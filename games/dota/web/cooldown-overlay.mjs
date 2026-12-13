import * as THREE from "three";
import {NativeModels}from "./model.mjs";
import {resourcePath}from "./assets.mjs";
import {spellCommands}from "../shared/ability-commands.mjs";
import {abilityCooldownWindow,itemCooldownWindow}from "../shared/cooldowns.mjs";
import {spentTownPortal}from "../shared/town-portal.mjs";

function pixels(record){
 let count=0,hash=2166136261;if(!record?.rect)return {pixels:0,pixelChecksum:hash.toString(16).padStart(8,"0")};const body=record.context.getImageData(0,0,record.surface.width,record.surface.height).data;for(let index=0;index<body.length;index+=4){if(body[index+3]>0)count++;for(let channel=0;channel<4;channel++)hash=Math.imul(hash^body[index+channel],16777619)>>>0;}return {pixels:count,pixelChecksum:hash.toString(16).padStart(8,"0")};
}

export class CooldownOverlay {
 constructor(root,assets,model,shared){
  Object.assign(this,{root,model:model?resourcePath(model):null,shared,records:new Map(),windows:new Map(),frame:0,previousFrame:null,observedAt:0,identity:null,serial:0,errors:new Set(),destroyed:false});this.canvas=document.createElement("canvas");this.canvas.className="dota-cooldown-overlay";this.canvas.setAttribute("aria-hidden","true");Object.assign(this.canvas.style,{position:"absolute",pointerEvents:"none",zIndex:"3"});this.canvas.hidden=true;root.append(this.canvas);this.context=this.canvas.getContext("2d");
  if(!this.model)return;this.models=shared?.models??new NativeModels(assets);this.renderer=shared?.renderer??new THREE.WebGLRenderer({alpha:true,antialias:true});this.ownsModels=!shared?.models;this.ownsRenderer=!shared?.renderer;if(this.ownsRenderer){this.renderer.setPixelRatio(1);this.renderer.setClearColor(0,0);this.renderer.outputColorSpace=THREE.SRGBColorSpace;this.renderer.toneMapping=THREE.NoToneMapping;}
  this.source=this.models.load(this.model);if(!this.source)throw Error("缺少原版技能冷却模型 "+this.model);for(const texture of this.source.model.textures)if(texture.path&&!this.models.texture(texture.path,texture.wrapMode))throw Error("缺少原版冷却模型材质 "+texture.path);this.stand=this.source.model.sequences.find(value=>/^stand$/i.test(value.name));if(!this.stand)throw Error("原版技能冷却模型缺少 Stand 动画");this.bounds=this.source.model.extent;this.camera=new THREE.OrthographicCamera(this.bounds.min[0],this.bounds.max[0],this.bounds.max[1],this.bounds.min[1],0.001,10);this.camera.position.set(0,0,1);this.camera.lookAt(0,0,0);this.camera.updateMatrixWorld();
 }

 update(match,hero,owned=null,offers=[]){
  if(this.destroyed)return;const identity=hero?match.round+":"+hero.id:null;if(this.previousFrame!==match.frame||this.identity!==identity){this.observedAt=Math.round(performance.now());this.previousFrame=match.frame;}this.identity=identity;this.windows.clear();
  if(!hero){
   const beginFrame=match.started,untilFrame=match.draft?.opening?.stockAt;
   if(untilFrame>beginFrame&&match.phase==="picking"){
    for(let slot=0;slot<12;slot++){
     const key="stock:"+slot;
     this.windows.set(key,{kind:"stock",slot,beginFrame,untilFrame,beginMs:beginFrame*50,untilMs:untilFrame*50,nowMs:match.frame*50,durationMs:(untilFrame-beginFrame)*50,remainingFrames:Math.max(0,untilFrame-match.frame),known:true,identity:match.round+":"+key+":"+beginFrame+":"+untilFrame});
    }
   }
   return;
  }
  for(const [slot,offer]of offers.entries()){
   if(!offer.visible)continue;
   const key="circle:"+slot,beginFrame=offer.cooldownBegin,untilFrame=offer.cooldownUntil;
   this.windows.set(key,{kind:"circle",slot,beginFrame,untilFrame,beginMs:beginFrame*50,untilMs:untilFrame*50,nowMs:match.frame*50,durationMs:offer.cooldownFrames*50,remainingFrames:offer.remainingFrames,known:true,identity:identity+":"+key+":"+beginFrame+":"+untilFrame});
  }
  if(owned)for(const descriptor of owned){
   if(!descriptor.abilityId)continue;
   const slot=descriptor.command,key="owned:"+slot,deadline=descriptor.until??0;
   const cast=abilityCooldownWindow(hero,slot),rank=match.data.abilities[descriptor.abilityId]?.levels?.[(descriptor.rank??1)-1];
   const duration=Math.ceil((rank?.cooldownMs??0)/50);
   const beginFrame=cast?.untilFrame===deadline?cast.beginFrame:deadline&&duration?Math.max(0,deadline-duration):null;
   this.windows.set(key,{kind:"owned",slot,abilityId:descriptor.abilityId,beginFrame,untilFrame:deadline,beginMs:beginFrame===null?null:beginFrame*50,untilMs:deadline*50,nowMs:match.frame*50,durationMs:beginFrame===null?0:(deadline-beginFrame)*50,remainingFrames:Math.max(0,deadline-match.frame),known:beginFrame!==null,identity:identity+":"+key+":"+descriptor.abilityId+":"+beginFrame+":"+deadline});
  }
  else for(const descriptor of spellCommands(match,hero)){const window=abilityCooldownWindow(hero,descriptor.cooldownSlot),deadline=hero.cooldowns[descriptor.cooldownSlot]??0,key="ability:"+descriptor.command;this.windows.set(key,{kind:"ability",slot:descriptor.command,cooldownSlot:descriptor.cooldownSlot,beginFrame:window?.beginFrame??null,untilFrame:deadline,beginMs:window?window.beginFrame*50:null,untilMs:deadline*50,nowMs:match.frame*50,durationMs:window?(window.untilFrame-window.beginFrame)*50:0,remainingFrames:Math.max(0,deadline-match.frame),known:Boolean(window),identity:identity+":"+key+":"+(window?.beginFrame??"unknown")+":"+deadline});}
  const spent=spentTownPortal(match,hero);
  for(const [slot,held]of (hero.inventory??[]).entries()){
   const entry=held??(spent?.slot===slot?spent:null);
   if(!entry)continue;
   const item=match.data.itemCatalog[entry.id],group=item.cooldownGroup,window=itemCooldownWindow(hero,group),deadline=hero.itemCooldowns?.[group]??0,key="item:"+slot;
   this.windows.set(key,{kind:"item",slot,group,item:entry.id,beginMs:window?.beginMs??null,untilMs:deadline,nowMs:(match.frame-match.started)*50,durationMs:window?window.untilMs-window.beginMs:0,known:Boolean(window),identity:identity+":"+key+":"+group+":"+(window?.beginMs??"unknown")+":"+deadline});
  }
 }

 create(key,node){
  const instance=this.models.create(this.model),scene=new THREE.Scene(),surface=document.createElement("canvas"),context=surface.getContext("2d",{willReadFrequently:true}),record={key,node,instance,scene,surface,context,serial:++this.serial,phase:"idle",painted:-1,gpuPaints:0,rect:null,nativeFrame:null,progressPermille:0};instance.effectOneShot=true;scene.add(instance);for(const binding of instance.bindings)binding.mesh.onAfterRender=()=>{record.painted=this.frame;record.gpuPaints++;};this.records.set(key,record);return record;
 }

 release(record){
  record.instance.skeleton.dispose();for(const binding of record.instance.bindings){binding.animatedMap?.dispose();binding.mesh.material.dispose();}record.surface.width=0;record.surface.height=0;this.records.delete(record.key);
 }

 sync(){
  if(this.destroyed)return;const present=new Set();for(const node of this.root.querySelectorAll("[data-cooldown-kind][data-cooldown-slot]")){if(!this.model)throw Error("未配置原版技能冷却模型");const key=node.dataset.cooldownKind+":"+node.dataset.cooldownSlot;present.add(key);const record=this.records.get(key)??this.create(key,node);record.node=node;}for(const record of [...this.records.values()])if(!present.has(record.key))this.release(record);
 }

 sample(record,now){
  const window=this.windows.get(record.key);
  const remaining=window?window.untilMs-window.nowMs:0;
  if(!window||remaining<=0||!window.known||window.durationMs<=0){
   if(record.phase==="stand")record.context.clearRect(0,0,record.surface.width,record.surface.height);
   const unknown=remaining>0&&!window?.known;
   if(unknown)this.errors.add("缺少已捕获的技能冷却时间窗 "+record.key);
   record.phase=unknown?"unknown":"idle";
   record.progressPermille=window&&!unknown?1000:0;
   record.nativeFrame=null;
   return false;
  }
  const offset=Math.max(0,Math.min(49,now-this.observedAt));
  record.progressPermille=Math.max(0,Math.min(999,Math.floor((window.nowMs-window.beginMs+offset)*1000/window.durationMs)));
  record.phase="stand";
  record.instance.sequence(/^stand$/i);
  record.instance.elapsed=(this.stand.interval[1]-this.stand.interval[0])*record.progressPermille/1000;
  record.instance.updateAnimation(0,this.camera);
  record.nativeFrame=this.stand.interval[0]+record.instance.elapsed;
  return true;
 }

 render(time){
  if(this.destroyed)return;const now=Math.round(time),root=this.root.getBoundingClientRect(),scaleX=root.width?this.root.offsetWidth/root.width:1,scaleY=root.height?this.root.offsetHeight/root.height:1,stand=this.stand?.extent,bounds=this.bounds,items=[];this.frame++;this.canvas.hidden=true;
  if(!stand||!bounds)return;const width=stand.max[0]-stand.min[0],height=stand.max[1]-stand.min[1];let minX=Infinity,minY=Infinity,maxX=-Infinity,maxY=-Infinity;
  for(const record of this.records.values()){const dom=record.node.getBoundingClientRect(),button={x:(dom.left-root.left)*scaleX,y:(dom.top-root.top)*scaleY,width:dom.width*scaleX,height:dom.height*scaleY};record.button=button;if(!this.sample(record,now)||Math.round(button.width)<=0||Math.round(button.height)<=0)continue;const rect={x:Math.round(button.x-(stand.min[0]-bounds.min[0])*button.width/width),y:Math.round(button.y-(bounds.max[1]-stand.max[1])*button.height/height),width:Math.max(1,Math.round((bounds.max[0]-bounds.min[0])*button.width/width)),height:Math.max(1,Math.round((bounds.max[1]-bounds.min[1])*button.height/height))};record.rect=rect;items.push(record);minX=Math.min(minX,rect.x);minY=Math.min(minY,rect.y);maxX=Math.max(maxX,rect.x+rect.width);maxY=Math.max(maxY,rect.y+rect.height);}
  if(!items.length){this.context.clearRect(0,0,this.canvas.width,this.canvas.height);return;}const canvasWidth=Math.max(1,maxX-minX),canvasHeight=Math.max(1,maxY-minY);if(this.canvas.width!==canvasWidth)this.canvas.width=canvasWidth;if(this.canvas.height!==canvasHeight)this.canvas.height=canvasHeight;Object.assign(this.canvas.style,{left:minX+"px",top:minY+"px",width:canvasWidth+"px",height:canvasHeight+"px"});this.context.clearRect(0,0,canvasWidth,canvasHeight);this.canvas.hidden=false;
  for(const record of items){const rect=record.rect;if(record.surface.width!==rect.width)record.surface.width=rect.width;if(record.surface.height!==rect.height)record.surface.height=rect.height;this.renderer.setSize(rect.width,rect.height,false);this.renderer.clear();this.renderer.render(record.scene,this.camera);record.context.clearRect(0,0,rect.width,rect.height);record.context.drawImage(this.renderer.domElement,0,0);this.context.drawImage(record.surface,rect.x-minX,rect.y-minY);}
 }

 inspect(kind,slot){
  if(kind===undefined)return {model:this.model,frames:this.frame,commands:[...this.records.keys()].map(key=>{const [type,value]=key.split(":");return this.inspect(type,Number(value));}),sharedRenderer:this.renderer===this.shared?.renderer,errors:[...this.errors]};const key=kind+":"+slot,record=this.records.get(key),sample=pixels(record),data=this.windows.get(key);return {model:this.model,kind,slot,phase:record?.phase??"idle",...data,...sample,maskPixels:record?.phase==="stand"?sample.pixels:0,completionPixels:record?.phase==="stand"?0:sample.pixels,remainingMs:Math.max(0,(data?.untilMs??0)-(data?.nowMs??0)),progressPermille:record?.progressPermille??0,nativeFrame:record?.nativeFrame??null,sequence:record?.phase==="stand"?record.instance.source.model.sequences[record.instance.sequenceIndex]?.name:null,painted:Boolean(record&&record.painted===this.frame&&sample.pixels>0),gpuPaints:record?.gpuPaints??0,instance:record?.serial??null,button:record?.button??null,sourceGeosets:this.source?.model.geosets.length??0,visibleGeosets:record?.phase==="stand"?record.instance.bindings.filter(value=>value.mesh.visible).map(value=>value.geosetIndex):[],absent:!record,errors:[...this.errors]};
 }

 destroy(){
  if(this.destroyed)return;this.destroyed=true;for(const record of [...this.records.values()])this.release(record);if(this.ownsModels){for(const texture of this.models?.textures.values()??[])texture.dispose();for(const model of this.models?.models.values()??[])for(const geometry of model.geometries)geometry.dispose();}if(this.ownsRenderer){this.renderer.dispose();this.renderer.forceContextLoss();}this.canvas.remove();
 }
}
