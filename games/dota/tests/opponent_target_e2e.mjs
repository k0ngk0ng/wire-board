import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {computerOrder}from "../shared/opponent.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const local=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/opponent-target/",local);
await mkdir(out,{recursive:true});
const report={passed:false,ruleVersion,cases:[],maximumOperationBytes:0};
const body=await readFile(new URL("assets/combat.json",local)),data=JSON.parse(body);
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",local)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,local)));
report.combatSha256=createHash("sha256").update(body).digest("hex");
report.heroCount=Object.keys(data.heroes).length;
const create=()=>new DotaMatch(grid,data,"duel",{playerTeams:[0,0,0,0,0,1,1,1,1,1]});

function send(match,order){
 const bytes=encodeOperation({...order,sequence:match.sequences[order.actor]+1,frame:match.frame+1});
 assert(match.apply(decodeOperation(bytes)));
 report.maximumOperationBytes=Math.max(report.maximumOperationBytes,bytes.byteLength);
}

function fixture(){
 const match=create();
 for(const [actor,key]of ["axe","lina","lich","lion","sven","pugna","sniper","zeus","bane","ursa"].entries())send(match,{actor,type:"pick",arg:heroes.indexOf(key)});
 match.advance();
 const hero=match.hero(4),pugna=match.hero(5),other=match.hero(6);
 const creeps=[...match.units.values()].filter(u=>u.kind==="creep"&&u.team===1&&u.role==="melee").slice(0,2);
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 function place(unit,x,y){
  Object.assign(unit,worldPoint(-880+x,960+y),{hp:unit.maxHp,idleAggro:false,nextPath:10000,nextAttack:10000,order:{type:"hold"},route:[],cursor:0});
 }
 for(const unit of match.players){
  unit.points=0;unit.gold=0;
  place(unit,unit===hero?0:unit===pugna?170:unit===other?380:2000+unit.id*80,0);
 }
 place(creeps[0],85,50);place(creeps[1],85,-50);
 const summoned=match.spawnSummoned(pugna,data.creeps.scourge.melee,[-830,960],{controllable:true});
 place(summoned,50,0);
 match.vision.update(match,true);match.unitBodies.invalidate();
 pugna.skills[1]=1;send(match,{actor:pugna.actor,type:"cast",arg:1,target:pugna.id});match.advance(5);
 assert(pugna.skillState?.ethereal);assert(!match.canAttack(hero,pugna,true));
 return {match,hero,pugna,other,creeps,summoned};
}

function verify(match,kind,target){
 const peer=create();peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
 const order=computerOrder(match,4);
 assert.deepEqual(order,computerOrder(peer,4));
 if(kind===null){assert.equal(order,null);return;}
 assert.equal(order.actor,4);assert.equal(order.type,kind,JSON.stringify(order));
 if(target)assert.equal(order.target,target.id,JSON.stringify(order));
 if(kind==="attack")assert(match.canAttack(match.hero(4),target,true));
 for(const side of [match,peer]){
  send(side,order);side.advance();
  assert(!side.events.some(e=>e.kind==="rejected"&&e.actor===4));
 }
 assert.equal(match.checksum(),peer.checksum());
}
try{
 {
  const {match,other}=fixture();
  verify(match,"attack",other);
  report.cases.push("skip-ethereal-nearest-hero-prefer-next-hero-over-creeps");
 }
 {
  const {match,other,creeps}=fixture();
  other.invulnerable=true;
  verify(match,"attack",creeps[0]);
  report.cases.push("skip-invulnerable-hero-tied-creeps-by-id");
 }
 {
  const {match,other,creeps,summoned}=fixture();
  other.hidden=true;for(const unit of creeps)unit.invulnerable=true;
  verify(match,"attack",summoned);
  report.cases.push("fallback-from-hidden-heroes-protected-creeps-to-summon");
 }
 {
  const {match,other,creeps,summoned}=fixture();
  for(const unit of [other,...creeps,summoned])unit.invulnerable=true;
  verify(match,"attackMove");
  report.cases.push("no-current-weapon-target-use-existing-objective");
 }
 {
  const {match,hero,pugna}=fixture();
  hero.skills[0]=1;assert(match.canCast(hero,0,pugna));
  verify(match,"cast",pugna);
  report.cases.push("preserve-storm-bolt-on-ethereal-hero");
 }
 {
  const {match,hero,other}=fixture();
  hero.order={type:"attack",target:other.id};verify(match,null);
  report.cases.push("do-not-resend-valid-active-attack");
 }
 assert(report.maximumOperationBytes<=20);report.passed=true;
}finally{
 await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
