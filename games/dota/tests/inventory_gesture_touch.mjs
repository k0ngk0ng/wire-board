import {createInterface} from "node:readline";

const [endpoint,url]=process.argv.slice(2);
const socket=new WebSocket(endpoint);
const requests=new Map();
let sequence=0;
socket.addEventListener("message",event=>{
  const reply=JSON.parse(event.data);
  const task=requests.get(reply.id);
  if(!task)return;
  requests.delete(reply.id);
  if(reply.error)task.reject(Error(reply.error.message));
  else task.resolve(reply.result);
});
const send=(method,params,sessionId)=>new Promise((resolve,reject)=>{
  const id=++sequence;
  requests.set(id,{resolve,reject});
  socket.send(JSON.stringify({method,params,sessionId,id}));
});
await new Promise((resolve,reject)=>{
  socket.addEventListener("open",resolve,{once:true});
  socket.addEventListener("error",reject,{once:true});
});
try{
  const {targetInfos}=await send("Target.getTargets",{});
  const target=targetInfos.find(item=>item.url===new URL(url).href&&item.type==="page");
  if(!target)throw Error("Missing inventory test tab");
  const {sessionId}=await send("Target.attachToTarget",{targetId:target.targetId,flatten:true});
  await send("Emulation.setTouchEmulationEnabled",{enabled:true,maxTouchPoints:5},sessionId);
  const input=createInterface({input:process.stdin});
  console.log("ready");
  for await(const line of input){
    const [type,x,y]=JSON.parse(line);
    const touchPoints=x===undefined?[]:[{x,y,id:1,radiusX:5,radiusY:5}];
    await send("Input.dispatchTouchEvent",{type,touchPoints},sessionId);
    console.log("done");
  }
  await send("Target.detachFromTarget",{sessionId});
}finally{
  socket.close();
}
