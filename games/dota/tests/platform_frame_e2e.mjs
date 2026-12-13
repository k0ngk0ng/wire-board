import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {initialize,run}from "../shared/platform-rules.mjs";

const root=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/platform-perf/frames/",root);
await mkdir(out,{recursive:true});
const read=name=>readFile(new URL("assets/"+name,root));
const manifest=JSON.parse(await read("manifest.json"));
const raw=String(await read("combat.json")),grid=new Uint8Array(await read(manifest.assets["dota-pathing.bin"].file));
const team=[0,0,0,0,0,1,1,1,1,1],settings={selection:"ap",playerTeams:team};
const reference=new DotaMatch(grid,JSON.parse(raw),"duel",settings);
const sha=value=>createHash("sha256").update(value).digest("hex");
const report={passed:false,ruleVersion,combat:sha(raw),inputs:0,proposals:0,frames:0,validated:0,restores:0,probes:[]};
const restore=DotaMatch.prototype.restoreOwned;
let active=false,proposing=false,probed;
DotaMatch.prototype.restoreOwned=function(...args){
 if(active)report.restores++;
 if(proposing)probed=this;
 return restore.apply(this,args);
};
function call(kind,state,args={},yieldRequested){
 active=true;
 proposing=kind==="propose";
 try{return JSON.parse(run(kind,state,JSON.stringify(args),yieldRequested));}
 finally{active=false;proposing=false;}
}
function verify(snapshot,kind,args){
 const result=call(kind,snapshot,args);
 restore.call(reference,JSON.parse(snapshot));
 if(kind==="input"){
  assert(reference.apply(result.operation));
  report.inputs++;
 }else{
  reference.advance(args.count);
  report.frames+=args.count;
 }
 assert.equal(result.frame,reference.frame);
 assert.deepEqual(result.events,JSON.parse(JSON.stringify(reference.events)));
 assert.equal(result.checksum,reference.checksum());
 assert.deepEqual(result.state,JSON.parse(JSON.stringify(reference.checkpoint())));
 report.validated++;
 return JSON.stringify(result.state);
}
const advance=(snapshot,count=1)=>verify(snapshot,"advance",{count});
const input=(snapshot,actor,command,fields)=>verify(snapshot,"input",{actor,sequence:JSON.parse(snapshot).sequences[actor]+1,command,...fields});
try{
 assert.equal(initialize(raw,grid),ruleVersion);
 let state=JSON.stringify(call("start","",settings).state);
 state=advance(state,1196);
 for(let actor=0;actor<10;actor++)state=input(state,actor,"pick",{arg:actor});
 state=advance(state,4);
 assert.equal(JSON.parse(state).wave,1);
 const before=report.restores;
 for(let i=0;i<20;i++)state=advance(state);
 report.uninterruptedRestores=report.restores-before;
 const split=state;
 const rawQueue=JSON.parse(split);
 let queue={sequences:rawQueue.sequences,pending:rawQueue.pending};
 const open=call("propose",split,{actor:2}).operation;
 assert(open);
 const initialRestores=report.restores;
 for(let actor=2;actor<10;actor++){
  const action=call("propose",split,{actor,...queue}).operation;
  assert(action);
  const compact=call("enqueue",JSON.stringify({...queue,playerTeams:team,frame:rawQueue.frame}),{actor,command:"move",sequence:queue.sequences[actor]+1,x:183+actor,y:200});
  queue={sequences:compact.sequences,pending:compact.pending};
  assert.equal(call("propose",split,{actor,...queue}).operation,null);
  assert.deepEqual(call("propose",split,{actor:2}).operation,open);
 }
 assert.equal(report.restores,initialRestores);
 const restored=JSON.stringify({...rawQueue,...queue});
 const partial=call("advance",split,{count:5,...queue},()=>true);
 assert.equal(partial.frame,rawQueue.frame+1);
 assert.deepEqual(partial,call("advance",restored,{count:1}));
 const resumed=call("advance",split,{count:5,...queue});
 assert.deepEqual(resumed,call("advance",restored,{count:5}));
 report.queued=queue.pending.length;
 const one=input(split,0,"move",{x:175,y:84});
 const two=input(split,0,"move",{x:985,y:0});
 assert.notEqual(one,two);
 const second=advance(two,4);
 const first=advance(one,4);
 assert.notEqual(first,second);
 assert.equal(advance(two,4),second);
 assert.equal(advance(one,4),first);
 state=advance(first,0);
 assert.throws(()=>call("input",state,{actor:0,command:"move",sequence:99999,x:0,y:0}));
 assert.throws(()=>call("advance",state,{count:3},()=>{throw Error("cancelled");}),/cancelled/);
 assert.throws(()=>call("advance","{",{count:1}));
 state=advance(state,1);
 const automated=team.map((_,i)=>i!==0&&i!==5);
 for(let tick=0;tick<30;tick++){
  for(let actor=0;actor<10;actor++){
   if(!automated[actor])continue;
   const candidate=call("propose",state,{actor,automated}).operation;
   report.proposals++;
   if(!candidate)continue;
   const {type,...fields}=candidate;
   state=input(state,actor,type,fields);
  }
  state=advance(state,1);
 }
 if(probed)probed.hero(0).hp=3;
 state=advance(state,1);
 const checkpoint=state;
 for(const count of [19,1,20,119,120,80,120,60,90,90,120,60]){
  state=advance(state,count);
  report.probes.push({frame:reference.frame,hash:sha(state),checksum:reference.checksum(),wave:reference.wave});
 }
 const recovered=advance(checkpoint,1);
 assert.equal(initialize(raw,grid),ruleVersion);
 assert.equal(advance(checkpoint,1),recovered);
 assert.equal(report.uninterruptedRestores,0,"repeated restoration of immediately preceding authoritative frame");
 report.passed=true;
}catch(error){report.error=error.stack.slice(0,3500);}
finally{
 DotaMatch.prototype.restoreOwned=restore;
 await writeFile(new URL("authority.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({...report,probes:report.probes.length}));
assert(report.passed);
