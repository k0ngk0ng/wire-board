import {DotaAssets}from "../web/assets.mjs";
import {DotaWorld}from "../web/world.mjs";
import {Battlefield}from "../web/battlefield.mjs";
import {DotaHUD}from "../web/hud.mjs";
import {DotaMatch}from "../shared/match.mjs";
import {worldPoint}from "../shared/combat-rules.mjs";

const root=document.querySelector("main"),errors=[];
window.addEventListener("error",event=>errors.push(event.message));window.addEventListener("unhandledrejection",event=>errors.push(String(event.reason)));
try{
 const assets=new DotaAssets(await(await fetch("/manifest.json")).json());await assets.prepare();
 const scene=await(await fetch("/scene.json")).json(),data=await(await fetch("/combat.json")).json();
 const world=new DotaWorld(root.querySelector("canvas"),assets,scene);await world.load(await(await fetch("/scene.w3x")).arrayBuffer());
 new DotaHUD(root,assets,{...scene.selection,commands:scene.commands});
 const field=new Battlefield(world,data,root);world.battle=field;await field.prepare();
 const match=new DotaMatch(new Uint8Array(assets.bytes.get("dota-pathing.bin")),data,"duel");
 for(const actor of [0,1]){match.apply({actor,type:"pick",arg:actor,sequence:1,frame:match.frame+1});match.advance();}
 const tower=match.structures.find(unit=>match.blueprint(unit).id==="I80"),target=match.hero(1),definition=match.blueprint(tower);
 for(const unit of match.structures)if(unit!==tower&&unit.role!=="ancient")unit.hp=0;
 const original=[tower.x/256,tower.y/256];let placed=false;
 for(const [dx,dy]of [[450,0],[0,450],[-450,0],[0,-450],[320,320],[-320,-320]]){
  if(!match.nav.walkable(original[0]+dx,original[1]+dy))continue;
  Object.assign(target,worldPoint(original[0]+dx,original[1]+dy));match.vision.update(match,true);
  if(match.visibleTo(0,target)){placed=true;break;}
 }
 if(!placed)throw Error("No original visible tower target location");
 target.order={type:"hold"};target.hp=target.maxHp=1000000;
 target.nextAttack=1000000000;
 field.sync(match,0);world.setSelected(field.static.get(tower.id));
 world.cameraTarget=[Math.round((tower.x+target.x)/512),Math.round((tower.y+target.y)/512)];world.distance=1450;world.updateCamera();field.fog.update(match,0);
 let playing=false,time=performance.now(),seen=0;
 const tick=()=>{
  match.advance();field.sync(match,0);
  for(const event of match.events)if(event.n>seen){if(event.kind==="attackImpact")field.effect(event,match);seen=event.n;}
 };
 world.onFrame=now=>{if(!playing){time=now;return;}while(now-time>=50){tick();time+=50;}};
 const object=field.static.get(tower.id);
 const render=()=>{world.renderer.setScissorTest(false);world.renderer.setViewport(0,0,world.canvas.width,world.canvas.height);world.renderer.clear();field.fog.render();};
 const pixels=()=>{const gl=world.renderer.getContext(),body=new Uint8Array(world.canvas.width*world.canvas.height*4);gl.readPixels(0,0,world.canvas.width,world.canvas.height,gl.RGBA,gl.UNSIGNED_BYTE,body);return body;};
 window.towerTest={
  inspect:()=>({frame:match.frame,tower:{id:tower.id,sourceId:definition.id,action:tower.action,actionAt:tower.actionAt,sequence:object.instance.source?.model.sequences[object.instance.sequenceIndex]?.name,elapsed:Math.round(object.instance.elapsed??0),independent:Boolean(object.instance.skeleton),visible:object.instance.visible,shadow:world.shadows.records.some(row=>row.def.id===definition.id)},target:{hp:target.hp,x:target.x/256,y:target.y/256},definition,effects:field.visuals.inspect(),errors}),
  play:()=>{playing=true;time=performance.now();},
  pause:()=>{playing=false;},
  projectilePixels:()=>{
   playing=false;
   const shot=[...field.visuals.flights.values()].find(shot=>shot.source===tower.id);if(!shot)throw Error("No tower missile in flight");
   render();const before=pixels();shot.mesh.visible=false;render();const after=pixels();shot.mesh.visible=true;render();let changed=0;
   for(let i=0;i<before.length;i+=4)if(Math.max(Math.abs(before[i]-after[i]),Math.abs(before[i+1]-after[i+1]),Math.abs(before[i+2]-after[i+2]))>5)changed++;
   return {changed,path:shot.path,position:shot.mesh.position.toArray(),source:tower.id,fraction:shot.fraction};
  },
  attackPixels:()=>{
   const instance=object.instance,index=instance.sequenceIndex,elapsed=instance.elapsed;
   render();const before=pixels();instance.sequence(/^stand\b/i);instance.updateAnimation(0,world.camera);render();const after=pixels();instance.sequenceIndex=index;instance.elapsed=elapsed;instance.updateAnimation(0,world.camera);render();let changed=0;
   for(let i=0;i<before.length;i+=4)if(Math.max(Math.abs(before[i]-after[i]),Math.abs(before[i+1]-after[i+1]),Math.abs(before[i+2]-after[i+2]))>5)changed++;
   return {changed,sequence:instance.source.model.sequences[index].name,elapsed:Math.round(elapsed)};
  },
  impactPixels:()=>{
   playing=false;const burst=field.visuals.bursts.find(row=>row.source===tower.id);if(!burst)throw Error("No tower impact");
   const batches=[...field.visuals.emitters.batches.values()].filter(batch=>batch.mesh.visible);render();const before=pixels();burst.mesh.visible=false;for(const batch of batches)batch.mesh.visible=false;render();const after=pixels();burst.mesh.visible=true;for(const batch of batches)batch.mesh.visible=true;render();let changed=0;
   for(let i=0;i<before.length;i+=4)if(Math.max(Math.abs(before[i]-after[i]),Math.abs(before[i+1]-after[i+1]),Math.abs(before[i+2]-after[i+2]))>5)changed++;
   return {changed,path:burst.path,elapsed:Math.round(burst.mesh.elapsed),particleBatches:batches.length};
  },
  hit:()=>{const point=world.project(object,120);return world.pick(...point)?.battleId;},
  dead:()=>{const baseline=world.shadows.values.slice();tower.hp=0;tick();world.shadows.update();world.setSelected(object);render();return {visible:object.instance.visible,selected:world.selection.visible,shadowPixels:world.shadows.values.reduce((sum,value,index)=>sum+(value!==baseline[index]?1:0),0)};},
  restore:()=>{tower.hp=tower.maxHp;tick();world.shadows.update();world.setSelected(object);render();return {visible:object.instance.visible,sequence:object.instance.source?.model.sequences[object.instance.sequenceIndex]?.name};},
  newRound:()=>{const next=new DotaMatch(new Uint8Array(assets.bytes.get("dota-pathing.bin")),data,"duel");next.round=match.round+1;field.sync(next,0);return {sequence:object.instance.source.model.sequences[object.instance.sequenceIndex].name,oneShot:object.instance.effectOneShot,until:object.attackAnimationUntil};},
 };
 root.querySelector(".dota-loading").hidden=true;document.body.dataset.ready="true";
}catch(error){document.body.dataset.failed=String(error);throw error;}
