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
for(const type of ["changeMode","mode","switch","config","changeTeam","preparationSeconds"])assert.throws(()=>encodeOperation({type}));
const {sessionOptions,sessionId,validSessionId}=await import("../shared/session-options.mjs");
const choices=[30,60,90,120,180,0],original={ap:3020,normal:2120,ar:1820,sd:2420};
const optionsFor=(selection,easy,seconds)=>seconds===60?{selection,easy}:{selection,easy,preparationSeconds:seconds};
const waveFor=(selection,seconds)=>seconds===0?original[selection]:seconds*20;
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
 const nonce="0123456789abcdef01234567",identities=new Set();
 for(const [selection,code]of Object.entries({ap:"ap",normal:"nm",sd:"sd",ar:"ar"}))for(const easy of [false,true]){
  const legacy="d5"+code+Number(easy)+"_"+nonce;
  assert.equal(sessionId(selection,easy,nonce),legacy);
  for(const seconds of choices){
   const id=sessionId(selection,easy,nonce,seconds);
   assert.equal(id,seconds===60?legacy:"d5"+code+Number(easy)+"t"+seconds/30+"_"+nonce);
   assert.match(id,/^[a-zA-Z0-9_-]{1,32}$/);
   assert.deepEqual(sessionOptions(id),optionsFor(selection,easy,seconds));
   assert(validSessionId(id));
   identities.add(id);
  }
 }
 assert.equal(identities.size,48);
 for(const seconds of [-30,1,15,29,31,60.5,150,210,NaN,Infinity,null,"0","30",true,false,[],{}])assert.throws(()=>sessionId("sd",false,nonce,seconds));
 for(const wrong of [nonce.slice(1),nonce+"0",nonce.toUpperCase(),nonce+"\n",null])assert.throws(()=>sessionId("sd",false,wrong,30));
 for(const id of ["existing-room",null,{},["d5sd1_"+nonce],"d5sd1t2_"+nonce,"d5sd1t5_"+nonce,"d5sd1t9_"+nonce,"d5sd1t0_"+nonce+"0","d5sd1t3_"+nonce.slice(1),"d5ar2t1_"+nonce,"d5ar1t0_"+nonce+"\n"]){
  assert(!validSessionId(id));
  assert.deepEqual(sessionOptions(id),{selection:"ap",easy:false});
 }
 report.identities=identities.size;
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
 const duo=sessionId("ar",false,"a".repeat(24),90),first=await lobby(duo),second=await lobby(duo);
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
 assert.deepEqual(joined.state.options,optionsFor("ar",false,90));
 assert.equal(joined.state.draft.opening.waveAt,1800);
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
 const practiceId=sessionId("normal",false,"b".repeat(24),0);
 const practice=await connect({solo:practiceId,side:"1",preparationSeconds:"30"});
 assert.deepEqual(practice.state.playerTeams,[1,0]);
 assert.deepEqual(practice.state.options,optionsFor("normal",false,0));
 assert.equal(practice.state.draft.opening.waveAt,original.normal);
 const same=await connect({solo:practiceId,side:"0",token:practice.token,preparationSeconds:"60"});
 assert.deepEqual(same.state.playerTeams,[1,0]);
 assert.deepEqual(same.state.options,practice.state.options);
 report.factions={raceRejected:true,reserved:seat.actor,opponent:other.actor,restored:back.actor,practice:same.state.playerTeams};
 for(const [index,selection]of ["ap","normal","sd","ar"].entries())for(const [easy,seconds]of [[false,60],[true,60],[false,0],[true,[30,90,120,180][index]]]){
  const options=optionsFor(selection,easy,seconds),room=sessionId(selection,easy,"0".repeat(24),seconds);
  assert.match(room,/^[a-zA-Z0-9_-]{1,32}$/);
  assert.deepEqual(sessionOptions(room),options);
  const a=await connect({room}),b=await connect({room,selection:"ar",easy:"1",preparationSeconds:"30"}),watch=await connect({room,watch:"1",preparationSeconds:"0"});
  assert.deepEqual([a.actor,b.actor,watch.actor],[0,1,-1]);
  for(const packet of [a,b,watch]){
   assert.deepEqual(packet.state.options,options);
   const match=new DotaMatch(grid,state,"duel");
   match.restore(packet.state);
   assert.deepEqual(match.options,options);
   assert.deepEqual(match.draft,a.state.draft);
   assert.equal(match.phase,"picking");
   assert.equal(match.wave,0);
   assert.equal(match.draft.opening.waveAt,waveFor(selection,seconds));
   assert.equal(match.draft.opening.stockAt,selection==="ap"||selection==="normal"?300:0);
   assert.deepEqual(match.draft.opening.draws,selection==="ar"?[10,60]:[]);
   assert(!match.apply({actor:0,type:"mode",selection:"ar",frame:match.frame+1,sequence:1}));
   assert(!match.apply({actor:0,type:"fortify",arg:1,frame:match.frame+1,sequence:1}));
   assert(!match.apply({actor:0,type:"buyback",queue:true,frame:match.frame+1,sequence:1}));
  }
  const recovered=await connect({room,token:a.token});
  assert.equal(recovered.actor,0);
  assert.deepEqual(recovered.state.options,options);
  assert.deepEqual(recovered.state.draft,a.state.draft);
  report.cases.push({options,phase:recovered.state.phase,waveAt:recovered.state.draft.opening.waveAt,rejoined:true});
  for(const peer of peers)peer.close();
 }
 report.passed=true;
}finally{
 for(const peer of peers)peer.close();
 service.server.close();
 await writeFile(new URL("transport.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
