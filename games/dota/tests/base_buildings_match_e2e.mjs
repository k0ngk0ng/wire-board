import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {setTimeOverride}from "../shared/solar-clock.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/base-buildings/",base);
const candidate=process.argv.includes("--candidate");
const input=process.argv.slice(2).find(value=>!value.startsWith("--"));
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const report={passed:false,candidate,ruleVersion,nativeRuntimeObserved:false,scope:"Original path grid and DotaMatch commands, real protection, sight, death sets, reward and private-room path replay",cases:[],failures:[],frames:0,operations:0,maxOperationBytes:0};
await mkdir(out,{recursive:true});
try{
 const raw=await readFile(input?pathToFileURL(input):new URL("assets/combat.json",base)),data=JSON.parse(raw);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 if(candidate){
  const fragment=await readFile(new URL("data.json",out));
  data.structures=[...data.structures.filter(row=>row.role!=="baseBuilding"),...JSON.parse(fragment)];
  data.rules.buildingProtection=JSON.parse(await readFile(new URL("protection.json",out)));
  report.fixtureSha256=sha(fragment);
 }
 const original=grid.slice(),staticHash=sha(JSON.stringify(data.structures));
 Object.assign(report,{combatSha256:sha(raw),pathingSha256:sha(grid),heroCount:Object.keys(data.heroes).length});
 const extra=data.structures.filter(row=>row.role==="baseBuilding");
 assert.equal(extra.length,30,"Thirty additional original base buildings must be registered");
 assert.equal(data.structures.length,66);
 if(!candidate)for(const unit of extra)for(const asset of [unit.icon,unit.model])assert(manifest.assets[asset],asset);
 function send(match,actor,type,fields={}){
  const bytes=encodeOperation({actor,type,...fields,sequence:match.sequences[actor]+1,frame:match.frame+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  report.operations++;
  assert(bytes.byteLength<=20);
  assert(match.apply(decodeOperation(bytes)));
  match.advance();
 }
 function fixture(){
  const match=new DotaMatch(grid,data,"duel",{playerTeams:[0,1,0,1]});
  for(const [actor,key]of ["sniper","lina","sven","pudge"].entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
  for(const unit of match.units.values()){
   unit.idleAggro=false;
   if(unit.kind==="creep")unit.hp=0;
   if(unit.kind==="hero")match.clearOrder(unit);
  }
  match.vision.update(match,true);
  return match;
 }
 function peer(match){
  const other=new DotaMatch(grid,data,"duel",{playerTeams:match.playerTeams});
  other.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(other.checksum(),match.checksum());
  assert.equal(other.nav.epoch,match.nav.epoch);
  assert.deepEqual(other.nav.cells,match.nav.cells);
  return other;
 }
 function replay(match,count){
  const other=peer(match);
  for(let i=0;i<count;i++){
   match.advance();
   other.advance();
   assert.equal(other.checksum(),match.checksum());
   assert.deepEqual(other.nav.cells,match.nav.cells);
   report.frames++;
  }
 }
 function run(name,work){
  try{
   const details=work();
   report.cases.push({name,...details});
  }catch(error){
   report.failures.push({name,error:String(error.message).slice(0,420),stack:String(error.stack).split("\n").filter(line=>line.includes("base_buildings_match")).slice(0,3)});
  }
 }
 const building=(match,id)=>match.structures.find(row=>row.key===id);
 const buildings=(match,team)=>match.structures.filter(row=>row.role==="baseBuilding"&&(team===undefined||row.team===team));
 const towers=(match,team,lane)=>match.structures.filter(row=>row.role==="tower"&&row.team===team&&row.lane===lane).sort((a,b)=>a.tier-b.tier);
 function unlock(match,team,lane){
  const source=match.hero(1-team),units=buildings(match,team),chain=towers(match,team,lane);
  assert.equal(chain.length,3);
  for(const tower of chain){
   assert(units.every(row=>row.invulnerable));
   assert(!tower.invulnerable);
   match.damage(source,tower,tower.hp+100,"pure");
   assert.equal(tower.hp,0);
  }
  assert(units.every(row=>!row.invulnerable));
  assert(buildings(match,1-team).every(row=>row.invulnerable));
  return units;
 }
 function position(match,unit,target,offset=320){
  for(const [dx,dy]of [[offset,0],[0,offset],[-offset,0],[0,-offset],[offset,64],[64,offset],[-offset,64],[64,-offset]]){
   const point={x:target.x+dx*256,y:target.y+dy*256};
   if(!match.nav.walkable(point.x/256,point.y/256)||!match.forcePosition(unit,point.x,point.y))continue;
   match.clearOrder(unit);
   unit.idleAggro=false;
   match.vision.update(match,true);
   if(match.visibleTo(unit.team,target))return;
  }
  assert.fail("No visible point at the requested building edge");
 }
 run("Static occupancy, deployment, passive vision, rooted units and protection",()=>{
  const match=fixture();
  assert.equal(match.structures.length,68);
  assert.deepEqual(match.nav.cells,grid.subarray(16));
  for(const team of [0,1]){
   assert.equal(match.structures.filter(unit=>unit.team===team).length,34);
   assert.equal(buildings(match,team).length,15);
   for(const unit of buildings(match,team)){
    const def=match.blueprint(unit);
    assert(def.pathingCells.length>0&&unit.invulnerable);
    assert(!match.unitBodies.active(unit));
    assert.equal(match.sight(unit),900);
    assert.equal(def.trueSightRadius,0);
    assert(!match.canAttack(match.hero(1-team),unit,true));
    assert(!match.canAttack(unit,match.hero(1-team),true));
    assert.equal(match.stats(unit).range,0);
    assert.equal(match.stats(unit).max,0);
    assert.equal(match.stats(unit).speed,0);
    for(const [cell,mask]of def.pathingCells)assert.equal(match.nav.cells[cell]&mask,mask);
    assert.equal(match.destructibles.releaseBuilding(unit),false);
   }
  }
  assert.equal(match.destructibles.epoch,0);
  setTimeOverride(match,{durationMs:8000,hour:0,source:match.hero(0).id});
  assert(buildings(match).every(row=>match.sight(row)===600));
  replay(match,5);
  return {checksum:match.checksum(),registered:match.structures.length};
 });
 for(const team of [0,1])for(const lane of ["top","middle","bottom"])run("Faction "+team+" "+lane+" third tower unlocks only its own base",()=>{
  const match=fixture();
  const units=unlock(match,team,lane);
  assert.equal(units.length,15);
  const attacker=match.hero(1-team),defender=match.hero(team);
  for(const target of units){
   assert(match.canAttack(attacker,target,true));
   target.hp=target.maxHp/10;
   assert(!match.canAttack(defender,target,true));
   target.hp--;
   assert(match.canAttack(defender,target,true));
   target.hp=target.maxHp;
  }
  assert(match.structures.filter(u=>u.team===team&&u.role==="barracks").every(u=>u.invulnerable===(u.lane!==lane)));
  assert(match.structures.filter(u=>u.role==="ancient").every(u=>u.invulnerable));
  replay(match,2);
  return {unlocked:units.map(u=>u.key),checksum:match.checksum()};
 });
 run("O92 reservoir timing and PLI day, night and dawn boundaries",()=>{
  const match=fixture(),wells=buildings(match,0).filter(u=>match.blueprint(u).type==="emow");
  assert.equal(wells.length,11);
  assert(wells.every(u=>u.maxMana===30000&&u.mana===0));
  wells[1].hp=100;
  wells[2].mana=29800;
  setTimeOverride(match,{hour:18,durationMs:6000,source:1});
  replay(match,99);
  assert.equal(wells[0].mana,0);
  replay(match,1);
  assert.deepEqual(wells.slice(0,3).map(u=>u.mana),[500,0,30000]);
  setTimeOverride(match,{hour:6,durationMs:6000,source:1});
  replay(match,100);
  assert.deepEqual(wells.slice(0,3).map(u=>u.mana),[1000,0,30000]);
  setTimeOverride(match,{hour:12,durationMs:6000,source:1});
  replay(match,100);
  assert.deepEqual(wells.slice(0,3).map(u=>u.mana),[0,0,27500]);
  return {checksum:match.checksum()};
 });
 for(const [id,team]of [["IK0",0],["OI0",0],["OO0",0],["CE0",1],["CL0",1],["CN0",1]])run("Real attack, bounty and death "+id,()=>{
  const match=fixture(),target=building(match,id),def=match.blueprint(target);
  const attacker=match.hero(1-team),partner=match.hero(3-team),defender=match.hero(team);
  unlock(match,team,"middle");
  position(match,attacker,target);
  position(match,partner,target,400);
  assert.equal(match.nearest(attacker,600)?.team,team);
  const oldXp=attacker.xp,partnerXp=partner.xp,oldGold=attacker.gold,partnerGold=partner.gold,enemyGold=defender.gold;
  target.hp=100;
  send(match,attacker.actor,"attack",{target:target.id});
  for(let tick=0;tick<80&&target.hp>0;tick++)match.advance();
  assert.equal(target.hp,0);
  assert.equal(match.phase,"playing");
  const corpse=match.corpses.find(row=>row.source===target.id);
  assert(corpse&&corpse.model===def.model);
  assert.equal(corpse.sequence,def.type==="eaow"?"Death Alternate":"Death");
  if(def.type==="eaow"){
   assert.equal(corpse.phases[1].sequence,"Decay Alternate");
   assert.equal(corpse.facingMilliRadians,Math.round(250*Math.PI/180*1000));
  }
  const bounty=match.events.find(row=>row.kind==="bountyGold"&&row.target===target.id);
  assert(bounty&&bounty.recipient===attacker.id&&bounty.gold>=def.bountyMin&&bounty.gold<=def.bountyMax);
  const passive=defender.gold-enemyGold;
  assert.equal(attacker.gold-oldGold,bounty.gold+passive);
  assert.equal(partner.gold-partnerGold,passive);
  assert.equal(attacker.xp-oldXp,Math.floor(def.experience/2));
  assert.equal(partner.xp-partnerXp,Math.floor(def.experience/2));
  assert.equal(match.destructibles.releaseBuilding(target),false);
  assert(def.pathingCells.every(([index,mask])=>(match.nav.cells[index]&mask)===0));
  replay(match,6);
  return {checksum:match.checksum(),bounty:bounty.gold,sequence:corpse.sequence};
 });
 run("Private room, temporary obstacle, full topology recomposition and actual movement",()=>{
  const match=fixture(),independent=fixture(),target=building(match,"IK0"),hero=match.hero(0),x=target.x/256,y=target.y/256;
  const baseline=sha(match.nav.cells);
  assert(!match.nav.walkable(x,y));
  const wall=data.abilities.A0SK.wall;
  const blocker=match.destructibles.createTemporary(wall,{source:hero.id,...worldPoint(x,y),facingMilliDegrees:270000,scaleBasisPoints:5000,variation:0,durationMs:8000});
  const epoch=match.destructibles.epoch;
  assert(match.killNoReward(hero,target,"base-building-path-test"));
  assert.equal(match.nav.epoch,epoch+1);
  assert.equal(match.destructibles.releaseBuilding(target),false);
  assert(!match.nav.walkable(x,y));
  const restored=peer(match);
  for(const m of [match,restored]){
   assert(m.destructibles.removeTemporary(blocker));
   assert(m.nav.walkable(x,y));
   assert.equal(m.nav.epoch,epoch+2);
  }
  assert.deepEqual(match.nav.cells,restored.nav.cells);
  assert.equal(match.checksum(),restored.checksum());
  assert.equal(sha(independent.nav.cells),baseline);
  assert(!independent.nav.walkable(x,y));
  position(match,hero,target,224);
  send(match,hero.actor,"move",{x,y});
  replay(match,25);
  assert(Math.hypot(hero.x-target.x,hero.y-target.y)<40*256);
  assert.equal(match.destructibles.releaseBuilding(hero),false);
  const second=match.destructibles.createTemporary(wall,{source:hero.id,...worldPoint(x,y),facingMilliDegrees:270000,scaleBasisPoints:5000,variation:0,durationMs:1000});
  assert(second>blocker&&!match.nav.walkable(x,y));
  replay(match,20);
  assert(match.nav.walkable(x,y));
  return {checksum:match.checksum(),epochs:match.destructibles.epoch};
 });
 run("All additional buildings clear only their own cells and restart restores the original map",()=>{
  const match=fixture(),expected=grid.slice(16);
  for(const unit of buildings(match)){
   for(const [index,mask]of match.blueprint(unit).pathingCells)expected[index]&=~mask;
   assert(match.killNoReward(match.hero(1-unit.team),unit,"base-building-all"));
  }
  assert.equal(match.destructibles.epoch,30);
  assert.deepEqual(match.nav.cells,expected);
  for(const index of [205136,205137,205648,205649,194912,194913,195424,195425])assert.equal(match.nav.cells[index],202);
  assert.equal(expected.reduce((count,value,i)=>count+Number(Boolean(grid[i+16]&2)&&!(value&2)),0),1296);
  replay(match,20);
  const ancient=match.structures.find(u=>u.team===0&&u.role==="ancient");
  unlockAfterDestruction(match);
  match.damage(match.hero(1),ancient,ancient.hp+100,"pure");
  assert.equal(match.phase,"ended");
  send(match,0,"restart");
  assert.equal(match.phase,"picking");
  assert.equal(match.nav.epoch,0);
  assert.deepEqual(match.nav.cells,grid.subarray(16));
  return {released:1296,remainingOriginalTerrain:8};
 });
 function unlockAfterDestruction(match){
  for(const tower of [...towers(match,0,"middle"),...towers(match,0,"base")])match.damage(match.hero(1),tower,tower.hp+100,"pure");
 }
 assert.equal(staticHash,sha(JSON.stringify(data.structures)));
 assert.deepEqual(grid,original);
 assert.equal(report.failures.length,0,JSON.stringify(report.failures));
 report.passed=true;
}finally{
 await writeFile(new URL(candidate?"match-candidate.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,frames:report.frames,maxOperationBytes:report.maxOperationBytes,operations:report.operations}));
