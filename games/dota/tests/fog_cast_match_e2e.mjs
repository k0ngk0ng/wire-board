import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {fixed}from "../shared/navigation.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/tp-62/fog-cast/",base);
await mkdir(out,{recursive:true});
const read=path=>readFile(new URL(path,base));
const raw=await read("assets/combat.json"),data=JSON.parse(raw),manifest=JSON.parse(await read("assets/manifest.json"));
const grid=new Uint8Array(await read("assets/"+manifest.assets["dota-pathing.bin"].file));
const report={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),cases:[],errors:[],ops:0,restores:0};
const start=[-768,-64],high=[-320,-128];
function test(label,run){
 try{report.cases.push({label,...run()});}catch(error){report.errors.push({label,error:error.stack.slice(0,720)});}
}
function fixture(origin=start,dest=high,other="sven"){
 const m=new DotaMatch(grid,data,"duel");
 for(const [i,name]of ["sniper",other].entries())assert(m.pick(i,heroes.indexOf(name)));
 m.advance(40);
 const [h,e]=m.players;
 for(const unit of m.units.values()){
  if(unit.kind!=="hero")unit.hp=0;
  unit.idleAggro=false;unit.nextAttack=99999;unit.order={type:"hold"};
 }
 h.inventory[0]=m.itemRules.newEntry("I04H",0);m.syncInventory(h);
 assert(m.forcePosition(h,dest[0]*fixed,dest[1]*fixed));
 assert.equal(m.vision.stateAt(h.team,h.x,h.y),2);
 assert(m.forcePosition(e,dest[0]*fixed,dest[1]*fixed));
 assert(m.forcePosition(h,origin[0]*fixed,origin[1]*fixed));
 assert(m.nav.walkable(...origin));
 return {m,h,e};
}
function use(m,where=high,accepted=true){
 const before=m.hero(0),old=before.itemCooldowns.AIbk;
 const copy=new DotaMatch(grid,data,"duel");copy.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 const bytes=encodeOperation({actor:0,type:"usePoint",arg:0,x:where[0],y:where[1],sequence:m.sequences[0]+1,frame:m.frame+1});
 assert.equal(bytes.byteLength,20);report.ops++;
 for(const game of [m,copy]){assert(game.apply(decodeOperation(bytes)));game.advance();}
 assert.equal(copy.checksum(),m.checksum());
 assert.deepEqual([copy.hero(0).x,copy.hero(0).y,copy.hero(0).itemCooldowns],[before.x,before.y,before.itemCooldowns]);report.restores++;
 const rejected=m.events.some(event=>event.kind==="rejected"&&event.type==="usePoint"&&event.frame===m.frame);
 assert.equal(rejected,!accepted);
 assert.equal(before.itemCooldowns.AIbk,accepted?(m.frame-m.started)*50+12000:old);
 return [before.x,before.y];
}
test("point-allowed-hidden-unit-forbidden",()=>{
 const {m,h,e}=fixture();
 assert.equal(m.vision.stateAt(h.team,e.x,e.y),1);assert(!m.visibleTo(h.team,e));
 assert(m.vision.height(e.x,e.y)>m.vision.height(h.x,h.y));
 m.giveExperience(h,5000);h.mana=h.maxMana;
 for(const slot of [0,3])assert(m.command({type:"learn",arg:slot,actor:0}));
 assert(!m.canCast(h,3,e));assert(!m.command({type:"cast",actor:0,arg:3,target:e.id}));
 assert(m.command({type:"groundCast",actor:0,arg:0,x:high[0],y:high[1]}));assert(!m.visibleTo(h.team,e));m.clearOrder(h);
 assert.deepEqual(use(m),high.map(value=>value*fixed));assert(m.visibleTo(h.team,e));
});
for(const [origin,dest]of [[[192,0],[512,576]],[[3008,-2832],[2816,-3456]]]){
 test("tree-"+dest[0],()=>{
  const {m,h,e}=fixture(origin,dest);
  const tree=data.destructibles.entries.find(t=>t.x===e.x&&t.y===e.y);
  assert(tree);assert(!m.nav.walkable(...dest));assert.equal(m.vision.stateAt(h.team,e.x,e.y),1);assert(!m.visibleTo(h.team,e));
  const cells=[];
  for(let i=-12;i<=12;i++)for(let j=-12;j<=12;j++){
   const x=Math.floor(dest[0]/32)*32+16+i*32,y=Math.floor(dest[1]/32)*32+16+j*32;
   if(m.nav.walkable(x,y))cells.push((x-dest[0])**2+(y-dest[1])**2);
  }
  const landing=use(m,dest),[x,y]=landing.map(v=>v/fixed);
  assert.notDeepEqual(landing,origin.map(v=>v*fixed));assert(m.nav.walkable(x,y));
  assert.equal((x-dest[0])**2+(y-dest[1])**2,Math.min(...cells));
  assert(!m.destructibles.dead.has(tree.id));return {tree:tree.id,dest,landing:[x,y]};
 });
}
for(const delta of [1199,1200,1201,3200]){
 test("range-"+delta,()=>{
  const {m}=fixture([-2772,-2900]);assert.deepEqual(use(m,[-2772+delta,-2900]),[(-2772+Math.min(1200,delta))*fixed,-2900*fixed]);
 });
}
test("no-free-cell-avoids-consuming",()=>{
 const {m,h}=fixture([7040,-7120]);const point=[h.x,h.y];
 assert.deepEqual(use(m,[6320,-7120],false),point);
});
for(const [sourceKind,damage,blocked]of [["hero",0,false],["hero",199,false],["hero",200,false],["hero",201,true],["ally",201,true],["summoned",201,true],["creep",500,false],["tower",500,false],["roshan",500,true],["exception",500,false]]){
 test("damage-"+sourceKind+"-"+damage,()=>{
  const {m,h,e}=fixture();
  if(sourceKind==="exception")h.nativeAbilities=["A0RN"];
  const source=sourceKind==="ally"?h:sourceKind==="summoned"?m.spawnSummoned(e,data.creeps.scourge.melee,[-230,0]):["hero","exception"].includes(sourceKind)?e:[...m.units.values()].find(u=>sourceKind==="tower"?u.role==="tower"&&u.team===1:u.kind===sourceKind&&u.team!==0);
  assert(source);source.hp=source.maxHp;
  assert.equal(m.damage(source,h,damage,"pure"),damage);
  assert.equal(h.lastPlayerDamageAtMs===((m.frame-m.started)*50),blocked);
  assert.deepEqual(use(m,high,!blocked),(blocked?start:high).map(v=>v*fixed));
 });
}
test("dispersion-nj0-suppresses-lock",()=>{
 const {m,h,e}=fixture(start,high,"spectre");
 assert(m.command({type:"learn",arg:2,actor:1}));
 m.damage(h,e,10000,"pure");
 assert(m.events.some(row=>row.kind==="spectreDispersion"&&row.target===h.id&&row.amount>200));
 assert.equal(h.lastPlayerDamageAtMs,undefined);
 assert.deepEqual(use(m),high.map(v=>v*fixed));
});
for(const elapsed of [2950,3000,3050]){
 test("lock-"+elapsed,()=>{
  const {m,h,e}=fixture();
  m.damage(e,h,300,"pure");const damageAt=h.lastPlayerDamageAtMs;
  m.advance(elapsed/50-1);
  assert.equal((m.frame+1-m.started)*50-damageAt,elapsed);
  assert.deepEqual(use(m,high,elapsed>=3000),(elapsed<3000?start:high).map(v=>v*fixed));
 });
}
report.passed=!report.errors.length;
await writeFile(new URL(process.argv.includes("--red")?"red-match.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,errors:report.errors.map(e=>e.label),operations:report.ops,restores:report.restores}));
assert(report.passed);
