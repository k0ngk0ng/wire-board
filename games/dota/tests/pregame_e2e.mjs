import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {inflateRawSync}from "node:zlib";
import {serveDota}from "../build/serve.mjs";
import {DotaMatch}from "../shared/match.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/pregame/",base);
await mkdir(out,{recursive:true});
const report={passed:false,cases:[]},peers=[];
const state=JSON.parse(await readFile(new URL("assets/combat.json",base)));
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
for(const [type,code]of [["buyback",30],["fortify",31]]){
 const fields={type,actor:9,sequence:123,frame:456};
 const packet=encodeOperation(fields);
 assert.equal(packet.byteLength,12);
 assert.equal(new Uint8Array(packet)[0],code);
 assert.deepEqual(decodeOperation(packet),{...fields,arg:0,target:0,x:0,y:0});
 assert.throws(()=>encodeOperation({...fields,arg:1}));
 assert.throws(()=>encodeOperation({...fields,queue:true}));
}
for(const type of ["changeMode","mode","switch","config","changeTeam"])assert.throws(()=>encodeOperation({type}));
const {sessionOptions,sessionId}=await import("../shared/session-options.mjs");
const server=await serveDota("127.0.0.1",0);
if(!server.listening)await new Promise(resolve=>server.once("listening",resolve));
const service={server,url:"http://127.0.0.1:"+server.address().port+"/"};
function connect(params){
 const peer=new WebSocket(service.url.replace("http","ws")+"play?"+new URLSearchParams(params));
 peers.push(peer);
 peer.binaryType="arraybuffer";
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error("Missing start checkpoint")),5000);
  peer.onmessage=event=>{
   clearTimeout(timer);
   const body=Buffer.from(event.data);
   assert.equal(body[0],254);
   peer.onmessage=null;
   resolve({peer,...JSON.parse(inflateRawSync(body.subarray(1)))});
  };
  peer.onerror=reject;
 });
}
function message(peer){
 return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>reject(Error("Missing pregame response")),4000);
  peer.addEventListener("message",event=>{
   clearTimeout(timer);
   if(typeof event.data==="string")resolve(JSON.parse(event.data));
   else resolve({bytes:event.data.byteLength,...decodeOperation(event.data)});
  },{once:true});
 });
}
async function lobby(room){
 const peer=new WebSocket(service.url.replace("http","ws")+"play?lobby=1&room="+room);
 peer.binaryType="arraybuffer";peers.push(peer);
 const status=await message(peer);
 assert.deepEqual(status.available,[true,true]);
 return peer;
}
try{
 const page=await (await fetch(service.url)).text();
 assert(page.includes("data-dota-standalone"));
 assert(!page.includes('data-command="duel"'));
 assert.deepEqual(sessionOptions("existing-room"),{selection:"ap",easy:false});
 assert.throws(()=>sessionId("bad",false,"0".repeat(24)));
 assert.throws(()=>sessionId("sd",2,"0".repeat(24)));
 const seeds=new Set();
 for(const suffix of ["1","2","3","4"]){
  const room=sessionId("ar",false,suffix.repeat(24));
  const opening=await connect({room});
  assert(Number.isSafeInteger(opening.state.roomSeed));
  const peer=await connect({room,watch:"1",selection:"ap"});
  assert.equal(peer.state.roomSeed,opening.state.roomSeed);
  assert.deepEqual(peer.state.draft,opening.state.draft);
  seeds.add(opening.state.roomSeed);
  opening.peer.close();peer.peer.close();
 }
 assert(seeds.size>1);
 report.separateDraws=true;
 const duo=sessionId("ar",false,"a".repeat(24)),first=await lobby(duo),second=await lobby(duo);
 const status=message(second),ticket=message(first);
 first.send("scourge");
 const seat=await ticket;
 assert.equal(seat.actor,1);
 assert.deepEqual((await status).available,[true,false]);
 second.send("scourge");
 assert.deepEqual((await message(second)).available,[true,false]);
 const joined=await connect({room:duo,token:seat.token});
 assert.equal(joined.actor,1);
 assert(joined.waiting);
 const resumed=message(joined.peer);
 second.send("sentinel");
 const other=await message(second);
 assert.equal(other.actor,0);
 const opponent=await connect({room:duo,token:other.token});
 assert.equal(opponent.actor,0);
 assert(!opponent.waiting);
 const ready=await resumed;
 assert.equal(ready.type,"clock");
 assert.equal(ready.bytes,12);
 assert.equal(ready.frame,0);
 assert.deepEqual(joined.state.draft,opponent.state.draft);
 report.startClockBytes=ready.bytes;
 joined.peer.send("sentinel");
 assert.equal((await message(joined.peer)).type,"rejected");
 const back=await connect({room:duo,token:seat.token});
 assert.equal(back.actor,1);
 const practice=await connect({solo:sessionId("normal",false,"b".repeat(24)),side:"1"});
 assert.deepEqual(practice.state.playerTeams,[1,0]);
 const same=await connect({solo:sessionId("normal",false,"b".repeat(24)),side:"0",token:practice.token});
 assert.deepEqual(same.state.playerTeams,[1,0]);
 report.factions={raceRejected:true,reserved:seat.actor,opponent:other.actor,restored:back.actor,practice:same.state.playerTeams};
 for(const selection of ["ap","normal","sd","ar"])for(const easy of [false,true]){
  const options={selection,easy},room=sessionId(selection,easy,"0".repeat(24));
  assert.match(room,/^[a-zA-Z0-9_-]{1,32}$/);
  assert.deepEqual(sessionOptions(room),options);
  const a=await connect({room}),b=await connect({room,selection:"ar",easy:"1"}),watch=await connect({room,watch:"1"});
  assert.deepEqual([a.actor,b.actor,watch.actor],[0,1,-1]);
  for(const packet of [a,b,watch]){
   assert.deepEqual(packet.state.options,options);
   const match=new DotaMatch(grid,state,"duel");
   match.restore(packet.state);
   assert.deepEqual(match.options,options);
   assert.deepEqual(match.draft,a.state.draft);
   assert.equal(match.phase,"picking");
   assert.equal(match.wave,0);
   assert.equal(match.draft.opening.waveAt,({ap:3020,normal:2120,ar:1820,sd:2420})[selection]);
   assert(!match.apply({actor:0,type:"mode",selection:"ar",frame:match.frame+1,sequence:1}));
   assert(!match.apply({actor:0,type:"fortify",arg:1,frame:match.frame+1,sequence:1}));
   assert(!match.apply({actor:0,type:"buyback",queue:true,frame:match.frame+1,sequence:1}));
  }
  const recovered=await connect({room,token:a.token});
  assert.equal(recovered.actor,0);
  assert.deepEqual(recovered.state.options,options);
  assert.deepEqual(recovered.state.draft,a.state.draft);
  report.cases.push({options,phase:recovered.state.phase,rejoined:true});
  for(const peer of peers)peer.close();
 }
 report.passed=true;
}finally{
 for(const peer of peers)peer.close();
 service.server.close();
 await writeFile(new URL("transport.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
