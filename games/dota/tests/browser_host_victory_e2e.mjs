import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createHash}from "node:crypto";
import {ruleVersion}from "../shared/match.mjs";
import {encodeOperation}from "../shared/movement.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {BrowserHost,restoreHosted,unpackOrders,replayFrames}from "../web/browser-host.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/browser-host/",base);
await mkdir(out,{recursive:true});
const read=path=>readFile(new URL(path,base));
const bytes=await read("assets/combat.json"),data=JSON.parse(bytes),manifest=JSON.parse(await read("assets/manifest.json"));
const grid=new Uint8Array(await read("assets/"+manifest.assets["dota-pathing.bin"].file));
const hash=body=>createHash("sha256").update(body).digest("hex");
const identity=[ruleVersion,hash(grid),hash(bytes)].join(":");
const config={epoch:"accelerated",identity,frame:0,term:1,host:0,options:{playerTeams:[1,0],selection:"ap",preparationSeconds:60},roomSeed:683,automated:[false,true]};
const report={passed:false,accelerated:true,identity,checks:0,maxBytes:0,bytes:0,commands:0,samples:[],peak:0};
const game=await restoreHosted(grid,data,config),peer=await restoreHosted(grid,data,config);
const session=new BrowserHost(game,config),packets=[];
const start=performance.now();
try{
 while(game.phase!=="ended"&&game.frame<108000){
  if(game.frame===300)assert(session.order({type:"pick",actor:0,arg:heroes.indexOf("axe"),sequence:1}));
  if(game.frame===400)session.automated=[true,true];
  const packet=session.step();
  if(!packet)continue;
  assert.equal(packet.base,peer.frame);
  const ops=unpackOrders(packet.operations);
  for(const op of ops){
   const raw=encodeOperation(op);
   report.maxBytes=Math.max(report.maxBytes,raw.byteLength);
   report.bytes+=raw.byteLength;report.commands++;packets.push(Buffer.from(raw));
  }
  replayFrames(peer,ops,packet.frame);
  assert.equal(peer.checksum(),packet.checksum,"checksum at "+peer.frame);
  assert.deepEqual(peer.sequences,game.sequences);
  report.checks++;
  report.peak=Math.max(report.peak,game.units.size);
  if(game.frame%6000===0)report.samples.push({frame:game.frame,units:game.units.size,hash:packet.checksum});
 }
 assert.equal(game.phase,"ended");
 assert.equal(peer.winner,game.winner);
 assert(game.structures.some(u=>u.role==="ancient"&&!u.hp&&u.team!==game.winner));
 assert.equal(session.step(),null);
 assert(report.maxBytes<=20);
 const tape=Buffer.concat(packets);
 const last={...config,operations:tape.toString("base64"),frame:game.frame,checksum:game.checksum()};
 const restored=await restoreHosted(grid,data,last);
 assert.equal(restored.winner,game.winner);
 assert.equal(restored.checksum(),game.checksum());
 const next=await restoreHosted(grid,data,{...config,epoch:"rematch"});
 assert(next.phase==="picking"&&next.frame===0&&!next.wave&&next.players.every(p=>!p));
 await writeFile(new URL("victory.bin",out),tape);
 Object.assign(report,{passed:true,tapeHash:hash(tape),winners:[game.winner],frame:game.frame,waves:game.wave,hash:game.checksum(),sequences:game.sequences,heroes:game.players.map(u=>u.key)});
}finally{
 report.elapsedMs=Math.round(performance.now()-start);
 await writeFile(new URL("victory.json",out),JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify(report));
}
