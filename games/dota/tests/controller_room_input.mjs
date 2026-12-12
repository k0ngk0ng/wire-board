import {writeFile}from "node:fs/promises";

const [endpoint,origin,action,argument,filename]=process.argv.slice(2);
const host=new URL(origin);
if(host.hostname!=="127.0.0.1"||!["localhost","127.0.0.1","[::1]"].includes(new URL(endpoint).hostname))throw Error("Only local controller acceptance sessions are supported");
const socket=new WebSocket(endpoint),pending=new Map();
let sequence=0;
socket.addEventListener("message",event=>{
 const message=JSON.parse(event.data),slot=pending.get(message.id);
 if(!slot)return;
 pending.delete(message.id);
 if(message.error)slot.reject(Error(message.error.message));
 else slot.resolve(message.result);
});
function send(method,params,sessionId){
 return new Promise((resolve,reject)=>{
  const id=++sequence;
  pending.set(id,{resolve,reject});
  socket.send(JSON.stringify({id,method,params,sessionId}));
 });
}
await new Promise((resolve,reject)=>{
 socket.addEventListener("open",resolve,{once:true});
 socket.addEventListener("error",reject,{once:true});
});
try{
 const {targetInfos}=await send("Target.getTargets",{});
 const target=targetInfos.find(info=>info.type==="page"&&info.url.startsWith(host.origin+"/"));
 if(!target)throw Error("Missing platform page");
 const {sessionId}=await send("Target.attachToTarget",{targetId:target.targetId,flatten:true});
 if(action==="numpad"){
  for(const type of ["rawKeyDown","keyUp"])await send("Input.dispatchKeyEvent",{type,key:"7",code:"Numpad7",location:3,isKeypad:true,windowsVirtualKeyCode:103},sessionId);
 }else if(action==="capture"&&/^[a-z0-9-]+\.png$/.test(filename)){
  const clip=JSON.parse(argument);
  const image=await send("Page.captureScreenshot",{format:"png",clip:{...clip,scale:1},captureBeyondViewport:true},sessionId);
  await writeFile(new URL("../../../.local/dota/validation/controller-room/"+filename,import.meta.url),Buffer.from(image.data,"base64"));
 }else throw Error("Invalid controller acceptance step");
 await send("Target.detachFromTarget",{sessionId});
}finally{
 socket.close();
}
