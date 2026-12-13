import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {fixed}from "../shared/navigation.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/sven-bolt/",base);
await mkdir(out,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",base));
const data=JSON.parse(raw);
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const report={passed:false,nativeRuntimeObserved:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),operations:0,maxOperationBytes:0,restores:0,replayedFrames:0,cases:[],failures:[]};
const allowedAncients=["n004","n01G","n01C","n018","e00K","e00I","e00L","e01J"];
const indicators=["B0BI","BNss","B0EV"];
const bolt=m=>m.effects.find(e=>e.ability==="A190");
const impacts=m=>m.events.filter(e=>e.kind==="impact"&&e.source===m.hero(0).id&&e.skill===0);

function test(name,exercise){
 try{report.cases.push({name,...exercise()});}
 catch(error){report.failures.push({name,error:error.stack.slice(0,1100)});}
}

function send(m,actor,type,fields={}){
 const packet=encodeOperation({actor,type,frame:m.frame+1,sequence:m.sequences[actor]+1,...fields});
 report.maxOperationBytes=Math.max(report.maxOperationBytes,packet.byteLength);
 assert(m.apply(decodeOperation(packet)));
 report.operations++;
 m.advance();
 return !m.events.some(e=>e.frame===m.frame&&e.actor===actor&&e.kind==="rejected");
}

function fixture(rank=1,gap=350*fixed){
 const m=new DotaMatch(grid,data,"duel");
 for(const [i,key]of ["sven","sniper"].entries())assert(send(m,i,"pick",{arg:heroes.indexOf(key)}));
 const source=m.hero(0),target=m.hero(1);
 for(const unit of m.units.values())if(unit.kind!=="hero")unit.hp=0;
 for(const unit of [source,target]){
  m.giveExperience(unit,15200);
  Object.assign(unit,worldPoint(-960,832),{hp:unit.maxHp,mana:unit.maxMana,idleAggro:false,nextAttack:100000,order:{type:"hold"}});
 }
 target.x+=gap;
 m.unitBodies.invalidate();
 m.vision.update(m,true);
 for(let n=0;n<rank;n++)assert(send(m,0,"learn",{arg:0}));
 return {m,source,target};
}

function spawn({m,target},dx=0,dy=0,fields={},owner=target){
 const definition={...data.creeps.scourge.melee,hp:1000,...fields};
 const u=m.spawnSummoned(owner,definition,[target.x/fixed,target.y/fixed]);
 Object.assign(u,{x:target.x+dx,y:target.y+dy,idleAggro:false,nextAttack:100000});
 m.unitBodies.invalidate();
 return u;
}

function launch({m,source,target}){
 const frame=m.frame,mana=source.mana;
 assert(send(m,0,"cast",{arg:0,target:target.id}));
 assert.equal(source.windup?.at,frame+7);
 m.advance(5);
 assert.equal(source.mana,mana);
 assert.equal(source.cooldowns[0],0);
 assert(!bolt(m));
 m.advance();
 const hit=bolt(m);
 assert(hit);
 assert.equal(hit.begin,m.frame);
 assert.equal(hit.stepMs,35);
 assert.equal(hit.speed,1000);
 assert.equal(hit.target,target.id);
 assert.equal(source.cooldowns[0],m.frame+260);
 assert.equal(mana-source.mana,14000);
 assert.equal(target.stunUntil,0);
 return hit;
}

function replay(m,count){
 const copy=new DotaMatch(grid,data,"duel");
 copy.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.equal(copy.events.length,0);
 assert.equal(copy.checksum(),m.checksum());
 report.restores++;
 for(let n=0;n<count;n++){
  const cursor=m.eventId;
  m.advance();
  copy.advance();
  assert.equal(copy.checksum(),m.checksum());
  assert.deepEqual(copy.events.filter(e=>e.n>cursor),m.events.filter(e=>e.n>cursor));
  report.replayedFrames++;
 }
 assert.deepEqual(copy.effects,m.effects);
}

function outcome(m,unit){
 return {damage:unit.maxHp-unit.hp,stunFrames:Math.max(0,unit.stunUntil-m.frame)};
}

function expect(m,unit,damage,stunFrames){
 assert.deepEqual(outcome(m,unit),{damage,stunFrames},unit.key+" "+unit.id);
 if(stunFrames)assert.equal(unit.stunBuff,"BPSE");
}

test("source-derived A190 fields",()=>{
 const profile=data.abilities.A190.stormBolt;
 assert(profile,"A190 lacks the original T03/SU3/SQ3/SP3 profile");
 assert.deepEqual(profile.allowedAncientTypes,allowedAncients);
 assert.deepEqual([profile.excludedMarker,profile.periodMs,profile.dodgeKey,profile.dodgeMs],["A04R",35,4422,200]);
 assert.deepEqual(profile.blockBuffs,indicators);
 assert(profile.stunTargets.includes("organic"));
 assert.equal(profile.damageProfile.damageType,"DAMAGE_TYPE_FIRE");
});

for(const rank of [1,2,3,4])test("rank "+rank+" windup, projectile clock, damage and exact stun deadline",()=>{
 const setup=fixture(rank),{m,target}=setup;
 const shot=launch(setup);
 const start=shot.begin;
 replay(m,1);
 assert.deepEqual([bolt(m).x,bolt(m).y,bolt(m).travelMs],[(-960+35)*fixed,832*fixed,15]);
 replay(m,5);
 expect(m,target,0,0);
 assert(bolt(m));
 replay(m,1);
 assert(!bolt(m));
 assert.equal(impacts(m).length,1);
 assert.equal(impacts(m)[0].frame,start+7);
 expect(m,target,[0,7500,13125,18750,24375][rank],40);
 const observed=outcome(m,target);
 const x=target.x;
 assert(send(m,1,"move",{x:-300,y:832}));
 replay(m,38);
 assert.equal(target.x,x);
 assert.equal(target.stunUntil,m.frame+1);
 replay(m,1);
 assert.notEqual(target.x,x);
 return {rank,start,impact:start+7,...observed};
});

for(const [gap,frames]of [[70*fixed-1,1],[70*fixed,1],[70*fixed+1,2],[600*fixed,12]])test("arrival at fixed distance "+gap,()=>{
 const setup=fixture(1,gap),{m,target}=setup;
 const {begin}=launch(setup);
 m.advance(frames-1);
 assert(bolt(m));
 expect(m,target,0,0);
 m.advance();
 expect(m,target,7500,40);
 assert.equal(impacts(m)[0].frame,begin+frames);
 return {gap,frames};
});

test("the flying hammer keeps the rank at release and follows a moving target",()=>{
 const setup=fixture(),{m,target}=setup;
 const oldNeighbor=spawn(setup,-180*fixed),newNeighbor=spawn(setup,0,500*fixed);
 launch(setup);
 assert(send(m,0,"learn",{arg:0}));
 target.y+=500*fixed;
 m.advance(2);
 assert(bolt(m).y>832*fixed);
 for(let i=0;i<22&&bolt(m);i++)m.advance();
 assert.equal(impacts(m).length,1);
 expect(m,target,7500,40);
 expect(m,oldNeighbor,0,0);
 expect(m,newNeighbor,10000,40);
});

test("admission, invalidated windup and cancellation spend nothing",()=>{
 const setup=fixture(0),{m,source,target}=setup;
 const mana=source.mana;
 assert(!m.canCast(source,0,target));
 assert(send(m,0,"learn",{arg:0}));
 source.mana=13999;
 assert(!m.canCast(source,0,target));
 source.mana=mana;
 for(const property of ["magicImmune","invulnerable","mechanical","ward"]){
  target[property]=true;
  assert(!m.canCast(source,0,target),property);
  delete target[property];
 }
 const ally=spawn(setup,0,0,{},source);
 const locust=spawn(setup,0,0,{nativeAbilityIds:["Aloc"]});
 const flyer=spawn(setup,0,0,{targetTypes:["air"],movementType:"fly"});
 const tower=m.structures.find(u=>u.team===1&&u.role==="tower");
 Object.assign(tower,{hp:tower.maxHp,x:target.x,y:target.y,nextAttack:100000});
 m.vision.update(m,true);
 for(const unit of [ally,tower,locust])assert(!m.canCast(source,0,unit));
 assert(m.canCast(source,0,flyer));
 target.magicImmune=true;
 assert(!send(m,0,"cast",{arg:0,target:target.id}));
 delete target.magicImmune;
 assert(send(m,0,"cast",{arg:0,target:target.id}));
 target.magicImmune=true;
 m.advance(6);
 delete target.magicImmune;
 assert(send(m,0,"cast",{arg:0,target:target.id}));
 assert(send(m,0,"stop"));
 m.advance(8);
 assert.equal(source.mana,mana);
 assert.equal(source.cooldowns[0],0);
 assert(!bolt(m));
 assert.equal(impacts(m).length,0);
});

test("SQ3 measures squared center distance at the 280 boundary",()=>{
 const setup=fixture(),{m}=setup;
 const samples=[];
 for(const delta of [-1,0,1]){
  samples.push([spawn(setup,280*fixed+delta),delta]);
  samples.push([spawn(setup,-168*fixed,224*fixed+delta),delta]);
 }
 launch(setup);
 m.advance(7);
 for(const [u,delta]of samples)expect(m,u,delta>0?0:10000,delta>0?0:40);
 return {samples:samples.length};
});

test("A04R excludes both original siege units and runtime markers",()=>{
 const setup=fixture(),{m,source,target}=setup;
 const catapults=[data.creeps.sentinel.siege,data.creeps.scourge.siege].map(definition=>spawn(setup,100*fixed,0,definition));
 const withMarker=spawn(setup),withoutMarker=spawn(setup,0,0,{nativeAbilityIds:["A04R"]});
 withMarker.nativeAbilities=["A04R"];
 withoutMarker.removedNativeAbilities=["A04R"];
 const friend=spawn(setup,20*fixed,0,{},source);
 const dead=spawn(setup);
 dead.hp=0;
 launch(setup);
 target.nativeAbilities=["A04R"];
 replay(m,7);
 expect(m,target,7500,40);
 for(const u of [...catapults,withMarker,friend])expect(m,u,0,0);
 assert.equal(dead.stunUntil,0);
 expect(m,withoutMarker,10000,40);
});

test("CA1 excludes ordinary ancients, CI1 allows each original exception",()=>{
 const setup=fixture(),{m,target}=setup;
 const allowed=allowedAncients.map(id=>spawn(setup,0,0,{id,unitTypes:["ancient"]}));
 const ancient=spawn(setup,0,0,{unitTypes:["ancient"]}),promoted=spawn(setup);
 promoted.ancient=true;
 launch(setup);
 target.ancient=true;
 m.advance(7);
 for(const u of allowed)expect(m,u,10000,40);
 expect(m,target,7500,40);
 expect(m,ancient,0,0);
 expect(m,promoted,0,0);
});

test("A0X6 rejects non-organic recipients independently from P6I damage",()=>{
 const setup=fixture(),{m}=setup;
 const machine=spawn(setup,0,0,{unitTypes:["mechanical"]});
 const changed=spawn(setup),ward=spawn(setup,0,0,{targetTypes:["ward"]});
 changed.mechanical=true;
 const air=spawn(setup,0,0,{targetTypes:["air"],movementType:"fly"});
 const locust=spawn(setup,0,0,{nativeAbilityIds:["Aloc"]});
 launch(setup);
 replay(m,7);
 for(const u of [machine,changed,ward])expect(m,u,10000,0);
 expect(m,air,10000,40);
 expect(m,locust,0,0);
});

for(const mode of ["magicImmune","invulnerable","dead","invisible","caster-dead"])test(mode+" after release leaves splash independent",()=>{
 const setup=fixture(),{m,source,target}=setup;
 const splash=spawn(setup,60*fixed),immune=spawn(setup,-60*fixed),protectedUnit=spawn(setup,100*fixed);
 immune.magicImmune=true;
 protectedUnit.invulnerable=true;
 launch(setup);
 if(mode==="dead")m.damage(source,target,target.hp,"pure");
 else if(mode==="caster-dead")m.damage(target,source,source.hp,"pure");
 else target[mode]=true;
 replay(m,7);
 expect(m,splash,10000,40);
 for(const u of [immune,protectedUnit])expect(m,u,0,0);
 if(mode==="dead"){assert.equal(target.hp,0);assert.equal(target.stunUntil,0);}
 else if(mode==="invisible"||mode==="caster-dead")expect(m,target,7500,40);
 else expect(m,target,0,0);
 assert.equal(impacts(m).length,1);
 if(mode==="caster-dead")assert.equal(source.hp,0);
});

for(const marker of indicators)test("NNI "+marker+" only at release suppresses the whole explosion",()=>{
 const setup=fixture(),{m,target}=setup;
 const neighbor=spawn(setup);
 target.nativeBuffs=[marker];
 launch(setup);
 target.nativeBuffs=[];
 assert.equal(m.events.filter(e=>e.kind==="spellBlock"&&e.buff===marker).length,1);
 replay(m,6);
 assert(bolt(m));
 replay(m,1);
 assert(!bolt(m));
 expect(m,target,0,0);
 expect(m,neighbor,0,0);
 assert.equal(impacts(m).length,0);
});

test("new spell block and expired dodge marker cannot retroactively block",()=>{
 const setup=fixture(),{m,target}=setup;
 launch(setup);
 target.nativeBuffs=["B0BI"];
 target.skillState.nativeIntegers={4422:2};
 replay(m,7);
 expect(m,target,7500,40);
 assert.equal(impacts(m).length,1);
});

for(const mode of ["hero","unit","generation"])test(mode+" dodge is latched until flight cleanup",()=>{
 const setup=fixture();
 if(mode==="unit")setup.target=spawn(setup);
 const {m,target}=setup;
 const splash=spawn(setup);
 m.vision.update(m,true);
 launch(setup);
 m.advance();
 const state=mode==="hero"?target.skillState:target;
 if(mode==="generation")m.disjoint(target);
 else state.nativeIntegers={4422:1};
 m.advance();
 assert(bolt(m));
 assert(bolt(m).blocked);
 if(mode!=="generation")state.nativeIntegers[4422]=2;
 replay(m,4);
 assert(bolt(m));
 replay(m,1);
 assert(!bolt(m));
 expect(m,target,0,0);
 expect(m,splash,0,0);
 assert.equal(impacts(m).length,0);
});

test("preexisting 4422 is sampled after launch",()=>{
 const setup=fixture(),{m,target}=setup;
 target.skillState.nativeIntegers={4422:1};
 launch(setup);
 m.advance();
 target.skillState.nativeIntegers[4422]=2;
 replay(m,6);
 expect(m,target,0,0);
 assert.equal(impacts(m).length,0);
});

test("interrupts attack, spell and teleport windups and preserves longer stuns",()=>{
 for(const order of ["attack","groundCast","teleport","longer"]){
  const setup=fixture(),{m,source,target}=setup;
  if(order==="groundCast")assert(send(m,1,"learn",{arg:0}));
  launch(setup);
  m.advance(5);
  if(order==="attack"){
   target.nextAttack=0;
   assert(send(m,1,"attack",{target:source.id}));
   assert.equal(target.windup?.type,"attack");
  }else if(order==="groundCast"){
   assert(send(m,1,"groundCast",{arg:0,x:-960,y:832}));
   assert.equal(target.windup?.type,"groundCast");
  }else if(order==="teleport"){
   const teleport=Object.values(data.itemCatalog).find(item=>item.active?.type==="teleport");
   const building=m.structures.find(u=>u.team===1&&u.role==="ancient");
   building.hp=building.maxHp;
   target.inventory[0]=m.itemRules.newEntry(teleport.id,1);
   m.syncInventory(target);
   assert(send(m,1,"usePoint",{arg:0,x:6000,y:6000}));
   assert(target.teleport);
  }else{
   target.stunUntil=m.frame+92;
   m.advance();
  }
  m.advance();
  assert.equal(target.windup,null);
  assert.equal(target.teleport,undefined);
  assert.equal(target.stunUntil,m.frame+(order==="longer"?90:40));
  assert(!m.canCast(target,0));
 }
});

report.passed=report.failures.length===0&&report.maxOperationBytes<=20;
await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({...report,cases:report.cases.length,failures:report.failures.map(row=>row.name)}));
if(!report.passed)process.exitCode=1;
