const [endpoint,page,command]=process.argv.slice(2);
if(!["camera-reset","zoom-in","zoom-out"].includes(command))throw Error("Unknown map control");
const socket=new WebSocket(endpoint);
let sequence=0;
const requests=new Map();
socket.addEventListener("message",event=>{
 const value=JSON.parse(event.data),handler=requests.get(value.id);
 if(!handler)return;
 requests.delete(value.id);
 if(value.error)handler.reject(Error(value.error.message));
 else handler.resolve(value.result);
});
const send=(method,params,sessionId)=>new Promise((resolve,reject)=>{
 const id=++sequence;
 requests.set(id,{resolve,reject});
 socket.send(JSON.stringify({id,method,params,sessionId}));
});
await new Promise((resolve,reject)=>{
 socket.addEventListener("open",resolve,{once:true});
 socket.addEventListener("error",reject,{once:true});
});
try{
 const targets=await send("Target.getTargets",{});
 const target=targets.targetInfos.find(item=>item.url===new URL(page).href);
 if(!target)throw Error("Camera test page not found");
 const {sessionId}=await send("Target.attachToTarget",{targetId:target.targetId,flatten:true});
 await send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5},sessionId);
 const expression='(()=>{const node=document.querySelector("[data-command='+command+']"),r=node.getBoundingClientRect(),x=r.x+r.width/2,y=r.y+r.height/2;return {x,y,coarse:matchMedia("(pointer:coarse)").matches,hit:document.elementFromPoint(x,y)?.dataset.command}})()';
 const point=(await send("Runtime.evaluate",{expression,returnByValue:true},sessionId)).result.value;
 if(!point?.coarse||point.hit!==command)throw Error(JSON.stringify(point));
 await send("Input.dispatchTouchEvent",{type:"touchStart",touchPoints:[{x:point.x,y:point.y,id:1}]},sessionId);
 await send("Input.dispatchTouchEvent",{type:"touchEnd",touchPoints:[]},sessionId);
 await send("Target.detachFromTarget",{sessionId});
 console.log(JSON.stringify(point));
}finally{socket.close();}
