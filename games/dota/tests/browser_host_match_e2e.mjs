import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {decodeOperations,encodeOperation}from "../shared/movement.mjs";
import {BrowserHost,restoreHosted,claimDelay}from "../web/browser-host.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/browser-host/",base);
await mkdir(out,{recursive:true});
const read=path=>readFile(new URL(path,base));
const raw=await read("assets/combat.json"),data=JSON.parse(raw),manifest=JSON.parse(await read("assets/manifest.json"));
const grid=new Uint8Array(await read("assets/"+manifest.assets["dota-pathing.bin"].file));
const report={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),cases:[],maxBytes:0,commands:0};
const initial={hosted:true,epoch:"new",term:1,host:0,frame:0,revision:0,options:{selection:"ap",preparationSeconds:30,playerTeams:[1,0]},roomSeed:683,automated:[false,true],checksum:"",operations:"",sequences:[0,0],winner:-1};
function replay(config,rows){
 const stream=Buffer.concat(rows.map(row=>Buffer.from(row.operations??"","base64")));
 return {...config,...rows.at(-1),operations:stream.toString("base64")};
}
function measure(host,frames){
 const start=performance.now(),packets=[];
 for(let i=0;i<frames&&host.game.phase!=="ended";i++){
  const packet=host.step();
  if(packet)packets.push(packet);
 }
 const us=Math.round((performance.now()-start)*1000);
 for(const row of packets){
  assert(!row.state&&!row.units);
  for(const op of decodeOperations(Buffer.from(row.operations??"","base64"))){
   assert(op.frame>row.base&&op.frame<=row.frame);
   const bytes=encodeOperation(op).byteLength;assert(bytes<=20);report.maxBytes=Math.max(report.maxBytes,bytes);report.commands++;
  }
 }
 return {packets,us};
}
try{
 const game=await restoreHosted(grid,data,initial);
 const host=new BrowserHost(game,initial);
 let tape=measure(host,300).packets;
 assert.equal(game.frame,300);assert(!game.hero(1));
 assert(host.order({type:"pick",actor:0,arg:heroes.indexOf("axe"),sequence:1}));
 assert(!host.order({type:"pick",actor:0,arg:1,sequence:1}));
 const active=measure(host,1900);
 assert(active.us<95000000);
 tape.push(...active.packets);
 assert(game.hero(1)&&game.hero(0).key==="axe"&&game.wave>0);
 assert.equal(tape.at(-1).frame,game.frame);
 const recovery=replay(initial,tape),copy=await restoreHosted(grid,data,recovery);
 assert.equal(copy.checksum(),game.checksum());
 assert.deepEqual(copy.sequences,game.sequences);
 assert.equal(game.pending.length,0);
 let previous=0;
 for(const row of tape){
  assert.equal(row.base,previous);assert(row.frame>previous);previous=row.frame;
  assert.equal(row.type,"hostFrame");
 }
 report.cases.push({name:"solo-no-network",frames:game.frame,us:active.us,wave:game.wave,heroes:game.players.map(p=>p.key),operations:game.sequences,packets:tape.length,checksum:game.checksum()});
 const switched={...recovery,term:2,host:1,automated:[false,false]};
 const next=new BrowserHost(copy,switched);
 const peer=new BrowserHost(game,switched);
 for(const target of [peer,next]){
  assert(target.order({type:"move",actor:0,x:500,y:230,arg:0,sequence:2}));
  assert(target.order({type:"move",actor:1,x:600,y:240,arg:0,sequence:game.sequences[1]+1}));
 }
 const a=measure(next,200),b=measure(peer,200);
 assert(a.us<10000000&&b.us<10000000);
 assert.deepEqual(a.packets,b.packets);assert.equal(copy.checksum(),game.checksum());
 assert(a.packets.every(p=>p.term===2));
 assert.equal((await restoreHosted(grid,data,replay(switched,[...tape,...a.packets]))).checksum(),game.checksum());
 assert(claimDelay(1,50,false)<claimDelay(2,20,true));assert(claimDelay(1,15,false)<claimDelay(1,200,false));
 report.cases.push({name:"host-handoff",frames:200,checksum:game.checksum(),us:a.us});
 await assert.rejects(restoreHosted(grid,data,{...recovery,checksum:"bad"}));
 const multi={...initial,automated:[false,false],options:{...initial.options,playerTeams:[0,1]}};
 const other=new BrowserHost(await restoreHosted(grid,data,multi),multi);
 const first=measure(other,300).packets;
 for(const actor of [0,1])assert(other.order({type:"pick",actor,arg:0,sequence:1}));
 assert(!other.order({type:"move",actor:1,x:500,y:10,sequence:3}));
 const contested=first.concat(measure(other,10).packets);
 assert.equal(other.game.players.filter(Boolean).length,1);
 const received=await restoreHosted(grid,data,replay(multi,contested));
 assert.equal(received.checksum(),other.game.checksum());assert.deepEqual(received.sequences,[1,1]);
 report.cases.push({name:"contested-pick",checksum:received.checksum()});
 if(process.argv.includes("--live")){
  const recorded=JSON.parse(await read("tmp/live-perf-61/live-game.json"));
  const live=new DotaMatch(grid,data,"duel");live.restore(recorded);
  const actor=live.players.findIndex(u=>u?.key==="axe");
  const session=new BrowserHost(live,{...initial,host:actor,frame:live.frame,automated:live.players.map((_,index)=>index!==actor)});
  const result=measure(session,200);
  assert(result.us<10000000&&live.frame===recorded.frame+200);
  report.cases.push({name:"axe-sven-1v1",units:recorded.units.length,from:recorded.frame,to:live.frame,us:result.us,checksum:live.checksum()});
 }
 report.passed=true;
}finally{
 await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");
 console.log(JSON.stringify(report));
}
