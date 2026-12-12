import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {NeutralCamps}from "../shared/neutral-camps.mjs";
import {applyStun}from "../shared/status.mjs";
import {fixed}from "../shared/navigation.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/roshan-leash/",base);
const candidate=process.argv.includes("--candidate");
const report={passed:false,candidate,ruleVersion,nativeRuntimeObserved:false,scope:"Decoded timed AP and legacy match inputs, full walk from base, combat, retreat, JASS region checks, controls and JSON replay",cases:[],failures:[],operations:0,maxOperationBytes:0,replayFrames:0};
await mkdir(out,{recursive:true});
const sha=raw=>createHash("sha256").update(raw).digest("hex");
try{
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 if(candidate){
  const extra=await readFile(new URL("data.json",out));
  data.roshan=JSON.parse(extra);
  report.fixtureSha256=sha(extra);
 }
 Object.assign(report,{combatSha256:sha(raw),pathingSha256:sha(grid)});
 const def=data.roshan,before=sha(JSON.stringify(def));
 const [homeX,homeY]=def.spawn.map(value=>value*fixed);
 const boss=match=>[...match.units.values()].find(unit=>unit.kind==="roshan"&&unit.hp>0);
 const gap=(a,b)=>Math.round(Math.hypot(a.x-b.x,a.y-b.y));
 const home={x:homeX,y:homeY};
 assert.equal(def.acquireRange,150);
 assert.equal(def.guardDistance,600);
 assert.equal(def.maxGuardDistance,600);
 assert.equal(def.guardReturnMs,3000);
 assert.equal(def.attackRegions.length,9);
 function run(name,work){
  try{report.cases.push({name,...work()});}
  catch(error){report.failures.push({name,error:error.message,at:String(error.stack).split("\n").filter(line=>line.includes("roshan_leash_match")).slice(0,2)});}
 }
 function send(match,actor,type,fields={}){
  const payload=encodeOperation({type,actor,frame:match.frame+1,sequence:match.sequences[actor]+1,...fields});
  assert(payload.byteLength<=20);
  report.maxOperationBytes=Math.max(report.maxOperationBytes,payload.byteLength);
  report.operations++;
  assert(match.apply(decodeOperation(payload)));
  match.advance();
  assert(!match.events.some(event=>event.frame===match.frame&&event.actor===actor&&event.kind==="rejected"),type);
 }
 function setup(timed=false,key="sven"){
  const teams=timed?[0,0,0,0,0,1,1,1,1,1]:[0,1];
  const match=timed?DotaMatch.open(grid,data,"duel",{selection:"ap",preparationSeconds:0,playerTeams:teams}):new DotaMatch(grid,data,"duel");
  if(timed)match.advance(match.draft.opening.stockAt);
  const keys=[key,"lina","razor","axe","zeus","kunkka","riki","huskar","pudge","trollWarlord"];
  for(let i=0;i<teams.length;i++)send(match,i,"pick",{arg:heroes.indexOf(keys[i])});
  assert.equal(match.phase,"playing");
  assert.equal(match.wave,timed?0:1);
  const unit=boss(match);
  assert(unit&&unit.x===homeX&&unit.y===homeY);
  return {match,hero:match.hero(0),unit};
 }
 function replay(match){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:match.playerTeams});
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  return count=>{
   for(let index=0;index<count;index++){
    match.advance();
    peer.advance();
    assert.equal(peer.checksum(),match.checksum());
    assert.deepEqual(peer.neutrals.state.roshan,match.neutrals.state.roshan);
    const left=boss(match),right=boss(peer);
    assert.deepEqual([left.x,left.y,left.target,left.action],[right.x,right.y,right.target,right.action]);
    report.replayFrames++;
   }
  };
 }
 function place(match,unit,x,y=homeY){
  assert(match.forcePosition(unit,x,y));
  match.clearOrder(unit);
  if(unit.kind==="hero")unit.idleAggro=false;
  match.vision.update(match,true);
 }
 for(const timed of [true,false])run("Sven ordinary walk, attack and pull "+(timed?"AP 5v5":"immediate duel"),()=>{
  const {match,hero,unit}=setup(timed);
  const target={x:4050,y:-2288},exit={x:2720,y:-2288};
  const origin=[hero.x/fixed,hero.y/fixed];
  send(match,0,"move",target);
  let acquiredAt=0,firstGap=0;
  for(let i=0;i<1250;i++){
   const previous=gap(hero,unit);
   match.advance();
   if(!acquiredAt&&unit.target===hero.id){
    acquiredAt=match.frame;
    firstGap=Math.min(previous,gap(hero,unit));
   }
   if(hero.x===target.x*fixed&&hero.y===target.y*fixed)break;
  }
  assert.deepEqual([hero.x,hero.y],[target.x*fixed,target.y*fixed]);
  if(!acquiredAt){
   for(let i=0;i<6&&!acquiredAt;i++){
    match.advance();
    if(unit.target===hero.id){acquiredAt=match.frame;firstGap=gap(hero,unit);}
   }
  }
  assert.equal(hero.hp>0,true);
  assert(acquiredAt>0);
  const start=match.frame,oldHp=unit.hp;
  send(match,0,"attack",{target:unit.id});
  for(let i=0;i<40&&unit.hp>=oldHp;i++)match.advance();
  assert(unit.hp<oldHp);
  assert(match.events.some(event=>event.kind==="strike"&&event.source===hero.id&&event.target===unit.id&&event.frame>=start));
  send(match,0,"move",exit);
  const advance=replay(match),samples=[];
  let farthest=0,turned=0,returned=0,largestStep=0,stepCount=0;
  for(let i=0;i<205;i++){
   const old={x:unit.x,y:unit.y};
   advance(1);
   const distance=gap(home,unit);
   largestStep=Math.max(largestStep,gap(old,unit));
   if(distance)stepCount++;
   farthest=Math.max(farthest,distance);
   if(farthest>250*fixed&&unit.target===0&&distance<farthest&&!turned)turned=match.frame;
   if(turned&&distance===0&&!returned)returned=match.frame;
   if(i%5===0)samples.push([match.frame,hero.x,hero.y,unit.x,unit.y,unit.target,unit.hp]);
  }
  const details={timed,origin,acquiredAt,firstGap,attackFrame:start,farthest,turned,returned,largestStep,stepCount,heroLife:hero.hp,unitLife:unit.hp,checksum:match.checksum(),samples};
  report[timed?"timedPull":"immediatePull"]=details;
  assert(firstGap<=150*fixed,"Roshan acquired too early at fixed256 distance "+firstGap);
  assert(farthest>250*fixed&&farthest<=600*fixed,"Roshan exceeded guard distance "+farthest);
  assert(turned>0&&returned>turned&&stepCount>15,"Roshan did not turn back and walk home");
  assert(largestStep<=14*fixed,"Ordinary guard pursuit must return by walking");
  assert.equal(unit.target,0);
  assert.equal(unit.windup,null);
  assert.equal(gap(home,unit),0);
  assert(hero.hp>0&&gap(home,hero)>1000*fixed);
  if(timed)assert.equal(match.wave,0);
  return {acquiredAt,firstGap,farthest,turned,returned,largestStep,stepCount};
 });
 run("Fixed point acquire distance equals 150 and neighbors",()=>{
  const points=[];
  for(const delta of [1,0,-1]){
   const {match,hero,unit}=setup();
   place(match,hero,homeX-150*fixed-delta);
   match.advance(6);
   assert.equal(unit.target,delta>0?0:hero.id);
   points.push([delta,unit.target]);
  }
  return {points};
 });
 run("Ranged hit in pit provokes retaliation and invisibility ends chase",()=>{
  const {match,hero,unit}=setup(false,"sniper");
  place(match,hero,homeX-460*fixed);
  match.advance(10);
  assert.equal(unit.target,0);
  send(match,0,"attack",{target:unit.id});
  for(let i=0;i<30&&(!unit.target||unit.x>=homeX);i++)match.advance();
  assert(unit.target===hero.id&&unit.x<homeX);
  send(match,0,"move",{x:3400,y:-2288});
  hero.invisible=true;
  replay(match)(45);
  assert.equal(unit.target,0);
  assert.equal(gap(unit,home),0);
  return {checksum:match.checksum()};
 });
 run("Guard hard limit at 600 without three extra seconds of pursuit",()=>{
  for(const delta of [-1,0,1]){
   const {match,hero,unit}=setup();
   place(match,unit,homeX-600*fixed-delta);
   place(match,hero,homeX-540*fixed);
   unit.target=hero.id;
   match.damage(hero,unit,200,"pure");
   match.advance();
   if(delta>0){
    assert.equal(unit.target,0);
    assert(!unit.windup&&unit.x>homeX-600*fixed);
   }else assert.equal(unit.target,hero.id);
  }
 });
 run("A single 270-speed step cannot cross the 600 hard guard limit",()=>{
  const {match,hero,unit}=setup();
  place(match,unit,3578*fixed);
  place(match,hero,3200*fixed);
  assert(match.vision.canSee(unit,hero,match.sight(unit)));
  unit.target=hero.id;
  match.advance();
  assert.equal(unit.target,0);
  assert(unit.x>=3578*fixed);
  replay(match)(48);
  assert.equal(gap(unit,home),0);
 });
 run("The three-second guard timer starts at the boundary and resets upon attack",()=>{
  const {match,hero,unit}=setup();
  place(match,unit,homeX-600*fixed);
  place(match,hero,homeX-540*fixed);
  unit.target=hero.id;
  match.advance(40);
  assert.equal(unit.target,hero.id);
  match.damage(hero,unit,1000,"pure");
  const advance=replay(match);
  advance(59);
  assert.equal(unit.target,hero.id);
  advance(1);
  assert.equal(unit.target,0);
  assert(unit.x>homeX-600*fixed);
 });
 run("Returning Roshan waits through stun and a sealed home, ignores renewed damage, then resumes",()=>{
  const {match,hero,unit}=setup(false,"sniper");
  place(match,unit,3744*fixed);
  place(match,hero,3648*fixed);
  hero.invisible=true;
  unit.target=hero.id;
  match.advance();
  assert.equal(unit.target,0);
  assert(unit.x>3744*fixed);
  const stoppedAt=unit.x;
  const wall=data.abilities.A0SK.wall;
  const blocker=match.destructibles.createTemporary(wall,{source:hero.id,x:homeX,y:homeY,facingMilliDegrees:270000,scaleBasisPoints:5000,variation:0,durationMs:12000});
  assert(!match.nav.walkable(homeX/fixed,homeY/fixed));
  assert(applyStun(match,unit,1000));
  hero.invisible=false;
  send(match,0,"attack",{target:unit.id});
  replay(match)(12);
  assert(match.events.some(event=>event.kind==="strike"&&event.source===hero.id&&event.target===unit.id));
  assert.equal(unit.x,stoppedAt);
  assert.equal(unit.target,0);
  send(match,0,"move",{x:3000,y:-2288});
  const advance=replay(match);
  for(let tick=0;tick<72;tick++){
   advance(1);
   assert.equal(unit.target,0);
   assert(!unit.windup);
   assert(match.nav.walkable(unit.x/fixed,unit.y/fixed),"blocked home was crossed while returning");
  }
  assert(gap(unit,home)>0);
  assert(match.destructibles.removeTemporary(blocker));
  replay(match)(65);
  assert.equal(gap(unit,home),0);
  assert.equal(unit.target,0);
 });
 run("A new fissure immediately ahead invalidates the home path before the next step",()=>{
  const {match,hero,unit}=setup();
  place(match,unit,3760*fixed);
  place(match,hero,3620*fixed);
  hero.invisible=true;
  unit.target=hero.id;
  match.advance();
  const stride=def.unit.moveSpeed*fixed/20;
  assert.equal(unit.x,3760*fixed+stride);
  const wall=data.abilities.A0SK.wall;
  match.destructibles.createTemporary(wall,{source:hero.id,x:3840*fixed,y:unit.y,facingMilliDegrees:270000,scaleBasisPoints:5000,variation:0,durationMs:12000});
  assert(match.nav.walkable(unit.x/fixed,unit.y/fixed));
  assert(!match.nav.walkable((unit.x+stride)/fixed,unit.y/fixed));
  const advance=replay(match);
  for(let step=0;step<70;step++){
   advance(1);
   assert(match.nav.walkable(unit.x/fixed,unit.y/fixed),"Roshan entered a closed cell before the reroute");
   assert.equal(unit.target,0);
  }
  assert.equal(gap(unit,home),0);
 });
 run("R60 boundary admits a normal shot only inside and delivers PZI to the attacker",()=>{
  for(const delta of [-1,0,1]){
   const {match,hero,unit}=setup(false,"sniper");
   place(match,unit,3552*fixed);
   place(match,hero,3456*fixed+delta);
   assert(applyStun(match,unit,4000));
   const prior=unit.hp;
   send(match,0,"attack",{target:unit.id});
   match.advance(12);
   const messages=match.events.filter(event=>event.kind==="interfaceError"&&event.source===hero.id);
   if(delta<0){
    assert.equal(unit.hp,prior);
    assert.equal(hero.order,null);
    assert.equal(hero.windup,null);
    assert.equal(messages.length,1);
    assert.equal(messages[0].audienceActor,hero.actor);
    assert.equal(messages[0].text,"You cannot attack Roshan from here");
    assert.equal(messages[0].lifetimeMs,2000);
    assert.deepEqual(messages[0].color,[255,255,204,0]);
    assert(match.events.some(event=>event.kind==="skillSound"&&event.key==="supportError"&&event.audienceActor===hero.actor));
   }else{
    assert(unit.hp<prior);
    assert.equal(messages.length,0);
   }
  }
 });
 run("AD2 clears attacking illusions without a reward",()=>{
  const {match,hero,unit}=setup(false,"sniper");
  place(match,hero,homeX-330*fixed);
  hero.illusion=true;
  const prior=unit.hp;
  send(match,0,"attack",{target:unit.id});
  assert.equal(hero.hp,0);
  assert.equal(unit.hp,prior);
  assert(match.events.some(event=>event.kind==="death"&&event.target===hero.id&&event.noRewards));
 });
 run("B5O B4O alternating outside flag and forced P4 return preserve HP and clear old orders",()=>{
  const {match,unit,hero}=setup();
  const x=3200*fixed;
  place(match,unit,x);
  assert(applyStun(match,unit,60000));
  const remaining=unit.maxHp-500000;
  unit.hp=remaining;
  unit.target=hero.id;
  unit.order={type:"attack",target:hero.id};
  unit.route=[[hero.x,hero.y]];
  const phase=()=>match.neutrals.state.roshan;
  assert.equal(phase().leashFlag,true);
  match.advance(199);
  assert.equal(unit.x,x);
  replay(match)(1);
  assert.equal(phase().leashFlag,false);
  assert.equal(unit.x,x);
  assert(match.forcePosition(unit,3456*fixed,homeY));
  replay(match)(200);
  assert.equal(phase().leashFlag,false);
  assert.equal(unit.x,3456*fixed);
  assert(match.forcePosition(unit,3456*fixed-1,homeY));
  match.advance(199);
  assert.equal(unit.x,3456*fixed-1);
  replay(match)(1);
  assert.equal(phase().leashFlag,true);
  assert.equal(gap(unit,home),0);
  assert.equal(unit.target,0);
  assert.equal(unit.order,null);
  assert.equal(unit.windup,null);
  assert.equal(unit.route.length,0);
  assert.equal(unit.hp,remaining+30*def.unit.hpRegenHundredths);
  assert(phase().alive);
  return {forcedAtMs:phase().nextCheckMs-def.leashCheckMs,checksum:match.checksum()};
 });
 run("Death detaches the old checker and the next lifetime starts with a fresh true flag",()=>{
  const camps=new NeutralCamps(data,{random:minimum=>minimum});
  const first=camps.advance(0,[]).find(event=>event.kind==="roshan").units[0];
  camps.attach(first.token,112);
  const outside={...first,id:112,x:3200*fixed};
  assert(!camps.advance(10000,[outside]).some(event=>event.type==="neutral-return"));
  const death=camps.kill(outside,{id:7,team:1},10001);
  assert(death.ok);
  assert(death.events.some(event=>event.type==="item-drop"&&event.x===outside.x));
  assert.equal(camps.state.roshan.nextCheckMs,null);
  const respawn=camps.state.roshan.respawnAtMs;
  const second=camps.advance(respawn,[]).find(event=>event.kind==="roshan").units[0];
  assert.notEqual(first.token,second.token);
  assert.equal(camps.state.roshan.leashFlag,true);
  camps.attach(second.token,113);
  const moved={...second,id:113,x:3200*fixed};
  assert(!camps.advance(respawn+10000,[moved]).some(event=>event.type==="neutral-return"));
  assert(camps.advance(respawn+20000,[moved]).some(event=>event.type==="neutral-return"&&event.id===113));
 });
 assert.equal(sha(JSON.stringify(def)),before);
 assert.equal(sha(grid),report.pathingSha256);
 assert.deepEqual(report.failures,[]);
 report.passed=true;
}finally{
 await writeFile(new URL(candidate?"match-candidate.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,operations:report.operations,maxOperationBytes:report.maxOperationBytes,replayFrames:report.replayFrames}));
