import * as THREE from "three";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,lanes,teams}from "../shared/combat-rules.mjs";
import {fixed}from "../shared/navigation.mjs";
import {decodeOperation,encodeOperation}from "../shared/movement.mjs";
import {OperationStream}from "../web/synchronization.mjs";
import {Battlefield}from "../web/battlefield.mjs";

const side=Number(new URL(location.href).searchParams.get("team"));
const options={selection:"ap",preparationSeconds:0,playerTeams:[side,1-side],roomSeed:6789};
const packets=[],pointers=[],waves=[],checks=[],restores=[];
let stream,world,field,peer,frames=0,replayed=0;
document.addEventListener("pointerdown",e=>pointers.push({trusted:e.isTrusted,kind:e.pointerType,button:e.button,x:e.clientX,y:e.clientY}),true);
const prepare=Battlefield.prototype.prepare;
Battlefield.prototype.prepare=function(){
 field=this;
 world=field.world;
 return prepare.call(this);
};

const creeps=match=>[...match.units.values()].filter(unit=>unit.kind==="creep");
const position=unit=>[unit.x/fixed,unit.y/fixed];
const details=(match,unit)=>({id:unit.id,key:unit.key,lane:unit.lane,team:unit.team,role:unit.role,xy:position(unit),action:unit.action,facing:unit.facing,speed:match.stats(unit).speed});
const emit=DotaMatch.prototype.emit;
DotaMatch.prototype.emit=function(kind,values){
 emit.call(this,kind,values);
 if(this===stream?.state&&kind==="wave")waves.push({frame:this.frame,wave:this.wave,units:creeps(this).map(unit=>details(this,unit))});
};

function install(snapshot){
 stream.installCheckpoint({actor:0,mode:"duel",tickMs:50,token:"",identity:stream.identity,state:snapshot});
}

function confirm(){
 const match=stream.state;
 const packet=encodeOperation({type:"clock",actor:0,frame:match.frame,sequence:parseInt(match.checksum(),16)});
 stream.receive(packet);
 if(stream.recovering||stream.anchor.frame!==match.frame)throw Error("Clock confirmation failed at "+match.frame);
 field.lastFrame=-1;
 stream.onChange(match,match);
}

function step(){
 const match=stream.state,before=match.frame;
 stream.step();
 if(match.frame!==before+1)throw Error("Nonsequential match frame");
 frames++;
 if(match.frame<3020&&(match.wave||creeps(match).length))throw Error("Premature wave at "+match.frame);
 if(peer){
  peer.advance();
  if(peer.checksum()!==match.checksum())throw Error("Rejoin diverged at "+match.frame);
  replayed++;
 }
}

function submit(bytes){
 const op=decodeOperation(bytes);
 if(!stream.state.apply(op))throw Error("Refused hand input "+JSON.stringify(op));
 packets.push({...op,bytes:bytes.byteLength});
}

OperationStream.prototype.connect=function(){
 stream=this;
 this.socket={readyState:WebSocket.OPEN,send:bytes=>{
  submit(bytes);
  this.prediction=null;
  this.unconfirmed=[];
  step();
  confirm();
 }};
 install(DotaMatch.open(this.grid,this.data,"duel",options).checkpoint());
};
OperationStream.prototype.update=function(){if(this.state)this.onChange(this.state,this.state);};

const paint=()=>new Promise(resolve=>requestAnimationFrame(resolve));
function observe(){
 const match=stream.state,hero=match.hero(0);
 const label=key=>document.querySelector('[data-resource="'+key+'"]')?.textContent;
 const button=document.querySelector('[data-command="pick-sven"]');
 const slot=Number(button?.dataset.cooldownSlot);
 const stock=button?window.dota.inspectCooldown("stock",slot):null;
 return {
  frame:match.frame,confirmed:stream.anchor.frame,phase:match.phase,opening:match.draft.opening,
  clock:[Number(label("minutes")),Number(label("seconds"))],wave:match.wave,creeps:creeps(match).length,
  heroes:match.players.map(value=>value?.key??null),hero:hero&&{id:hero.id,team:hero.team,xy:position(hero),action:hero.action,gold:hero.gold},
  stock:button&&{disabled:button.disabled,slot,mask:stock?.maskPixels,painted:stock?.painted,until:stock?.untilFrame},
  waveEvents:waves.length,checksum:match.checksum(),orders:packets.length,
 };
}

async function advanceTo(frame){
 if(frame<stream.state.frame)throw Error("Backward step");
 while(stream.state.frame<frame)step();
 confirm();
 await paint();
 await paint();
 const value=observe();
 checks.push(value);
 return value;
}

function focus(x,y,distance){
 world.distance=distance;
 world.cameraTarget=[x,y];
 world.updateCamera();
 confirm();
}

function point(x,y,height=0){
 const p=world.clientPoint(...world.project({x,y},height));
 return [Math.round(p.x),Math.round(p.y)];
}

function tavern(){
 const item=world.taverns.find(entry=>entry.type===stream.data.heroes.sven.tavern);
 focus(-7000,6500,1650);
 for(const height of [70,120,40,0]){
  const [x,y]=point(item.x,item.y,height),p=world.framePoint(x,y);
  if(document.elementFromPoint(x,y)===world.canvas&&world.pick(p.x,p.y)===item)return [x,y];
 }
 throw Error("Tavern is not selectable");
}

function queuePeer(){
 const match=stream.state;
 if(match.frame!==300||match.hero(1))throw Error("Unexpected second seat");
 submit(encodeOperation({type:"pick",actor:1,arg:heroes.indexOf("sniper"),sequence:match.sequences[1]+1,frame:match.frame+1}));
 return packets.at(-1);
}

function movePoint(){
 const match=stream.state,hero=match.hero(0),[x,y]=position(hero),direction=hero.team===0?1:-1;
 for(const [dx,dy]of [[340,160],[410,90],[240,250],[300,0],[0,300],[230,-90],[-180,70]]){
  const aim=[x+dx*direction,y+dy*direction];
  const screen=point(...aim),frame=world.framePoint(...screen);
  const ground=world.groundAt(frame.x,frame.y);
  if(!ground||document.elementFromPoint(...screen)!==world.canvas||world.pick(frame.x,frame.y))continue;
  const tx=Math.round(ground.x),ty=Math.round(ground.y);
  if(match.nav.walkable(tx,ty))return screen;
 }
 throw Error("No walkable destination visible from the fountain");
}

async function rejoin(){
 const previous=stream.state;
 const encoded=JSON.stringify(previous.checkpoint());
 const before=previous.checksum(),ids=creeps(previous).map(unit=>unit.id);
 install(JSON.parse(encoded));
 peer=previous;
 confirm();
 await paint();
 const current=stream.state;
 const row={frame:current.frame,before,after:current.checksum(),ids,restoredIds:creeps(current).map(unit=>unit.id),events:current.events.map(event=>event.kind),wave:current.wave};
 restores.push(row);
 return row;
}

function comparePixels(instances){
 const renderer=world.renderer,prior=renderer.getRenderTarget(),view=renderer.getViewport(new THREE.Vector4()),clip=renderer.getScissor(new THREE.Vector4()),scissor=renderer.getScissorTest();
 const target=new THREE.WebGLRenderTarget(world.canvas.width,world.canvas.height);
 const draw=()=>{
  renderer.setRenderTarget(target);renderer.setViewport(0,0,target.width,target.height);renderer.setScissorTest(false);
  renderer.clear();renderer.render(world.scene,world.camera);
  const b=new Uint8Array(target.width*target.height*4);
  renderer.readRenderTargetPixels(target,0,0,target.width,target.height,b);
  return b;
 };
 const shown=instances.map(instance=>instance.visible);
 try{
  const a=draw();
  for(const mesh of instances)mesh.visible=false;
  const b=draw();
  let pixels=0,maximum=0;
  for(let i=0;i<a.length;i+=4){
   const gap=Math.max(Math.abs(a[i]-b[i]),Math.abs(a[i+1]-b[i+1]),Math.abs(a[i+2]-b[i+2]));
   if(gap>8)pixels++;
   maximum=Math.max(gap,maximum);
  }
  return {pixels,maximum};
 }finally{
  instances.forEach((mesh,i)=>{mesh.visible=shown[i];});
  renderer.setRenderTarget(prior);renderer.setViewport(view);renderer.setScissor(clip);renderer.setScissorTest(scissor);target.dispose();
 }
}

function laneModels(lane){
 const match=stream.state;
 return creeps(match).filter(unit=>unit.team===side&&unit.lane===lane).map(unit=>{
  const object=field.dynamic.get(unit.id),instance=object?.instance;
  const [x,y]=position(unit);
  return {...details(match,unit),height:world.height(x,y),model:instance?.source?.path,visible:instance?.visible??false,
   sequence:instance?.source.model.sequences[instance.sequenceIndex]?.name,screen:point(x,y,40),
   rendered:instance?.position.toArray(),error:instance?Math.hypot(x-instance.position.x,y-instance.position.y):null};
 });
}

async function laneFrame(lane,origin){
 const match=stream.state;
 const before=match.checksum();
 const members=creeps(match).filter(unit=>unit.team===side&&unit.lane===lane);
 const points=members.length?members.map(position):origin;
 const x=points.map(p=>p[0]),y=points.map(p=>p[1]);
 const distance=Math.max(1100,(Math.max(...x)-Math.min(...x))*1.3,(Math.max(...y)-Math.min(...y))*1.65);
 focus((Math.min(...x)+Math.max(...x))/2,(Math.min(...y)+Math.max(...y))/2-75,distance);
 await paint();await paint();
 let models=laneModels(lane);
 for(let i=0;i<90&&models.some(item=>item.error>0.15);i++){await paint();models=laneModels(lane);}
 const present=[...field.dynamic.values()].filter(object=>object.unit?.kind==="creep"&&object.unit.team===side&&object.unit.lane===lane&&object.instance.visible);
 const effects={};
 for(const role of ["melee","ranged"]){
  const meshes=present.filter(item=>item.unit.role===role).map(item=>item.instance);
  if(meshes.length)effects[role]=comparePixels(meshes);
 }
 if(before!==match.checksum())throw Error("Rendering changed gameplay");
 return {lane,side,...observe(),models,present:present.map(obj=>obj.battleId),effects,origins:origin.map(([a,b])=>[a,b,world.height(a,b)])};
}

async function barracks(lane){
 const match=stream.state;
 const buildings=match.structures.filter(unit=>unit.role==="barracks"&&unit.lane===lane&&unit.team===side);
 if(buildings.length!==2)throw Error("Missing barracks for "+lane);
 focus((buildings[0].x+buildings[1].x)/(2*fixed),(buildings[0].y+buildings[1].y)/(2*fixed),1300);
 await paint();await paint();
 return buildings.map(unit=>{
  const object=field.static.get(unit.id),mesh=object.instance,model=mesh.nativePose??mesh;
  return {id:unit.id,name:unit.key,team:unit.team,lane:unit.lane,role:unit.barracksKind,frame:match.frame,wave:match.wave,model:model.source.path,
   sequence:model.source.model.sequences[model.sequenceIndex]?.name,available:model.source.model.sequences.map(row=>row.name),
   visible:mesh.visible,alternate:model.alternate,xy:position(unit)};
 });
}

function traceWave(){
 const match=stream.state;
 return {ruleVersion,frames,replayed,side,packets,pointers,waves,checks,restores,
  units:creeps(match).map(unit=>details(match,unit)),lateAssetRequests:window.dota.inspect().lateAssetRequests,
  errors:window.dota.inspect().errors,rejections:match.events.filter(event=>event.kind==="rejected")};
}

window.firstWave={observe,advanceTo,tavern,movePoint,queuePeer,rejoin,laneFrame,barracks,traceWave,roster:()=>creeps(stream.state).map(unit=>details(stream.state,unit))};
await import("../web/client.mjs");
