import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {fixed}from "../shared/navigation.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/feedback-64/retarget/",base);
await mkdir(out,{recursive:true});
const read=name=>readFile(new URL("assets/"+name,base));
const data=JSON.parse(await read("combat.json")),manifest=JSON.parse(await read("manifest.json"));
const grid=new Uint8Array(await read(manifest.assets["dota-pathing.bin"].file));
const report={passed:false,ruleVersion,nativeRuntimeObserved:false,frames:0,cases:[],failures:[]};
const create=()=>new DotaMatch(grid,data,"duel");
const first=create();
for(const [actor,key]of ["sniper","sven"].entries())assert(first.pick(actor,heroes.indexOf(key)));
first.advance();
const saved=first.checkpoint();
function test(name,role,run){
 const m=create();m.restore(saved);
 const [hero,defender]=m.players;
 const units=[...m.units.values()],guard=units.find(u=>u.role===role&&u.team===1);
 const [a,b]=units.filter(u=>u.role==="melee"&&u.team===0),siege=units.find(u=>u.role==="ranged"&&u.team===0);
 for(const u of units){
  m.clearOrder(u);u.hp=0;
  Object.assign(u,{idleAggro:u===guard,nextAttack:9999,nextPath:9999,order:u===guard?null:{type:"hold"}});
 }
 function place(u,x,y=0){
  Object.assign(u,worldPoint(-960+x,832+y),{hp:u.maxHp,invulnerable:false});
  u.skillState??={};u.skillState.directSightReveals=[{team:1-u.team,until:9999}];
 }
 place(guard,0);place(hero,440);place(a,78);place(defender,1400);
 function replay(count=6){
  m.unitBodies.invalidate();m.vision.update(m,true);
  const peer=create();peer.restore(JSON.parse(JSON.stringify(m.checkpoint())));
  for(let i=0;i<count;i++){m.advance();peer.advance();assert.equal(m.checksum(),peer.checksum());report.frames++;}
 }
 try{report.cases.push({name,...run({m,guard,hero,defender,a,b,siege,place,replay})});}
 catch(error){report.failures.push({name,error:error.stack.slice(0,380)});}
}
for(const role of ["melee","ranged"])for(const forced of [false,true])test(role+"-escaping-"+forced,role,({m,guard,hero,a,defender,place,replay})=>{
 guard.target=hero.id;
 a.target=guard.id;
 if(forced){
  const packet=encodeOperation({actor:0,type:"attack",target:defender.id,sequence:1,frame:m.frame+1});
  assert(m.apply(decodeOperation(packet)));replay(1);assert.equal(guard.order?.target,hero.id);
  m.clearOrder(hero);hero.idleAggro=false;
  replay(38);assert.equal(guard.order.target,hero.id);
 }
 place(hero,role==="melee"?450:570);
 hero.order={type:"move",x:800,y:832};m.go(hero,800,832);
 replay(7);
 assert.equal(guard.target,a.id);assert(!guard.skillState?.creepAggroOwner);
});
test("lane-resumes-when-outside-acquisition","melee",({m,guard,hero,a,place,replay})=>{
 guard.target=hero.id;place(hero,785);a.hp=0;
 hero.order={type:"move",x:500,y:832};m.go(hero,500,832);
 replay();assert.equal(guard.target,0);assert(guard.route.length>0);
});
test("finish-attack-windup","melee",({m,guard,hero,a,place,replay})=>{
 place(hero,90);place(a,-85);guard.target=hero.id;guard.nextAttack=0;
 replay(1);assert.equal(guard.windup.target,hero.id);
 a.target=guard.id;
 replay(guard.windup.at-m.frame);assert(hero.hp<hero.maxHp);
});
for(const action of ["direct","windup","ally","inactive","hidden","edge","chase","still-alive"])test("tower-"+action,"tower",({m,guard,hero,a,b,defender,place,replay})=>{
 place(b,188);guard.target=b.id;
 if(action==="ally"){place(defender,360);hero.order={type:"attack",target:defender.id};}
 else if(action==="windup")hero.windup={type:"attack",target:guard.id,at:m.frame+20};
 else if(action!=="inactive")hero.order={type:"attack",target:guard.id};
 if(action==="hidden")hero.hidden=true;
 if(["edge","chase"].includes(action)){
  place(hero,m.stats(hero).range+guard.radius);
  if(action==="chase")hero.x++;
  hero.order={type:"attack",target:guard.id};
 }
 if(action!=="still-alive")b.hp=0;
 replay();
 assert.equal(guard.target,action==="still-alive"?b.id:["inactive","hidden","chase"].includes(action)?a.id:hero.id);
});
test("tower-priority-within-class","tower",({guard,hero,a,b,place,replay})=>{
 place(b,222);b.target=guard.id;
 hero.order={type:"attack",target:guard.id};a.target=guard.id;
 replay();assert.equal(guard.target,a.id);
});
for(const direct of [true,false])test("neutral-focus-"+direct,"melee",({m,guard,hero,a,replay})=>{
 guard.hp=0;
 const record=m.neutrals.unit("ncen",[-960,832],"camp",2,m.frame*50);
 m.neutralEvents([{type:"neutral-spawn",units:[record]}]);
 const neutral=[...m.units.values()].find(v=>v.token===record.token);
 for(const [unit,delta]of [[hero,400],[a,-70]]){
  unit.x=neutral.x+delta*fixed;unit.y=neutral.y;
 }
 neutral.nextAttack=9999;neutral.target=hero.id;
 m.vision.update(m,true);assert(m.vision.canSee(neutral,a,m.sight(neutral)));
 if(direct)m.damage(a,neutral,100,"pure");
 else a.hidden=true;
 replay();
 assert.equal(neutral.target,direct?a.id:hero.id);
});
report.passed=!report.failures.length;
await writeFile(new URL(process.argv.includes("--before")?"red.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,frames:report.frames,failed:report.failures.map(v=>v.name),cases:report.cases.length}));
assert(report.passed);
