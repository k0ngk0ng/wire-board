import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {registerHooks}from "node:module";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/night-stalker/",base);
const isolated=process.argv.includes("--isolated");
const skillsOnly=process.argv.includes("--skills-only");
const clockGate=process.argv.includes("--native-clock");
await mkdir(out,{recursive:true});
const report={passed:false,isolatedRegistration:isolated,nativeRuntimeObserved:false,cases:[],maxOperationBytes:0,replayFrames:0};
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const result=next(url,context);
   if(url!==registry)return result;
   const source=Buffer.from(result.source).toString();
   if(source.includes("nightStalker:"))return result;
   assert(source.includes("export const heroKeys="));
   return {...result,source:'import {nightStalkerKit}from "./night-stalker.mjs";\n'+source.replace("export const heroKeys=","kits.nightStalker=nightStalkerKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {blindMissBasisPoints}=await import("../shared/blind.mjs");
 const {isSilenced}=await import("../shared/silence.mjs");
 const {slowModifiers,speedModifiers}=await import("../shared/skill-modifiers.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 const dataArgument=process.argv.indexOf("--combat");
 const bytes=await readFile(dataArgument<0?new URL("assets/combat.json",base):pathToFileURL(process.argv[dataArgument+1]));
 const data=JSON.parse(bytes);
 report.combatSha256=createHash("sha256").update(bytes).digest("hex");
 report.inputHeroCount=Object.keys(data.heroes).length;
 if(isolated){
  const candidate=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.nightStalker=candidate.hero;
  Object.assign(data.abilities,candidate.abilities);
 }
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function send(match,actor,type,fields={}){
  const bytes=encodeOperation({actor,type,frame:match.frame+1,sequence:match.sequences[actor]+1,...fields});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)));
 }
 function fixture(skills,elapsed=10){
  const match=new DotaMatch(grid,data,"duel");
  for(const [actor,key]of ["nightStalker","sniper"].entries()){
   assert(heroes.includes(key),"Night Stalker must be registered before real pick");
   send(match,actor,"pick",{arg:heroes.indexOf(key)});
   match.advance();
  }
  const hero=match.hero(0),target=match.hero(1);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  match.frame=match.started+elapsed;
  for(const unit of [hero,target]){
   Object.assign(unit,worldPoint(unit===hero?-960:-760,832),{level:16,points:20,idleAggro:false,order:{type:"hold"}});
   match.updateVitals(unit);
   unit.hp=unit.maxHp;unit.mana=unit.maxMana;
  }
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  for(const [arg,rank]of skills.entries())for(let index=0;index<rank;index++){
   send(match,0,"learn",{arg});match.advance();
  }
  assert.deepEqual(hero.skills,skills);
  return {match,hero,target};
 }
 function replay(match,count){
  const peer=new DotaMatch(grid,data,"duel");
  peer.restore(match.checkpoint());
  for(let i=0;i<count;i++){
   match.advance();peer.advance();
   assert.equal(match.checksum(),peer.checksum());
   report.replayFrames++;
  }
 }
 function cast(match,hero,slot,target){
  const previous=match.eventId;
  send(match,0,"cast",{arg:slot,target:target?.id??0});
  for(let i=0;i<45;i++){
   match.advance();
   const event=match.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);
   if(event)return event;
  }
  assert.fail("Accepted Balanar cast must reach its effect");
 }
 for(const night of [false,true])for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0],night?4900:10);
  const hp=target.hp,mana=hero.mana;
  const event=cast(match,hero,0,target);
  assert.equal(target.hp,hp);
  assert.deepEqual(slowModifiers(target,match.frame),{movement:[5000],attack:3500});
  assert.equal(target.skillState.slows.at(-1).until,event.frame+(night?80:40));
  assert.equal(mana-hero.mana,[80,90,100,110][rank-1]*100);
  replay(match,1);
  assert.equal(hp-target.hp,[6750,12000,19125,25125][rank-1]);
  assert.equal(target.stunUntil,match.frame+1);
  assert.equal(hero.cooldowns[0],event.frame+160);
 }
 report.cases.push("four Void ranks during day and night separate cast slow and native projectile impact");
 {const {match,hero,target}=fixture([1,0,0,0]);const hp=target.hp;cast(match,hero,0,target);target.disjointGeneration=(target.disjointGeneration??0)+1;replay(match,1);assert.equal(target.hp,hp);assert.deepEqual(slowModifiers(target,match.frame).movement,[5000]);}
 report.cases.push("disjoint skips bolt while earlier dummy slow remains");
 for(const night of [false,true])for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,rank,0],night?4900:10);
  assert.deepEqual(speedModifiers(hero,match.frame),night?{move:[2000,2500,3000,3500][rank-1],attack:[4500,6000,7500,9000][rank-1]}:{move:0,attack:0});
  const mana=hero.mana;
  const event=cast(match,hero,1,target);
  assert.equal(event.ability,"A08C");assert.equal(event.nativeRank,night?rank:5);
  assert.equal(mana-hero.mana,5000);
  assert.equal(hero.cooldowns[1],event.frame+240);
  replay(match,1);
  assert(isSilenced(match,target));assert.equal(blindMissBasisPoints(match,target),night?5000:1000);
  assert.equal(target.skillState.silences.at(-1).until,match.frame+(night?4+rank:3)*20);
  target.skillState.buffs=target.skillState.buffs.filter(value=>value!=="B02M");
  replay(match,1);
  assert(!isSilenced(match,target));assert.equal(blindMissBasisPoints(match,target),0);
 }
 report.cases.push("all four learned ranks resolve day level five or nocturnal A08C, actual silence blind and self-only speed");
 if(!skillsOnly)for(let rank=1;rank<=3;rank++){
  const {match,hero}=fixture([0,0,1,rank],10);
  const event=cast(match,hero,3);
  assert(match.isNight());assert.equal(match.sight(hero),1800);
  assert.equal(hero.cooldowns[3],event.frame+[3200,2400,1600][rank-1]);
  replay(match,40);
  assert.deepEqual(speedModifiers(hero,match.frame),{move:2000,attack:4500});
  replay(match,event.frame+999-match.frame);assert(match.isNight());replay(match,1);assert(!match.isNight());
 }
 if(!skillsOnly)report.cases.push("three Darkness ranks share fifty seconds with native cooldowns, day and night sight and restored replay");
 {
  const {match,hero}=fixture([0,1,0,0],4900),hunter=data.abilities.A086;
  const index=hero.inventory.findIndex(value=>!value);
  hero.inventory[index]=match.itemRules.newEntry(hunter.scepterItem,0);
  match.syncInventory(hero);replay(match,10);
  assert(match.reveals.some(value=>value.source===hero.id&&value.proxyType==="o01A"&&value.radius===1800&&value.fly));
  hero.inventory[index]=null;match.syncInventory(hero);replay(match,10);
  assert(!match.reveals.some(value=>value.source===hero.id&&value.proxyType==="o01A"));
 }
 report.cases.push("real inventory and UX4 flying sight sample follows K30 Scepter and hides after removal");
 {
  const {match,hero}=fixture([0,1,0,1],4900);
  const drop={id:match.nextId++,itemId:"I0AY",charges:0,x:hero.x,y:hero.y};
  match.drops.push(drop);send(match,0,"pickup",{target:drop.id});replay(match,12);
  assert(hero.inventory.some(entry=>entry?.id==="I0IL"),"F9O converts basic Aghanim's Scepter to Balanar's FR0[K30]");
  assert(hero.bag.includes(match.itemIds.indexOf("I0IL")));
  assert.equal(match.rank(hero,3).nativeAbility,"A1B0");
  assert(match.reveals.some(value=>value.proxyType==="o01A"&&value.source===hero.id));
 }
 report.cases.push("actual generic Scepter pickup runs the original holder-specific replacement and activates both upgraded Darkness and flying sight");
 for(const [elapsed,expected]of [[4799,40],[4800,80],[4801,80],[9599,80],[9600,80],[9601,40]]){
  const {match,hero,target}=fixture([1,0,0,0],elapsed-8);
  const event=cast(match,hero,0,target);
  assert.equal(event.frame-match.started,elapsed);
  assert.equal(target.skillState.slows.at(-1).until-event.frame,expected);
 }
 report.cases.push("Void effects at equal and adjacent 06:00 and 18:00 apply strict PLI");
 {
  const {match,hero,target}=fixture([0,1,0,0],4900);
  send(match,0,"cast",{arg:1,target:target.id});
  match.advance();
  assert(hero.skillState.nightStalker.shadow);
  const mana=hero.mana;
  send(match,0,"stop");replay(match,9);
  assert.equal(hero.skillState.nightStalker.shadow,null);
  assert.equal(hero.mana,mana);assert.equal(hero.cooldowns[1],0);
  assert(!isSilenced(match,target));
 }
 report.cases.push("night fear cast shadow is removed on actual stop before effect without spending");
 {
  const {match,hero}=fixture([0,1,0,0],4790);
  const first=hero.skillState.nightStalker.nextSync;
  assert(first-match.started>4801);
  match.frame=match.started+4799;replay(match,1);
  assert.equal(match.rank(hero,1).nativeRank,5,"UK4 strict >18 timer should not fire at exactly 18:00");
  replay(match,1);assert.equal(match.rank(hero,1).nativeRank,1);
 }
 report.cases.push("night mutation waits for strict >18 state event after exact sunset");
 if(clockGate){
  const {match,hero}=fixture([0,0,0,1],4790);
  const event=cast(match,hero,3);
  assert(event.frame-match.started<4800);
  replay(match,event.frame+999-match.frame);assert(match.isNight());replay(match,1);
  assert.equal(match.isNight(),false,"AIct expiry restores the original pre-sunset time from XIct +0x28");
  replay(match,4800-(event.frame-match.started));
  assert.equal(match.isNight(),true);
  report.cases.push("XIct native save, freeze and restore across an intervening natural sunset");
 }
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{await writeFile(new URL(skillsOnly?"match-skills.json":clockGate?(isolated?"match-clock.json":"match-clock-registered.json"):isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
