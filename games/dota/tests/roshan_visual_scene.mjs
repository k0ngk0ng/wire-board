import * as THREE from "three";
import {OperationStream} from "../web/synchronization.mjs";
import {Battlefield} from "../web/battlefield.mjs";
import {nativeModelTree} from "../web/model.mjs";
import {heroVisuals} from "../shared/hero-kits/registry.mjs";

const draw=()=>new Promise(resolve=>requestAnimationFrame(resolve));
const pointers=[],keys=[],captures=new Map(),clocks=[],poses=[];
document.addEventListener("pointerdown",e=>pointers.push({type:e.pointerType,button:e.button,trusted:e.isTrusted}),true);
document.addEventListener("keydown",e=>keys.push({key:e.key.toLowerCase(),trusted:e.isTrusted}),true);
let field,world,stream;
const tick=OperationStream.prototype.update;
OperationStream.prototype.update=function(time){
 stream=this;
 return tick.call(this,this.anchor?this.anchor.time-1:time);
};
const prepare=Battlefield.prototype.prepare;
Battlefield.prototype.prepare=function(){
 field=this;world=this.world;
 return prepare.call(this);
};
const boss=()=>[...stream.state.units.values()].find(unit=>unit.kind==="roshan"&&unit.hp>0);
const rolePaths=()=>{
 const d=stream.state.data.roshan,c=d.combat;
 return {body:d.unit.model,slam:c.slam.effect.model,slow:c.slam.buff.model,shield:c.shield.effect.model,bash:c.bash.buff.model};
};
function sequence(mesh){return mesh.source.model.sequences[mesh.sequenceIndex]?.name;}
function pose(mesh){
 mesh.updateMatrixWorld(true);
 const entries=mesh.source.model.attachments.filter(node=>/hand|foot|head/i.test(node.name));
 const joints=entries.map(node=>{
  const point=new THREE.Vector3().fromArray(mesh.source.model.pivotPoints[node.objectId]).applyMatrix4(mesh.bones[node.objectId].matrixWorld);
  return point.toArray().map(v=>Math.round(v*1000));
 });
 return {frame:stream.state.frame,age:Math.round(mesh.elapsed),sequence:sequence(mesh),joints};
}
const animate=Battlefield.prototype.animate;
Battlefield.prototype.animate=function(elapsed){
 const result=animate.call(this,elapsed);
 if(stream?.state?.phase!=="playing"||poses.length>=24)return result;
 const unit=boss(),mesh=unit&&this.dynamic.get(unit.id)?.instance;
 if(mesh?.visible&&sequence(mesh)?.toLowerCase()==="spell slam")poses.push(pose(mesh));
 return result;
};

async function control(action="state",value="",event=""){
 const checkpoint=stream.checkpoints;
 const response=await fetch("/control?"+new URLSearchParams({action,value,event}),{method:"POST"});
 if(!response.ok)throw Error(await response.text());
 const host=await response.json();
 if(host.failures.length)throw Error(host.failures.join("\n"));
 for(let i=0;i<150;i++){
  await draw();
  const match=stream.state;
  if(["reset","prepare","view"].includes(action)&&stream.checkpoints<=checkpoint)continue;
  if(match?.frame!==host.frame||match.round!==host.round||stream.actor!==host.actor||field.match!==match)continue;
  const hash=match.checksum();
  if(hash!==host.checksum)throw Error("Roshan replay mismatch at "+match.frame+" "+hash+" "+host.checksum);
  clocks.push([match.frame,hash,stream.actor,stream.checkpoints]);
  return host;
 }
 throw Error("Clock did not converge "+JSON.stringify({local:stream.inspect(),host}));
}
async function focus(x,y){
 world.cameraTarget=[x,y];world.updateCamera();world.camera.updateMatrixWorld();
 await draw();await draw();
}
async function pitCamera(){
 const [x,y]=stream.state.data.roshan.spawn;
 await focus(x-120,y);
}
function point(object){
 if(!object?.instance.visible)throw Error("Selected object not rendered");
 const bounds=object.hitBox??object.instance.nativeBounds;
 for(const h of [(bounds.min.z+bounds.max.z)*object.scale/2,110,70,45,20,160]){
  const [px,py]=world.project(object,h);
  for(const dx of [0,8,-8,20,-20])for(const dy of [0,-8,8,-18,18]){
   const raw=world.clientPoint(px+dx,py+dy),x=Math.round(raw.x),y=Math.round(raw.y),hit=world.framePoint(x,y);
   if(document.elementFromPoint(x,y)===world.canvas&&world.pick(hit.x,hit.y)===object)return [x,y];
  }
 }
 throw Error("No selectable pixel "+object.type);
}
function rows(){
 const paths=rolePaths(),matches=[],visual=field.visuals,unit=boss(),object=field.dynamic.get(unit.id);
 if(object?.instance.visible)matches.push({role:"body",kind:"unit",target:unit.id,mesh:object.instance});
 for(const [kind,items] of [["attachment",visual.attachments.values()],["status",visual.statuses.values()],["burst",visual.bursts],["effect",visual.skillEffects.values()]]){
  for(const item of items){
   const role=Object.keys(paths).find(key=>paths[key]===item.mesh.source.path);
   if(role&&item.mesh.visible)matches.push({kind,role,target:item.target,mesh:item.mesh,source:item.source,key:item.key,attachment:item.attachment,point:item.point});
  }
 }
 return matches;
}
function describe(row){
 const {mesh,...value}=row;
 return {...value,model:mesh.source.path,position:mesh.position.toArray(),scale:mesh.scale.x,sequence:sequence(mesh),age:Math.round(mesh.elapsed)};
}
function seen(){
 const match=stream.state,unit=boss(),side=match.teamOf(stream.actor);
 const paths=Object.values(rolePaths());
 const particles=field.visuals.emitters.particles.filter(row=>paths.includes(row.record.state.instance.source.path));
 const clap=particles.filter(p=>p.record.state.instance.source.path===match.data.roshan.combat.slam.effect.model);
 const origins=clap.map(p=>p.position.clone().addScaledVector(p.velocity,-p.ageMs/1000));
 return {actor:stream.actor,frame:match.frame,canSee:match.visibleTo(side,unit),fog:match.vision.stateAt(side,unit.x,unit.y),
  clapParticles:clap.length,clapOriginGap:Math.max(0,...origins.map(point=>Math.hypot(point.x-unit.x/256,point.y-unit.y/256))),
  visible:rows().map(describe),particles:particles.length,particleModels:[...new Set(particles.map(p=>p.record.state.instance.source.path))],
  descriptors:heroVisuals(match).filter(v=>v.key.startsWith("roshan:")).map(v=>({key:v.key,target:v.target,model:v.model,sequence:v.sequence,begin:v.begin,until:v.until}))};
}

function difference(items,label,includeDetached=false){
 const renderer=world.renderer,gl=renderer.getContext(),emitters=field.visuals.emitters,width=world.canvas.width,height=world.canvas.height;
 const viewport=renderer.getViewport(new THREE.Vector4()),scissor=renderer.getScissor(new THREE.Vector4()),test=renderer.getScissorTest(),prior=renderer.getRenderTarget();
 const particles=emitters.particles,states=emitters.states,selected=new Set(items.flatMap(r=>nativeModelTree(r.mesh)));
 if(includeDetached){
  const paths=Object.values(rolePaths());
  for(const state of states)if(paths.includes(state.instance.source.path))selected.add(state.instance);
 }
 const before=stream.state.checksum();
 function render(){
  renderer.setRenderTarget(null);renderer.setViewport(0,0,width,height);renderer.setScissorTest(false);
  renderer.clear();field.fog.render();
 }
 function read(){
  render();
  const buffer=new Uint8Array(width*height*4);
  gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,buffer);
  return buffer;
 }
 let count=0,maximum=0,minX=width,minY=height,maxX=-1,maxY=-1;
 try{
  const shown=read();
  if(label)captures.set(label,world.canvas.toDataURL("image/jpeg",0.93));
  for(const row of items)row.mesh.visible=false;
  emitters.particles=particles.filter(p=>!selected.has(p.record.state.instance));
  emitters.states=new Set([...states].filter(s=>!selected.has(s.instance)));
  emitters.draw();
  const hidden=read();
  for(let i=0;i<shown.length;i+=4){
   const delta=Math.max(Math.abs(shown[i]-hidden[i]),Math.abs(shown[i+1]-hidden[i+1]),Math.abs(shown[i+2]-hidden[i+2]));
   if(delta>8){
    count++;
    const x=(i>>2)%width,y=height-1-Math.floor((i>>2)/width);
    minX=Math.min(x,minX);minY=Math.min(y,minY);maxX=Math.max(x,maxX);maxY=Math.max(y,maxY);
   }
   maximum=Math.max(maximum,delta);
  }
 }finally{
  for(const row of items)row.mesh.visible=true;
  emitters.particles=particles;emitters.states=states;emitters.draw();render();
  renderer.setRenderTarget(prior);renderer.setViewport(viewport);renderer.setScissor(scissor);renderer.setScissorTest(test);
 }
 if(stream.state.checksum()!==before)throw Error("Renderer mutated state");
 return {width,height,pixels:count,maximum,bounds:count?[minX,minY,maxX,maxY]:null,frame:stream.state.frame,models:items.map(describe),label};
}
async function measure(role,target,label,kind=""){
 let best=null;
 for(let attempt=0;attempt<14;attempt++){
  const list=rows().filter(row=>row.role===role&&row.target===target&&(!kind||kind===row.kind));
  if(list.length){
   const sample=difference(list,label);
   if(!best||sample.pixels>best.pixels)best=sample;
   if(sample.pixels>=4&&sample.maximum>12)return sample;
  }
  await draw();
 }
 return best??{role,target,pixels:0,models:[],diagnostic:seen()};
}
async function reset(){
 await control("reset");
 pointers.length=0;keys.length=0;captures.clear();clocks.length=0;poses.length=0;
 const tavern=world.taverns.find(item=>item.type===stream.state.data.heroes.sven.tavern);
 await focus(tavern.x,tavern.y);
 return point(tavern);
}
async function arrange(caseName){
 const picked=await control();
 await pitCamera();
 const fog=seen();
 const prepared=await control("prepare",caseName);
 await pitCamera();
 return {picked,fog,prepared,visible:seen(),point:point(field.dynamic.get(boss().id))};
}
async function switchSide(label="fog"){
 const original=await control(),enemy=await control("view",1);
 await pitCamera();
 const hidden=seen(),leak=difference(rows(),label,true);
 const restored=await control("view",0);
 await pitCamera();
 return {original,enemy,hidden,leak,restored,view:seen()};
}
async function slam(){
 const start=await control(),pre=seen(),unit=start.boss.id;
 const body=await measure("body",unit,"action");
 const before=await control("step",9),windup=seen();
 const hit=await control("step",1),birth=seen();
 const clap=await measure("slam",unit,"clap");
 const early=await switchSide("impactFog");
 for(let i=0;i<12&&rows().some(row=>row.role==="slam"&&row.mesh.elapsed<165);i++)await draw();
 const ring=await measure("slam",unit,"ring");
 const middle=await control("step",5);
 return {start,pre,body,before,windup,hit,birth,clap,ring,early,middle,poses:[...poses]};
}
async function slow(){
 const current=await control();
 await pitCamera();
 const resumed=seen();
 const stand=await control("step",4),active=seen(),targets=[];
 for(const id of [stand.hero.id,...stand.companions])targets.push(await measure("slow",id,"slow-"+id,"attachment"));
 const switchResult=await switchSide();
 const owner=await measure("slow",stand.hero.id,"restored","attachment");
 const fallen=await control("step",2),ended=seen();
 await control("step",15);
 const exhausted=seen();
 await control("step",13);const last=seen();
 const expiry=await control("step",1),normal=seen();
 const death=await measure("slow",stand.hero.id,"expiry","burst");
 const fading=await switchSide("fading");
 await control("step",30);await control("step",10);
 return {current,resumed,stand,active,targets,switchResult,owner,fallen,ended,exhausted,last,expiry,normal,death,fading,later:seen()};
}
async function shield(){
 const impact=await control("step",20,"spellBlock"),first=seen();
 const sample=await measure("shield",impact.boss.id,"shield");
 const hit=await control("step",18,"impact");
 const until=impact.frame+20;
 if(hit.frame<until-1)await control("step",until-1-hit.frame);
 const last=seen(),after=await control("step",1);
 return {impact,first,sample,hit,last,after,expired:seen()};
}
async function bash(){
 let impact=await control();
 for(let i=0;i<35&&!impact.events.some(event=>event.kind==="bashImpact");i++)impact=await control("step",20,"bashImpact");
 const sample=await measure("bash",impact.hero.id,"bash");
 const switchResult=await switchSide();
 const restored=await measure("bash",impact.hero.id,"restored");
 await control("step",30);
 const last=await control("step",2),latest=seen(),end=await control("step",1);
 return {impact,sample,switchResult,restored,last,latest,end,expired:seen()};
}
function trace(){
 const result=window.dota.inspect();
 return {pointers,keys,clocks,network:stream.inspect(),lateAssetRequests:result.lateAssetRequests,errors:result.errors,unresolved:result.unresolved,images:[...captures.keys()]};
}
window.roshanVisual={reset,arrange,slam,slow,shield,bash,seen,trace,capture:label=>captures.get(label)};
await import("../web/client.mjs");
