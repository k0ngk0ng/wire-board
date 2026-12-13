import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {fixed}from "../shared/navigation.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/tp-62/lane-aggro/",base);
await mkdir(out,{recursive:true});
const read=key=>readFile(new URL("assets/"+key,base));
const data=JSON.parse(await read("combat.json")),manifest=JSON.parse(await read("manifest.json"));
const grid=new Uint8Array(await read(manifest.assets["dota-pathing.bin"].file));
const report={ruleVersion,passed:false,cases:[],failures:[],replayFrames:0,operations:0};
const initial=new DotaMatch(grid,data,"duel");
for(const actor of [0,1])assert(initial.pick(actor,heroes.indexOf(actor?"sniper":"sven")));
initial.advance();
initial.wave=6;
initial.spawnWave();
const saved=initial.checkpoint();
function test(name,check){
 try{report.cases.push({name,...check()});}
 catch(error){report.failures.push({name,error:error.stack});}
}
function place(m,u,x,y=832){
 Object.assign(u,worldPoint(x,y));
 u.skillState??={};
 u.skillState.directSightReveals=[{team:1-u.team,until:m.frame+1000}];
 m.unitBodies.invalidate();
 m.vision.update(m,true);
}
function setup(team,role="tower",superUnit=false){
 const m=new DotaMatch(grid,data,"duel");
 m.restore(saved);
 const units=[...m.units.values()],guard=units.find(u=>u.team===team&&u.role===role);
 const hero=m.hero(1-team),defender=m.hero(team),bait=units.find(u=>u.kind==="creep"&&u.team!==team&&u.role==="melee");
 for(const u of units){
  if(![hero,defender,bait,guard].includes(u)){u.hp=0;continue;}
  m.clearOrder(u);
  Object.assign(u,{nextAttack:0,invulnerable:false,idleAggro:u===guard,nextPath:999999,order:u===guard?null:{type:"hold"}});
 }
 if(superUnit){guard.super=true;guard.key=m.blueprint(guard).id;}
 place(m,guard,-960);
 place(m,hero,-640);
 place(m,bait,-830);
 place(m,defender,1100);
 return {m,hero,defender,guard,bait};
}
function advance(m,n){
 const other=new DotaMatch(grid,data,"duel");
 other.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 for(let i=0;i<n;i++){
  m.advance();
  other.advance();
  assert.equal(other.checksum(),m.checksum());
  report.replayFrames++;
 }
}
function send(m,hero,defender){
 const op={type:"attack",target:defender.id,actor:hero.actor,sequence:m.sequences[hero.actor]+1,frame:m.frame+1};
 const packet=encodeOperation(op);
 assert.equal(packet.byteLength,16);
 assert(m.apply(decodeOperation(packet)));
 report.operations++;
 advance(m,1);
}
function cycle(m,guard){advance(m,5-(m.frame+guard.id)%5);}
for(const team of [0,1]){
 for(const role of ["melee","ranged","siege","tower"])for(const upgraded of role==="tower"?[false]:[false,true]){
  const range=role==="melee"?500:role==="ranged"&&team===1?600:role==="tower"?700:800;
  for(const delta of [-1,0,1])test([team,role,upgraded,delta].join("-"),()=>{
   const {m,hero,guard,bait}=setup(team,role,upgraded);
   bait.hp=0;
   hero.x=guard.x+range*fixed+delta;
   m.unitBodies.invalidate();
   cycle(m,guard);
   assert.equal(guard.target,delta>0?0:hero.id);
   return {range,delta,id:m.blueprint(guard).id};
  });
 }
 for(const forced of [false,true])for(const reason of ["range","hidden","death"])test("tower-"+team+"-"+forced+"-"+reason,()=>{
  const {m,hero,defender,guard,bait}=setup(team);
  const origin=[guard.x,guard.y];
  guard.nextAttack=999999;
  if(forced){
   guard.target=bait.id;
   send(m,hero,defender);
   assert.equal(guard.order?.target,hero.id);
   assert.equal(guard.skillState.creepAggroOwner,defender.id);
  }else{
   bait.hp=0;
   cycle(m,guard);
   assert.equal(guard.target,hero.id);
   bait.hp=bait.maxHp;
  }
  m.clearOrder(hero);
  hero.idleAggro=false;
  if(reason==="range")place(m,hero,-110);
  if(reason==="hidden")hero.hidden=true;
  if(reason==="death")m.damage(defender,hero,hero.hp*2,"pure");
  guard.nextAttack=m.frame;
  advance(m,6);
  assert.equal(guard.target,bait.id);
  assert(!guard.order&&!guard.route.length);
  assert.deepEqual([guard.x,guard.y],origin);
  assert(!m.effects.some(e=>e.kind==="attack"&&e.source===guard.id&&e.target===hero.id));
  if(forced){
   advance(m,34);
   assert.equal(guard.skillState.creepAggroOwner,0);
   assert.equal(guard.target,bait.id);
  }
 });
 test("tower-windup-"+team,()=>{
  const {m,hero,defender,guard,bait}=setup(team);
  send(m,hero,defender);
  assert.equal(guard.windup?.target,hero.id);
  hero.hidden=true;
  const hp=hero.hp;
  advance(m,28);
  assert.equal(hero.hp,hp);
  assert.equal(guard.target,bait.id);
 });
 test("outside-help-"+team,()=>{
  const {m,hero,defender,guard,bait}=setup(team);
  place(m,hero,-459);
  guard.target=bait.id;
  send(m,hero,defender);
  assert.equal(guard.target,bait.id);
  assert(!guard.skillState?.creepAggroOwner);
 });
 test("lane-reacquisition-"+team,()=>{
  const {m,hero,guard,bait}=setup(team,"melee");
  bait.hp=0;
  cycle(m,guard);
  assert.equal(guard.target,hero.id);
  hero.hidden=true;
  bait.hp=bait.maxHp;
  advance(m,6);
  assert.equal(guard.target,bait.id);
 });
}
report.passed=!report.failures.length&&report.cases.length===60;
await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,replay:report.replayFrames,failures:report.failures.map(e=>e.name)}));
assert(report.passed);
