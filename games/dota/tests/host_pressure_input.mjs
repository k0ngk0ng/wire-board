const [endpoint,page,coordinates]=process.argv.slice(2);
if(![endpoint,page].every(url=>["127.0.0.1","localhost","[::1]"].includes(new URL(url).hostname)))throw Error("Local browser fixture required");
const socket=new WebSocket(endpoint),pending=new Map(),sent=new Map(),acks=[],points=JSON.parse(coordinates);
let sequence=0;
socket.addEventListener("message",event=>{
 const {id,error,result,method,params}=JSON.parse(event.data);
 if(method==="Network.webSocketFrameSent"||method==="Network.webSocketFrameReceived"){
  try{
   const message=JSON.parse(params.response.payloadData),time=Math.round(params.timestamp*1000000);
   if(message.action?.type==="hostFrame")sent.set(message.nonce,time);
   if(message.type==="ack"&&sent.has(message.nonce))acks.push({status:message.status,us:time-sent.get(message.nonce)});
  }catch{}
 }
 const slot=pending.get(id);
 if(!slot)return;
 pending.delete(id);
 if(error)slot.reject(Error(error.message));else slot.resolve(result);
});
const send=(method,params,sessionId)=>new Promise((resolve,reject)=>{
 const id=++sequence;
 pending.set(id,{resolve,reject});
 socket.send(JSON.stringify({id,method,params,sessionId}));
});
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
await new Promise((resolve,reject)=>{
 socket.addEventListener("open",resolve,{once:true});
 socket.addEventListener("error",reject,{once:true});
});
try{
 const {targetInfos}=await send("Target.getTargets",{}),target=targetInfos.find(info=>info.type==="page"&&info.url===new URL(page).href);
 const {sessionId}=await send("Target.attachToTarget",{targetId:target.targetId,flatten:true});
 await send("Network.enable",{},sessionId);
 for(let i=0;i<80;i++){
  const [x,y]=points[i%points.length];
  const start=Math.round(performance.now());
  for(const type of ["mouseMoved","mousePressed","mouseReleased"])await send("Input.dispatchMouseEvent",{type,x,y,...type==="mouseMoved"?{}:{button:"right",buttons:type==="mousePressed"?2:0,clickCount:1}},sessionId);
  await sleep(Math.max(0,80+start-Math.round(performance.now())));
 }
 await sleep(1450);
 await send("Target.detachFromTarget",{sessionId});
 console.log(JSON.stringify(acks));
}finally{socket.close();}
