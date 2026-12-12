import * as THREE from "three";
import {fixed}from "../shared/navigation.mjs";
import {solarTimeAt}from "../shared/solar-clock.mjs";
import {blindMissBasisPoints}from "../shared/blind.mjs";
import {isSilenced}from "../shared/silence.mjs";
import {Battlefield}from "../web/battlefield.mjs";
import {DotaHUD}from "../web/hud.mjs";
import {OperationStream}from "../web/synchronization.mjs";

let field,stream,world,farPoint,hud;
const prepare=Battlefield.prototype.prepare;
const install=OperationStream.prototype.installCheckpoint;
const update=DotaHUD.prototype.update;
DotaHUD.prototype.update=function(...args){hud=this;return update.apply(this,args);};
Battlefield.prototype.prepare=function(){field=this;world=this.world;return prepare.call(this);};
OperationStream.prototype.installCheckpoint=function(packet){stream=this;return install.call(this,packet);};

function sync(){
 field.lastFrame=-1;
 stream.onChange(stream.state,stream.state);
}
function advance(frames){
 if(!Number.isSafeInteger(frames)||frames<1)throw Error("Expected positive fixture frame count");
 const displayed=Math.min(20,frames);
 if(frames>displayed)stream.state.advance(frames-displayed);
 window.registeredEffects.step(displayed);
 return stream.state.frame;
}
function camera(x,y){
 world.cameraTarget=[x/fixed,y/fixed];world.updateCamera();world.camera.updateMatrixWorld();sync();
}
function position(far){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1);
 if(far&&!farPoint){
  for(let dx=1472;dx>=-1472&&!farPoint;dx-=64)for(let dy=-1472;dy<=1472;dy+=64){
   const length=dx*dx+dy*dy;
   if(length<1440**2||length>1504**2)continue;
   const point={x:hero.x+dx*fixed,y:hero.y+dy*fixed};
   if(match.nav.walkable(point.x/fixed,point.y/fixed)&&match.vision.canSee(hero,point,1800,false)){farPoint=point;break;}
  }
  if(!farPoint)throw Error("No unobstructed original terrain cell between day and night sight");
 }
 Object.assign(enemy,far?farPoint:{x:hero.x+200*fixed,y:hero.y},{order:{type:"hold"},idleAggro:false});
 for(const unit of [hero,enemy])unit.nextAttack=1000000;
 match.unitBodies.invalidate();match.vision.update(match,true);
 camera(far?enemy.x:hero.x+100*fixed,enemy.y);
 for(const unit of [hero,enemy]){
  const record=field.dynamic.get(unit.id);
  if(!record)continue;
  record.x=record.goalX=unit.x/fixed;record.y=record.goalY=unit.y/fixed;
  record.instance.position.set(record.x,record.y,world.height(record.x,record.y)+record.flyHeight);
 }
 return true;
}
function arrangeAt(elapsed,far){
 const match=stream.state;
 if(!Number.isSafeInteger(elapsed)||elapsed<=match.frame-match.started)throw Error("Fixture can only advance its starting phase");
 match.frame=match.started+elapsed;
 return position(far);
}
function crop(){
 const layer=document.querySelector(".dota-hud"),context=layer.getContext("2d");
 const width=Math.round(layer.width/4),height=Math.round(layer.height/10);
 const bytes=context.getImageData(Math.floor((layer.width-width)/2),0,width,height).data;
 let hash=2166136261;
 for(const byte of bytes)hash=Math.imul(hash^byte,16777619);
 return (hash>>>0).toString(16).padStart(8,"0");
}
function timeIndicator(){
 const instance=hud?.timeIndicator?.instance;
 if(!instance)return null;
 return {path:instance.source.path,sequence:instance.source.model.sequences[instance.sequenceIndex]?.name,elapsedUs:Math.round(instance.elapsed*1000)};
}
function prepareScepter(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1);
 Object.assign(hero,{x:-992*fixed,y:800*fixed});
 Object.assign(enemy,{x:-2336*fixed,y:32*fixed});
 if(match.vision.height(enemy.x,enemy.y)<=match.vision.height(hero.x,hero.y)||match.vision.canSee(hero,enemy,1800,false)||!match.vision.canSee(hero,enemy,1800,true))throw Error("Scepter fixture must be on original obstructed high ground");
 const drop={id:match.nextId++,itemId:"I0AY",charges:0,x:hero.x-96*fixed,y:hero.y};
 match.drops.push(drop);
 match.unitBodies.invalidate();match.vision.update(match,true);
 camera(hero.x,hero.y);
 advance(4);
 return {drop:drop.id,point:window.registeredEffects.dropPoint(drop.id),height:[match.vision.height(hero.x,hero.y),match.vision.height(enemy.x,enemy.y)]};
}
function focusHighGround(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1);
 camera(enemy.x,enemy.y);
 return {nextSample:hero.skillState.nightStalker.nextSight-match.frame,inventory:hero.inventory.map(entry=>entry?.id??null),ability:match.rank(hero,3).nativeAbility};
}
function status(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1),index=match.vision.index(enemy.x,enemy.y);
 const elapsed=Math.max(0,Math.floor((match.frame-match.started)/20));
 const miniFogAlpha=field.minimapView.fogImage.data[((255-Math.floor(index/256))*256+index%256)*4+3];
 const proxy=match.reveals.find(entry=>entry.source===hero.id&&entry.proxyType==="o01A");
 return {frame:match.frame,eventId:match.eventId,elapsedSeconds:elapsed,solarTime:solarTimeAt(match),clock:match.solarClock,night:match.isNight(),sight:match.sight(hero),hunterLevel:hero.skillState?.nightStalker?.hunterLevel,skills:[...hero.skills],targetBlindBasisPoints:blindMissBasisPoints(match,enemy),targetSilenced:isSilenced(match,enemy),canSeeTarget:match.visibleTo(hero.team,enemy),cellState:match.vision.stateAt(hero.team,enemy.x,enemy.y),fogTextureByte:field.fog.values[index],miniFogAlpha,proxy,targetMeshVisible:Boolean(field.dynamic.get(enemy.id)?.instance.visible),heroFixed:[hero.x,hero.y],enemyFixed:[enemy.x,enemy.y],targetId:enemy.id,displayTime:document.querySelector(".dota-match-time").textContent,topHudHash:crop(),timeIndicator:timeIndicator()};
}
async function displayedStatus(){
 await new Promise(resolve=>requestAnimationFrame(resolve));
 return {...status(),miniMarker:field.minimapView.last.markerIds.includes(stream.state.hero(1).id),fogVersion:field.fog.texture.version};
}
function awaitCast(slot,after){
 const match=stream.state,hero=match.hero(0);
 for(let i=0;i<65;i++){
  const event=match.events.find(value=>value.n>after&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);
  if(event)return event;
  advance(1);
 }
 throw Error("Encoded hero cast did not reach effect "+slot);
}
function input(){return {...window.registeredEffects.trace(),activePointers:window.dota.inspect().input.pointers};}
function shadow(){
 const match=stream.state,hero=match.hero(0),item=field.visuals.attachments.get(`night-stalker:${hero.id}:fear-shadow`);
 if(!item?.mesh.visible)return null;
 const mesh=item.mesh;
 return {model:mesh.source.path,opacityByte:mesh.nativeOpacityByte,tint:mesh.nativeTint?.getHex(),sequence:mesh.source.model.sequences[mesh.sequenceIndex]?.name,scaleMilli:Math.round(mesh.scale.x*1000),frame:match.frame};
}
function hudProbe(){
 const model="ui\\console\\nightelf\\nightelfui-timeindicator.mdx",roots=[];
 world.scene.traverse(node=>{if(node.source?.path===model)roots.push({visible:node.visible,sequence:node.source.model.sequences[node.sequenceIndex]?.name});});
 const canvas=document.querySelector(".dota-hud"),rect=canvas.getBoundingClientRect();
 return {worldSceneTimeIndicatorRoots:roots,topText:document.querySelector(".dota-match-time").outerHTML,hudCanvases:[...document.querySelectorAll("main canvas[class]")].map(value=>value.className),canvasSize:[canvas.width,canvas.height],screenHudBounds:[rect.x,rect.y,rect.width,rect.height].map(Math.round),cropLogical:[600,0,400,120],model};
}
async function targetPixels(){
 await new Promise(resolve=>requestAnimationFrame(resolve));
 const match=stream.state,object=field.dynamic.get(match.hero(1).id),renderer=world.renderer;
 if(!object?.instance.visible)throw Error("Visible original enemy model missing at night");
 const target=new THREE.WebGLRenderTarget(384,288);
 const previous=renderer.getRenderTarget(),viewport=renderer.getViewport(new THREE.Vector4()),scissor=renderer.getScissor(new THREE.Vector4()),scissorTest=renderer.getScissorTest(),visible=object.instance.visible;
 function read(){
  renderer.setRenderTarget(target);renderer.setViewport(0,0,target.width,target.height);renderer.setScissorTest(false);
  renderer.clear();renderer.render(world.scene,world.camera);
  const data=new Uint8Array(target.width*target.height*4);renderer.readRenderTargetPixels(target,0,0,target.width,target.height,data);return data;
 }
 try{
  const a=read();object.instance.visible=false;const b=read();let pixels=0,maximum=0;
  for(let i=0;i<a.length;i+=4){const delta=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));if(delta>8)pixels++;maximum=Math.max(maximum,delta);}
  return {pixels,maximum,model:object.instance.source.path,geosets:object.instance.bindings.length,width:target.width,height:target.height};
 }finally{
  object.instance.visible=visible;renderer.setRenderTarget(previous);renderer.setViewport(viewport);renderer.setScissor(scissor);renderer.setScissorTest(scissorTest);target.dispose();
 }
}
window.nightStalkerBrowser={status,displayedStatus,arrangeAt,advance,awaitCast,near:()=>position(false),targetPixels,hudProbe,input,shadow,prepareScepter,focusHighGround};
await import("./registered_hero_effects_scene.mjs");
