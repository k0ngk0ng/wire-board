const [endpoint,page,mode,serialized]=process.argv.slice(2),socket=new WebSocket(endpoint),pending=new Map();let sequence=0;
socket.addEventListener("message",event=>{const result=JSON.parse(event.data),entry=pending.get(result.id);if(!entry)return;pending.delete(result.id);if(result.error)entry.reject(Error(result.error.message));else entry.resolve(result.result);});
const send=(method,params,sessionId)=>new Promise((resolve,reject)=>{const id=++sequence;pending.set(id,{resolve,reject});socket.send(JSON.stringify({id,method,params,sessionId}));});
await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve,{once:true});socket.addEventListener("error",reject,{once:true});});
try{
 const targets=await send("Target.getTargets",{}),target=targets.targetInfos.find(value=>value.url===new URL(page).href);if(!target)throw Error("Production layout hold target missing");
 const {sessionId}=await send("Target.attachToTarget",{targetId:target.targetId,flatten:true});
 const evaluate=async expression=>{const result=await send("Runtime.evaluate",{expression,awaitPromise:true,returnByValue:true},sessionId);if(result.exceptionDetails)throw Error(result.exceptionDetails.text);return result.result.value;};
 await send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5},sessionId);
 await evaluate('window.layoutHoldStart=performance.now();window.layoutHoldTrace=[];window.layoutHoldRecord=event=>window.layoutHoldTrace.push({type:event.type,pointerType:event.pointerType,trusted:event.isTrusted,elapsedUs:Math.round((performance.now()-window.layoutHoldStart)*1000)});for(const type of ["pointerdown","pointermove","pointerup","pointercancel","lostpointercapture"])document.addEventListener(type,window.layoutHoldRecord,{capture:true});true');
 const position=JSON.parse(serialized),start={x:position[0],y:position[1],id:1,radiusX:6,radiusY:6};
 await send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[start]},sessionId);
 if(mode==="viewport")await send("Emulation.setDeviceMetricsOverride",{width:390,height:844,deviceScaleFactor:1,mobile:false},sessionId);
 else if(mode==="container")await evaluate('Object.assign(document.querySelector(".dota-viewport").style,{width:"390px",height:"844px"});true');
 else throw Error("Unknown layout hold mode");
 await evaluate('new Promise(resolve=>{const check=()=>{if(window.dota.inspectLayout().viewport[0]===390){window.layoutHoldResizedUs=Math.round((performance.now()-window.layoutHoldStart)*1000);resolve(true);}else requestAnimationFrame(check);};check();})');
 await evaluate('new Promise(resolve=>setTimeout(()=>resolve(true),Math.max(0,800-(performance.now()-window.layoutHoldStart))))');
 let streamCancelled=false;
 try{
  await send("Input.dispatchTouchEvent",{type:"touchMove",touchPoints:[{...start,x:195,y:370}]},sessionId);
  await send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]},sessionId);
 }catch(error){if(!error.message.includes("Must send a TouchStart first"))throw error;streamCancelled=true;}
 const result=await evaluate('({trace:window.layoutHoldTrace,resizedUs:window.layoutHoldResizedUs,elapsedUs:Math.round((performance.now()-window.layoutHoldStart)*1000),viewport:window.dota.inspectLayout().viewport})');
 await evaluate('for(const type of ["pointerdown","pointermove","pointerup","pointercancel","lostpointercapture"])document.removeEventListener(type,window.layoutHoldRecord,{capture:true});true');
 console.log(JSON.stringify({...result,streamCancelled}));
 await send("Target.detachFromTarget",{sessionId});
}finally{socket.close();}
