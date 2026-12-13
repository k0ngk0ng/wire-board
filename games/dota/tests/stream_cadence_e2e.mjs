import assert from "node:assert/strict";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {createHash}from "node:crypto";
import {createRequire,registerHooks}from "node:module";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const root=new URL("../../../",import.meta.url);
const require=createRequire(new URL("web/package.json",root));
const fflate=pathToFileURL(require.resolve("fflate")).href;
const alias=registerHooks({resolve(name,ctx,next){
 if(name==="fflate")return {url:fflate,shortCircuit:true};
 return next(name,ctx);
}});
const {OperationStream}=await import("../web/synchronization.mjs");
const {PlatformStream}=await import("../web/platform-stream.mjs");
alias.deregister();
const base=new URL(".local/dota/",root),out=new URL("validation/stream-cadence/",base);
await mkdir(out,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",base));
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const data=JSON.parse(raw);
const report={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),checks:[],failures:[]};
let now=1000;
const perf=Object.getOwnPropertyDescriptor(globalThis,"performance");
Object.defineProperty(globalThis,"performance",{configurable:true,value:{now:()=>now}});
globalThis.location=new URL("http://localhost/?practice=cadence");
globalThis.window={};
globalThis.sessionStorage={getItem(){return null;},setItem(){}};
const sim=DotaMatch.open(grid,data,"duel");
sim.advance(300);
const packet=(m,actor,type,fields={})=>{
 const bytes=encodeOperation({type,actor,sequence:m.sequences[actor]+1,frame:m.frame+2,...fields});
 assert(m.apply(decodeOperation(bytes)));
 return bytes;
};
packet(sim,0,"pick",{arg:0});
packet(sim,1,"pick",{arg:1});
sim.advance(920);
assert.equal(sim.frame,1220);
assert.equal(sim.wave,1);
const seed=sim.checkpoint();
const restore=()=>{const m=new DotaMatch(grid,data,"duel");m.restore(seed);return m;};
const digest=m=>parseInt(m.checksum(),16);
const clock=(m,wrong=false)=>encodeOperation({type:"clock",actor:255,frame:m.frame,sequence:(digest(m)+Number(wrong))>>>0});
const begin=(m,actor=0,speed=1)=>({actor,identity:ruleVersion,state:m.checkpoint(),tickMs:50/speed,mode:m.mode});
class Local extends OperationStream{
 connect(){
  this.sent=[];
  this.socket={readyState:WebSocket.OPEN,send:b=>this.sent.push(b)};
 }
}
function attach(m,actor=0,speed=1){
 const peer=new Local(grid,data,(visible,confirmed)=>{peer.last={frame:visible.frame,actual:confirmed.frame,round:visible.round,phase:visible.phase,waveAt:visible.draft.opening?.waveAt};},ruleVersion);
 peer.installCheckpoint(begin(m,actor,speed));
 return peer;
}
const syncs=peer=>peer.sent.filter(b=>b==="checkpoint").length;
const verify=(name,fn)=>{
 now=1000;
 try{report.checks.push({name,...fn()});}
 catch(e){report.failures.push({name,error:e.stack});}
};
for(const speed of [1,24]){
 verify("restart waits for its own authoritative frame at "+speed,()=>{
  const m=restore();
  m.phase="ended";m.winner=1;
  const at=m.frame,own=attach(m,0,speed),other=attach(m,1,speed);
  now+=5000;
  assert(own.send("restart"));
  own.update(now);
  assert.equal(own.last.phase,"ended");
  assert.equal(own.last.round,m.round);
  assert(!own.send("restart"));
  assert.equal(own.sent.length,1);
  const bytes=packet(m,0,"restart");
  for(const c of [own,other]){
   c.receive(bytes);
   c.update(now);
   assert.equal(c.last.phase,"ended");
   assert.equal(c.last.frame,at+1);
   assert.equal(c.last.round,m.round);
  }
  assert(!own.send("restart"));
  m.advance(2);
  const restored=attach(m,0,speed);
  for(const c of [own,other,restored]){
   c.receive(clock(m));
   c.update(now);
   assert.equal(c.last.phase,"picking");
   assert.equal(c.last.round,m.round);
   assert.equal(c.last.waveAt,at+2+1200);
   assert.equal(syncs(c),0);
  }
  return {speed,at,waveAt:own.last.waveAt,bytes:bytes.byteLength};
 });
 verify("stalled confirmations at "+speed,()=>{
  const m=restore(),a=attach(m,0,speed),b=attach(m,1,speed);
  const tick=50/speed;
  for(let i=0;i<=200;i++){
   now=1000+tick*i;
   a.update(now);
   if(i%20===0)b.update(now);
  }
  const ahead=a.state.frame-m.frame;
  assert.equal(ahead,24);
  assert.equal(b.state.frame,a.state.frame);
  const before=digest(a.state);
  assert(a.send("move",{x:-5300,y:-5100}));
  assert.equal(a.prediction.frame,a.state.frame+1);
  assert.equal(before,digest(a.state));
  assert.equal(a.prediction.hero(0).order.type,"move");
  const bytes=packet(m,0,"move",{x:-5300,y:-5100});
  for(const peer of [a,b])peer.receive(bytes);
  m.advance(ahead);
  for(const peer of [a,b]){
   assert.equal(syncs(peer),0);
   assert.equal(peer.state.checksum(),m.checksum());
   assert.equal(peer.unconfirmed.length,0);
   assert(peer.history.size<=14);
  }
  return {ahead,bytes:bytes.byteLength,hash:m.checksum()};
 });
 verify("quiet render gap at "+speed,()=>{
  const m=restore(),c=attach(m,0,speed);
  now+=250*50/speed;
  c.update(now);
  assert.equal(syncs(c),0);
  assert.equal(c.state.frame-m.frame,24);
 });
}
verify("ignore stale anchors and duplicate stamps",()=>{
 const m=restore(),c=attach(m),old=clock(m);
 m.advance(20);
 now+=1000;
 c.receive(clock(m));
 const time=c.anchor.time;
 now+=450;
 c.receive(clock(m));
 assert.equal(c.anchor.time,time);
 c.receive(old);
 assert.equal(c.anchor.frame,m.frame);
 c.update(now);
 assert.equal(c.state.frame,m.frame+10);
 assert.equal(syncs(c),0);
});
verify("same frame start unlocks waiting peers",()=>{
 const m=DotaMatch.open(grid,data,"duel"),c=attach(m);
 c.installCheckpoint({...begin(m),waiting:true});
 now+=9000;
 c.update(now);assert.equal(c.state.frame,0);
 c.receive(clock(m));c.update(now);
 assert.equal(c.state.frame,1);assert(!c.waiting);
});
for(const mode of ["solo","duel"])verify("stock confirmation precedes a future pick in one paint "+mode,()=>{
 const m=DotaMatch.open(grid,data,mode);
 m.advance(280);
 const current=attach(m,0,24),deferred=attach(m,-1,24);
 m.advance(20);
 const stock=clock(m);
 const expected=m.checksum();
 for(const c of [current,deferred])c.receive(stock);
 current.update(now);
 m.advance(12);
 const pick=packet(m,0,"pick",{arg:0});
 for(const c of [current,deferred])c.receive(pick);
 deferred.update(now);
 assert.equal(syncs(deferred),0);
 assert.equal(deferred.digestAt(300),parseInt(expected,16));
 m.advance(8);
 for(const c of [current,deferred]){
  c.receive(clock(m));
  while(c.state.frame<m.frame)c.step();
  assert.equal(syncs(c),0);
  assert.equal(c.state.checksum(),m.checksum());
  assert.equal(c.state.hero(0).key,"sven");
 }
 return {stock:expected,selected:m.frame,hash:m.checksum()};
});
for(const gap of [119,120,121])verify("authoritative gap "+gap,()=>{
 const m=restore(),c=attach(m);
 m.advance(gap);now+=gap*50;
 c.receive(clock(m));
 c.update(now);
 if(gap<=120){
  assert.equal(syncs(c),0);
  assert(c.state.frame>=m.frame);
  m.advance(c.state.frame-m.frame);
  assert.equal(c.state.checksum(),m.checksum());
 }else{
  assert.equal(syncs(c),1);
  c.update(now+500);c.receive(clock(m));
  assert.equal(syncs(c),1);assert(!c.send("stop"));
  c.installCheckpoint(begin(m));
  assert(c.send("stop"));
 }
 return {requests:syncs(c)};
});
verify("commands after six uninterrupted clocks",()=>{
 const m=restore(),a=attach(m),b=attach(m,1);
 const incoming=[];
 for(let i=0;i<6;i++){
  m.advance(20);now+=1000;
  const bytes=clock(m);
  incoming.push(bytes);
  a.receive(bytes);a.update(now);
 }
 for(const x of [-5300,-5000]){
  const bytes=packet(m,0,"move",{x,y:-4500,queue:x===-5000});
  a.receive(bytes);incoming.push(bytes);
 }
 for(const bytes of incoming)b.receive(bytes);
 b.update(now);
 assert.equal(syncs(b),0);
 m.advance(3);
 for(const c of [a,b]){
  while(c.state.frame<m.frame)c.step();
  assert.equal(digest(c.state),digest(m));assert.equal(syncs(c),0);
 }
 return {bytes:incoming.map(b=>b.byteLength),sequences:m.sequences};
});
for(const offset of [0,1,13,20])verify("bad confirmation at "+offset,()=>{
 const m=restore(),c=attach(m);
 m.advance(offset);now+=50*offset;
 c.receive(clock(m,true));c.update(now);
 assert.equal(syncs(c),1);
 c.receive(clock(m,true));c.update(now);assert.equal(syncs(c),1);
 c.installCheckpoint(begin(m));assert(!c.recovering);
 assert.equal(c.state.checksum(),m.checksum());
});
verify("queued confirmation cannot overwrite earlier corruption",()=>{
 const m=restore(),c=attach(m);
 m.advance(20);c.receive(clock(m,true));
 m.advance(20);c.receive(clock(m));
 c.update(now);
 assert.equal(syncs(c),1);
});
verify("platform authority between scheduled whole seconds",()=>{
 const m=restore(),outbox=[];
 let receiver;
 window.dotaPlatform={listen:listener=>{receiver=listener;},blocked:()=>false,send:(type,value)=>outbox.push({type,value})};
 const c=new PlatformStream(grid,data,()=>{},ruleVersion);
 receiver({type:"checkpoint",value:{...begin(m),epoch:"room",revision:0}});
 now+=890;
 c.update(now);
 const bytes=packet(m,0,"move",{x:-5250,y:-6140});
 m.advance(13);
 const view={epoch:"room",revision:1,frame:m.frame,operations:Buffer.from(bytes).toString("base64"),checksum:m.checksum()};
 receiver({type:"view",value:view});
 assert.equal(outbox.length,1);
 m.advance(c.state.frame-m.frame);
 assert.equal(c.state.checksum(),m.checksum());
 receiver({type:"view",value:{...view,automated:[true,false]}});
 assert(!c.send("stop"));
 const frame=c.anchor.frame+1,known=restore();
 assert(known.apply(decodeOperation(bytes)));
 known.advance(frame-known.frame);
 receiver({type:"view",value:{...view,frame,checksum:((digest(known)+1)>>>0).toString(16)}});
 assert.equal(outbox.length,2);
 assert.equal(outbox.at(-1).type,"sync");
});
verify("terminal clocks only advance to the final confirmed frame",()=>{
 const m=restore();
 m.phase="ended";
 m.winner=1;
 const c=attach(m);
 now+=7000;
 c.update(now);
 assert.equal(c.state.frame,m.frame);
 m.advance(3);
 c.receive(clock(m));
 c.update(now+500);
 assert.equal(c.state.frame,m.frame);
 assert.equal(m.checksum(),c.state.checksum());
 assert.equal(c.confirmations.size,0);
 assert.equal(syncs(c),0);
});
Object.defineProperty(globalThis,"performance",perf);
report.passed=!report.failures.length;
await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,checks:report.checks.length,failures:report.failures.map(f=>[f.name,f.error.slice(0,104)])}));
assert(report.passed);
