import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {decodeOperation,encodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/level-up/match/",base);
await mkdir(out,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
const assets=JSON.parse(await readFile(new URL("assets/manifest.json",base))).assets;
const grid=new Uint8Array(await readFile(new URL("assets/"+assets["dota-pathing.bin"].file,base)));
const report={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),ops:0,maxBytes:0,restores:0,cases:[],failed:[]};

function send(m,actor,type,arg){
 const bytes=encodeOperation({actor,type,arg,sequence:m.sequences[actor]+1,frame:m.frame+1});
 assert(m.apply(decodeOperation(bytes)));
 report.ops++;
 report.maxBytes=Math.max(report.maxBytes,bytes.byteLength);
 m.advance();
}
function place(unit,x){Object.assign(unit,worldPoint(x,960));}
function fixture(key){
 const m=new DotaMatch(grid,data,"duel",{playerTeams:[0,1]});
 send(m,0,"pick",heroes.indexOf(key));
 send(m,1,"pick",heroes.indexOf("sniper"));
 for(const u of m.units.values())Object.assign(u,{idleAggro:false,nextAttack:100000,order:{type:"hold"}});
 place(m.hero(0),-800);
 place(m.hero(1),3000);
 return m;
}
function kill(m,victim,killer){
 victim.invulnerable=false;
 m.damage(killer,victim,victim.hp+500000,"pure");
 assert(victim.deathNotified);
}
const melee=m=>[...m.units.values()].find(u=>u.kind==="creep"&&u.team===1&&u.role==="melee");
const clone=m=>[...m.units.values()].find(u=>u.skillState?.meepoClone);
function restore(m){
 const copy=new DotaMatch(grid,data,"duel");
 copy.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.equal(copy.events.length,0);
 assert.equal(copy.checksum(),m.checksum());
 report.restores++;
 return copy;
}
function run(name,key,prepare,act){
 try{
  const m=fixture(key);
  prepare(m,m.hero(0));
  const peer=restore(m),start=m.eventId;
  const expected=act(m,m.hero(0));
  assert.deepEqual(act(peer,peer.hero(0)),expected);
  const recent=m.events.filter(e=>e.n>start);
  assert.deepEqual(recent,peer.events);
  assert.equal(m.checksum(),peer.checksum());
  assert(!recent.some(e=>e.kind==="skillSound"&&e.key==="model:AHER"));
  const levels=recent.filter(e=>e.kind==="level");
  assert.equal(new Set(levels.map(e=>e.n)).size,levels.length);
  assert.deepEqual(levels.map(e=>[e.source,e.level,e.eyeCandy===true]),expected);
  restore(m);
  report.cases.push({name,levels,checksum:m.checksum()});
 }catch(error){report.failed.push({name,error:error.stack});}
}

for(const value of [199,200,201])run("first threshold "+value,"sven",()=>{},(m,h)=>{
 m.giveExperience(h,value,"script");
 assert.equal(h.points,value>=200?2:1);
 return value<200?[]:[[h.id,2,true]];
});
run("multiple thresholds with bounded history","sven",(m,h)=>{
 m.giveExperience(h,199,"script");
 for(let i=0;i<110;i++)m.emit("selection",{source:h.id});
},(m,h)=>{
 m.giveExperience(h,701,"script");
 assert.deepEqual([h.xp,h.level,h.points],[900,4,4]);
 return [[h.id,2,false],[h.id,3,false],[h.id,4,true]];
});
run("separate calls on one frame","sven",()=>{},(m,h)=>{
 m.giveExperience(h,200);
 m.giveExperience(h,300,"script",false);
 m.giveExperience(h,900,"script");
 assert.deepEqual([h.xp,h.level,h.points],[1400,5,5]);
 return [[h.id,2,true],[h.id,3,false],[h.id,4,false],[h.id,5,true]];
});
run("cap","sven",(m,h)=>m.giveExperience(h,32399,"script"),(m,h)=>{
 m.giveExperience(h,1,"script");
 m.giveExperience(h,1,"script");
 assert.deepEqual([h.level,h.points,h.xp],[25,25,32400]);
 return [[h.id,25,true]];
});
run("ineligible recipients","sven",()=>{},(m,h)=>{
 for(const field of ["xpSuspended","illusion","isIllusion","removed"]){
  h[field]=true;
  m.giveExperience(h,200,"script");
  delete h[field];
 }
 m.giveExperience(h,0,"script");
 assert.deepEqual([h.xp,h.points],[0,1]);
 return [];
});
for(const side of ["main","copy","both","equal"])run("Meepo "+side,"meepo",(m,h)=>{
 m.giveExperience(h,side==="equal"?869:850,"script");
 const n=m.eventId;
 send(m,0,"learn",3);
 assert(clone(m));
 assert(!m.events.some(e=>e.n>n&&e.kind==="level"));
},(m,h)=>{
 const copy=clone(m),victim=melee(m);
 place(h,side==="copy"?3500:-800);
 place(copy,side==="main"?3500:-725);
 place(victim,-640);
 kill(m,victim,side==="copy"?copy:h);
 assert.equal(copy.xp,side==="main"?850:side==="copy"?912:side==="equal"?900:881);
 m.advance(5);
 const total=side==="equal"?931:912;
 assert.deepEqual([h.xp,h.level,h.points,copy.xp,copy.level],[total,4,3,total,4]);
 if(side==="main")return [[h.id,4,true],[copy.id,4,false]];
 if(side==="copy")return [[copy.id,4,true],[h.id,4,false]];
 if(side==="equal")return [[h.id,4,true],[copy.id,4,true]];
 return [[copy.id,4,false],[h.id,4,false]];
});
for(const health of [99,100,101])run("Meepo one-life threshold "+health,"meepo",(m,h)=>{
 m.giveExperience(h,850,"script");
 send(m,0,"learn",3);
 h.hp=health;
 place(h,3500);
},(m,h)=>{
 const copy=clone(m),victim=melee(m);
 place(copy,-725);place(victim,-640);
 kill(m,victim,copy);
 assert.equal(copy.xp,912);
 m.advance(2);
 assert.equal(h.xp,health>100?912:850);
 m.advance();
 assert.equal(h.xp,health>100?912:850);
 m.advance();
 assert.deepEqual([h.xp,h.level,h.points,copy.xp,copy.level],[912,4,3,912,4]);
 return [[copy.id,4,true],[h.id,4,health<=100]];
});
run("Tempest Double keeps a share without leveling","sven",(m,h)=>{
 m.giveExperience(h,169,"script");
 const unit=m.spawnSummoned(h,data.summonedUnits.N0MM,[-700,960],{});
 Object.assign(unit,{xp:169,level:1,hero:true,skillState:{arcWardenDouble:{xpSuspended:true}}});
},(m,h)=>{
 const victim=melee(m),unit=[...m.units.values()].find(u=>u.key==="N0MM");
 place(victim,-640);
 kill(m,victim,h);
 assert.deepEqual([h.xp,h.level,unit.xp,unit.level],[200,2,169,1]);
 return [[h.id,2,true]];
});
run("Bloodstone resurrection","sven",(m,h)=>{
 m.giveExperience(h,160,"script");
 h.inventory[0]=m.itemRules.newEntry("I0BK",0);
 m.syncInventory(h);
 kill(m,h,m.hero(1));
 assert(h.skillState.reactionItems.ghost);
},(m,h)=>{
 const victim=melee(m);
 place(victim,-640);
 const source=m.spawnSummoned(h,data.summonedUnits.n00H,[-750,960],{});
 kill(m,victim,source);
 assert.equal(h.xp,160);
 assert.equal(h.skillState.reactionItems.ghost.xp,62);
 h.hp=h.maxHp;h.deathNotified=false;
 m.advance(10);
 assert.equal(h.xp,222);
 assert(!h.skillState.reactionItems.ghost);
 return [[h.id,2,true]];
});
run("dead Techies learns without reviving","techies",(m,h)=>{
 h.hp=0;h.deathNotified=true;h.respawn=99999;
 m.hero(1).level=4;
},(m,h)=>{
 const source=m.spawnSummoned(h,data.summonedUnits.n00H,[3000,960],{});
 source.skillState??={};
 source.skillState.techiesWard={slot:3,complete:true};
 kill(m,m.hero(1),source);
 assert.deepEqual([h.xp,h.level,h.hp],[220,2,0]);
 return [[h.id,2,true]];
});

report.passed=!report.failed.length&&report.maxBytes<=20;
await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,errors:report.failed.map(row=>row.name),restores:report.restores,ops:report.ops,maxBytes:report.maxBytes}));
assert(report.passed);
