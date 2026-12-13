import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {decodeOperations}from "../shared/movement.mjs";

const root=new URL("../../../.local/dota/",import.meta.url);
const out=new URL(process.argv.includes("--motion")?"validation/platform-motion/platform-perf/scenes/":"validation/platform-perf/scenes/",root);
await mkdir(out,{recursive:true});
const read=name=>readFile(new URL(name,out));
const assets=name=>readFile(new URL("assets/"+name,root));
const sha=data=>createHash("sha256").update(data).digest("hex");
const manifest=JSON.parse(await assets("manifest.json")),data=await assets("combat.json");
const grid=new Uint8Array(await assets(manifest.assets["dota-pathing.bin"].file));
const identity=[ruleVersion,sha(grid),sha(data)].join(":");
const source=JSON.parse(await read("result.json")),tape=await read("commands.bin");
assert(source.passed&&source.restart);
assert.equal(source.identity,identity);
assert.equal(source.tapeSha256,sha(tape));
const operations=decodeOperations(tape);
assert.equal(operations.length,source.operations);
const scene=JSON.parse(await read(source.frame-source.peakFrame<=120?"dense.json":"ending.json"));
assert.equal(scene.identity,identity);
assert(source.frame-scene.start>=20&&source.frame-scene.start<=120);
const match=new DotaMatch(grid,JSON.parse(data),"duel");
match.restore(scene.initial);
assert.equal(match.checksum(),scene.initialHash);
const orders=operations.filter(op=>op.frame>=scene.start+2);
const ticks=[];
let cursor=0,events=0,units=0;
while(match.frame<source.frame){
 const batch=[];
 match.events=[];
 while(cursor<orders.length&&orders[cursor].frame===match.frame+2){
  const command=orders[cursor++];
  assert(match.apply(command));
  batch.push(command);
 }
 match.advance();
 const motion=Array.from(match.units.values(),u=>[u.id,u.x,u.y,u.hp,u.cursor??0]);
 const checksum=match.checksum();
 if(ticks.length<scene.ticks.length)assert.equal(checksum,scene.ticks[ticks.length].checksum);
 ticks.push(structuredClone({frame:match.frame,orders:batch,checksum,wave:match.wave,units:match.units.size,phase:match.phase,winner:match.winner,motion,events:match.events,sequences:match.sequences,pending:match.pending}));
 events+=match.events.length;
 units+=motion.length;
}
assert.equal(cursor,orders.length);
assert.equal(match.phase,"ended");
assert.equal(match.winner,source.winner);
assert.equal(match.checksum(),source.checksum);
const tail=JSON.stringify({...scene,name:"tail",ticks})+"\n";
await writeFile(new URL("tail.json",out),tail);
console.log(JSON.stringify({passed:true,identity,sha256:sha(tail),from:scene.start,to:source.frame,frames:ticks.length,operations:orders.length,events,units,winner:match.winner,checksum:match.checksum()}));
