import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";

const base=new URL("../../../.local/dota/",import.meta.url),isolated=process.argv.includes("--isolated");
const replay=process.argv.includes("--replay");
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const combat=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(combat),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const out=new URL("validation/doom/team-"+sha(combat).slice(0,12)+(isolated?"-isolated/":"/"),base);
await mkdir(out,{recursive:true});
const keys=["doom","medusa","mirana","nightStalker","sven","slark","obsidianDestroyer","templarAssassin","sniper","zeus"];
const teams=keys.map((_,index)=>index<5?0:1);
const report={passed:false,isolatedRegistration:isolated,accelerated:true,externalNetwork:false,nativeRuntimeObserved:false,combatSha256:sha(combat),gridSha256:sha(grid),baseHeroCount:Object.keys(data.heroes).length,candidates:{},keys,teams,operations:0,maxBytes:0,totalBytes:0,checks:[],replayedFrames:0,observations:[],buildings:[],counts:{},casts:{}};
const save=(name,body)=>writeFile(new URL(name+".json",out),JSON.stringify(body,null,2)+"\n");
const chunks=[],sizes=[];
const start=Date.now();
let match,peer,last=0,remaining=0;
try{
 if(isolated){
  const rows=[["doom","doom"],["obsidianDestroyer","obsidian-destroyer"]];
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,load){
   const result=load(url,context);if(url!==registry)return result;
   let source=Buffer.from(result.source).toString();
   assert(source.includes("export const heroKeys="));
   for(const [key,file]of rows){
    if(new RegExp("\\b"+key+"\\s*:\\s*"+key+"Kit\\b").test(source))continue;
    source='import {'+key+'Kit}from "./'+file+'.mjs";\n'+source.replace("export const heroKeys=","kits."+key+"="+key+"Kit;\nexport const heroKeys=");
   }
   return {...result,source};
  }});
  for(const [key,file]of rows){
   const raw=await readFile(new URL("validation/"+file+"/data.json",base)),candidate=JSON.parse(raw);
   data.heroes[key]=candidate.hero;Object.assign(data.abilities,candidate.abilities);Object.assign(data.summonedUnits,candidate.summonedUnits);
   report.candidates[key]=sha(raw);
  }
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {encodeOperation,decodeOperation,decodeOperations}=await import("../shared/movement.mjs");
 const dataHash=sha(JSON.stringify(data));
 Object.assign(report,{ruleVersion,activeHeroCount:Object.keys(data.heroes).length,simulationSha256:dataHash});
 assert(keys.every(name=>heroes.includes(name)&&data.heroes[name]));
 match=new DotaMatch(grid,data,"duel",{playerTeams:teams});
 function issue(op){
  const raw=encodeOperation({...op,sequence:match.sequences[op.actor]+1,frame:match.frame+1});
  const decoded=decodeOperation(raw);
  assert(raw.byteLength<=20&&match.apply(decoded),JSON.stringify(decoded));
  if(peer)assert(peer.apply(decodeOperation(raw)));
  chunks.push(Buffer.from(raw));sizes.push(raw.byteLength);
  report.operations++;report.maxBytes=Math.max(report.maxBytes,raw.byteLength);report.totalBytes+=raw.byteLength;
 }
 function step(){
  match.advance();
  if(peer){
   peer.advance();assert.equal(match.checksum(),peer.checksum(),"checkpoint diverged at "+match.frame);
   report.replayedFrames++;
   if(!--remaining){report.checks.at(-1).end=match.frame;peer=null;}
  }
  for(const event of match.events)if(event.n>last){
   last=event.n;report.counts[event.kind]=(report.counts[event.kind]??0)+1;
   const victim=match.units.get(event.target);
   if(event.kind==="death"&&victim?.kind==="structure")report.buildings.push({frame:match.frame,id:victim.key,team:victim.team,role:victim.role});
   if(event.kind==="cast"){
    const id=match.units.get(event.source)?.key??"unknown";
    report.casts[id]??={};report.casts[id][event.skill]=(report.casts[id][event.skill]??0)+1;
   }
  }
 }
 function reconnect(){
  const checkpoint=JSON.stringify(match.checkpoint());peer=new DotaMatch(grid,data,"duel");
  peer.restore(JSON.parse(checkpoint));assert.equal(peer.checksum(),match.checksum());
  remaining=200;report.checks.push({begin:match.frame,sha256:sha(checkpoint),bytes:Buffer.byteLength(checkpoint)});
 }
 function pick(){
  for(const [actor,key]of keys.entries()){issue({type:"pick",actor,arg:heroes.indexOf(key)});step();}
  assert.equal(match.phase,"playing");assert.deepEqual(match.players.map(unit=>unit.key),keys);assert.deepEqual(match.playerTeams,teams);
 }
 function observe(){
  return {frame:match.frame,wave:match.wave,units:match.units.size,buildings:report.buildings.length,checksum:match.checksum(),seats:match.players.map(hero=>({key:hero.key,level:hero.level,kills:hero.kills,deaths:hero.deaths,skills:hero.skills.slice()}))};
 }
 if(replay){
  const original=JSON.parse(await readFile(new URL("result.json",out)));
  assert(original.passed);
  for(const field of ["ruleVersion","simulationSha256","gridSha256","combatSha256","candidates","keys","teams","isolatedRegistration"])assert.deepEqual(report[field],original[field],field);
  const bytes=await readFile(new URL("operations.bin",out)),lengths=await readFile(new URL("sizes.bin",out));
  assert.equal(sha(bytes),original.operationsSha256);assert.equal(bytes.byteLength,original.totalBytes);
  const orders=decodeOperations(bytes);
  assert.equal(orders.length,original.operations);assert.equal(lengths.length,orders.length);
  Object.assign(report,{operationsSha256:sha(bytes),totalBytes:bytes.byteLength,rejections:[]});
  const command=match.command.bind(match);
  match.command=op=>{
   const ok=command(op);
   if(!ok&&op.frame===match.frame){
    const actor=match.hero(op.actor),target=match.units.get(op.target);
    report.rejections.push({op,hero:actor?.key,hp:actor?.hp,mana:actor?.mana,stunUntil:actor?.stunUntil,cooldown:actor?.cooldowns[op.arg],
     ...(op.type==="buy"?{item:match.itemIds[op.arg],reason:actor?.itemError}:{}),
     ...(target?{target:target.key,targetHp:target.hp,targetVisible:match.visibleTo(actor.team,target),targetInvulnerable:target.invulnerable}:{})});
   }
   return ok;
  };
  let offset=0;
  while(match.frame<original.restart.frame){
   while(orders[report.operations]?.frame===match.frame+1){
    const op=orders[report.operations],size=lengths[report.operations];
    assert(size<=20);assert.deepEqual(Buffer.from(encodeOperation(op)),bytes.subarray(offset,offset+size));
    assert(match.apply(op),JSON.stringify(op));
    offset+=size;report.maxBytes=Math.max(report.maxBytes,size);report.operations++;
   }
   step();report.replayedFrames++;
   const check=original.checks.find(entry=>entry.begin===match.frame);
   if(check){
    const checkpoint=JSON.stringify(match.checkpoint());
    assert.equal(sha(checkpoint),check.sha256,"checkpoint at "+match.frame);
    report.checks.push({begin:match.frame,sha256:sha(checkpoint)});
   }
   if(original.observations[report.observations.length]?.frame===match.frame){
    const progress=observe();
    assert.deepEqual(progress,original.observations[report.observations.length],"progress at "+match.frame);
    report.observations.push(progress);
    console.log(JSON.stringify({frame:progress.frame,checksum:progress.checksum,rejections:report.rejections.length}));
   }
   if(match.frame===original.final.frame){
    assert.equal(match.phase,"ended");
    report.winner=match.winner;report.final=observe();
    assert.equal(report.winner,original.winner);assert.deepEqual(report.final,original.final);
    const terminal=await readFile(new URL("terminal.json",out));
    report.terminalSha256=sha(JSON.stringify(match.checkpoint(),null,2)+"\n");
    assert.equal(report.terminalSha256,sha(terminal));
    assert.deepEqual(report.buildings,original.buildings);assert.deepEqual(report.casts,original.casts);
    assert.equal(report.rejections.length,report.counts.rejected??0);
   }
   if(match.frame===original.final.frame+1)assert.equal(match.phase,"picking");
  }
  assert.equal(report.operations,orders.length);assert.equal(report.maxBytes,original.maxBytes);assert.equal(offset,bytes.byteLength);
  assert.equal(report.checks.length,original.checks.length);assert.deepEqual(report.observations,original.observations);
  assert.deepEqual(report.counts,original.counts);
  assert.equal(match.phase,"playing");report.restart=observe();assert.deepEqual(report.restart,original.restart);
  assert.equal(dataHash,sha(JSON.stringify(data)));
  report.passed=true;
 }else{
 pick();reconnect();
 while(match.phase!=="ended"&&match.frame<108000){
  if(!peer&&report.checks.length<4&&match.frame%2400===0)reconnect();
  if(match.frame%10===0)for(let actor=0;actor<keys.length;actor++){
   const op=computerOrder(match,actor);if(op)issue(op);
  }
  step();
  if(match.frame%6000===0){
   const progress=observe();report.observations.push(progress);
   await save("progress",progress);
   console.log(JSON.stringify({frame:progress.frame,buildings:progress.buildings,levels:progress.seats.map(row=>row.level)}));
  }
 }
 report.final=observe();report.winner=match.winner;
 await save("terminal",match.checkpoint());
 assert.equal(match.phase,"ended");assert(match.structures.some(unit=>unit.role==="ancient"&&unit.hp===0&&unit.team!==match.winner));
 assert(report.replayedFrames>=200&&report.counts.cast>10&&report.buildings.length>=6);
 assert.equal(dataHash,sha(JSON.stringify(data)),"combat data mutated");
 peer=null;issue({actor:0,type:"restart"});step();assert.equal(match.phase,"picking");
 pick();assert.equal(match.wave,1);report.restart=observe();report.passed=true;
 }
}catch(error){report.error=error.stack;report.failureFrame=match?.frame;}
finally{
 report.wallMs=Date.now()-start;
 if(replay)await save("replay",report);
 else{
 const binary=Buffer.concat(chunks);
 report.operationsSha256=sha(binary);
 await writeFile(new URL("operations.bin",out),binary);
 await writeFile(new URL("sizes.bin",out),Buffer.from(sizes));
 await save("result",report);
 }
}
console.log(JSON.stringify({passed:report.passed,frames:report.final?.frame,replayedFrames:report.replayedFrames,winner:report.winner,operations:report.operations,error:report.error}));
assert(report.passed);
