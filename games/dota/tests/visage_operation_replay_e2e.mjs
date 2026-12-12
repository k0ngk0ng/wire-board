import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation,decodeOperations}from "../shared/movement.mjs";
import {computerOrder}from "../shared/opponent.mjs";

const keys=["visage","enigma","undying","chaosKnight","broodmother"];
const duel=process.argv[2]==="--duel"?process.argv[3]:null;
assert(process.argv.length===2||process.argv.length===4&&keys.includes(duel));
const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/visage/"+(duel?"duels/"+duel:"ten-seat-replay")+"/",base);
await mkdir(out,{recursive:true});
const lineup=duel?[duel,"sven"]:[...keys,"sven","sniper","lifestealer","abaddon","necrolyte"];
const playerTeams=duel?[0,1]:[0,0,0,0,0,1,1,1,1,1],digest=bytes=>createHash("sha256").update(bytes).digest("hex");
const report={passed:false,scope:"Registered accelerated "+(duel?"duel":"5v5")+" and independent saved binary replay under a single data identity",lineup,playerTeams,ruleVersion,nativeRuntimeObserved:false,networkSocketObserved:false,ops:{},packetSizes:{},actors:lineup.map(()=>0),checkpoints:[],comparedHashes:0};
const save=async()=>writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
try{
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const combat=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(combat);
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 report.roster=Object.keys(data.heroes).length;
 report.identity=[ruleVersion,digest(grid),digest(combat)].join(":");
 assert.equal(digest(grid),manifest.assets["dota-pathing.bin"].sha256);
 assert(lineup.every(key=>data.heroes[key]&&heroes.includes(key)));
 const make=()=>new DotaMatch(grid,data,"duel",{playerTeams}),match=make(),packets=[],hashes=[];
 function issue(op){
  const bytes=encodeOperation({...op,sequence:match.sequences[op.actor]+1,frame:match.frame+1});
  assert([12,16,20].includes(bytes.byteLength));
  assert(match.apply(decodeOperation(bytes)),JSON.stringify(op));
  packets.push(Buffer.from(bytes));report.actors[op.actor]++;
  report.ops[op.type]=(report.ops[op.type]??0)+1;
  report.packetSizes[bytes.byteLength]=(report.packetSizes[bytes.byteLength]??0)+1;
 }
 for(const [actor,key]of lineup.entries()){
  issue({actor,type:"pick",arg:heroes.indexOf(key)});
  if(duel)match.advance();
 }
 if(!duel)match.advance();
 assert.equal(match.phase,"playing");
 while(match.phase!=="ended"&&match.frame<108000){
  if(match.frame%10===0)for(let actor=0;actor<lineup.length;actor++){
   const op=computerOrder(match,actor);if(op)issue(op);
  }
  match.advance();
  if(match.frame%20===0)hashes.push({frame:match.frame,checksum:match.checksum()});
  if(match.frame%6000===0){report.recordingFrame=match.frame;await save();}
 }
 assert.equal(match.phase,"ended");assert(match.structures.some(unit=>unit.role==="ancient"&&unit.team!==match.winner&&unit.hp===0));
 report.recorded={frame:match.frame,waves:match.wave,winner:match.winner,checksum:match.checksum(),units:match.units.size,heroes:match.players.map(hero=>({actor:hero.actor,key:hero.key,skills:hero.skills,level:hero.level,kills:hero.kills,deaths:hero.deaths}))};
 report.commands=packets.length;
 assert(report.actors.every(count=>count>1));
 await writeFile(new URL("frames.json",out),JSON.stringify(hashes)+"\n");
 await writeFile(new URL("commands.bin",out),Buffer.concat(packets));
 const bytes=await readFile(new URL("commands.bin",out)),commands=decodeOperations(bytes);
 report.wireBodyBytes=bytes.length;report.streamSha256=digest(bytes);
 assert.equal(commands.length,packets.length);
 assert.deepEqual(Buffer.concat(commands.map(op=>Buffer.from(encodeOperation(op)))),bytes);
 await save();
 let peer=make(),cursor=0;
 while(peer.frame<match.frame){
  while(cursor<commands.length&&commands[cursor].frame===peer.frame+1)assert(peer.apply(commands[cursor++]));
  peer.advance();
  if(peer.frame%20===0){
   const expected=hashes[report.comparedHashes++];
   assert.equal(expected.frame,peer.frame);assert.equal(peer.checksum(),expected.checksum,"frame "+peer.frame);
  }
  if(peer.frame%1200===0&&peer.phase!=="ended"){
   const before=peer.checksum(),checkpoint=JSON.stringify(peer.checkpoint());
   const restored=make();restored.restore(JSON.parse(checkpoint));
   assert.equal(restored.checksum(),before);peer=restored;
   report.checkpoints.push({frame:peer.frame,checksum:before,bytes:Buffer.byteLength(checkpoint)});
  }
  if(peer.frame%6000===0){report.replayingFrame=peer.frame;await save();}
  if(peer.phase==="ended")break;
 }
 report.replay={frame:peer.frame,waves:peer.wave,winner:peer.winner,checksum:peer.checksum(),commands:cursor};
 assert.equal(cursor,commands.length);assert.equal(report.comparedHashes,hashes.length);
 assert.equal(peer.frame,match.frame);assert.equal(peer.winner,match.winner);assert.equal(peer.checksum(),match.checksum());
 const restart=encodeOperation({actor:0,type:"restart",sequence:match.sequences[0]+1,frame:match.frame+1});
 assert(match.apply(decodeOperation(restart)));assert(peer.apply(decodeOperation(restart)));
 match.advance();peer.advance();
 assert.equal(peer.checksum(),match.checksum());assert.equal(peer.phase,"picking");assert.equal(peer.scriptUnitReferences.length,0);
 assert(peer.structures.every(unit=>unit.hp===unit.maxHp));report.restarted=true;
 delete report.recordingFrame;delete report.replayingFrame;
 report.passed=true;
}catch(error){
 report.error=error.stack;
 throw error;
}finally{await save();}
console.log(JSON.stringify({passed:report.passed,roster:report.roster,ruleVersion,packets:report.packetSizes,bodyBytes:report.wireBodyBytes,replay:report.replay,hashes:report.comparedHashes,restores:report.checkpoints.length,restart:report.restarted}));
