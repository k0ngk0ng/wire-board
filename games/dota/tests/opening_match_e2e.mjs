import assert from "node:assert/strict";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {setupModes}from "../shared/setup-modes.mjs";
import {solarTimeAt}from "../shared/solar-clock.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/opening/",base);
await mkdir(out,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const sha=value=>createHash("sha256").update(value).digest("hex");
const report={passed:false,ruleVersion,combat:sha(raw),cases:[],commands:0,largest:0,checkpoints:0,failures:[]};
const open=(selection="ap",playerTeams=[0,1],easy=false)=>DotaMatch.open(grid,data,"duel",{selection,playerTeams,easy,roomSeed:6789,preparationSeconds:0});
const count=(m,kind)=>[...m.units.values()].filter(unit=>unit.kind===kind&&unit.hp>0).length;
const events=(m,kind)=>m.events.filter(e=>e.kind===kind);
const horn=m=>events(m,"skillSound").filter(e=>e.key==="openingHorn");
function advance(m,at){
 assert(at>=m.frame,at+" before "+m.frame);
 m.advance(at-m.frame);
 assert.equal(m.frame,at);
}
function send(m,actor,type,fields={},expected=true){
 const seq=m.sequences[actor]+1;
 const packet=encodeOperation({actor,type,frame:m.frame+1,sequence:seq,...fields});
 report.largest=Math.max(report.largest,packet.byteLength);report.commands++;
 assert.equal(m.apply(decodeOperation(packet)),expected,type+" at "+m.frame);
 assert.equal(m.sequences[actor],expected?seq:seq-1);
}
function resume(m,frames){
 const state=JSON.stringify(m.checkpoint()),copy=new DotaMatch(grid,data,m.mode);
 copy.restore(JSON.parse(state));
 assert.equal(m.checksum(),copy.checksum());
 for(let i=0;i<frames;i++){m.advance();copy.advance();assert.equal(m.checksum(),copy.checksum(),"diverged at "+m.frame);}
 report.checkpoints++;
 return copy;
}
function test(name,check){
 try{const result=check();report.cases.push({name,...result});}
 catch(error){report.failures.push({name,error:error.stack});}
}
const sven=heroes.indexOf("sven"),sniper=heroes.indexOf("sniper");
try{
 assert.equal(typeof DotaMatch.open,"function");
 const {openingGold,openingSeconds}=await import("../shared/opening.mjs");
 test("original AP stock, independent control, no income before waves and shared tavern sight",()=>{
  const m=open("ap",[0,1,0,1,0,1,0,1,0,1]),atTavern=()=>m.vision.stateAt(0,-6976*256,6784*256);
  assert.equal(openingGold(m,0),875);assert.equal(atTavern(),2);
  assert.equal(count(m,"roshan"),1);
  advance(m,299);send(m,0,"pick",{arg:sven},false);assert(!setupModes.allowPick(m,0,sven));
  advance(m,300);assert(setupModes.allowPick(m,0,sven));send(m,0,"pick",{arg:sven});m.advance();
  const hero=m.hero(0);assert.equal(hero.gold,625);assert.equal(m.wave,0);assert.equal(atTavern(),2);
  send(m,1,"pick",{arg:sven},false);
  send(m,0,"buy",{arg:m.itemIds.indexOf("I02O")});m.advance();
  assert.equal(hero.gold,175);assert(hero.bag.includes(m.itemIds.indexOf("I02O")));
  send(m,0,"learn",{arg:0});m.advance();assert.equal(hero.skills[0],1);
  const x=hero.x;
  send(m,0,"move",{x:-6200,y:-6400});send(m,0,"move",{x:-6000,y:-6250,queue:true});
  resume(m,20);
  assert(hero.x>x);assert.equal(hero.gold,175);assert.equal(m.phase,"picking");
  for(const actor of [2,4,6,8]){send(m,actor,"pick",{arg:setupModes.choices(m,actor)[0]});m.advance();}
  m.advance(4);
  assert.equal(atTavern(),1);assert.equal(m.vision.stateAt(1,-6976*256,6784*256),2);
  return {gold:hero.gold,frame:m.frame};
 });
 test("AP deduction edges, horn, first wave with a vacant first seat and late pick",()=>{
  const m=open();
  assert.equal(m.draft.opening.waveAt,3020);
  advance(m,300);send(m,1,"pick",{arg:sniper});m.advance();
  assert.equal(openingGold(m,1),4125);assert.equal(count(m,"creep"),0);
  advance(m,1520);assert.equal(openingSeconds(m),75);assert.equal(openingGold(m,0),4375);
  advance(m,1539);assert.equal(openingGold(m,0),4375);
  resume(m,1);assert.equal(openingGold(m,0),4374);
  advance(m,1541);assert.equal(openingGold(m,0),4374);
  advance(m,2784);assert.equal(horn(m).length,0);
  const copy=resume(m,1);
  assert.equal(horn(m).length,1);assert.equal(horn(copy).length,1);assert.equal(horn(m)[0].frame,2785);
  assert.equal(horn(resume(m,1)).length,0);
  advance(m,2999);assert.equal(openingGold(m,0),4302);
  advance(m,3000);assert.equal(openingGold(m,0),4301);
  advance(m,3019);assert.equal(m.wave,0);assert.equal(m.drops.length,0);
  assert.equal(m.hero(1).gold,4125);assert.equal(solarTimeAt(m),4815);
  const unlocks=m.structures.filter(unit=>data.rules.buildingProtection.firstWaveUnlocks.includes(unit.key));
  assert.equal(unlocks.length,6);assert(unlocks.every(u=>u.invulnerable));
  resume(m,1);assert.equal(m.wave,1);assert.equal(count(m,"creep"),24);assert.equal(solarTimeAt(m),2400);
  assert(unlocks.every(u=>!u.invulnerable));assert.equal(openingSeconds(m),0);
  assert.deepEqual(m.drops.map(item=>item.itemId),["I0RC","I0RC"]);
  assert.equal(openingGold(m,0),4301);assert.equal(m.hero(1).gold,4125);
  advance(m,3023);assert.equal(openingGold(m,0),4301);
  resume(m,1);assert.equal(openingGold(m,0),4302);assert.equal(m.hero(1).gold,4126);
  send(m,0,"pick",{arg:sven});m.advance();assert.equal(m.hero(0).gold,4052);assert.equal(m.wave,1);
  assert.equal(m.drops.length,2);assert.equal(m.phase,"playing");
  advance(m,3619);assert.equal(count(m,"neutral"),0);assert.equal(m.wave,1);
  resume(m,1);assert.equal(m.wave,2);assert(count(m,"neutral")>0);assert.equal(openingSeconds(m),30);
  advance(m,5419);assert.equal(m.wave,4);const prior=m.drops.map(item=>item.id);
  resume(m,1);assert.equal(m.wave,5);assert.equal(m.drops.length,2);assert(m.drops.every(d=>!prior.includes(d.id)));
  return {at:m.frame,waves:m.wave,lateGold:m.hero(0).gold};
 });
 test("AR initial slot gaps, restored draws, no manual override, independent restart",()=>{
  const m=open("ar",[1,0]);
  const slots=m.draft.slots;
  assert.equal(m.phase,"picking");assert(m.players.every(v=>!v));
  send(m,1,"pick",{arg:slots[1][0]},false);
  m.advance(9);assert(!m.hero(1));resume(m,1);assert.equal(m.hero(1).key,heroes[slots[1][0]]);
  advance(m,59);assert(!m.hero(0));resume(m,1);assert.equal(m.hero(0).key,heroes[slots[0][0]]);
  assert(m.players.every(h=>h.gold===4375));assert.equal(m.phase,"playing");assert.equal(m.wave,0);
  const first=m.draft.slots;
  m.phase="ended";m.winner=0;send(m,0,"restart");m.advance();
  assert.equal(m.draft.opening.waveAt,m.frame+1820);assert.notDeepEqual(m.draft.slots,first);
  assert(m.players.every(v=>!v));resume(m,10);assert(m.hero(1));assert(!m.hero(0));
  return {slots,round:m.round};
 });
 test("AR cycles through the original ten seats",()=>{
  const m=open("ar",[1,0,1,0,1,0,1,0,1,0]);
  for(const [index,actor]of [1,3,5,7,9,0,2,4,6,8].entries()){
   advance(m,(index+1)*10-1);assert.equal(m.hero(actor),null);
   resume(m,1);assert.equal(m.hero(actor).gold,875);
   assert.equal(m.players.filter(Boolean).length,index+1);
  }
  assert.equal(new Set(m.players.map(v=>v.key)).size,10);
  return {seats:events(m,"pick").map(e=>e.source)};
 });
 for(const [mode,first,cost]of [["ap",3020,250],["normal",2120,75],["sd",2420,250],["ar",1820,0]]){
  test(mode+" selects and activates at the map clock",()=>{
   const m=open(mode,[0,1],true);
   assert.equal(m.draft.opening.waveAt,first);
   if(mode!=="ar"){
    if(mode!=="sd"){m.advance(299);assert(!setupModes.choices(m,0).length);m.advance();}
    for(let actor=0;actor<2;actor++)send(m,actor,"pick",{arg:setupModes.choices(m,actor)[actor]});
    m.advance();
   }else m.advance(60);
   assert.equal(m.phase,"playing");assert.equal(m.wave,0);assert(m.players.every(h=>h.gold===4375-cost));
   advance(m,first-1);assert.equal(m.wave,0);assert.equal(m.drops.length,0);
   assert(m.players.every(h=>h.gold===4375-cost));resume(m,1);
   assert.equal(m.wave,1);assert.equal(m.drops.length,2);
   assert.equal(solarTimeAt(m),2400);
   const next=(Math.floor(first/12)+1)*12;
   advance(m,next-1);assert(m.players.every(h=>h.gold===4375-cost));
   resume(m,1);assert(m.players.every(h=>h.gold===4377-cost));
   return {first,next,clock:openingSeconds(m)};
  });
 }
 test("an entirely unpicked match does not freeze the world or lose runes",()=>{
  const m=open("sd");advance(m,2419);assert.equal(m.wave,0);resume(m,2);
  assert.equal(m.wave,1);assert.equal(m.drops.length,2);assert(m.players.every(v=>!v));
  assert.equal(setupModes.choices(m,1).length,3);
  return {first:m.draft.opening.waveAt};
 });
 assert(report.largest<=20);report.passed=!report.failures.length;
}catch(error){report.error=error.stack;}
await writeFile(new URL("match.json",out),JSON.stringify(report,null,2));
console.log(JSON.stringify(report));
assert(report.passed);
