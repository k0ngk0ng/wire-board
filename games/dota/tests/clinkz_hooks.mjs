import assert from "node:assert/strict";
import {mkdir,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";
import {pathToFileURL}from "node:url";
import {loadCandidate,parseCandidate}from "./bristleback_clinkz_candidate.mjs";

export const base=new URL("../../../.local/dota/",import.meta.url);
export const out=new URL("validation/clinkz/",base);
await mkdir(out,{recursive:true});
const direct=import.meta.url===pathToFileURL(process.argv[1]).href;
const options=parseCandidate(direct);
export const isolated=options.isolated;
if(isolated){
 const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
 registerHooks({load(url,context,next){
  const result=next(url,context);
  if(url!==registry)return result;
  const source=Buffer.from(result.source).toString();
  if(/\bclinkz\s*:\s*clinkzKit\b/.test(source))return result;
  assert(source.includes("export const heroKeys="));
  return {...result,source:'import {clinkzKit}from "./clinkz.mjs";\n'+source.replace("export const heroKeys=","kits.clinkz=clinkzKit;\nexport const heroKeys=")};
 }});
}
const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
const {heroes,armorDamage}=await import("../shared/combat-rules.mjs");
const {worldPoint}=await import("../shared/simulation-units.mjs");
const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
const {data,grid,input}=await loadCandidate(options,["clinkz"],heroes);
const {heroKit}=await import("../shared/hero-kits/registry.mjs");
assert.equal(heroKit("clinkz"),(await import("../shared/hero-kits/clinkz.mjs")).clinkzKit);
input.ruleVersion=ruleVersion;
export {data,input};
export const metrics={maxOperationBytes:0,replayFrames:0};
export function send(match,type,fields={}){
 const actor=fields.actor??0;
 const bytes=encodeOperation({actor,type,...fields,frame:match.frame+1,sequence:match.sequences[actor]+1});
 metrics.maxOperationBytes=Math.max(metrics.maxOperationBytes,bytes.byteLength);
 assert(match.apply(decodeOperation(bytes)));
}
export function fixture(ranks){
 const match=new DotaMatch(grid,data,"duel");
 for(const [actor,key]of ["clinkz","sniper"].entries()){
  send(match,"pick",{actor,arg:heroes.indexOf(key)});match.advance();
 }
 const hero=match.hero(0),target=match.hero(1),creep=[...match.units.values()].find(u=>u.kind==="creep"&&u.team===0);
 for(const unit of match.units.values())if(unit.kind!=="hero"&&unit!==creep)unit.hp=0;
 for(const [unit,x]of [[hero,-960],[target,-650],[creep,-870]]){
  Object.assign(unit,worldPoint(x,832),{order:{type:"hold"},idleAggro:false,nextAttack:match.frame+2000});
 }
 hero.nextAttack=0;hero.level=16;hero.points=20;match.updateVitals(hero);
 target.hp=target.maxHp=200000;
 match.unitBodies.invalidate();match.vision.update(match,true);
 for(const [slot,rank]of ranks.entries())for(let i=0;i<rank;i++){send(match,"learn",{arg:slot});match.advance();}
 assert.deepEqual(hero.skills,ranks);
 return {match,hero,target,creep};
}
export function advanceTo(match,predicate,count=65){
 for(let i=0;i<count;i++){match.advance();if(predicate())return;}
 assert.fail("Expected match transition");
}
export function cast(match,hero,slot,target){
 const previous=match.eventId;
 send(match,"cast",{arg:slot,target:target?.id??0});
 const event=()=>match.events.find(v=>v.n>previous&&v.kind==="cast"&&v.source===hero.id&&v.skill===slot);
 advanceTo(match,event);return event();
}
export function replay(match,count){
 const peer=new DotaMatch(grid,data,"duel");peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
 assert.equal(match.checksum(),peer.checksum());
 for(let i=0;i<count;i++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());metrics.replayFrames++;}
}
if(direct){
 const report={passed:false,cases:[],nativeRuntimeObserved:false,...input};
 const {clinkzKit:kit}=await import("../shared/hero-kits/clinkz.mjs");
 try{
  for(const [hp,expected]of [[1999,0],[2000,1],[2001,1],[1024000,0]]){
   const {match,hero,creep}=fixture([0,0,0,1]),base=match.stats(hero),life=hero.hp;
   creep.hp=hp;kit.onCast(match,hero,{arg:3,target:creep.id},match.rank(hero,3));
   assert.equal(match.stats(hero).min-base.min,expected);
   assert.equal(hero.maxHp-base.hp,(Math.floor(hp/200)%2048)*100);
   assert.equal(hero.hp,Math.min(hero.maxHp,life+Math.floor(hp/200)*100));
  }
  report.cases.push("current hundredth HP, exact R2I threshold, nine and eleven-bit overflow");
  for(const hp of [49,50,51]){
   const {match,hero,creep}=fixture([0,0,0,1]),before=creep.hp;
   hero.hp=hp;kit.onCast(match,hero,{arg:3,target:creep.id},match.rank(hero,3));
   assert.equal(creep.hp,hp===51?0:before);
  }
  report.cases.push("HA4 strict caster life > 0.5");
  {
   const {match,hero,creep}=fixture([0,0,0,1]),before=hero.maxHp;
   const other=structuredClone(creep);other.id=match.nextId++;match.units.set(other.id,other);
   kit.onCast(match,hero,{arg:3,target:creep.id},match.rank(hero,3));
   match.frame+=10;kit.onCast(match,hero,{arg:3,target:other.id},match.rank(hero,3));
   match.frame+=690;kit.onTick(match,hero);
   assert.equal(hero.maxHp,before);assert.equal(hero.skillState.clinkz.pactEnds.length,1);
   match.frame+=10;kit.onTick(match,hero);assert.equal(hero.skillState.clinkz.pactEnds.length,0);
  }
  report.cases.push("independent H44 callbacks clear shared bit banks on first timeout");
  {
   const {match,hero,creep}=fixture([0,0,0,1]),def=data.abilities.A04Q;
   const prior=match.blueprint.bind(match);
   match.blueprint=unit=>unit===creep?{...prior(unit),id:def.excludedTypes[0],type:def.excludedTypes[0]}:prior(unit);
   const hp=creep.hp;kit.onCast(match,hero,{arg:3,target:creep.id},match.rank(hero,3));assert.equal(creep.hp,hp);
   hero.illusion=true;hero.skills[1]=1;kit.onLearn(match,hero,1);assert(!kit.abilityAvailable(match,hero,1));
  }
  report.cases.push("RYI excludes spell effects and illusion learn excludes AHfa");
  {
   const {match,hero,target}=fixture([0,3,0,0]);
   assert.equal(kit.abilityPresentation(match,hero,1).icon,data.abilities.A2UO.autocast.activateIcon);
   send(match,"autocastOn",{arg:1});match.advance();
   assert.equal(kit.abilityPresentation(match,hero,1).icon,data.abilities.A2UO.autocast.deactivateIcon);
   for(const mana of [999,1000,1001]){
    hero.mana=mana;
    const shot=match.launchAttack(hero,target);
    assert.equal(Boolean(shot.clinkzArrow),mana>=1000);
    assert.equal(hero.mana,mana>=1000?mana-1000:mana);
    assert.equal(shot.projectile.speed,mana>=1000?1500:900);
    const before=target.hp,raw=shot.amount,captured=structuredClone(shot);
    captured.miss=true;match.impact(captured);
    assert.equal(target.hp,before);
    shot.miss=false;match.impact(shot);
    assert.equal(before-target.hp,armorDamage(raw+(mana>=1000?5000:0),match.stats(target).armor100));
   }
   const tower=match.structures.find(v=>v.team===1&&v.kind==="structure"&&v.structureKind==="tower")??match.structures.find(v=>v.team===1);
   tower.hp=tower.maxHp;tower.invulnerable=false;
   Object.assign(tower,worldPoint(-780,832));match.vision.update(match,true);
   hero.mana=20000;assert(match.canCast(hero,1,tower));
   target.mechanical=true;assert(match.canCast(hero,1,target));
   target.ward=true;assert(!match.canCast(hero,1,target));
  }
  report.cases.push("release mana boundary 999/1000/1001, normal arrow fallback, actual armored damage and miss, AHfa admits structures");
  {
   const {match,hero,creep}=fixture([0,0,0,1]);
   for(const team of [0,1]){creep.team=team;match.vision.update(match,true);assert(match.canCast(hero,3,creep));}
   const neutral=Object.values(match.neutrals.camps.units).find(unit=>!unit.unitTypes?.includes("ancient")&&!unit.unitTypes?.includes("mechanical"));
   Object.assign(creep,{kind:"neutral",key:neutral.id,team:-1});match.vision.update(match,true);assert(match.canCast(hero,3,creep));
   for(const flag of ["mechanical","ancient","invulnerable","ward","magicImmune"]){creep[flag]=true;assert(!match.canCast(hero,3,creep));delete creep[flag];}
   creep.hp=0;assert(!match.canCast(hero,3,creep));
  }
  report.cases.push("Death Pact admits both factions and neutral creeps, excludes invalid native classes and dead units");
  {
   const {match,hero}=fixture([1,0,0,0]),kitView=()=>kit.visuals(match,hero).find(v=>v.skill===0);
   cast(match,hero,0);assert.equal(kitView().sequence,"stand");hero.skillState.buffs=hero.skillState.buffs.filter(id=>id!=="B00S");
   replay(match,1);assert.equal(kitView().sequence,"death");assert.equal(kitView().until,match.frame+4);
   replay(match,4);assert.equal(kitView(),undefined);
  }
  report.cases.push("Strafe purge drops IAS and plays authenticated 200ms weapon attachment death sequence");
  {
   const {match,hero}=fixture([0,0,0,0]);
   hero.buffs=["BOwk","other"];send(match,"learn",{arg:1});match.advance();
   assert.deepEqual(hero.buffs,["other"]);
  }
  report.cases.push("first arrow learn removes the native BOwk buff regardless of its storage origin");
  if(process.argv.includes("--phase-gate")){
   const {match,hero,creep}=fixture([0,0,1,0]);
   cast(match,hero,2);replay(match,11);match.unitBodies.refresh();
   assert.equal(match.unitBodies.standable(creep,hero.x,hero.y),false);
   replay(match,1);match.unitBodies.refresh();
   assert.equal(match.unitBodies.standable(creep,hero.x,hero.y),true,"AOwk must permit walking through a faded Clinkz");
   assert.equal(Boolean(hero.pathingDisabled),false);
   const blocked=match.nav.cells.findIndex((cell,index)=>(cell&2)!==0&&index>512);
   assert(blocked>=0);
   const x=(blocked%512)*32-8176,y=Math.floor(blocked/512)*32-8176;
   assert.equal(match.nav.walkableFor(hero,x,y,match.blueprint(hero)),false);
   hero.skillState.buffs=hero.skillState.buffs.filter(id=>id!=="B076");
   replay(match,1);match.unitBodies.refresh();
   assert.equal(match.unitBodies.standable(creep,hero.x,hero.y),false);
   report.cases.push("faded AOwk lets other units stand at its position, preserves blocked terrain and restores collision on purge");
   {
    const {match,hero,creep}=fixture([0,0,1,0]),bodies=match.unitBodies;
    cast(match,hero,2);replay(match,12);
    const x=hero.x,y=hero.y;
    assert(bodies.standable(hero,creep.x,creep.y));
    bodies.move(hero,creep.x,creep.y);assert.equal(hero.x,creep.x);assert.equal(hero.y,creep.y);
    bodies.move(creep,x,y);assert.equal(creep.x,x);assert.equal(creep.y,y);
    bodies.move(creep,hero.x,hero.y);assert.equal(creep.x,hero.x);assert.equal(creep.y,hero.y);
    assert(!bodies.keys.has(hero.id));assert(bodies.keys.has(creep.id));
    const until=hero.skillState.unitCollisionPhasingUntil;
    match.frame=until-1;assert(bodies.standable(creep,hero.x,hero.y));
    match.frame=until;assert(!bodies.standable(creep,hero.x,hero.y));assert(bodies.keys.has(hero.id));
    bodies.move(creep,x,y);assert.equal(creep.x,x);assert.equal(creep.y,y);
    match.frame=until+1;assert(!bodies.standable(creep,hero.x,hero.y));
    assert(!bodies.blocked(creep,creep.x,creep.y,x+Math.sign(x-hero.x)*8*256,y+Math.sign(y-hero.y)*8*256),JSON.stringify([x,y,hero.x,hero.y,creep.x,creep.y]));
   }
   report.cases.push("both movers cross during fade, indexed deadline equality and overlap escape without stale cells");
   {
    const {match,hero,target}=fixture([0,0,1,0]),bodies=match.unitBodies;
    cast(match,hero,2);replay(match,12);
    const fissure=Object.values(data.abilities).find(v=>v.name==="Fissure").wall;
    const x=hero.x+128*256,y=hero.y;
    const id=match.destructibles.createTemporary(fissure,{source:hero.id,x,y,scaleBasisPoints:fissure.scaleBasisPoints,facingMilliDegrees:0,variation:0,durationMs:8000});
    assert(id);assert(!bodies.standable(hero,x,y));bodies.move(hero,x,y);assert.notDeepEqual([hero.x,hero.y],[x,y]);assert(match.nav.walkable(hero.x/256,hero.y/256));
    assert(!bodies.standable(hero,8192*256,y));assert(!bodies.standable(hero,-8192*256,y));
    const outside=match.nav.routeFor(hero,8192,y/256);assert.equal(outside.length,0);
    assert(match.destructibles.removeTemporary(id));bodies.move(hero,x,y);assert.deepEqual([hero.x,hero.y],[x,y]);
    send(match,"attack",{target:target.id});advanceTo(match,()=>!hero.skillState.clinkz.wind);
    assert(!bodies.standable(target,hero.x,hero.y));replay(match,4);
   }
   report.cases.push("phased ground mover preserves dynamic Fissure pathing and bounds, same-frame break restores blocking");
   {
    const {match,hero,creep}=fixture([0,0,1,0]);cast(match,hero,2);replay(match,12);
    send(match,"move",{x:Math.round(creep.x/256)+100,y:Math.round(creep.y/256)});replay(match,20);
    assert(hero.x>creep.x);
   }
   report.cases.push("encoded movement through another unit replays across checkpoint");
   {
    const {match,hero}=fixture([0,0,1,0]);
    cast(match,hero,2);
    const previous=match.frame+50;
    hero.skillState.unitCollisionPhasingUntil=previous;
    replay(match,12);assert(hero.skillState.unitCollisionPhasingUntil>previous);
    hero.skillState.buffs=hero.skillState.buffs.filter(id=>id!=="B076");
    replay(match,1);assert.equal(hero.skillState.unitCollisionPhasingUntil,previous);
   }
   {
    const {match,hero}=fixture([0,0,1,0]);
    cast(match,hero,2);replay(match,12);
    const later=hero.skillState.unitCollisionPhasingUntil+12;
    hero.skillState.unitCollisionPhasingUntil=later;
    hero.skillState.buffs=hero.skillState.buffs.filter(id=>id!=="B076");
    replay(match,1);assert.equal(hero.skillState.unitCollisionPhasingUntil,later);
   }
   report.cases.push("early Wind Walk removal preserves earlier active or later extended phasing deadlines");
  }
  report.passed=true;
 }catch(error){report.failure=error.message;throw error;}finally{const name=process.argv.includes("--phase-gate")?"phasing":"hooks";await writeFile(new URL(name+(isolated?"":"-registered")+".json",out),JSON.stringify(report,null,2)+"\n");}
 console.log(JSON.stringify(report));
}
