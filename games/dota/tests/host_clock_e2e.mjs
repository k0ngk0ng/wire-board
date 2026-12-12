import assert from "node:assert/strict";
import {createServer}from "node:http";
import {createRequire}from "node:module";
import {once}from "node:events";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {inflateRawSync}from "node:zlib";
import {movementHost}from "../build/movement-host.mjs";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),assets=new URL("assets/",base);
const out=new URL("validation/host-clock/",base);
await mkdir(out,{recursive:true});
const manifest=JSON.parse(await readFile(new URL("manifest.json",assets)));
const raw=await readFile(new URL("combat.json",assets));
const data=JSON.parse(raw);
const grid=new Uint8Array(await readFile(new URL(manifest.assets["dota-pathing.bin"].file,assets)));
const require=createRequire(new URL("../../../web/package.json",import.meta.url));
const {WebSocketServer,WebSocket}=require("ws");
const report={passed:false,ruleVersion,cases:[],errors:[]};
const realInterval=globalThis.setInterval;
const timeDescriptor=Object.getOwnPropertyDescriptor(performance,"now");
let nowUs=5500000;
Object.defineProperty(performance,"now",{configurable:true,value:()=>nowUs/1000});
async function test(name,steps,scenario){
 const server=createServer(),connections=[],closed=[];
 class Server extends WebSocketServer{
  constructor(options){
   super(options);
   this.on("connection",peer=>closed.push(once(peer,"close")));
  }
 }
 const trace={name,steps,checkpoints:[],clocks:0};
 const start=nowUs;
 let pulse;
 try{
  globalThis.setInterval=(run,ms)=>{
   pulse=run;
   trace.interval=ms;
   return realInterval(()=>{},60000);
  };
  await movementHost(server,assets,Server,steps,manifest,raw);
  globalThis.setInterval=realInterval;
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  const connect=async query=>{
   const peer=new WebSocket("ws://127.0.0.1:"+server.address().port+"/play?"+query);
   connections.push(peer);
   const clocks=[];
   let command,ready;
   const initial=new Promise(resolve=>{ready=resolve;});
   peer.on("message",bytes=>{
    if(bytes[0]===254){
     const packet=JSON.parse(inflateRawSync(bytes.subarray(1)));
     trace.checkpoints.push([nowUs-start,packet.state.frame,packet.state.wave,packet.waiting]);
     if(command){command(packet);command=null;}
     else ready(packet);
    }else{
     const op=decodeOperation(Uint8Array.from(bytes).buffer);
     assert.equal(op.type,"clock");
     assert.equal(bytes.length,12);
     clocks.push(op);trace.clocks++;
    }
   });
   const first=await initial,closedByServer=closed.shift();
   return {
    first,
    clocks,
    sync:()=>new Promise(resolve=>{command=resolve;peer.send("checkpoint");}),
    close:async()=>{peer.close();await Promise.all([once(peer,"close"),closedByServer]);},
   };
  };
  const tick=elapsed=>{nowUs=start+elapsed;pulse();};
  await scenario(connect,tick,trace);
  report.cases.push(trace);
 }catch(error){report.errors.push({...trace,error:error.stack});}
 finally{
  globalThis.setInterval=realInterval;
  for(const peer of connections)peer.terminate();
  await new Promise(resolve=>server.close(resolve));
 }
}
await test("integer boundaries",1,async(connect,tick)=>{
 const a=await connect("solo=fine");
 for(const [ms,frame]of [[49999,0],[50000,1],[50001,1],[99999,1],[100000,2],[100001,2]]){
  tick(ms);assert.equal((await a.sync()).state.frame,frame);
 }
});
await test("minute with recurring two millisecond drift",1,async(connect,tick,trace)=>{
 const a=await connect("solo=real");
 for(let us=52000;us<59999999;us+=52000)tick(us);
 tick(59999999);
 const before=await a.sync();
 assert.equal(before.state.frame,1199);
 assert.equal(before.state.wave,0);
 tick(60000000);
 const launch=await a.sync();
 assert.equal(launch.state.frame,1200);
 assert.equal(launch.state.wave,1);
 assert.equal(launch.state.units.filter(u=>u.kind==="creep").length,24);
 tick(60000001);assert.equal((await a.sync()).state.frame,1200);
 assert.equal(a.clocks.length,60);
 const ref=DotaMatch.open(grid,data,"solo");
 for(const op of a.clocks){
  ref.advance(20);
  assert.equal(op.frame,ref.frame);
  assert.equal(op.sequence,parseInt(ref.checksum(),16));
 }
 trace.launch=launch.state.frame;
});
await test("bounded catch-up",1,async(connect,tick)=>{
 const a=await connect("solo=stalled");
 tick(1249999);
 assert.equal((await a.sync()).state.frame,4);
 for(let i=0;i<6;i++)tick(1249999);
 assert.equal((await a.sync()).state.frame,24);
 tick(1250000);
 assert.equal((await a.sync()).state.frame,25);
 assert.deepEqual(a.clocks.map(c=>c.frame),[20]);
});
await test("waiting, empty and reconnect",1,async(connect,tick)=>{
 const a=await connect("room=wait");
 assert(a.first.waiting);
 tick(9000000);assert.equal((await a.sync()).state.frame,0);
 const b=await connect("room=wait");
 assert(!b.first.waiting);
 tick(9049999);assert.equal((await a.sync()).state.frame,0);
 tick(9050000);assert.equal((await b.sync()).state.frame,1);
 const other=await connect("solo=other");
 tick(9100000);
 assert.equal((await other.sync()).state.frame,1);
 assert.equal((await a.sync()).state.frame,2);
 await a.close();await b.close();
 tick(18000000);
 const back=await connect("room=wait&token="+a.first.token);
 assert.equal(back.first.actor,0);assert.equal(back.first.state.frame,2);
 tick(18050000);
 assert.equal((await back.sync()).state.frame,3);
});
await test("fast harness",24,async(connect,tick)=>{
 const a=await connect("solo=quick");
 tick(51000);assert.equal((await a.sync()).state.frame,24);
 tick(173000);assert.equal((await a.sync()).state.frame,48);
});
if(timeDescriptor)Object.defineProperty(performance,"now",timeDescriptor);
else delete performance.now;
report.passed=!report.errors.length;
await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,errors:report.errors.map(row=>[row.name,row.error.slice(0,136)])}));
assert(report.passed);
