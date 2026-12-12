const [endpoint,origin,action,argument]=process.argv.slice(2);
const host=new URL(origin);
if(host.hostname!=="127.0.0.1"||!["localhost","127.0.0.1","[::1]"].includes(new URL(endpoint).hostname))throw Error("Only local inventory acceptance sessions are supported");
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
 if(action==="numpad"&&/^[0-9]$/.test(argument)){
  for(const type of ["rawKeyDown","keyUp"])await send("Input.dispatchKeyEvent",{type,key:argument,code:"Numpad"+argument,location:3,isKeypad:true,windowsVirtualKeyCode:96+Number(argument)},sessionId);
 }else throw Error("Invalid inventory acceptance step");
 await send("Target.detachFromTarget",{sessionId});
}finally{
 socket.close();
}
