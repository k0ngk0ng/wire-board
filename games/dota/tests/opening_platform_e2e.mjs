import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {initialize,run}from "../shared/platform-rules.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/opening/",base);
await mkdir(out,{recursive:true});
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const raw=await readFile(new URL("assets/combat.json",base),"utf8");
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
assert.equal(initialize(raw,grid),ruleVersion);
const report={passed:false,ruleVersion,comparisons:0,operations:0,replays:0,largestProposal:0,totalBytes:0};
const sha=s=>createHash("sha256").update(s).digest("hex");
const call=(method,state,request={})=>JSON.parse(run(method,state,JSON.stringify(request)));
const layout=[1,0,1,0,1,0,1,0,1,0];
const settings={selection:"ap",playerTeams:layout};
const untouched=JSON.stringify(call("start","",settings).state);
const warm=JSON.stringify(call("advance",untouched,{count:3016}).state);
const automated=layout.map(()=>true);
let current=warm;
const m=new DotaMatch(grid,JSON.parse(raw),"duel",settings);
m.restore(JSON.parse(current));
const samples=[];
function check(state,actor,enabled=automated){
 const request={actor,automated:enabled};
 const complete=call("bot",state,request);
 const payload=run("propose",state,JSON.stringify(request));
 const proposal=JSON.parse(payload);
 assert.deepEqual(Object.keys(proposal),["operation"]);
 assert.deepEqual(proposal.operation,complete.operation);
 assert.equal(run("propose",state,JSON.stringify(request)),payload);
 assert(payload.length<256);
 report.totalBytes+=payload.length;
 report.largestProposal=Math.max(report.largestProposal,payload.length);
 report.comparisons++;
 return proposal.operation;
}
try{
 assert.equal(check(untouched,1),null);
 assert.equal(check(warm,0,layout.map((_,i)=>i!==1)),null);
 for(let i=0;i<12;i++){
  for(let actor=0;actor<layout.length;actor++){
   const decision=check(current,actor);
   if(!decision)continue;
   const {type,...fields}=decision;
   assert.equal(fields.actor,actor);
   const sequence=m.sequences[actor]+1;
   const result=call("input",current,{...fields,sequence,command:type});
   assert(m.apply(result.operation));assert.equal(result.checksum,m.checksum());
   current=JSON.stringify(result.state);
   assert.equal(check(current,actor),null);report.operations++;
  }
  const next=call("advance",current,{count:1});
  m.advance();
  assert.equal(next.checksum,m.checksum());
  assert.deepEqual(next.state,JSON.parse(JSON.stringify(m.checkpoint())));
  samples.push([next.frame,next.checksum,next.state.wave]);
  current=JSON.stringify(next.state);report.replays++;
 }
 const isolated=automated.map((_,actor)=>check(current,actor));
 for(const actor of [8,2,6,1,4,3,9,5,7,0,6,4,7]){
  const candidate=call("propose",current,{actor,automated});
  assert.deepEqual(candidate.operation,isolated[actor]);
 }
 assert.deepEqual(call("advance",current,{count:0}).state,JSON.parse(current));
 const snapshot=m.checkpoint(),original=sha(JSON.stringify(snapshot));
 const other=new DotaMatch(grid,JSON.parse(raw),"duel");
 other.restore(snapshot);other.advance(17);m.advance(17);
 assert.equal(other.checksum(),m.checksum());
 assert.equal(sha(JSON.stringify(snapshot)),original);
 assert.equal(check(untouched,1),null);
 assert.equal(samples.filter(row=>row[2]===0).length,3);
 assert.equal(m.wave,1);assert.equal(m.players.filter(Boolean).length,10);
 report.passed=true;
}catch(error){report.error=error.stack;}
await writeFile(new URL("platform.json",out),JSON.stringify({...report,samples},null,2));
console.log(JSON.stringify(report));assert(report.passed);
