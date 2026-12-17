import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createRequire,registerHooks}from "node:module";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {encodeOperation}from "../shared/movement.mjs";
import {BrowserHost,replayFrames,unpackOrders}from "../web/browser-host.mjs";

const root=new URL("../../../",import.meta.url),base=new URL(".local/dota/",root),out=new URL("validation/host-66/",base);
await mkdir(out,{recursive:true});
const read=name=>readFile(new URL(name,base));
const data=JSON.parse(await read("assets/combat.json")),manifest=JSON.parse(await read("assets/manifest.json"));
const grid=new Uint8Array(await read("assets/"+manifest.assets["dota-pathing.bin"].file));
const require=createRequire(new URL("web/package.json",root)),fflate=pathToFileURL(require.resolve("fflate")).href;
const alias=registerHooks({resolve(name,context,next){return name==="fflate"?{url:fflate,shortCircuit:true}:next(name,context);}});
const {PlatformStream}=await import("../web/platform-stream.mjs");
alias.deregister();

let now=1000;
const clock=performance;
globalThis.performance={now:()=>now};
globalThis.location=new URL("http://localhost/?practice=pressure");
globalThis.sessionStorage={getItem:()=>null,setItem(){}};
globalThis.document={hidden:false};
const report={passed:false,ruleVersion,cases:[],failures:[]};
const us=()=>Math.round(clock.now()*1000);
const percent=(a,n)=>a.slice().sort((x,y)=>x-y)[Math.ceil(a.length*n/100)-1]??0;
const seats=[0,1,0,1,0,1,0,1,0,1];
const initial={identity:ruleVersion,hosted:true,epoch:"ten",term:1,host:0,actor:0,frame:0,revision:0,serial:0,options:{selection:"ap",preparationSeconds:30,playerTeams:seats},roomSeed:683,automated:seats.map((_,i)=>i>0),sequences:seats.map(()=>0),checksum:"",operations:"",winner:-1};
function open(){return DotaMatch.open(grid,data,"duel",{...initial.options,roomSeed:initial.roomSeed});}
const source=open(),starter=new BrowserHost(source,initial),rows=[];
for(let i=0;i<650;i++){
 if(i===300)assert(starter.order({type:"pick",actor:0,sequence:1,arg:heroes.indexOf("sven")}));
 const p=starter.step();
 if(p)rows.push(Buffer.from(p.operations??"","base64"));
}
assert.equal(source.players.filter(Boolean).length,10);
const start={...initial,frame:source.frame,checksum:source.checksum(),sequences:source.sequences.slice(),revision:source.sequences.reduce((n,i)=>n+i,0),operations:Buffer.concat(rows).toString("base64")};
const cache=JSON.stringify({...start,state:source.snapshotData()});
globalThis.sessionStorage.getItem=key=>key==="dota-confirmed-replay"?cache:null;
async function fixture(config=start){
 const published=[],events=[];
 let listener;
 globalThis.window={dotaPlatform:{listen(fn){listener=fn;},blocked:()=>false,send(type,value){
  if(type==="operation")published.push(value);
  else events.push(type);
 }}};
 const stream=new PlatformStream(grid,data,()=>{},ruleVersion);
 const receive=(type,value)=>listener({type,value});
 const transport=connected=>receive("transport",{connected,latency:50});
 transport(true);
 receive("checkpoint",config);
 await stream.ready;
 assert.deepEqual(events,["sync"]);
 events.length=0;
 stream.update(now);
 return {stream,published,events,receive,transport};
}
function replica(){
 const game=open();
 game.restore(source.checkpoint());
 const history=[Buffer.from(start.operations,"base64")];
 let serial=0;
 return {
  game,
  commit(packet){
   assert.equal(packet.base,game.frame);
   assert(packet.frame>game.frame&&packet.frame<=game.frame+120);
   const orders=unpackOrders(packet.operations),bytes=Buffer.from(packet.operations??"","base64");
   assert(bytes.length<=8192&&orders.every(op=>encodeOperation(op).byteLength<=20));
   history.push(bytes);
   replayFrames(game,orders,packet.frame);
   assert.equal(game.checksum(),packet.checksum);
   serial++;
   return this.view(packet.operations);
  },
  view(operations=Buffer.concat(history).toString("base64")){
   return {...start,frame:game.frame,serial,operations,checksum:game.checksum(),sequences:game.sequences.slice(),revision:game.sequences.reduce((total,n)=>total+n,0)};
  }
 };
}
async function verify(name,fn){
 now=1000;
 const row={name};
 report.cases.push(row);
 try{await fn(row);row.passed=true;}
 catch(error){report.failures.push({name,error:error.stack});row.passed=false;}
}
function move(stream,i){
 if(i%7===6)return stream.send("attack",{target:2});
 return stream.send("move",{x:-6150+i,y:-6300+i%17,queue:i%13===5});
}
for(const delay of [0,450,1000])await verify("right-click-"+delay,async row=>{
 const {stream,published,receive,events}=await fixture(),server=replica();
 const delivery=[],cost=[],copies=[],hashes=[],advances=[];
 for(const [key,times]of [["checkpoint",copies],["checksum",hashes],["advance",advances]]){
  const game=stream.state,method=game[key].bind(game);
  game[key]=(...args)=>{const begin=us();try{return method(...args);}finally{times.push(us()-begin);}};
 }
 let accepted=0,maxLag=0,maxPacket=0,sends=0,maxInflight=0;
 for(let i=0;i<180;i++){
  now+=50;
  while(delivery.length&&delivery[0].at<=now)receive("view",delivery.shift().view);
  if(i<160&&move(stream,i))accepted++;
  const startUs=us();
  stream.update(now);
  cost.push(us()-startUs);
  maxLag=Math.max(maxLag,start.frame+i+1-stream.state.frame);
  maxInflight=Math.max(maxInflight,stream.hosted.sent.size);
  for(const packet of published.splice(0)){
   sends++;
   maxPacket=Math.max(maxPacket,Buffer.byteLength(JSON.stringify(packet)));
   delivery.push({view:server.commit(packet),at:now+delay});
  }
 }
 for(const {view}of delivery)receive("view",view);
 Object.assign(row,{accepted,frames:stream.state.frame-start.frame,confirmed:server.game.sequences[0]-start.sequences[0],sends,maxPacket,maxInflight,maxLag,checksum:server.game.checksum(),syncs:events.length});
 for(const [key,times]of Object.entries({step:cost,copy:copies,hash:hashes,advance:advances}))row[key]={p95Us:percent(times,95),maxUs:Math.max(...times),totalUs:times.reduce((n,i)=>n+i,0),calls:times.length};
 assert.equal(accepted,160);
 assert.equal(row.confirmed,160);
 assert.equal(maxLag,0);
 assert.equal(stream.unconfirmed.length,0);
 assert.equal(events.length,0);
 assert.equal(server.game.checksum(),stream.state.checksum());
 assert(sends<=90&&maxInflight<=24&&row.step.p95Us<50000);
});
await verify("coalesced-owner-ack",async row=>{
 const {stream,published,receive,events}=await fixture(),server=replica();
 for(let i=0;i<6;i++){assert(move(stream,i));stream.update(now+=50);}
 const acks=published.map(p=>server.commit(p)),last=acks.at(-1);
 receive("view",{...last,operations:undefined,recover:true});
 receive("view",acks[0]);
 receive("view",last);
 Object.assign(row,{confirmed:stream.anchor.frame,expected:last.frame,syncs:events.length});
 assert(!stream.recovering&&stream.anchor.frame===last.frame&&events.length===0);
});
for(const mode of ["hash","revision","sequence","term","epoch","guest-gap"])await verify(mode,async()=>{
 const {stream,published,receive,events}=await fixture(mode==="guest-gap"?{...start,actor:1}:start),server=replica();
 if(mode==="guest-gap"){
  receive("view",{...start,serial:1,revision:start.revision+1,frame:start.frame+1,operations:undefined});
 }else{
  for(let i=0;i<6;i++){assert(move(stream,i));stream.update(now+=50);}
  const view=server.commit(published[0]);
  if(mode==="hash")view.checksum="00000000";
  if(mode==="revision")view.revision--;
  if(mode==="sequence")view.sequences[0]++;
  if(mode==="term")view.term++;
  if(mode==="epoch")view.epoch+="b";
  receive("view",view);
 }
 assert(stream.recovering);
 assert.deepEqual(events,["sync"]);
});
await verify("rollback-on-transient-rejection",async row=>{
 const {stream,published,receive}=await fixture(),server=replica();
 for(let i=0;i<45;i++){
  if(i%10===0)assert(move(stream,i));
  stream.update(now+=50);
 }
 server.commit(published.shift());
 published.length=0;
 const before=stream.state.frame;
 receive("rejected","interrupted");
 receive("checkpoint",server.view());
 await new Promise(resolve=>setImmediate(resolve));
 Object.assign(row,{before,after:stream.state.frame,confirmed:server.game.frame,rewindMs:(before-stream.state.frame)*50});
 assert.equal(row.rewindMs,0);
 for(const packet of published.splice(0))server.commit(packet);
});
for(const mode of ["term","automation","repeat"])await verify("unsafe-resume-"+mode,async()=>{
 const {stream,published,receive}=await fixture(),server=replica();
 for(let i=0;i<6;i++){assert(move(stream,i));stream.update(now+=50);}
 published.length=0;
 const view=server.view();
 if(mode==="term"){view.host=1;view.term++;}
 if(mode==="automation")view.automated=view.automated.map(()=>true);
 for(let i=0;i<(mode==="repeat"?2:1);i++){
  receive("rejected","interrupted");
  receive("checkpoint",view);
  await new Promise(resolve=>setImmediate(resolve));
  if(i===0&&mode==="repeat"){assert(published.length>0);published.length=0;}
 }
 assert.equal(stream.state.frame,view.frame);
 assert.equal(stream.checkpoints,2);
 assert.equal(published.length,0);
});
for(const mode of ["timeout","disconnect","rejected"])await verify("resume-"+mode,async row=>{
 const {stream,published,receive,events,transport}=await fixture(),server=replica();
 for(let i=0;i<12;i++){assert(move(stream,i));stream.update(now+=50);}
 const cut=Math.max(1,Math.floor(published.length/2));
 for(const packet of published.splice(0,cut))server.commit(packet);
 published.length=0;
 if(mode==="disconnect"){
  transport(false);
  const frame=stream.state.frame;
  stream.update(now+=5500);
  assert.equal(stream.state.frame,frame);
  transport(true);
 }else if(mode==="rejected")receive("rejected","interrupted");
 else for(let i=0;i<70&&!stream.recovering;i++)stream.update(now+=50);
 const local=stream.state.frame;
 assert.deepEqual(events,["sync"]);
 published.length=0;
 receive("checkpoint",server.view());
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(stream.state.frame,local);
 assert.equal(stream.checkpoints,1);
 assert(!stream.recovering);
 for(let i=0;i<12;i++){
  stream.update(now+=50);
  for(const packet of published.splice(0))receive("view",server.commit(packet));
 }
 Object.assign(row,{local,resumed:stream.state.frame,confirmed:server.game.frame,commands:server.game.sequences[0]-start.sequences[0]});
 assert.equal(row.commands,12);
 assert(stream.state.frame>local&&stream.state.frame<=local+12);
 assert(server.game.frame>=local);
});
await verify("first-send-after-long-render",async row=>{
 const {stream,published,events}=await fixture();
 stream.update(now+=4100);
 assert(move(stream,1));
 for(let i=0;i<6;i++)stream.update(now+=50);
 Object.assign(row,{packets:published.length,syncs:events.length});
 assert(published.length&&events.length===0&&!stream.recovering);
});
for(const when of ["before","after"])await verify("socket-close-"+when,async row=>{
 const {stream,published,events,transport,receive}=await fixture(),server=replica();
 for(let i=0;i<10;i++){assert(move(stream,i));stream.update(now+=50);}
 server.commit(published.shift());
 published.length=0;
 const frame=stream.state.frame;
 if(when==="before")receive("rejected","closed");
 transport(false);
 if(when==="after")receive("rejected","closed");
 if(events.length)receive("checkpoint",server.view());
 await new Promise(resolve=>setImmediate(resolve));
 stream.update(now+=4300);
 assert.equal(stream.state.frame,frame);
 transport(true);
 assert.equal(events.at(-1),"sync");
 receive("checkpoint",server.view());
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(stream.checkpoints,1);
 for(const packet of published)server.commit(packet);
 Object.assign(row,{commands:server.game.sequences[0]-start.sequences[0],syncs:events.length});
 assert.equal(row.commands,10);
});
for(const scene of ["middle","dense","ending"]){
 const input=await read("validation/platform-perf/scenes/"+scene+".json").catch(()=>null);
 if(!input)continue;
 const sample=JSON.parse(input);
 if(!sample.identity.startsWith(ruleVersion+":"))continue;
 await verify(scene,async row=>{
  const game=open();
  game.restoreOwned(sample.initial);
  const actor=game.players.findIndex(p=>p?.hp>0);
  assert(actor>=0&&game.players.length===10);
  const host=new BrowserHost(game,{...initial,automated:game.players.map((_,i)=>i!==actor)}),cost=[];
  for(let i=0;i<60&&game.phase!=="ended";i++){
   const startUs=us();
   assert(host.order({type:"move",actor,sequence:game.sequences[actor]+1,x:-4500+i*10,y:-5000}));
   host.step();
   cost.push(us()-startUs);
  }
  Object.assign(row,{players:game.players.length,units:game.units.size,frames:cost.length,p95Us:percent(cost,95),maxUs:Math.max(...cost),checksum:game.checksum()});
  assert(cost.length>0&&row.p95Us<50000);
 });
}
report.passed=!report.failures.length;
await writeFile(new URL("pressure.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report));
assert(report.passed);
