import assert from "node:assert/strict";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {distance,fixed}from "../shared/navigation.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";

const root=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/opening/",root);
await mkdir(out,{recursive:true});
const read=name=>readFile(new URL(name,root));
const manifest=JSON.parse(await read("assets/manifest.json")),data=JSON.parse(await read("assets/combat.json"));
const grid=new Uint8Array(await read("assets/"+manifest.assets["dota-pathing.bin"].file));
const script=await read("cache/war3map.j");
assert.equal(createHash("sha256").update(script).digest("hex"),data.source.members["scripts\\war3map.j"].sha256);
const source=script.toString("latin1").replaceAll("\r","\n");
const rects=Object.fromEntries([...source.matchAll(/^set (\w+)=Rect\(([-\d.,]+)\)$/gm)].map(([,name,values])=>[name,values.split(",").map(Number)]));
const report={passed:false,ruleVersion,lanes:[]};
const pairs=[["B4","R3","N3","I4"],["C4","P3","M3","U3"],["A4","T3","L3","Q3"]];
const center=([x,y,x2,y2])=>[(x+x2)/2,(y+y2)/2];
const m=DotaMatch.open(grid,data,"duel",{selection:"ap"});
const units=()=>[...m.units.values()].filter(u=>u.kind==="creep"&&u.hp>0);
const before=m.draft.opening.waveAt-1;
const speed=(u)=>m.stats(u).speed;
const tick=frame=>{assert(m.frame<=frame);m.advance(frame-m.frame);};
try{
 tick(before);assert.equal(units().length,0);
 tick(before+1);const first=units();assert.equal(first.length,24);
 const river=m.vision.height(-500*fixed,-920*fixed);
 const original=new Map();
 for(const [index,lane]of ["top","middle","bottom"].entries())for(const [team,side]of ["sentinel","scourge"].entries()){
  const track=data.lanes[lane][side],rows=first.filter(u=>u.team===team&&u.lane===lane);
  const [left,right]=pairs[index].slice(2*team,2*team+2).map(name=>rects[name]);
  assert.deepEqual(track.spawn,center(left));assert.deepEqual(track.rangedSpawn,center(right));
  assert.equal(rows.length,4);
  assert.deepEqual(rows.map(u=>u.role),["melee","melee","melee","ranged"]);
  const expected=index===1?325:index===team*2?244:406;
  const samples=[];
  for(const u of rows){
   const x=u.x/fixed,y=u.y/fixed,height=m.vision.height(u.x,u.y);
   const [x1,y1,x2,y2]=u.role==="melee"?left:right;
   assert(x1<=x&&x<=x2&&y1<=y&&y<=y2);assert(height>river);
   assert.equal(u.facing,Math.round(3*Math.PI/2*1000));
   assert.equal(speed(u),expected);
   assert(m.nav.walkable(x,y));
   for(const v of rows)if(v!==u)assert(distance(u,v)>=u.radius+v.radius);
   const next=worldPoint(...track.waypoints[0]);
   original.set(u.id,{next,gap:distance(u,next)});
   samples.push({id:u.id,unit:u.key,x,y,height,speed:speed(u)});
  }
  report.lanes.push({side,lane,river,samples});
 }
 tick(before+101);
 for(const unit of first){
  const {next,gap}=original.get(unit.id);
  assert(distance(unit,next)<gap,"creep did not head to its lane "+unit.id);
 }
 tick(before+300);assert.equal(speed(first[0]),244);
 const copy=new DotaMatch(grid,data,"duel");copy.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 for(let i=0;i<2;i++){
  m.advance();copy.advance();assert.equal(copy.checksum(),m.checksum());
  assert(first.every(u=>speed(u)===325));
 }
 tick(before+460);assert(!m.barracksWorking());
 tick(before+461);assert(m.barracksWorking());
 tick(before+600);assert(m.barracksWorking());
 tick(before+601);assert.equal(m.wave,2);assert(!m.barracksWorking());
 for(const [frame,rate]of [[8399,244],[8400,325],[8401,325]]){
  const match=DotaMatch.open(grid,data,"duel",{selection:"normal"});
  match.frame=frame;match.wave=6;match.spawnWave();
  const batch=[...match.units.values()].filter(u=>u.kind==="creep");
  assert.equal(match.stats(batch[0]).speed,rate);
  assert.equal(batch.filter(u=>u.role==="siege").length,6);
  assert(batch.filter(u=>u.role==="siege").every(u=>match.stats(u).speed===325));
  match.frame+=299;assert.equal(match.stats(batch[0]).speed,rate);
  match.frame++;assert.equal(match.stats(batch[0]).speed,325);
 }
 const blocked=DotaMatch.open(grid,data,"duel",{selection:"ap"});blocked.advance(300);
 assert(blocked.pick(0,0));
 const p=blocked.hero(0);
 Object.assign(p,worldPoint(...data.lanes.top.sentinel.spawn));
 blocked.unitBodies.invalidate();blocked.spawnWave();
 for(const u of blocked.units.values())if(u.kind==="creep")assert(distance(p,u)>=p.radius+u.radius);
 report.passed=true;
}catch(error){report.error=error.stack;}
await writeFile(new URL("lanes.json",out),JSON.stringify(report,null,2));
console.log(JSON.stringify({passed:report.passed,lanes:report.lanes.length,error:report.error}));
assert(report.passed);
