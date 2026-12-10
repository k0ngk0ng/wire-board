import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {baseUnit,worldPoint}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {distance}from "../shared/navigation.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const data=JSON.parse(await readFile(new URL("assets/combat.json",base)));
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const output=new URL("validation/stun/",base);
await mkdir(output,{recursive:true});
const report={passed:false,scope:"Original map match command pipeline with isolated skill fixtures",cases:[],ranks:[],maxOperationBytes:0};
await writeFile(new URL("rules.json",output),JSON.stringify(report));

function fixture(rank=1){
 const match=new DotaMatch(grid,data,"duel");
 for(const actor of [0,1]){assert(match.apply({actor,type:"pick",arg:actor,sequence:1,frame:match.frame+1}));match.advance();}
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 const hero=match.hero(0),target=match.hero(1);
 let origin;
 for(let y=704;y<=1280&&!origin;y+=64)for(let x=-1600;x<=-800;x+=64){
  if(match.nav.walkable(x,y)&&match.nav.walkable(x+350,y)&&match.nav.walkable(x+900,y)&&match.vision.height(x*256,y*256)===match.vision.height((x+350)*256,y*256)){origin=[x,y];break;}
 }
 assert(origin,"Original terrain has a walkable level-ground skill fixture");
 Object.assign(hero,worldPoint(...origin),{level:7,skills:[rank,0,0,0],idleAggro:false,order:{type:"hold"}});
 Object.assign(target,worldPoint(origin[0]+350,origin[1]),{level:7,skills:[1,0,0,0],idleAggro:false,order:{type:"hold"}});
 match.updateVitals(hero);match.updateVitals(target);match.vision.update(match,true);
 assert(match.visibleTo(0,target));
 return {match,hero,target,origin};
}

function send(match,actor,type,fields={}){
 const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
 report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
 assert(match.apply(decodeOperation(bytes)));
}

function impact(match,hero,target){
 send(match,0,"cast",{arg:0,target:target.id});
 let emitted;
 for(let n=0;n<100&&!emitted;n++){
  match.advance();
  emitted=match.events.find(e=>e.kind==="impact"&&e.source===hero.id&&e.skill===0);
  if(!emitted)assert.equal(target.stunUntil,0,"The hammer must not stun before impact");
 }
 assert(emitted,"The real cast and homing projectile must reach the target");
 return emitted.frame;
}

try{
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture(rank),hp=target.hp;
  const at=impact(match,hero,target);
  assert.equal(target.stunUntil-at,40);
  assert.equal(hp-target.hp,Math.floor((25+75*rank)*100*75/100));
  assert.equal(target.stunBuff,"BPSE");
  report.ranks.push({rank,impactFrame:at,until:target.stunUntil,damageHundredths:hp-target.hp});
 }
 report.cases.push("four-original-ranks-and-impact-timing");
 {
  const {match,hero,target,origin}=fixture();
  send(match,1,"move",{x:origin[0]+900,y:origin[1]});match.advance();
  assert.equal(target.action,"walk");
  const at=impact(match,hero,target),point=[target.x,target.y],until=target.stunUntil;
  assert.equal(target.action,"stand","Stun must stop the walking animation at impact");
  assert.equal(target.windup,null);
  send(match,1,"attack",{target:hero.id});match.advance();
  assert.equal(target.windup,null);
  const mana=target.mana,cooldown=target.cooldowns[0],charges=target.charges;
  send(match,1,"groundCast",{arg:0,x:origin[0],y:origin[1]});match.advance();
  assert.equal(target.mana,mana);assert.equal(target.cooldowns[0],cooldown);assert.equal(target.charges,charges);
  assert.equal(match.canCast(target,0),false);
  const tp=Object.values(data.itemCatalog).find(i=>i.active?.type==="teleport");
  assert(tp);target.inventory[0]=match.itemRules.newEntry(tp.id,0);match.syncInventory(target);
  const inventory=JSON.stringify(target.inventory);
  send(match,1,"usePoint",{arg:0,x:6000,y:6000});match.advance();
  assert.equal(JSON.stringify(target.inventory),inventory);assert.equal(target.teleport,undefined);
  send(match,1,"move",{x:origin[0]+900,y:origin[1]});match.advance();
  const restored=new DotaMatch(grid,data,"duel");restored.restore(match.checkpoint());
  while(match.frame<until-1){
   match.advance();restored.advance();
   assert.equal(restored.checksum(),match.checksum());
   assert.deepEqual([target.x,target.y],point);assert.equal(target.action,"stand");assert.equal(target.windup,null);
  }
  assert.equal(match.frame-at,39);assert.equal(match.canCast(target,0),false);
  match.advance();restored.advance();assert.equal(restored.checksum(),match.checksum());
  assert.equal(match.frame,until);assert.equal(match.canCast(target,0),true);
  assert.notDeepEqual([target.x,target.y],point,"Movement resumes at the exact stun deadline");
  const recovered=[target.x,target.y];match.advance();restored.advance();
  assert.notDeepEqual([target.x,target.y],recovered);assert.equal(restored.checksum(),match.checksum());
  report.cases.push("movement-attack-spell-item-lock-and-exact-recovery","checkpoint-replay-during-stun");
 }
 {
  const {match,hero,target}=fixture(),center=[Math.round(target.x/256),Math.round(target.y/256)];
  const records=[];
  for(const [offset,team]of [[279,1],[280,1],[281,1],[100,0]]){
   const unit=baseUnit(match.nextId++,"creep",team,data.creeps.scourge.melee.type,[center[0]+offset,center[1]],1000);
   Object.assign(unit,{role:"melee",order:{type:"hold"},nextAttack:1000,lane:"middle"});
   match.units.set(unit.id,unit);records.push({unit,offset,team});
  }
  const building=match.structures.find(unit=>unit.team===1&&unit.role==="tower");
  Object.assign(building,worldPoint(...center),{hp:building.maxHp,nextAttack:1000});
  const dead=baseUnit(match.nextId++,"creep",1,data.creeps.scourge.melee.type,center,0);
  dead.role="melee";match.units.set(dead.id,dead);
  impact(match,hero,target);
  for(const {unit,offset,team}of records)assert.equal(unit.stunUntil>match.frame,team===1&&offset<=280,"Original 280-unit AoE boundary and allied exclusion");
  assert.equal(building.stunUntil,0);assert.equal(dead.stunUntil,0);
  report.cases.push("original-script-area-boundaries-allies-buildings-dead");
 }
 {
  const {match,hero,target,origin}=fixture();
  send(match,0,"cast",{arg:0,target:target.id});
  while(!match.effects.length)match.advance();
  while(distance(match.effects[0],target)>200)match.advance();
  send(match,1,"groundCast",{arg:0,x:origin[0],y:origin[1]});match.advance();
  assert(target.windup?.type==="groundCast");
  const mana=target.mana;
  while(!target.stunUntil)match.advance();
  assert.equal(target.windup,null);assert.equal(target.order,null);
  match.advance(41);assert.equal(target.mana,mana);
  assert(!match.events.some(e=>e.kind==="cast"&&e.source===target.id));
  report.cases.push("interrupted-cast-does-not-resume-or-spend");
 }
 {
  const {match,hero,target}=fixture();
  send(match,0,"cast",{arg:0,target:target.id});
  while(!match.effects.length)match.advance();
  while(distance(match.effects[0],target)>200)match.advance();
  send(match,1,"attack",{target:hero.id});match.advance();
  assert(target.windup?.type==="attack");
  while(!target.stunUntil)match.advance();
  assert.equal(target.windup,null);assert.equal(target.action,"stand");
  assert(!match.effects.some(effect=>effect.kind==="attack"&&effect.source===target.id));
  report.cases.push("stun-interrupts-attack-windup");
 }
 {
  const {match,hero,target}=fixture();
  const tp=Object.values(data.itemCatalog).find(i=>i.active?.type==="teleport");
  const building=match.structures.find(unit=>unit.team===1&&unit.role==="ancient");building.hp=building.maxHp;
  target.inventory[0]=match.itemRules.newEntry(tp.id,0);match.syncInventory(target);
  send(match,0,"cast",{arg:0,target:target.id});
  while(!match.effects.length)match.advance();
  send(match,1,"usePoint",{arg:0,x:6000,y:6000});match.advance();
  assert(target.teleport);
  while(!target.stunUntil)match.advance();
  assert.equal(target.teleport,undefined);assert.equal(target.windup,null);
  const point=[target.x,target.y];target.idleAggro=false;
  match.advance(100);assert.deepEqual([target.x,target.y],point);
  report.cases.push("stun-interrupts-teleport-channel");
 }
 {
  const {match,hero,target}=fixture();
  target.stunUntil=match.frame+200;
  const deadline=target.stunUntil;
  send(match,0,"cast",{arg:0,target:target.id});
  while(!match.events.some(e=>e.kind==="impact"&&e.source===hero.id))match.advance();
  assert.equal(target.stunUntil,deadline);
  report.cases.push("overlapping-stun-never-shortens-deadline");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{
 await writeFile(new URL("rules.json",output),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
