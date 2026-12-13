import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {computerOrder}from "../shared/opponent.mjs";
import {decodeOperation,encodeOperation}from "../shared/movement.mjs";
import {heroes}from "../shared/combat-rules.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/platform-perf/scenes/",base);
await mkdir(out,{recursive:true});
const get=path=>readFile(new URL("assets/"+path,base));
const manifest=JSON.parse(await get("manifest.json")),raw=await get("combat.json");
const grid=new Uint8Array(await get(manifest.assets["dota-pathing.bin"].file)),data=JSON.parse(raw);
const sha=value=>createHash("sha256").update(value).digest("hex");
const identity=[ruleVersion,sha(grid),sha(raw)].join(":");
const teams=[0,0,0,0,0,1,1,1,1,1],lineup=heroes.slice(0,10);
const make=()=>DotaMatch.open(grid,data,"duel",{playerTeams:teams,selection:"ap",preparationSeconds:60});
const sim=make(),packets=[],commands=[],hashes=new Map();
const result={passed:false,identity,lineup,teams,source:"Shared ten-seat rules and computer input recording with independent command-only replay",operations:0,bytes:0,maxBytes:0,checkedSeconds:0,peak:0,peakFrame:0,windows:[]};
const dump=(name,data)=>writeFile(new URL(name+".json",out),JSON.stringify(data)+"\n");
const samples=async()=>{
 result.frame=sim.frame;
 result.waves=sim.wave;
 await dump("result",result);
};
function issue(order){
 const bytes=encodeOperation({...order,actor:order.actor,sequence:sim.sequences[order.actor]+1,frame:sim.frame+2});
 assert([12,16,20].includes(bytes.byteLength));
 const op=decodeOperation(bytes);
 assert(sim.apply(op),JSON.stringify(op));
 packets.push(Buffer.from(bytes));
 commands.push(op);
 result.operations++;
 result.bytes+=bytes.byteLength;
 result.maxBytes=Math.max(result.maxBytes,bytes.byteLength);
}
function next(){
 if(sim.frame===300)for(const [actor,key]of lineup.entries())issue({type:"pick",actor,arg:heroes.indexOf(key)});
 if(sim.frame>=302)for(let actor=0;actor<10;actor++){
  if(sim.pending.some(op=>op.actor===actor))continue;
  const order=computerOrder(sim,actor);
  if(order)issue(order);
 }
 sim.advance();
 if(sim.frame%20===0){
  hashes.set(sim.frame,sim.checksum());
  if(sim.units.size>result.peak){
   result.peak=sim.units.size;
   result.peakFrame=sim.frame;
  }
 }
}
try{
 while(sim.phase!=="ended"&&sim.frame<108000){
  next();
  if(sim.frame===1200)assert.equal(sim.wave,1);
  if(sim.frame%3000===0)await samples();
 }
 assert.equal(sim.phase,"ended");
 assert(sim.structures.some(u=>u.role==="ancient"&&u.hp===0&&u.team!==sim.winner));
 assert.deepEqual(sim.players.map(h=>h.key),lineup);
 const tape=Buffer.concat(packets);
 await writeFile(new URL("commands.bin",out),tape);
 result.tapeSha256=sha(tape);
 result.checksum=sim.checksum();
 result.winner=sim.winner;
 result.levels=sim.players.map(h=>h.level);
 await samples();
 const plan=new Map([["opening",1200],["middle",20*Math.floor(sim.frame/40)],["dense",Math.min(sim.frame-20,result.peakFrame)],["ending",sim.frame-20]]);
 let peer=make(),cursor=0;
 const active=[];
 while(peer.frame<sim.frame){
  for(const [name,start]of plan)if(peer.frame===start){
   active.push({name,start,identity,initial:peer.checkpoint(),initialHash:peer.checksum(),units:peer.units.size,ticks:[]});
  }
  const orders=[];
  while(cursor<commands.length&&commands[cursor].frame===peer.frame+2){
   const op=decodeOperation(packets[cursor].buffer.slice(packets[cursor].byteOffset,packets[cursor].byteOffset+packets[cursor].byteLength));
   assert.deepEqual(op,commands[cursor++]);
   assert(peer.apply(op));
   orders.push(op);
  }
  peer.advance();
  if(peer.frame%20===0){
   assert.equal(peer.checksum(),hashes.get(peer.frame),"frame "+peer.frame);
   result.checkedSeconds++;
  }
  for(const sample of [...active]){
   sample.ticks.push({frame:peer.frame,orders,checksum:peer.checksum(),wave:peer.wave,units:peer.units.size,phase:peer.phase,winner:peer.winner});
   if(sample.ticks.length===20){
    await dump(sample.name,sample);
    result.windows.push({name:sample.name,start:sample.start,units:sample.units,hash:sample.initialHash});
    active.splice(active.indexOf(sample),1);
   }
  }
  if(peer.frame%2400===0)await samples();
 }
 assert.equal(result.windows.length,4);
 assert.equal(cursor,commands.length);
 assert.equal(peer.checksum(),result.checksum);
 assert.equal(peer.winner,sim.winner);
 assert.equal(peer.phase,"ended");
 const restart=decodeOperation(encodeOperation({type:"restart",actor:0,sequence:peer.sequences[0]+1,frame:peer.frame+1}));
 for(const game of [sim,peer]){assert(game.apply(restart));game.advance();assert.equal(game.phase,"picking");}
 assert.equal(peer.checksum(),sim.checksum());
 result.restart=true;
 result.passed=true;
}catch(error){
 result.error=error.stack;
 throw error;
}finally{
 if(!result.restart)await samples();
 else await dump("result",result);
}
console.log(JSON.stringify(result));
