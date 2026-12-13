import assert from "node:assert/strict";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {applyStun}from "../shared/status.mjs";
import {fixed}from "../shared/navigation.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/neutrals-62/guard/",base);
await mkdir(out,{recursive:true});
const read=key=>readFile(new URL("assets/"+key,base));
const raw=await read("combat.json"),data=JSON.parse(raw),manifest=JSON.parse(await read("manifest.json"));
const grid=new Uint8Array(await read(manifest.assets["dota-pathing.bin"].file));
const report={passed:false,nativeRuntimeObserved:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),cases:[],failures:[],operations:0,checkpoints:0,replayFrames:0,maxBytes:0};
const initial=new DotaMatch(grid,data,"duel");
for(const [actor,key]of ["sven","sniper"].entries())assert(initial.pick(actor,heroes.indexOf(key)));
initial.advance();
const saved=initial.checkpoint();
const coords=u=>[u.x,u.y],home=u=>[u.originX,u.originY];
const gap=(p,q)=>Math.round(Math.hypot(p[0]-q[0],p[1]-q[1]));
const away=u=>gap(coords(u),home(u));
const camp=(m,id)=>[...m.units.values()].filter(u=>u.kind==="neutral"&&u.campId===id&&u.hp>0);
function test(label,check){
 try{
  initial.restore(saved);
  const boss=[...initial.units.values()].find(u=>u.kind==="roshan");
  report.cases.push({label,...check(initial,initial.hero(0),boss,initial.hero(1))});
 }catch(error){report.failures.push({label,error:error.stack.slice(0,440)});}
}
function send(m,hero,type,fields={}){
 const packet=encodeOperation({type,actor:hero.actor,sequence:m.sequences[hero.actor]+1,frame:m.frame+1,arg:0,...fields});
 assert(packet.byteLength<=20);report.operations++;report.maxBytes=Math.max(report.maxBytes,packet.byteLength);
 assert(m.apply(decodeOperation(packet)));m.advance();
 assert(!m.events.some(e=>e.kind==="rejected"&&e.actor===hero.actor&&e.frame===m.frame));
}
function place(m,u,x,y){
 m.clearOrder(u);if(u.kind==="hero")u.idleAggro=false;
 assert(m.forcePosition(u,x,y));
}
function spawn(m,id="ncen",x=-3216,y=-256){
 const record=m.neutrals.unit(id,[x,y],"camp",2,m.frame*50);
 m.neutralEvents([{type:"neutral-spawn",units:[record]}]);
 return [...m.units.values()].find(v=>v.token===record.token);
}
function replay(m){
 const other=new DotaMatch(grid,data,"duel");other.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.equal(other.checksum(),m.checksum());report.checkpoints++;
 return count=>{
  for(let i=0;i<count;i++){
   m.advance();other.advance();assert.equal(other.checksum(),m.checksum(),"frame "+m.frame);report.replayFrames++;
  }
 };
}
function follow(m,u,frames){
 const samples=[];
 let peak=away(u),largest=0,turn=null,back=null;
 const advance=replay(m);
 for(let i=0;i<frames;i++){
  const before=coords(u),old=away(u);advance(1);
  const extent=away(u);largest=Math.max(largest,gap(before,coords(u)));peak=Math.max(peak,extent);
  if(!turn&&extent<old&&!u.target)turn=m.frame;
  if(turn&&!back&&!extent)back=m.frame;
  if(i%5===0)samples.push([m.frame,...coords(u),u.target,extent]);
 }
 return {peak,largest,turn,back,samples};
}
test("roshan-real-entrance-occlusion",(m,h,u)=>{
 place(m,h,4050*fixed,-2288*fixed);m.advance(6);assert.equal(u.target,h.id);
 const hp=u.hp;send(m,h,"attack",{target:u.id});
 for(let i=0;i<50&&u.hp>=hp;i++)m.advance();assert(u.hp<hp);
 send(m,h,"move",{x:2720,y:-2288});
 const run=follow(m,u,173);report.pit=run;
 assert(run.peak>=575*fixed&&run.peak<=600*fixed,"pursued "+run.peak+"/256");
 assert(run.largest<=14*fixed&&run.turn&&run.back&&run.turn<run.back);
 assert.equal(away(u),0);assert.equal(u.target,0);
 place(m,h,4050*fixed,-2288*fixed);m.advance(6);assert.equal(u.target,h.id);
 return {peak:run.peak,back:run.back};
});
test("roshan-last-visible-point-only",(m,h,u)=>{
 place(m,h,3710*fixed,-2288*fixed);m.damage(h,u,100,"pure");m.advance(2);
 assert.equal(u.target,h.id);assert(m.vision.canSee(u,h,m.sight(u)));
 const previous=coords(h);
 place(m,h,3050*fixed,-2250*fixed);assert(!m.vision.canSee(u,h,m.sight(u)));
 m.advance();assert.equal(u.target,0);assert.equal(u.order.type,"move");
 assert.deepEqual([u.order.x*fixed,u.order.y*fixed],previous);
 place(m,h,3010*fixed,-2210*fixed);replay(m)(3);
 assert.deepEqual([u.order.x*fixed,u.order.y*fixed],previous);
 place(m,h,3770*fixed,-2288*fixed);m.advance();assert.equal(u.target,h.id);
 h.invisible=true;replay(m)(24);assert.equal(away(u),0);
});
test("neutral-spawn-twelve-camps",(m)=>{
 m.advance(600-m.frame);
 let units=0;
 for(let id=1;id<=12;id++){
  const list=camp(m,id);assert(list.length>=2,id+" has no camp");
  for(const u of list){
   units++;assert.equal(m.blueprint(u).acquireRange,300);
   assert.deepEqual(coords(u),home(u));assert(m.nav.walkable(u.x/fixed,u.y/fixed));
   for(const v of list)if(v!==u)assert(gap(coords(u),coords(v))>=(u.radius+v.radius)*fixed,id+" overlapped");
  }
 }
 replay(m)(10);return {units};
});
for(const delta of [-1,0,1]){
 test("camp-acquire-"+delta,(m,h)=>{
  const u=spawn(m);
  place(m,h,u.x+300*fixed+delta,u.y);m.advance(6);
  assert.equal(u.target,delta>0?0:h.id);
 });
 test("call-for-help-"+delta,(m,h,boss,sniper)=>{
  const u=spawn(m),ally=spawn(m,"ndtr",-2616+delta/fixed);
  ally.idleAggro=false;
  place(m,sniper,u.x+450*fixed,u.y);
  m.advance(6);assert.equal(u.target,0);assert.equal(ally.target,0);
  assert.equal(ally.x-u.x,600*fixed+delta);
  send(m,sniper,"attack",{target:u.id});assert.equal(u.target,sniper.id);
  assert.equal(ally.target,delta>0?0:sniper.id);
 });
 test("camp-hard-guard-"+delta,(m,h)=>{
  const u=spawn(m);
  place(m,u,u.originX+600*fixed+delta,u.y);place(m,h,u.originX+520*fixed,u.y);
  u.target=h.id;u.nextAttack=9999;m.advance();
  assert.equal(u.target,delta>0?0:h.id);
  if(delta>0)assert(u.x<u.originX+600*fixed);
 });
}
test("camp-repeated-pursuit-real-command",(m,h)=>{
 const u=spawn(m);
 place(m,h,u.x+180*fixed,u.y);m.advance(6);assert.equal(u.target,h.id);
 send(m,h,"move",{x:-1860,y:-256});
 const run=follow(m,u,190);report.camp=run;
 assert(run.peak>=540*fixed&&run.peak<=600*fixed);
 assert(run.largest<=18*fixed&&run.turn&&run.back&&run.turn<run.back);
 assert.equal(away(u),0);assert.equal(u.target,0);
 place(m,h,u.x+140*fixed,u.y);m.advance(6);assert.equal(u.target,h.id);
 return {peak:run.peak,back:run.back};
});
test("guard-attack-restores-timer",(m,h)=>{
 const u=spawn(m);
 place(m,u,u.originX+600*fixed,u.y);place(m,h,u.originX+520*fixed,u.y);
 u.target=h.id;u.nextAttack=9999;m.advance(35);
 m.damage(h,u,100,"pure");const advance=replay(m);advance(59);assert.equal(u.target,h.id);
 advance(1);assert.equal(u.target,0);assert(u.x<u.originX+600*fixed);
 m.damage(h,u,100,"pure");assert.equal(u.target,0);
});
test("retreat-stun-and-sealed-spawn",(m,h)=>{
 const u=spawn(m);place(m,u,u.originX+390*fixed,u.y);place(m,h,u.x+80*fixed,u.y);
 u.target=h.id;h.invisible=true;m.advance();assert.equal(u.target,0);
 const wall=data.abilities.A0SK.wall;
 const id=m.destructibles.createTemporary(wall,{source:h.id,x:u.originX,y:u.originY,facingMilliDegrees:270000,scaleBasisPoints:5000,variation:0,durationMs:10000});
 assert(applyStun(m,u,500));const stopped=coords(u);
 replay(m)(9);assert.deepEqual(coords(u),stopped);
 replay(m)(45);assert(away(u)>0);assert(m.nav.walkable(u.x/fixed,u.y/fixed));assert(!u.target);
 assert(m.destructibles.removeTemporary(id));replay(m)(65);assert.equal(away(u),0);
});
test("retreat-stack-after-already-occupied",(m,h)=>{
 const u=spawn(m);place(m,u,u.originX+290*fixed,u.y);place(m,h,u.x+170*fixed,u.y);
 u.target=h.id;
 const replacement=spawn(m,"ncnk");
 h.invisible=true;replay(m)(118);
 assert(away(u)>=48*fixed&&away(u)<=112*fixed);assert.deepEqual(coords(replacement),home(replacement));
 assert.equal(u.target,0);assert(!u.windup);assert(!u.order);
 h.invisible=false;place(m,h,u.x+120*fixed,u.y);m.advance(6);assert.equal(u.target,h.id);
});
test("ignore-converted-neutral",(m,h)=>{
 const u=spawn(m);
 u.team=h.team;const x=u.originX+650*fixed;place(m,u,x,u.y);u.idleAggro=false;
 replay(m)(12);assert.equal(u.x,x);assert(!u.target);
});
test("legacy-input-with-missing-guard-data",()=>{
 const legacy={...data,neutralCamps:{...data.neutralCamps,units:{...data.neutralCamps.units}}};
 delete legacy.neutralCamps.guard;
 legacy.neutralCamps.units.ncen={...legacy.neutralCamps.units.ncen};
 delete legacy.neutralCamps.units.ncen.acquireRange;
 const m=new DotaMatch(grid,legacy,"duel");m.restore(saved);
 const u=spawn(m),h=m.hero(0);
 place(m,h,u.x+295*fixed,u.y);m.advance(6);assert.equal(u.target,h.id);
 m.damage(h,u,100,"pure");
 send(m,h,"move",{x:-1860,y:-256});m.advance(170);assert.equal(away(u),0);
});
test("help-does-not-reset-unattacked-guard",(m,h)=>{
 const u=spawn(m),friend=spawn(m,"ncnk",-2390);
 place(m,u,u.originX+600*fixed,u.y);
 place(m,h,u.originX+520*fixed,u.y);
 u.target=h.id;u.nextAttack=friend.nextAttack=9999;friend.idleAggro=false;
 m.advance(40);
 m.damage(h,friend,100,"pure");replay(m)(20);assert.equal(u.target,h.id);
 m.advance();assert.equal(u.target,0);assert(u.x<u.originX+600*fixed);
});
const pullDirections=[[-1,0],[1,0],[0,-1],[1,1],[0,1],[0,-1],[0,1],[0,-1],[-1,0],[0,1],[0,1],[-1,1]];
initial.restore(saved);initial.advance(600-initial.frame);
const populated=initial.checkpoint();
for(const [index,[dx,dy]]of pullDirections.entries())test("natural-camp-"+(index+1),m=>{
 m.restore(populated);
 const [x,y]=data.neutralCamps.camps[index].spawn,units=camp(m,index+1),actor=m.hero(1);
 assert(units.length>=2);place(m,actor,(x+218*dx)*fixed,(y+218*dy)*fixed);
 actor.hp=actor.maxHp=999999;
 const before=m.checksum();units[0].originX++;assert.notEqual(m.checksum(),before);units[0].originX--;
 send(m,actor,"attack",{target:units[0].id});m.advance(8);
 assert(units.every(u=>u.target===actor.id));
 send(m,actor,"move",{x:x+900*dx,y:y+900*dy});
 let peak=0,detour=0;
 for(let i=0;i<64;i++){
  m.advance();
  for(const u of units){
   const extent=away(u);
   if(u.skillState?.neutralGuard?.returning){
    assert(!u.target&&!u.windup);detour=Math.max(detour,extent);
   }else{
    assert(extent<=600*fixed,"pursuit exceeded guard range");
    peak=Math.max(peak,extent);
   }
  }
 }
 actor.invisible=true;
 if(index===1||index===9)replay(m)(88);else m.advance(88);
 m.advance(112);
 for(const u of units){assert.equal(away(u),0);assert.equal(u.target,0);assert(!u.windup&&!u.order);}
 assert(peak>100*fixed);
 return {camp:index+1,units:units.length,peak,detour};
});
report.passed=!report.failures.length;
await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,failed:report.failures.map(r=>r.label),operations:report.operations,checks:report.checkpoints,frames:report.replayFrames,pit:report.pit?.peak,camp:report.camp?.peak}));
assert(report.passed);
