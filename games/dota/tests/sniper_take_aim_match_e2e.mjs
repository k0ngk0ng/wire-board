import assert from "node:assert/strict";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {applyDisarm,isDisarmed}from "../shared/disarm.mjs";
import {fixed}from "../shared/navigation.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/sniper-63/take-aim/",base);
await mkdir(out,{recursive:true});
const candidate=process.argv.includes("--candidate");
const read=file=>readFile(new URL(file,base));
const raw=await read(candidate?"tmp/sniper-63/take-aim/combat.json":"assets/combat.json"),data=JSON.parse(raw);
const manifest=JSON.parse(await read("assets/manifest.json"));
const grid=new Uint8Array(await read("assets/"+manifest.assets["dota-pathing.bin"].file));
const report={passed:false,candidate,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),nativeRuntimeObserved:false,cases:[],failures:[],operations:0,maxBytes:0,replays:0,frames:0};
const source=new DotaMatch(grid,data,"duel",{playerTeams:[1,0,1]});
for(const [actor,key]of ["sniper","sven","axe"].entries())assert(source.pick(actor,heroes.indexOf(key)));
source.advance();
for(const unit of source.units.values())if(unit.kind!=="hero")unit.hp=0;
for(const [actor,u]of source.players.entries()){
 source.giveExperience(u,15200);
 Object.assign(u,worldPoint(-1808+actor*300,-1688),{hp:u.maxHp,mana:u.maxMana,idleAggro:false,order:{type:"hold"},nextAttack:actor?99999:0});
}
source.unitBodies.invalidate();source.vision.update(source,true);source.advance(12);
const saved=source.checkpoint(),match=new DotaMatch(grid,data,"duel");
const position=u=>[u.x,u.y];
const shot=(m,h)=>m.effects.find(e=>e.kind==="attack"&&e.source===h.id);
function send(m,h,type,fields={},accepted=true){
 const packet=encodeOperation({type,actor:h.actor,sequence:m.sequences[h.actor]+1,frame:m.frame+1,...fields});
 report.maxBytes=Math.max(report.maxBytes,packet.byteLength);report.operations++;assert(packet.byteLength<=20);
 assert(m.apply(decodeOperation(packet)));m.advance();
 assert.equal(!m.events.some(e=>e.frame===m.frame&&e.kind==="rejected"&&e.actor===h.actor),accepted);
}
function replay(m,frames){
 const peer=new DotaMatch(grid,data,"duel");peer.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.equal(m.checksum(),peer.checksum());report.replays++;
 const cursor=m.eventId;
 for(let i=0;i<frames;i++){m.advance();peer.advance();assert.equal(m.checksum(),peer.checksum());report.frames++;}
 assert.deepEqual(peer.events,m.events.filter(e=>e.n>cursor));
}
function place(m,h,target,x,y=0){
 assert(m.forcePosition(target,h.x+x,h.y+y));assert(m.visibleTo(h.team,target));
}
function test(label,rank,check){
 try{
  match.restore(saved);
  const [h,t,a]=match.players;
  for(let i=0;i<rank;i++)send(match,h,"learn",{arg:2});
  const reach=550+100*rank;
  assert.equal(match.stats(h).range,reach);
  assert.equal(h.skills[2],rank);
  report.cases.push({label,rank,...check(match,h,t,reach,a)});
 }catch(error){report.failures.push({label,rank,error:error.stack.slice(0,570)});}
}
test("learn-and-isolate",0,(m,h,t,range,ally)=>{
 const start=m.stats(h),other=m.stats(ally),points=h.points,enemy=m.stats(t);
 for(let n=1;n<=4;n++){
  send(m,h,"learn",{arg:2});replay(m,1);
  assert.equal(h.points,points-n);assert.equal(m.stats(h).range,range+100*n);
  assert.equal(m.stats(h).min,start.min);assert.equal(m.stats(h).interval,start.interval);
  assert.equal(m.stats(ally).range,other.range);assert.equal(m.stats(t).range,enemy.range);
  assert.equal(m.canCast(h,2),false);
 }
 send(m,h,"learn",{arg:2},false);assert.equal(h.points,points-4);assert.equal(m.stats(h).range,950);
});
for(const rank of [0,1,2,3,4]){
 for(const delta of [-1,0,1]){
  test("attack-start-"+delta,rank,(m,h,t,range)=>{
   const start=position(h),limit=(range+t.radius)*fixed;
   place(m,h,t,limit+delta);send(m,h,"attack",{target:t.id});
   assert.equal(Boolean(h.windup),delta<=0);
   if(delta<=0)assert.deepEqual(position(h),start);
   else{
    assert(h.x>start[0],"must take first step toward out-of-range target");
    replay(m,1);assert.equal(h.windup?.target,t.id);
   }
   return {limit,delta};
  });
  test("release-buffer-"+delta,rank,(m,h,t,range)=>{
   const start=position(h),limit=(range+t.radius+250)*fixed;
   place(m,h,t,(range+t.radius)*fixed);send(m,h,"attack",{target:t.id});
   const fire=h.windup.at;assert(fire>m.frame);
   place(m,h,t,limit+delta);replay(m,fire-m.frame);
   assert.equal(Boolean(shot(m,h)),delta<=0);assert.deepEqual(position(h),start);
   assert.equal(m.events.filter(e=>e.kind==="strike"&&e.source===h.id).length,delta<=0?1:0);
   if(delta<=0){
    const at=shot(m,h).at,hp=t.hp;
    place(m,h,t,limit+10*fixed);
    replay(m,at-m.frame);assert(t.hp<hp);
   }
   return {limit,delta};
  });
  for(const diagonal of [false,true])test((diagonal?"diagonal":"axis")+"-acquire-"+delta,rank,(m,h,t)=>{
   const limit=950*fixed;
   place(m,h,t,(diagonal?limit*3/5:limit)+delta,diagonal?limit*4/5:0);
   h.order=null;h.idleAggro=true;
   const wait=(5-(m.frame+h.id)%5)%5||5;
   replay(m,wait);
   assert.equal(h.target,delta<=0?t.id:0);
   if(delta<=0&&rank===4)assert.equal(h.windup?.target,t.id);
   else assert(!h.windup);
   return {limit,delta};
  });
 }
 for(const timing of ["before","windup"])test("disarm-"+timing,rank,(m,h,t,range)=>{
  place(m,h,t,(range+t.radius)*fixed);
  const disarm=()=>assert(applyDisarm(m,h,500,"",{source:t.id,ability:"A03U-check",attackPreventionFlags:2}));
  if(timing==="before")disarm();
  send(m,h,"attack",{target:t.id});
  if(timing==="windup"){assert(h.windup);disarm();}
  assert(isDisarmed(m,h));assert(!h.windup);assert.equal(m.stats(h).range,range);
  const hp=t.hp;replay(m,8);assert.equal(t.hp,hp);assert(!shot(m,h));assert(!h.windup);
  assert(!m.events.some(e=>e.kind==="strike"&&e.source===h.id));replay(m,2);assert(!isDisarmed(m,h));
 });
}
test("sven-unmodified-legacy-release",0,(m,h,t)=>{
 const limit=(m.stats(t).range+h.radius)*fixed;
 place(m,h,t,limit);t.nextAttack=0;send(m,t,"attack",{target:h.id});
 const at=t.windup.at,health=h.hp;
 place(m,h,t,limit+81*fixed);replay(m,at-m.frame);
 assert.equal(h.hp,health);assert(!m.events.some(e=>e.kind==="strike"&&e.source===t.id));
});
report.passed=!report.failures.length;
await writeFile(new URL(candidate?"match-candidate.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,candidate,cases:report.cases.length,failed:report.failures.length,failures:[...new Set(report.failures.map(v=>v.label))],commands:report.operations,restores:report.replays,frames:report.frames,maxBytes:report.maxBytes}));
assert(report.passed);
