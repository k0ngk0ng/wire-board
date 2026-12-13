import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {fixed}from "../shared/navigation.mjs";
import {visibleBuffs}from "../web/unit-buffs.mjs";
import {slowModifiers}from "../shared/skill-modifiers.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/sniper-60/match/",base);
await mkdir(out,{recursive:true});
const read=path=>readFile(new URL(path,base));
const raw=await read("assets/combat.json"),data=JSON.parse(raw),manifest=JSON.parse(await read("assets/manifest.json"));
const grid=new Uint8Array(await read("assets/"+manifest.assets["dota-pathing.bin"].file));
const report={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),operations:0,maxBytes:0,restored:0,frames:0,cases:[],failures:[]};
const point={x:-960,y:832};
function run(name,exercise){
 try{report.cases.push({name,...exercise()});}
 catch(error){report.failures.push({name,error:error.stack.slice(0,700)});}
}
function send(match,type,fields={}){
 const bytes=encodeOperation({type,actor:0,sequence:match.sequences[0]+1,frame:match.frame+1,...fields});
 assert(match.apply(decodeOperation(bytes)));
 report.maxBytes=Math.max(report.maxBytes,bytes.byteLength);report.operations++;
 match.advance();
 return !match.events.some(e=>e.kind==="rejected"&&e.actor===0&&e.frame===match.frame);
}
function fixture(level=1){
 const m=new DotaMatch(grid,data,"duel",{playerTeams:[1,0,1]});
 for(const [actor,key]of ["sniper","sven","axe"].entries())assert(m.pick(actor,heroes.indexOf(key)));
 for(const u of m.units.values())if(u.kind!=="hero")u.hp=0;
 const [hero,target,ally]=m.players;
 for(const u of [hero,target,ally]){
  m.giveExperience(u,15200);
  Object.assign(u,{hp:u.maxHp,mana:u.maxMana,idleAggro:false,nextAttack:100000,order:{type:"hold"}});
 }
 Object.assign(hero,worldPoint(-960,-640));
 Object.assign(target,worldPoint(point.x,point.y));
 Object.assign(ally,worldPoint(5100,5100));
 m.unitBodies.invalidate();m.vision.update(m,true);m.advance(40);
 const learned=m.frame+1;
 for(let n=0;n<level;n++)assert(send(m,"learn",{arg:0}));
 return {m,hero,target,ally,learned};
}
function fire({m,hero},position=point){
 const at=m.frame,charges=hero.charges;
 assert(send(m,"groundCast",{arg:0,...position}));
 m.advance(5);
 assert.equal(hero.charges,charges);
 m.advance();
 assert.equal(hero.charges,charges-1);
 assert.equal(m.frame,at+7);
 assert(m.events.some(e=>e.kind==="cast"&&e.source===hero.id&&e.frame===m.frame));
 return m.frame;
}
function step(m,at){
 assert(at>=m.frame);
 m.advance(at-m.frame);
}
function restore(m,count){
 const peer=new DotaMatch(grid,data,"duel");
 peer.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.equal(peer.checksum(),m.checksum());
 const cursor=m.eventId;
 for(let i=0;i<count;i++){
  m.advance();peer.advance();
  assert.equal(peer.checksum(),m.checksum(),"at frame "+m.frame);
 }
 assert.deepEqual(peer.events,m.events.filter(e=>e.n>cursor));
 report.restored++;report.frames+=count;
}
function spawn(f,offset,fields={},owner=f.target){
 const unit=f.m.spawnSummoned(owner,{...data.creeps.sentinel.melee,hp:4000,...fields},[point.x,point.y]);
 Object.assign(unit,{x:point.x*fixed+offset,y:point.y*fixed,idleAggro:false,nextAttack:100000});
 return unit;
}
function slow(unit){return unit.skillState?.slows?.find(entry=>entry.buff==="B0BB");}
function buff(m,unit){return visibleBuffs(m,unit,1).some(entry=>entry.id==="B0BB");}

for(const delay of [19,20,21,39,40,41]){
 run("charge-clock-"+delay,()=>{
  const f=fixture(),{m,hero,learned}=f;
  step(m,learned+delay-7);
  const release=fire(f),due=learned+20*(Math.floor(delay/20)+40);
  assert.equal(release,learned+delay);assert.equal(hero.chargeAt,due);
  fire(f);fire(f);
  assert.equal(hero.chargeAt,due);
  const mana=hero.mana;
  assert(!send(m,"groundCast",{arg:0,...point}));assert.equal(hero.mana,mana);
  step(m,due-1);assert.equal(hero.charges,0);restore(m,1);
  assert.equal(hero.charges,1);assert.equal(hero.chargeAt,due+800);
  step(m,due+1599);assert.equal(hero.charges,2);restore(m,1);
  assert.equal(hero.charges,3);assert.equal(hero.chargeAt,0);
  return {learned,release,due};
 });
}
run("vision-immediate-over-high-ground-and-expiry",()=>{
 const f=fixture(),{m,hero,target}=f;
 assert(!m.visibleTo(hero.team,target));
 const frame=fire(f),record=m.reveals.find(r=>r.ability==="A2ZO");
 assert(record);assert.deepEqual([record.team,record.x,record.y,record.from,record.until,record.radius,record.trueSightRadius],[1,target.x,target.y,frame,frame+188,360,0]);
 assert(m.visibleTo(1,target));assert.equal(m.vision.stateAt(1,target.x,target.y),2);
 target.invisible=true;assert(!m.visibleTo(1,target));target.invisible=false;
 for(const delta of [-1,0,1]){
  target.x=point.x*fixed+360*fixed+delta;
  assert.equal(m.visibleTo(1,target),delta<=0);
 }
 target.x=point.x*fixed;
 hero.hp=0;hero.respawn=999999;
 step(m,frame+187);assert(m.visibleTo(1,target));
 restore(m,1);assert(!m.visibleTo(1,target));assert.equal(m.vision.stateAt(1,target.x,target.y),1);
 assert(!m.reveals.some(r=>r.ability==="A2ZO"));assert.equal(m.zones.length,1);
 return {frame,until:m.frame};
});
run("separate-vision-leases",()=>{
 const f=fixture(),{m,target}=f;
 const a=fire(f);m.advance(8);const b=fire(f);
 step(m,a+188);assert.equal(m.reveals.filter(r=>r.ability==="A2ZO").length,1);assert(m.visibleTo(1,target));
 step(m,b+188);assert(!m.visibleTo(1,target));assert.equal(m.vision.stateAt(1,target.x,target.y),1);
});
for(const rank of [1,2,3,4]){
 run("rank-"+rank+"-pulses-and-slow",()=>{
  const f=fixture(rank),{m,hero,target}=f;
  const frame=fire(f),first=frame+16;
  step(m,first-1);assert(!slow(target));assert(!buff(m,target));
  for(let i=0;i<10;i++){
   step(m,first+20*i-1);
   const hp=target.hp;
   restore(m,1);
   assert.equal(target.hp,hp-900*rank);
   const entry=slow(target);
   assert.equal(entry.source,hero.id);
   assert.equal(entry.until,m.frame+40);assert.equal(entry.moveBasisPoints,1000+500*rank);
   assert.equal(target.skillState.slows.filter(e=>e.buff==="B0BB").length,1);
   assert(buff(m,target));
  }
  assert.equal(m.events.filter(e=>e.kind==="shrapnelPulse").length,9);
  assert.equal(m.zones.length,0);
  const last=m.frame;
  step(m,last+39);assert(buff(m,target));
  restore(m,1);assert(!buff(m,target));
  return {first,last,slowEnd:m.frame};
 });
}
run("level-sampled-on-second-launch-callback",()=>{
 const f=fixture(),{m,target}=f;
 const first=fire(f)+16;
 step(m,first-2);assert(send(m,"learn",{arg:0}));
 const health=target.hp;
 restore(m,1);assert.equal(health-target.hp,1800);assert.equal(m.zones[0].rank,2);
 assert(send(m,"learn",{arg:0}));
 step(m,first+19);const previous=target.hp;
 restore(m,1);assert.equal(previous-target.hp,1800);
});
run("enumeration-and-fixed-radius",()=>{
 const f=fixture(),{m}=f;
 const profiles=[
  [475*fixed-1,{},true],[475*fixed,{},true],[475*fixed+1,{},false],[0,{id:"n000",unitTypes:["ancient"]},false],
  [0,{id:"n004",unitTypes:["ancient"]},true],[0,{unitTypes:["structure"]},false],
  [0,{nativeAbilityIds:["A04R"]},false],[0,{nativeAbilityIds:["Aloc"]},false],
  [0,{mechanical:true},true],[0,{unitTypes:["ward"]},true],[0,{nativeAbilityIds:["Avul"]},false,{invulnerable:true}],
  [0,{},false,{magicImmune:true}],[0,{},false,{removed:true}],[0,{},false,{allied:true}]
 ];
 const list=profiles.map(([offset,fields,accepted,attrs={}])=>{
  const unit=spawn(f,offset,fields,attrs.allied?f.ally:f.target);
  Object.assign(unit,attrs);
  return {unit,accepted};
 });
 const first=fire(f)+16;
 step(m,first-1);
 const hp=list.map(e=>e.unit.hp);m.advance();
 for(const [i,{unit,accepted}]of list.entries())assert.equal(unit.hp<hp[i],accepted,"enumeration profile "+i);
 assert(!slow(list[9].unit));
 return {targets:list.length};
});
for(const delta of [21,22,23]){
 run("different-zone-after-"+delta,()=>{
  const f=fixture(),{m,target}=f;
  const at=fire(f);
  step(m,at+delta-7);
  const b=fire(f,{...point,x:point.x+400});
  target.x=point.x*fixed+600*fixed;
  step(m,b+15);
  const hp=target.hp,until=slow(target).until;
  restore(m,1);
  assert.equal(hp>target.hp,delta>22);
  assert.equal(slow(target).until,delta>22?m.frame+40:until);
  return {first:at+16,other:m.frame,damage:hp-target.hp};
 });
}
run("overlap-does-not-replace-longer-slow",()=>{
 const f=fixture(),{m,target}=f;
 const first=fire(f)+16;fire(f);
 step(m,first);target.slowPercent=100;target.slowUntil=first+15;target.attackSlowUntil=first+15;
 step(m,first+7);
 assert.equal(target.slowPercent,100);assert.equal(slow(target).until,first+40);
 assert.deepEqual(slowModifiers(target,m.frame),{movement:[10000,1500],attack:10000});
 step(m,first+20);assert.equal(slow(target).until,first+60);
});
run("state-hash-includes-zone-and-target",()=>{
 const f=fixture(),{m,target}=f;
 const first=fire(f)+16;step(m,first);
 const baseline=m.checksum();
 m.zones[0].first++;assert.notEqual(m.checksum(),baseline);m.zones[0].first--;
 target.skillState.shrapnelHit.frame--;assert.notEqual(m.checksum(),baseline);
});
report.passed=report.failures.length===0;
await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,failed:report.failures.map(row=>row.name),restores:report.restored,operations:report.operations}));
assert(report.passed);
