import {DotaAssets}from "../web/assets.mjs";
import {DotaWorld}from "../web/world.mjs";
import {Battlefield}from "../web/battlefield.mjs";
import {DotaHUD}from "../web/hud.mjs";
import {DotaMatch}from "../shared/match.mjs";
import {worldPoint}from "../shared/combat-rules.mjs";

const errors=[];
window.addEventListener("error",e=>errors.push(e.message));
window.addEventListener("unhandledrejection",e=>errors.push(String(e.reason)));
const root=document.querySelector("main");
try{
 const manifest=await(await fetch("/manifest.json")).json(),assets=new DotaAssets(manifest);
 await assets.prepare();
 const scene=await(await fetch("/scene.json")).json(),data=await(await fetch("/combat.json")).json();
 const world=new DotaWorld(root.querySelector("canvas"),assets,scene);
 await world.load(await(await fetch("/scene.w3x")).arrayBuffer());
 new DotaHUD(root,assets,{...scene.selection,commands:scene.commands});
 const field=new Battlefield(world,data,root);world.battle=field;await field.prepare();
 const match=new DotaMatch(new Uint8Array(assets.bytes.get("dota-pathing.bin")),data,"duel");
 for(const actor of [0,1]){match.apply({actor,type:"pick",arg:actor,sequence:1,frame:match.frame+1});match.advance();}
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 const source=match.hero(0),target=match.hero(1);
 let origin;
 for(let y=704;y<=1280&&!origin;y+=64)for(let x=-1600;x<=-800;x+=64){
  if(match.nav.walkable(x,y)&&match.nav.walkable(x+350,y)&&match.vision.height(x*256,y*256)===match.vision.height((x+350)*256,y*256)){origin=[x,y];break;}
 }
 if(!origin)throw Error("Missing original-map stun fixture");
 Object.assign(source,worldPoint(...origin),{skills:[1,0,0,0],idleAggro:false,order:{type:"hold"}});
 Object.assign(target,worldPoint(origin[0]+350,origin[1]),{level:7,idleAggro:false,order:{type:"hold"}});
 match.updateVitals(target);match.vision.update(match,true);
 if(!match.visibleTo(0,target))throw Error("Stun fixture target is outside sight");
 world.cameraTarget=[origin[0]+175,origin[1]];world.updateCamera();field.sync(match,0);
 world.setSelected(world.hero);world.selectPortrait(world.hero);
 root.querySelector(".dota-loading").hidden=true;
 const baseline=match.checkpoint();let stunned;
 const sync=()=>{match.vision.update(match,true);field.lastFrame=-1;field.sync(match,0);field.fog.update(match,0);};
 world.onFrame=()=>field.sync(match,0);
 window.stunTest={
  cast:()=>{
   match.apply({actor:0,type:"cast",arg:0,target:2,sequence:match.sequences[0]+1,frame:match.frame+1});
   while(!match.hero(1).stunUntil&&match.frame<100)match.advance();
   if(!match.hero(1).stunUntil)throw Error("Stun fixture cast did not reach target");
   stunned=match.checkpoint();sync();return match.frame;
  },
  inspect:()=>({frame:match.frame,target:match.hero(1),statuses:field.visuals.inspect().statuses,particles:field.visuals.inspect().particles,errors:[...errors,...world.errors,...field.visuals.emitters.errors]}),
  advance:n=>{match.advance(n);sync();},
  hide:()=>{Object.assign(match.hero(1),worldPoint(6000,6000));sync();},
  kill:()=>{match.hero(1).hp=0;sync();},
  restore:()=>{match.restore(stunned);sync();},
  reset:()=>{match.restore(baseline);sync();},
  statusPixels:()=>{
   const status=field.visuals.statuses.get(2),renderer=world.renderer,gl=renderer.getContext();
   const point=status.mesh.position.clone().project(world.camera),size=96;
   const x=Math.round((point.x+1)*world.canvas.width/2)-size/2,y=Math.round((point.y+1)*world.canvas.height/2)-size/2;
   const before=new Uint8Array(size*size*4),after=new Uint8Array(before.length);
   renderer.setScissorTest(false);renderer.setViewport(0,0,world.canvas.width,world.canvas.height);
   renderer.clear();field.fog.render();gl.readPixels(x,y,size,size,gl.RGBA,gl.UNSIGNED_BYTE,before);
   status.mesh.visible=false;renderer.clear();field.fog.render();gl.readPixels(x,y,size,size,gl.RGBA,gl.UNSIGNED_BYTE,after);
   status.mesh.visible=true;renderer.clear();field.fog.render();
   let pixels=0,maximum=0;
   for(let i=0;i<before.length;i+=4){
    const change=Math.max(Math.abs(before[i]-after[i]),Math.abs(before[i+1]-after[i+1]),Math.abs(before[i+2]-after[i+2]));
    if(change>8)pixels++;maximum=Math.max(maximum,change);
   }
   return {pixels,maximum,sequence:status.mesh.source.model.sequences[status.mesh.sequenceIndex].name,scale:status.mesh.scale.toArray(),materials:status.mesh.bindings.map(b=>({visible:b.mesh.visible,color:b.mesh.material.color.toArray(),opacity:b.mesh.material.opacity,side:b.mesh.material.side,flags:b.layer.flags}))};
  },
  expectedAttachment:()=>{
   const object=field.dynamic.get(2),model=object.instance.source.model;
   const attachment=model.attachments.find(a=>/^overhead(?:\s|$)/i.test(a.name));
   object.instance.updateMatrixWorld(true);
   const bone=object.instance.bones[attachment.objectId];
   const point=bone.position.clone().fromArray(model.pivotPoints[attachment.objectId]).applyMatrix4(bone.matrixWorld);
   return {name:attachment.name,world:point.toArray(),scale:object.scale};
  },
 };
 document.body.dataset.ready="true";
}catch(error){document.body.dataset.failed=String(error);throw error;}
