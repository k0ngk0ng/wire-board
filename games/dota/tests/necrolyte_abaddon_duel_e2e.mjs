import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {computerOrder}from "../shared/opponent.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const root=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/necrolyte/duel/",root);
await mkdir(out,{recursive:true});
const load=name=>readFile(new URL("assets/"+name,root));
const combat=await load("combat.json"),data=JSON.parse(combat),manifest=JSON.parse(await load("manifest.json"));
const grid=new Uint8Array(await load(manifest.assets["dota-pathing.bin"].file));
const keys=["abaddon","necrolyte"],match=new DotaMatch(grid,data,"duel"),commands=[];
const report={
 passed:false,scope:"Two registered deterministic computer players, accelerated direct rules execution with sampled checkpoint replay",
 ruleVersion,combatSha256:createHash("sha256").update(combat).digest("hex"),roster:heroes.length,keys,
 accelerated:true,nativeRuntimeObserved:false,browserObserved:false,
 replayedFrames:0,casts:[0,0],events:{},maxOperationBytes:0,buildings:[],snapshots:[],
};
let peer=null,last=0,through=0;

function send(op){
 const input=encodeOperation({...op,frame:match.frame+1,sequence:match.sequences[op.actor]+1});
 assert(match.apply(decodeOperation(input)));
 if(peer)assert(peer.apply(decodeOperation(input)));
 commands.push(Buffer.from(input));
 report.maxOperationBytes=Math.max(report.maxOperationBytes,input.byteLength);
}
function pick(){
 for(const [actor,key]of keys.entries()){
  assert(heroes.includes(key)&&data.heroes[key]);
  send({actor,type:"pick",arg:heroes.indexOf(key)});
  match.advance();
 }
 assert.equal(match.phase,"playing");
}
function restore(reason){
 peer=new DotaMatch(grid,data,"duel");
 peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
 assert.equal(peer.checksum(),match.checksum());
 through=match.frame+120;
 report.snapshots.push({reason,frame:match.frame,checksum:match.checksum()});
}
try{
 pick();
 while(match.phase==="playing"&&match.frame<108000){
  if(match.frame%10===0)for(const actor of [0,1]){
   const op=computerOrder(match,actor);
   if(op)send(op);
  }
  match.advance();
  if(peer){
   peer.advance();assert.equal(peer.checksum(),match.checksum());
   report.replayedFrames++;
   if(match.frame>=through)peer=null;
  }
  for(const event of match.events)if(event.n>last){
   last=event.n;
   report.events[event.kind]=(report.events[event.kind]??0)+1;
   if(event.kind==="cast"&&[1,2].includes(event.source))report.casts[event.source-1]++;
   if(event.kind==="death"&&match.units.get(event.target)?.kind==="structure")report.buildings.push({frame:match.frame,target:event.target});
  }
  if(!peer&&match.phase==="playing"){
   const active=match.hero(0).skillState.abaddon?.shields?.some(entry=>!entry.complete)?"shield":match.hero(1).skillState.necrolyte?.pulses?.length?"pulse":null;
   if(active&&!report.snapshots.some(entry=>entry.reason===active))restore(active);
   else if(match.frame%6000===0&&report.snapshots.length<5)restore("late");
  }
  if(match.frame%6000===0)console.log(JSON.stringify({frame:match.frame,casts:report.casts,buildings:report.buildings.length}));
 }
 assert.equal(match.phase,"ended");
 assert(match.structures.some(unit=>unit.role==="ancient"&&unit.hp===0&&unit.team!==match.winner));
 assert(report.buildings.length>=6&&report.casts.every(count=>count>0));
 assert(match.players.every(hero=>hero.skills.some(rank=>rank>0)));
 assert(report.snapshots.some(entry=>entry.reason!=="late")&&report.replayedFrames>=120);
 assert(report.maxOperationBytes<=20);
 Object.assign(report,{frames:match.frame,waves:match.wave,winner:match.winner,checksum:match.checksum(),commandCount:commands.length});
 await writeFile(new URL("operations.bin",out),Buffer.concat(commands));
 await writeFile(new URL("final-state.json",out),JSON.stringify(match.checkpoint()));
 peer=null;
 send({actor:0,type:"restart"});match.advance();
 assert.equal(match.phase,"picking");
 assert.equal(match.scriptUnitReferences.length,0);
 assert(match.structures.every(unit=>unit.hp===unit.maxHp));
 pick();
 assert(match.players.every(hero=>hero.skills.every(rank=>rank===0)&&!hero.skillState.buffs?.length));
 report.restarted=true;
 report.passed=true;
}finally{
 await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
