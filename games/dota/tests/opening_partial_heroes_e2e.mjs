import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint,ticks}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {heroVisuals}from "../shared/hero-kits/registry.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";
import {speedModifiers}from "../shared/skill-modifiers.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/opening-partial/",base);
await mkdir(out,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const report={passed:false,isolated:process.argv.includes("--isolated"),ruleVersion,combat:sha(raw),pathing:sha(grid),commands:0,maxBytes:0,replayedFrames:0,heroes:[],cases:[],failures:[]};
const ten=[0,0,0,0,0,1,1,1,1,1],starts=new Map();

function test(name,run){
 try{report.cases.push({name,...run()});}
 catch(error){report.failures.push({name,error:error.stack});}
}

function restore(snapshot){
 const match=new DotaMatch(grid,data,"duel");
 match.restore(JSON.parse(JSON.stringify(snapshot)));
 return match;
}

function replay(match,count){
 const peer=restore(match.checkpoint());
 assert.deepEqual(peer.players.map(unit=>unit?.id??null),match.players.map(unit=>unit?.id??null));
 assert.equal(peer.checksum(),match.checksum());
 for(let i=0;i<count;i++){
  peer.advance();match.advance();
  assert.equal(peer.checksum(),match.checksum(),"divergence at "+match.frame);
  report.replayedFrames++;
 }
}

function send(match,actor,type,fields={}){
 const packet=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
 report.commands++;
 report.maxBytes=Math.max(report.maxBytes,packet.byteLength);
 assert(packet.byteLength<=20);
 assert(match.apply(decodeOperation(packet)),type+" rejected for seat "+actor);
 match.advance();
 assert(!match.events.some(event=>event.frame===match.frame&&event.kind==="rejected"&&event.actor===actor),type+" failed for seat "+actor);
}

function pick(match,actor,key){
 send(match,actor,"pick",{arg:heroes.indexOf(key)});
 const hero=match.hero(actor);
 assert.equal(hero.key,key);
 assert.equal(hero.id,actor+1);
 return hero;
}

function open(playerTeams=ten){
 const key=playerTeams.join("");
 if(!starts.has(key)){
  const match=DotaMatch.open(grid,data,"duel",{selection:"ap",playerTeams});
  match.advance(300);
  starts.set(key,match.checkpoint());
 }
 return restore(starts.get(key));
}

function fixture(seats,playerTeams=ten){
 const match=open(playerTeams);
 for(const [actor,key,x,y]of seats){
  const hero=pick(match,actor,key);
  Object.assign(hero,worldPoint(x,y),{order:{type:"hold"},idleAggro:false,nextAttack:10000});
 }
 match.unitBodies.invalidate();
 match.vision.update(match,true);
 return match;
}

function cast(match,actor,slot,point){
 const hero=match.hero(actor);
 if(slot===3){
  hero.level=6;
  match.updateVitals(hero);
  hero.mana=hero.maxMana;
 }
 send(match,actor,"learn",{arg:slot});
 assert.equal(hero.skills[slot],1);
 send(match,actor,point?"groundCast":"cast",{arg:slot,...point});
 for(let i=0;i<20;i++){
  const event=match.events.find(event=>event.kind==="cast"&&event.source===hero.id&&event.skill===slot);
  if(event){hero.idleAggro=false;return event;}
  match.advance();
 }
 assert.fail("cast did not complete for "+hero.key);
}

function ring(match,actor){
 cast(match,actor,1);
 replay(match,2);
 const cogs=[...match.units.values()].filter(unit=>unit.key==="u00S");
 assert.equal(cogs.length,8);
 assert.equal(match.destructibles.temporary.size,8);
 return match.hero(actor).skillState.clockwerk.rings[0];
}

function expireRing(match){
 replay(match,103);
 assert.equal(match.destructibles.temporary.size,0);
 assert(![...match.units.values()].some(unit=>unit.key==="u00S"));
 return match.reveals.filter(entry=>entry.ability==="A0Z5");
}

test("Clockwerk without an opponent",()=>{
 const match=fixture([[1,"clockwerk",-960,832]],[0,1]);
 assert.equal(match.hero(0),null);
 ring(match,1);
 assert.deepEqual(expireRing(match),[]);
 return {frame:match.frame};
});

test("Clockwerk pulls an enemy past vacant seats but leaves the ally in place",()=>{
 const match=fixture([[2,"clockwerk",-960,832],[4,"sven",-1110,832],[8,"sniper",-760,832]]);
 const hero=match.hero(2),ally=match.hero(4),enemy=match.hero(8);
 assert(ring(match,2).seen);
 assert.equal(enemy.x,hero.x);
 assert.equal(enemy.y,hero.y);
 assert.equal(ally.x,-1110*256);
 const reveals=expireRing(match);
 assert.deepEqual(reveals.map(entry=>[entry.source,entry.team]),[[enemy.id,enemy.team]]);
 return {frame:match.frame,enemy:enemy.id};
});

for(const keepEnemy of [false,true])test("Clockwerk delayed sight "+(keepEnemy?"with a leading vacancy":"with no enemy hero"),()=>{
 const full=fixture([[0,"lina",-2100,832],[1,"clockwerk",-960,832],[2,"sniper",-760,832]],[0,0,1]);
 assert(ring(full,1).seen);
 const state=full.checkpoint();
 state.units=state.units.filter(unit=>unit.kind!=="hero"||unit.actor===1||keepEnemy&&unit.actor===2);
 const match=restore(state);
 assert.equal(match.hero(0),null);
 const reveals=expireRing(match);
 assert.deepEqual(reveals.map(entry=>[entry.source,entry.team,entry.radius,entry.until-entry.from]),keepEnemy?[[3,1,500,4]]:[]);
 return {frame:match.frame,source:reveals[0]?.source??null};
});

test("Kunkka gives rum once per allied hero on the ship path",()=>{
 const match=fixture([[5,"kunkka",-960,832],[8,"lina",-1960,1257],[7,"sven",-1960,1500],[3,"sniper",-1960,800]]);
 const hero=match.hero(5),ally=match.hero(8),other=match.hero(7),enemy=match.hero(3);
 cast(match,5,3,{x:-660,y:832});
 replay(match,60);
 const served=match.events.filter(event=>event.kind==="kunkkaRum").map(event=>event.target);
 assert.deepEqual(served,[ally.id,hero.id]);
 for(const unit of [hero,ally,other,enemy]){
  const expected=unit===hero||unit===ally;
  assert.equal(hasUnitAbility(match,unit,"B09U"),expected);
  assert.equal(speedModifiers(unit,match.frame).move,expected?1000:0);
 }
 return {frame:match.frame,served};
});

test("Troll Warlord affects present allies only and expires after seven seconds",()=>{
 const match=fixture([[1,"trollWarlord",-960,832],[4,"sven",6800,-7000],[6,"sniper",-800,832]]);
 const hero=match.hero(1),ally=match.hero(4),enemy=match.hero(6);
 const event=cast(match,1,3);
 const late=pick(match,3,"lina");
 const {model,nativeSequences}=data.abilities.A1EJ.buff;
 function check(active){
  const visuals=heroVisuals(match);
  for(const unit of [hero,ally,enemy,late]){
   const expected=active&&(unit===hero||unit===ally);
   assert.equal(hasUnitAbility(match,unit,"B00B"),expected);
   assert.equal(speedModifiers(unit,match.frame).attack,expected?6000:0);
   const hands=visuals.filter(value=>value.target===unit.id&&value.model===model);
   assert.equal(hands.length,unit===hero||unit===ally?2:0);
   for(const hand of hands)assert.equal(hand.sequence!=="death",active);
  }
 }
 check(true);
 replay(match,event.frame+139-match.frame);check(true);
 replay(match,1);check(false);
 replay(match,ticks(nativeSequences.death.durationMs));
 assert(!heroVisuals(match).some(value=>value.model===model));
 return {frame:match.frame,affected:[hero.id,ally.id],late:late.id};
});

test("All heroes can shop, learn and walk with nine vacant seats",()=>{
 assert.equal(heroes.length,112);
 for(const [i,key]of heroes.entries()){
  try{
   const actor=i%2?3:8,match=open(),hero=pick(match,actor,key);
   const item=match.itemIds.indexOf("I02O");
   send(match,actor,"buy",{arg:item});
   assert(hero.bag.includes(item));
   send(match,actor,"learn",{arg:0});
   assert.equal(hero.skills[0],1);
   const start=hero.x;
   send(match,actor,"move",hero.team?{x:5800,y:5400}:{x:-6200,y:-6400});
   match.advance(8);
   assert.notEqual(hero.x,start);
   assert(match.stats(hero).speed>0);
   assert(Array.isArray(heroVisuals(match)));
   assert.equal(match.phase,"picking");
   assert(match.players.every((unit,index)=>unit===(index===actor?hero:null)));
   report.heroes.push(key);
  }catch(error){report.failures.push({name:key,error:error.stack});}
 }
 assert.equal(report.heroes.length,heroes.length);
 return {count:report.heroes.length};
});

report.passed=!report.failures.length;
await writeFile(new URL("result.json",out),JSON.stringify(report,null,2));
console.log(JSON.stringify({...report,heroes:report.heroes.length,failures:report.failures.slice(0,8)}));
assert(report.passed);
