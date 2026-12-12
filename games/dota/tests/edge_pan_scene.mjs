import {DotaInput}from "../web/input.mjs";

const inputUpdate=DotaInput.prototype.update;
let device,measuring=false,pending=null,latest=null;
let rows=[],events=[],renders=[];
function recordMove(event){
 if(!measuring)return;
 latest={time:event.timeStamp,arrival:performance.now(),trusted:event.isTrusted,x:event.clientX,y:event.clientY,dx:event.movementX,dy:event.movementY,kind:event.pointerType??event.type};
 events.push(latest);
}
for(const name of ["pointermove","keydown","keyup"])document.addEventListener(name,recordMove,true);
DotaInput.prototype.update=function(elapsed){
 device=this;
 const current=this.world,old=current.cameraTarget.slice(),before=current.cameraRevision;
 const result=inputUpdate.call(this,elapsed);
 if(measuring){
  const entry={time:document.timeline.currentTime,ts:performance.now(),elapsed,dx:current.cameraTarget[0]-old[0],dy:current.cameraTarget[1]-old[1],changed:current.cameraRevision!==before,events:events.length};
  rows.push(entry);
  if(entry.changed&&latest&&!pending&&!renders.length)pending={input:latest.time,arrival:latest.arrival,started:entry.ts};
 }
 return result;
};

async function waitPaint(count){
 for(let i=0;i<count;i++)await new Promise(resolve=>requestAnimationFrame(resolve));
}

function edgeState(){
 return {target:[...world.cameraTarget],pointer:{...device.pointer},virtual:{...device.virtual},locked:device.locked(),
  distance:world.distance,revision:world.cameraRevision,fullscreen:document.fullscreenElement===world.viewport,
  room:window.frameElement?.closest("[data-room-fullscreen]")?.dataset.roomFullscreen??null,
  layout:window.dota.inspectLayout(),operations:operations.length,tip:!document.querySelector(".dota-unit-tip").hidden};
}

async function beginMeasure(distance,position=[0,0]){
 if(!world.renderer.edgeMeasured){
  const render=world.renderer.render.bind(world.renderer);
  world.renderer.render=(scene,camera)=>{
   const value=render(scene,camera);
   if(measuring&&pending&&camera===world.camera){
    const drawn=performance.now();
    renders.push({...pending,drawn,inputToRender:drawn-pending.input});
    pending=null;
   }
   return value;
  };
  world.renderer.edgeMeasured=true;
 }
 measuring=false;
 if(distance){
  world.distance=distance;
  center(...position);
 }
 await waitPaint(2);
 rows=[];events=[];renders=[];latest=null;pending=null;
 measuring=true;
 return edgeState();
}

async function finishMeasure(count=12){
 await waitPaint(count);
 measuring=false;
 return {rows,events,renders,state:edgeState()};
}

function cadence(){
 const previous=world.cameraTarget.slice(),result=[];
 for(const hz of [15,30,60,90,120,144]){
  world.cameraTarget=[0,0];world.updateCamera();
  for(let i=0;i<hz;i++)device.update(1000/hz);
  result.push({hz,target:[...world.cameraTarget]});
 }
 world.cameraTarget=previous;world.updateCamera();
 return result;
}

window.edgePan={begin:beginMeasure,finish:finishMeasure,state:edgeState,cadence,
 room:mode=>{window.frameElement.closest("[data-game-fullscreen-surface]").dataset.roomFullscreen=mode;return edgeState();},
 ready:()=>Boolean(device&&world&&stream?.state),
};
