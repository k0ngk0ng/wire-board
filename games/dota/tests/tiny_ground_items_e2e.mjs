import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {worldPoint,ticks}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {isPaused}from "../shared/status.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/tiny-ground-items/",base);
await mkdir(out,{recursive:true});
const body=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(body);
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const report={passed:false,ruleVersion,combatSha256:createHash("sha256").update(body).digest("hex"),heroCount:Object.keys(data.heroes).length,frames:0,runes:[],cases:[],nativeRuntimeObserved:false};
const create=()=>new DotaMatch(grid,data,"duel",{playerTeams:[0,0,1,1]});
const origin=[-880,960];
function send(match,actor,type,fields={}){
 const bytes=encodeOperation({actor,type,...fields,frame:match.frame+1,sequence:match.sequences[actor]+1});
 if(type==="cast")assert.equal(bytes.byteLength,16);
 assert(match.apply(decodeOperation(bytes)));return bytes.byteLength;
}
function place(unit,x,y=0){
 Object.assign(unit,worldPoint(origin[0]+x,origin[1]+y),{idleAggro:false,nextAttack:10000,order:{type:"hold"}});
}
function fixture(itemId="I00K",distance=450){
 const match=create();
 for(const [actor,key]of ["sven","tiny","sniper","axe"].entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
 match.advance();
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 const [passenger,hero,enemy,secondary]=match.players;
 for(const [index,unit]of match.players.entries()){
  unit.level=16;unit.points=2;match.updateVitals(unit);unit.hp=unit.maxHp;unit.mana=unit.maxMana;
  place(unit,[120,0,500,2200][index]);
 }
 const drop={id:match.nextId++,itemId,charges:1,...worldPoint(origin[0]+distance,origin[1])};
 match.drops.push(drop);
 match.unitBodies.invalidate();match.vision.update(match,true);
 send(match,1,"learn",{arg:1});send(match,0,"learn",{arg:0});match.advance();
 return {match,hero,passenger,enemy,secondary,drop};
}
function replay(match,count){
 const peer=create();peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
 assert.equal(match.checksum(),peer.checksum());
 for(let i=0;i<count;i++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());report.frames++;}
}
function first(match,kind){return match.events.find(e=>e.kind===kind);}

try{
 const runes=["I006","I008","I00J","I00K","I007","I0RC"];
 assert.deepEqual(new Set(data.abilities.A0BZ.runeIds),new Set(runes));
 for(const [index,itemId]of runes.entries()){
  const {match,hero,passenger,enemy,drop}=fixture(itemId),mana=hero.mana,hp=enemy.hp;
  const saved={x:drop.x,y:drop.y};
  assert(match.canCast(hero,1,drop));assert(!match.canCast(passenger,0,drop));assert(!match.canCast(hero,1,{...drop}));
  const bytes=send(match,1,"cast",{arg:1,target:drop.id,queue:index===2});replay(match,1);
  assert.equal(hero.skillState.spellCast.target,0);assert.equal(hero.skillState.spellCast.itemTarget,drop.id);
  assert.equal(hero.windup.tinyPassenger,passenger.id);assert.equal(hero.mana,mana);
  replay(match,1);
  const cast=first(match,"cast"),entry=hero.skillState.tiny.tosses[0];
  assert.equal(cast.target,0);assert.equal(cast.itemTarget,drop.id);
  assert.equal(first(match,"spellEndCast").target,0);assert.equal(first(match,"spellEndCast").itemTarget,drop.id);
  assert.equal(entry.target,0);assert.equal(entry.itemTarget,drop.id);
  assert.equal(entry.passenger,passenger.id);assert(isPaused(match,passenger));
  assert.equal(mana-hero.mana,12000);assert.equal(hero.cooldowns[1],cast.frame+ticks(9000));
  assert.deepEqual(match.scriptUnitReferences.map(item=>item.unitId),[passenger.id]);
  assert(match.drops.includes(drop)&&drop.charges===1&&drop.powerupCollector===undefined);
  replay(match,7);
  if(index===0)match.drops=[];
  if(index===1)drop.x+=80*256;
  replay(match,18);assert(isPaused(match,passenger));replay(match,1);
  const landing=first(match,"tinyLanding");
  assert.equal(landing.frame,cast.frame+26);assert.equal(landing.target,0);assert.equal(landing.itemTarget,drop.id);
  assert.equal(landing.x,saved.x);assert.equal(landing.y,saved.y);
  assert.equal(passenger.x,saved.x);assert.equal(passenger.y,saved.y);
  assert(landing.hits.some(hit=>hit.target===enemy.id&&hit.amount===5625));assert(enemy.hp<hp);
  assert(!isPaused(match,passenger));assert.equal(match.scriptUnitReferences.length,0);
  assert.equal(first(match,"rejected"),undefined);assert(!hero.inventory.some(Boolean));
  report.runes.push({itemId,bytes,queued:index===2,castFrame:cast.frame,landingFrame:landing.frame});
 }
 report.cases.push("C8O-six-16-byte-rune-targets-queue-UK3-item-coordinate-UJ3-flight-pickup-independent-release");
 for(const reason of ["ordinary","hidden","missing","collected","ground","no-passenger","windup","approach"]){
  const {match,hero,passenger,drop}=fixture(reason==="ordinary"?"I0FG":"I00K",reason==="approach"?1500:450);
  const mana=hero.mana;
  if(reason==="hidden")Object.assign(drop,worldPoint(6500,6500));
  if(reason==="missing")match.drops=[];
  if(reason==="collected")drop.powerupCollector=passenger.id;
  if(reason==="no-passenger")place(passenger,600,150);
  if(reason==="approach"){place(passenger,1440);match.vision.update(match,true);}
  if(reason==="ground")send(match,1,"groundCast",{arg:1,x:drop.x/256,y:drop.y/256});
  else send(match,1,"cast",{arg:1,target:drop.id});
  replay(match,1);
  if(reason==="windup"){assert(hero.windup);match.drops=[];}
  if(reason==="approach"){assert.equal(hero.order?.type,"cast");assert(!hero.windup);match.drops=[];}
  replay(match,4);
  assert(!first(match,"cast"),reason);assert(!isPaused(match,passenger));
  assert.equal(hero.mana,mana);assert.equal(hero.cooldowns[1],0);assert.equal(match.scriptUnitReferences.length,0);
  if(reason==="no-passenger")assert.equal(first(match,"tinyTossRejected").message,data.abilities.A0BZ.messages.candidate);
 }
 report.cases.push("reject-ground-hidden-removed-collected-nonrune-and-passengerless-no-spend-revalidate-on-approach-and-release");
 {
  const {match,hero,passenger,drop,enemy}=fixture();
  send(match,0,"cast",{arg:0,target:drop.id});replay(match,1);assert.equal(first(match,"rejected").actor,0);
  send(match,1,"cast",{arg:1,target:enemy.id});replay(match,2);
  assert.equal(first(match,"cast").target,enemy.id);assert(!Object.hasOwn(first(match,"cast"),"itemTarget"));
  assert.equal(match.scriptUnitReferences.length,2);
  enemy.x+=100*256;replay(match,26);
  assert.equal(first(match,"tinyLanding").x,enemy.x);assert.equal(passenger.x,enemy.x);
  assert.equal(match.scriptUnitReferences.length,0);
 }
 report.cases.push("unrelated-spell-rejects-drop-ordinary-unit-target-retains-same-follow-behavior");
 report.passed=true;
}finally{
 await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
