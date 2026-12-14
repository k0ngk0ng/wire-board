import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,spawn,worldPoint}from "../shared/combat-rules.mjs";
import {fixed,distance}from "../shared/navigation.mjs";
import {computerOrder}from "../shared/opponent.mjs";
import {applyDisarm}from "../shared/disarm.mjs";
import {decodeOperation,encodeOperation}from "../shared/movement.mjs";

const local=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/feedback-64/ai/",local);
await mkdir(out,{recursive:true});
const read=file=>readFile(new URL("assets/"+file,local));
const raw=await read("combat.json"),data=JSON.parse(raw),manifest=JSON.parse(await read("manifest.json"));
const grid=new Uint8Array(await read(manifest.assets["dota-pathing.bin"].file));
const report={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),cases:[],failures:[],orders:0,maxBytes:0,frames:0};
const create=()=>new DotaMatch(grid,data,"duel",{playerTeams:[0,0,1,1]});
const start=create();
for(const [actor,key]of ["sven","axe","sniper","ursa"].entries())assert(start.pick(actor,heroes.indexOf(key)));
start.advance();
const saved=start.checkpoint();
function place(u,x,y=832){
 Object.assign(u,worldPoint(x,y),{hp:u.maxHp,hidden:false,invulnerable:false,points:0,gold:0,idleAggro:false,nextAttack:9999,nextPath:9999,order:{type:"hold"},route:[],cursor:0});
}
function test(name,run){
 const m=create();m.restore(saved);
 const [h,ally,e,other]=m.players;
 const tower=m.structures.find(u=>u.role==="tower"&&u.tier===1&&u.lane==="middle"&&u.team===1);
 const creeps=[...m.units.values()].filter(u=>u.kind==="creep"&&u.team===0&&u.role==="melee").slice(0,3);
 for(const unit of m.units.values()){m.clearOrder(unit);unit.hp=0;}
 place(h,-960);
 function lane(gap,count=0){
  place(tower,1056,-96);place(h,1056-gap,-96);
  for(let i=0;i<count;i++)place(creeps[i],720-i*72,-96);
  if(count)tower.target=creeps[0].id;
 }
 function step(frames=1){
  m.unitBodies.invalidate();m.vision.update(m,true);
  const peer=create();peer.restore(JSON.parse(JSON.stringify(m.checkpoint())));
  const hash=m.checksum(),op=computerOrder(m,0);
  assert.equal(m.checksum(),hash,"decision must be read only");assert.deepEqual(computerOrder(peer,0),op,"restored decision");
  if(op){
   const bytes=encodeOperation({...op,sequence:m.sequences[0]+1,frame:m.frame+1});
   assert([12,16,20].includes(bytes.byteLength));report.maxBytes=Math.max(report.maxBytes,bytes.byteLength);report.orders++;
   for(const match of [m,peer])assert(match.apply(decodeOperation(bytes)));
  }
  for(let i=0;i<frames;i++){m.advance();peer.advance();assert.equal(m.checksum(),peer.checksum());report.frames++;}
  assert(!m.events.some(event=>event.kind==="rejected"&&event.actor===0));
  return op;
 }
 try{report.cases.push({name,...run({m,h,ally,e,other,tower,creeps,lane,step})});}
 catch(error){report.failures.push({name,error:error.stack.slice(0,400)});}
}
function fallback(op,h){
 assert.equal(op?.type,"move",JSON.stringify(op));assert(op.x<h.x/fixed||op.y<h.y/fixed);
}
test("no-solo-dive-after-wave",({h,tower,lane,step})=>{
 lane(1080);h.order=null;let commands=0;
 for(let i=0;i<24;i++){if(step(5))commands++;assert(distance(h,tower)>755);}
 assert(commands<=2);return {commands,gap:distance(h,tower)};
});
test("do-not-follow-bait-under-tower",({h,e,lane,step})=>{
 lane(1010);place(e,775,-96);e.hp=1200;h.order={type:"attack",target:e.id};h.skills[0]=1;
 assert(["move","hold"].includes(step()?.type));
});
test("cancel-unsafe-approach-to-cast",({h,e,lane,step})=>{
 lane(1060);place(e,780,-96);h.skills[0]=1;h.order={type:"cast",arg:0,target:e.id};
 assert(["move","hold"].includes(step()?.type));
});
test("avoid-running-back-after-a-single-step",({h,e,other,step})=>{
 place(e,-470);place(other,-580);
 for(const enemy of [e,other])enemy.order={type:"attack",target:h.id};
 fallback(step(5),h);
 e.hp=0;
 assert.equal(step(5),null);
});
test("safe-advance-behind-wave",({tower,lane,step})=>{
 lane(920,3);const op=step();assert.equal(op?.type,"attack");assert.equal(op.target,tower.id);
});
for(const kind of ["focused","last-creep-dying","lost-wave","windup","cast"])test("break-off-"+kind,({h,e,tower,creeps,lane,step})=>{
 lane(505,3);place(e,944,-96);h.order={type:"attack",target:tower.id};
 if(kind==="last-creep-dying"){creeps[0].hp=500;creeps[1].hp=creeps[2].hp=0;}
 else if(kind==="lost-wave")for(const creep of creeps)creep.hp=0;
 else tower.target=h.id;
 if(kind==="windup")h.windup={type:"attack",at:10,target:tower.id};
 if(kind==="cast"){h.order={type:"cast",arg:0,target:e.id};h.skills[0]=1;}
 const op=step(5);fallback(op,h);assert(!h.windup);assert.equal(step(5),null);return {op};
});
test("low-life-low-mana",({h,e,step})=>{
 place(e,-580);h.hp=Math.floor(h.maxHp*34/100);h.mana=0;
 const op=step();fallback(op,h);assert.deepEqual([op.x,op.y],spawn[h.team]);assert.equal(step(5),null);
});
test("avoid-higher-level-duel",({m,h,e,step})=>{
 place(e,-560);e.level=13;m.updateVitals(e);e.hp=e.maxHp;e.mana=e.maxMana;
 const op=step();fallback(op,h);return {op};
});
test("avoid-equipped-enemy",({m,h,e,step})=>{
 place(e,-610);e.inventory[0]=m.itemRules.newEntry(Object.values(data.itemCatalog).find(row=>row.name==="Divine Rapier").id,0);
 m.syncInventory(e);assert(m.stats(e).min>200);
 fallback(step(),h);
});
test("do-not-engage-two-alone",({h,e,other,step})=>{
 place(e,-520);place(other,-680);
 e.order={type:"attack",target:h.id};other.order={type:"attack",target:h.id};
 fallback(step(),h);
});
test("support-changes-odds",({h,ally,e,other,step})=>{
 place(e,-520);place(other,-680);place(ally,-580);ally.level=10;
 const op=step();assert.equal(op.type,"attack");assert([e.id,other.id].includes(op.target));
});
test("salve-while-retreating",({h,e,step})=>{
 place(e,-550);h.hp=Math.floor(h.maxHp*55/100);
 h.itemRegeneration={nativeBuff:"B02Z",until:204,begin:1,next:21,hpPerSecond:4000,manaPerSecond:0,breakOnDamage:true,source:h.id};
 h.order={type:"attack",target:e.id};
 fallback(step(),h);
});
test("finish-weaker-opponent",({e,other,step})=>{
 place(other,-730);place(e,-560);e.hp=1800;
 const op=step();assert.equal(op?.type,"attack");assert.equal(op.target,e.id);
});
test("hidden-threat-does-not-change-choice",({m,e,other,step})=>{
 place(other,-645);place(e,-690);e.hidden=true;e.level=25;m.updateVitals(e);e.hp=e.maxHp;
 const op=step();assert.equal(op?.type,"attack");assert.equal(op.target,other.id);
});
test("no-private-cooldown-advantage",({m,other,step})=>{
 place(other,-600);other.level=12;m.updateVitals(other);other.hp=other.maxHp;other.mana=other.maxMana;
 assert(applyDisarm(m,other,3000));other.skills[0]=1;
 m.unitBodies.invalidate();m.vision.update(m,true);
 const ready=computerOrder(m,0);
 other.cooldowns[0]=m.frame+200;
 assert.deepEqual(step(),ready);
});
test("defend-our-tower",({m,h,e,step})=>{
 const guard=m.structures.find(u=>u.team===0&&u.role==="tower"&&u.tier===1);
 place(guard,-1050);place(e,-700);guard.target=e.id;
 const op=step();assert.equal(op?.type,"attack");assert.equal(op.target,e.id);
});
test("secure-creep-last-hit",({m,h,e,step})=>{
 place(e,-172);
 const creep=[...m.units.values()].find(u=>u.team===1&&u.kind==="creep"&&u.role==="melee");
 place(creep,-870);creep.hp=500;
 const op=step();assert.equal(op?.type,"attack");assert.equal(op.target,creep.id);
});
report.passed=!report.failures.length;
await writeFile(new URL(process.argv.includes("--before")?"red.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,failures:report.failures.map(r=>r.name),frames:report.frames,orders:report.orders}));
assert(report.passed);
