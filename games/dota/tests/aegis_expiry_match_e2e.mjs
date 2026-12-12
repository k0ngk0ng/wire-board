import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {fixed}from "../shared/navigation.mjs";
import {ticks}from "../shared/simulation-units.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/aegis-expiry/",base);
const sha=raw=>createHash("sha256").update(raw).digest("hex");
const quick=process.argv.includes("--quick"),candidate=process.argv.includes("--candidate");
const report={passed:false,ruleVersion,quick,candidate,nativeRuntimeObserved:false,
 scope:"Timed AP, actual weapon last hit on weakened Roshan, late item pickup, held and ground expiration, controlled vitals and respawn boundary",
 operations:[],maxOperationBytes:0,replayFrames:0,cases:[],failures:[]};
await mkdir(out,{recursive:true});
try{
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const aegis=data.roshan.aegis,item=aegis.itemId,original=sha(JSON.stringify(aegis));
 const present=hero=>hero.inventory.some(entry=>entry?.id===item);
 const state=hero=>hero.skillState?.aegisExpiry;
 const pulse=max=>Math.round(max/5);
 const life=hero=>[hero.hp,hero.mana];
 const reduce=hero=>{hero.hp=100;hero.mana=0;};
 Object.assign(report,{combatSha256:sha(raw),pathingSha256:sha(grid),item});
 function run(name,work){
  try{report.cases.push({name,...work()});}
  catch(error){report.failures.push({name,error:error.message.slice(0,400),at:String(error.stack).split("\n").filter(line=>line.includes("aegis_expiry_match")).slice(0,2)});}
 }
 function send(match,actor,type,fields={}){
  const op={type,actor,frame:match.frame+1,sequence:match.sequences[actor]+1,...fields};
  const bytes=encodeOperation(op);
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(bytes.byteLength<=20);
  report.operations.push({...op,bytes:bytes.byteLength,base64:Buffer.from(bytes).toString("base64")});
  assert(match.apply(decodeOperation(bytes)),type+" acceptance");
  match.advance();
  assert(!match.events.some(event=>event.frame===match.frame&&event.actor===actor&&event.kind==="rejected"),type+" execution");
 }
 function setup(teams=[0,1]){
  const match=DotaMatch.open(grid,data,"duel",{selection:"ap",preparationSeconds:0,playerTeams:teams});
  match.advance(match.draft.opening.stockAt);
  const keys=["sven","axe","lina","razor","zeus","kunkka","riki","huskar","pudge","trollWarlord"];
  for(let i=0;i<teams.length;i++)send(match,i,"pick",{arg:heroes.indexOf(keys[i])});
  assert.equal(match.phase,"playing");
  return match;
 }
 function place(match,unit,x,y){
  assert(match.forcePosition(unit,x*fixed,y*fixed));
  match.clearOrder(unit);
  unit.idleAggro=false;
  match.vision.update(match,true);
 }
 function restore(saved){
  const match=new DotaMatch(grid,data,"duel",{playerTeams:saved.playerTeams});
  match.restore(JSON.parse(JSON.stringify(saved)));
  return match;
 }
 function replay(match){
  const peer=restore(match.checkpoint());
  assert.equal(peer.checksum(),match.checksum());
  return count=>{
   for(let i=0;i<count;i++){
    match.advance();
    peer.advance();
    assert.equal(peer.checksum(),match.checksum(),"JSON recovery frame "+match.frame);
    assert.deepEqual(life(peer.hero(0)),life(match.hero(0)));
    assert.deepEqual(state(peer.hero(0)),state(match.hero(0)));
    report.replayFrames++;
   }
  };
 }
 function put(match,hero,slot=0){
  hero.inventory[slot]=match.itemRules.newEntry(item,(match.frame-match.started)*50);
  match.syncInventory(hero);
 }
 const seed=setup(),owner=seed.hero(0),boss=[...seed.units.values()].find(unit=>unit.kind==="roshan");
 const [x,y]=data.roshan.spawn;
 place(seed,owner,x-96,y);
 boss.hp=100;
 send(seed,0,"attack",{target:boss.id});
 for(let i=0;i<30&&boss.hp>0;i++)seed.advance();
 assert.equal(boss.hp,0);
 const killed=seed.frame,drop=seed.drops.find(value=>value.itemId===item);
 assert(drop);
 assert(seed.events.some(event=>event.kind==="strike"&&event.source===owner.id&&event.target===boss.id));
 const expiry=seed.started+ticks(seed.neutrals.state.roshan.aegisExpireAtMs);
 const respawn=seed.started+ticks(seed.neutrals.state.roshan.respawnAtMs);
 assert.equal(expiry-killed,6000);
 assert(respawn>expiry);
 send(seed,0,"stop");
 const count=expiry-2-seed.frame;
 if(quick)seed.frame+=count;
 else seed.advance(count);
 assert.equal(seed.phase,"playing");
 assert(seed.drops.some(entry=>entry.id===drop.id));
 assert.equal(seed.frame,expiry-2);
 const ground=seed.checkpoint();
 send(seed,0,"pickup",{target:drop.id});
 assert(present(owner));
 assert(!seed.drops.some(entry=>entry.id===drop.id));
 assert(seed.events.some(event=>event.kind==="pickup"&&event.source===owner.id&&event.itemId===item));
 const held=seed.checkpoint();
 report.fixture={killed,drop:drop.id,expiry,picked:seed.frame,respawn,continuousFramesBeforePickup:quick?0:count,heldSha256:sha(JSON.stringify(held))};
 function activate(){
  const match=restore(held),hero=match.hero(0);
  reduce(hero);
  match.advance();
  assert.equal(match.frame,expiry);
  assert(!present(hero));
  assert.equal(hero.bag.length,0);
  return {match,hero,enemy:match.hero(1)};
 }
 run("Late legal pickup expires on kill clock, five separate one-second pulses with JSON recovery",()=>{
  const match=restore(held),hero=match.hero(0);
  reduce(hero);
  assert(present(hero)&&!state(hero));
  const before=replay(match);
  before(1);
  assert(!present(hero));
  assert.deepEqual(life(hero),[100,0]);
  assert(state(hero),"Item expiration returned without a recovery timer");
  assert.equal(state(hero).next,expiry+20);
  assert.equal(state(hero).remaining,5);
  const log=[];
  let advance=replay(match);
  for(let i=1;i<=102;i++){
   const [hp,mana]=life(hero),step=i<=100&&i%20===0;
   const ordinary=(match.frame+1-match.started)%20===0,stats=match.stats(hero);
   if(i===60||i===100)advance=replay(match);
   advance(1);
   const expected=[Math.min(hero.maxHp,hp+(ordinary?stats.hpRegen:0)+(step?pulse(hero.maxHp):0)),
    Math.min(hero.maxMana,mana+(ordinary?stats.manaRegen:0)+(step?pulse(hero.maxMana):0))];
   assert.deepEqual(life(hero),expected,"pulse frame "+i);
   if(step)log.push([match.frame,...life(hero)]);
  }
  assert(!state(hero));
  assert.deepEqual(life(hero),[hero.maxHp,hero.maxMana]);
  assert(!match.events.some(e=>["skillSound","skillEffect","reincarnate"].includes(e.kind)&&e.source===hero.id));
  return {log,checksum:match.checksum()};
 });
 run("Zero damage is a separate pulse, no progress, delay or cancellation",()=>{
  const {match,hero,enemy}=activate();
  match.advance(6);
  const remaining=structuredClone(state(hero)),hp=pulse(hero.maxHp),mana=pulse(hero.maxMana);
  for(const [raw,type]of [[0,"pure"],[1,"magic"]]){
   const before=life(hero);
   assert.equal(match.damage(enemy,hero,raw,type),0);
   assert.deepEqual(life(hero),[before[0]+hp,before[1]+mana]);
   assert.deepEqual(state(hero),remaining);
  }
  hero.invulnerable=true;
  const before=life(hero);
  assert.equal(match.damage(enemy,hero,3500,"magic"),0);
  assert.deepEqual(life(hero),before);
  hero.invulnerable=false;
  const advance=replay(match);
  advance(13);
  const old=life(hero);
  advance(1);
  assert.deepEqual(life(hero),[old[0]+hp,old[1]+mana]);
  assert.equal(state(hero).remaining,4);
  assert.equal(state(hero).next,expiry+40);
  return {before,after:life(hero)};
 });
 run("First positive event pulses before settlement including the lethal boundary",()=>{
  const records=[];
  for(const delta of [-1,0,1]){
   const {match,hero,enemy}=activate(),healing=pulse(hero.maxHp);
   const amount=hero.hp+healing+delta;
   assert.equal(match.damage(enemy,hero,amount,"pure"),amount);
   assert.equal(hero.hp,Math.max(0,-delta));
   assert.equal(hero.deaths,Number(delta>=0));
   assert(!state(hero)&&!hero.aegisPosition);
   assert.equal(hero.mana,pulse(hero.maxMana));
   records.push([delta,amount,hero.hp,hero.deaths]);
   const advance=replay(match);
   advance(21);
   if(delta<0)assert(hero.hp<healing);
   else assert.equal(hero.hp,0);
  }
  return {records};
 });
 run("Barely positive self or neutral damage consumes once without advancing other regeneration",()=>{
  for(const self of [true,false]){
   const {match,hero}=activate();
   const source=self?hero:[...match.units.values()].find(u=>u.kind==="neutral"&&u.hp>0);
   assert(source);
   const hp=hero.hp,mana=hero.mana;
   assert.equal(match.damage(source,hero,1,"pure"),1);
   assert.equal(hero.hp,hp+pulse(hero.maxHp)-1);
   assert.equal(hero.mana,mana+pulse(hero.maxMana));
   assert(!state(hero));
   const before=life(hero);
   match.damage(source,hero,1,"pure");
   assert.deepEqual(life(hero),[before[0]-1,before[1]]);
   match.advance(101);
   assert(hero.hp<before[0]+pulse(hero.maxHp));
  }
 });
 run("Ordinary enemy weapon hit gives last pulse and breaks the timer",()=>{
  const {match,hero,enemy}=activate();
  place(match,enemy,x+8,y);
  hero.hp=Math.floor(hero.maxHp/2);
  send(match,1,"attack",{target:hero.id});
  assert.equal(enemy.windup?.target,hero.id);
  const at=enemy.windup.at,advance=replay(match);
  advance(at-match.frame-1);
  const before=life(hero),ordinary=(at-match.started)%20===0,stats=match.stats(hero);
  advance(1);
  assert(match.events.some(e=>e.kind==="strike"&&e.source===enemy.id&&e.target===hero.id));
  assert.equal(hero.mana,before[1]+pulse(hero.maxMana)+(ordinary?stats.manaRegen:0));
  const damage=before[0]+pulse(hero.maxHp)+(ordinary?stats.hpRegen:0)-hero.hp;
  assert(damage>0&&damage<=match.stats(enemy).max*100);
  assert(!state(hero));
  send(match,1,"stop");
  const after=life(hero);
  replay(match)(24);
  assert(hero.mana<after[1]+pulse(hero.maxMana));
  return {at,before,after,damage};
 });
 run("Current maxima and independent item regeneration survive level changes",()=>{
  const {match,hero}=activate();
  hero.itemRegeneration={until:match.frame+25,next:match.frame+20,hpPerSecond:45,manaPerSecond:36,breakOnDamage:false};
  match.advance(19);
  const original=[hero.maxHp,hero.maxMana];
  match.giveExperience(hero,3000);
  assert(hero.maxHp>original[0]&&hero.maxMana>original[1]);
  const before=life(hero);
  match.advance();
  assert.deepEqual(life(hero),[before[0]+pulse(hero.maxHp)+45,before[1]+pulse(hero.maxMana)+36]);
  assert.equal(hero.itemRegeneration.next,match.frame+20);
  assert.equal(state(hero).remaining,4);
  return {original,current:[hero.maxHp,hero.maxMana]};
 });
 run("Capped bars do not stop the trigger, a later cast spends mana",()=>{
  const match=restore(held),hero=match.hero(0);
  hero.hp=hero.maxHp;
  hero.mana=hero.maxMana;
  match.advance(21);
  assert.deepEqual(life(hero),[hero.maxHp,hero.maxMana]);
  assert.equal(state(hero).remaining,4);
  send(match,0,"learn",{arg:2});
  send(match,0,"cast",{arg:2});
  match.advance(expiry+39-match.frame);
  assert(hero.mana<hero.maxMana);
  match.advance();
  assert.equal(hero.mana,hero.maxMana);
  assert.equal(state(hero).remaining,3);
 });
 run("Full life clamps before damage and same-frame second hit gets no extra pulse",()=>{
  const {match,hero,enemy}=activate();
  hero.hp=hero.maxHp-1;
  hero.mana=hero.maxMana-1;
  match.damage(enemy,hero,5000,"pure");
  assert.deepEqual(life(hero),[hero.maxHp-5000,hero.maxMana]);
  match.damage(enemy,hero,2000,"pure");
  assert.deepEqual(life(hero),[hero.maxHp-7000,hero.maxMana]);
  assert(!state(hero));
 });
 run("Aegis on ground survives 300 seconds, late pickup expires at respawn",()=>{
  const match=restore(ground),hero=match.hero(0);
  match.advance(2);
  assert(match.drops.some(entry=>entry.id===drop.id));
  assert(!state(hero));
  send(match,0,"pickup",{target:drop.id});
  assert(present(hero));
  const remaining=respawn-1-match.frame;
  if(quick)match.frame+=remaining;
  else match.advance(remaining);
  assert(present(hero)&&!state(hero));
  reduce(hero);
  const advance=replay(match);
  advance(1);
  assert(!present(hero));
  assert([...match.units.values()].some(unit=>unit.kind==="roshan"&&unit.hp>0));
  assert.equal(state(hero).next,respawn+20);
  place(match,hero,x-450,y);
  const wait=replay(match);
  wait(19);
  const before=life(hero);
  wait(1);
  assert.deepEqual(life(hero),[before[0]+pulse(hero.maxHp),before[1]+pulse(hero.maxMana)]);
  return {respawn,first:match.frame,continuousFramesAfterPickup:quick?0:remaining};
 });
 run("Held item consumed by death retains reincarnation instead of expiry regeneration",()=>{
  const match=restore(held),hero=match.hero(0),enemy=match.hero(1);
  match.damage(enemy,hero,hero.hp,"pure");
  assert.equal(hero.hp,0);
  assert(!present(hero)&&hero.aegisPosition);
  assert.equal(hero.respawn,match.frame+100);
  const earliest=hero.respawn,advance=replay(match);
  advance(99);
  assert.equal(hero.hp,0);
  assert(!state(hero));
  const budget=ticks(data.rules.heroRespawn.pollMs)+2;
  for(let i=0;i<budget&&hero.hp===0;i++)advance(1);
  assert(hero.hp>0&&match.frame>=earliest);
  assert.deepEqual(life(hero),[hero.maxHp,hero.maxMana]);
  assert(!state(hero)&&!hero.aegisPosition);
  assert.equal(hero.deaths,0);
  return {earliest,revived:match.frame};
 });
 run("Mixed ten-seat roster checks one held copy per hero and no summoned inventories",()=>{
  const match=setup([1,1,0,0,1,0,1,0,0,1]);
  const owners=[0,2,8,9];
  for(const actor of owners)put(match,match.hero(actor),5);
  put(match,match.hero(0),2);
  const summoned=match.spawnSummoned(match.hero(0),data.summonedUnits.o00F,[x-700,y-500]);
  summoned.inventory=[match.itemRules.newEntry(item,0),null,null,null,null,null];
  const event={type:"aegis-expire",reason:"death-timeout",atMs:(match.frame-match.started)*50,itemId:item,heldOnly:true};
  match.neutralEvents([event]);
  assert.equal(match.hero(0).inventory[2],null);
  assert.equal(match.hero(0).inventory[5].id,item);
  for(const hero of match.players){
   assert.equal(Boolean(state(hero)),owners.includes(hero.actor));
   assert.equal(present(hero),hero.actor===0);
   assert.equal(hero.bag.length,Number(hero.actor===0));
  }
  assert(present(summoned)&&!state(summoned));
  replay(match)(20);
  assert.equal(state(match.hero(9)).remaining,4);
  const old=match.frame;
  match.reset(old,true);
  assert(!match.players.some(Boolean));
  assert(![...match.units.values()].some(unit=>state(unit)));
  return {owners,reset:old};
 });
 assert.equal(sha(JSON.stringify(aegis)),original);
 assert.equal(report.failures.length,0,JSON.stringify(report.failures));
 assert(report.replayFrames>=300);
 report.passed=true;
}finally{
 const file=quick?"quick.json":candidate?"candidate.json":"receipt.json";
 await writeFile(new URL(file,out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,ruleVersion,cases:report.cases.length,frames:report.replayFrames,operations:report.operations.length,maxOperationBytes:report.maxOperationBytes}));
