import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {registerHooks}from "node:module";

const base=new URL("../../../.local/dota/",import.meta.url);
const lifecycle=process.argv.includes("--lifecycle");
const out=new URL("validation/night-stalker/",base);
const contract=process.argv.includes("--contract");
const isolated=process.argv.includes("--isolated"),baseline=process.argv.includes("--baseline-luna");
await mkdir(out,{recursive:true});
const report={passed:false,isolatedRegistration:isolated,baselineLuna:baseline,nativeRuntimeObserved:false,cases:[],replayFrames:0};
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
 function send(match,actor,type,arg,fields={}){
  assert(match.apply(decodeOperation(encodeOperation({actor,type,arg,...fields,frame:match.frame+1,sequence:match.sequences[actor]+1}))));
 }
 function fixture(rank){
  const match=new DotaMatch(grid,data,"duel");
  for(const [actor,key]of ["luna",baseline?"sniper":"nightStalker"].entries()){
   send(match,actor,"pick",heroes.indexOf(key));match.advance();
  }
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const hero of match.players){
   Object.assign(hero,{level:16,points:3,order:{type:"hold"},idleAggro:false});
   match.updateVitals(hero);hero.mana=hero.maxMana;
  }
  for(let i=0;i<rank;i++){send(match,0,"learn",3);match.advance();}
  if(!baseline){send(match,1,"learn",3);match.advance();}
  return match;
 }
 function cast(match,actor){
  const previous=match.eventId;
  send(match,actor,"cast",3);
  for(let index=0;index<32;index++){
   match.advance();
   const event=match.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===match.hero(actor).id);
   if(event)return event.frame;
  }
  assert.fail("Actual learned ultimate never reached its effect");
 }
 function replay(match,count){
  const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());
  for(let index=0;index<count;index++){
   match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());report.replayFrames++;
  }
 }
 if(contract){
  const {solarTimeAt,setTimeOverride,restoreSolarClock,isSolarNight}=await import("../shared/solar-clock.mjs");
  const match={frame:4799,started:0};assert.equal(solarTimeAt(match),7199);
  for(const [durationMs,source]of [[50000,2],[10000,1]]){setTimeOverride(match,{hour:0,durationMs,source});match.frame+=10;assert.equal(solarTimeAt(match),0);}
  const copy={frame:match.frame,started:0,solarClock:restoreSolarClock(match,[])};
  assert.deepEqual(copy.solarClock,match.solarClock);match.frame=match.solarClock.until;assert.equal(solarTimeAt(match),7199);
  match.frame++;assert(isSolarNight(solarTimeAt(match)));
  const legacy={frame:9000,started:0},hero={id:1,skillState:{luna:{nightBegin:8990,nightUntil:9010}}};legacy.solarClock=restoreSolarClock(legacy,[hero]);
  assert.equal(solarTimeAt(legacy),0);legacy.frame=9010;assert.equal(solarTimeAt(legacy),1810);
  assert.throws(()=>setTimeOverride(match,{hour:24,durationMs:1000,source:1}));
  assert.throws(()=>restoreSolarClock({...match,solarClock:{...match.solarClock,until:0}},[]));
  report.cases.push("isolated native clock overwrite restore equal neighbor and old checkpoint migration");
 }else if(baseline){
  for(let rank=1;rank<=3;rank++){
   const match=fixture(rank),at=cast(match,0);
   assert(match.isNight());replay(match,199);assert(match.isNight());
   replay(match,1);assert.equal(match.frame,at+200);assert(!match.isNight());
  }
  report.cases.push("real Luna three-ranked Eclipses produce ten seconds of night and matching checkpoints");
 }else{
  if(!lifecycle)for(const [first,second]of [[1,0],[0,1]]){
   const match=fixture(1);
   match.frame=match.started+4720;
   const began=cast(match,first);replay(match,20);
   const replaced=cast(match,second);
   const expiry=replaced+(second===0?200:1000);
   assert(match.isNight());
   replay(match,expiry-1-match.frame);assert(match.isNight());replay(match,1);
   assert.equal(match.isNight(),false,"Both native casters must use a single XIct expiry and saved pre-sunset time");
   const {solarTimeAt}=await import("../shared/solar-clock.mjs");
   assert.equal(solarTimeAt(match),2400+began-match.started);
   replay(match,4800-(began-match.started));assert(match.isNight());
   assert.equal(solarTimeAt(match),7200);
   report.cases.push(second===0?"Eclipse shortens Darkness and restores first pre-sunset time":"Darkness extends Eclipse and restores first pre-sunset time");
  }
  const {solarTimeAt,setTimeOverride,restoreSolarClock,isSolarNight}=await import("../shared/solar-clock.mjs");
  {
   const match=fixture(1),caster=match.hero(1),attacker=match.hero(0);
   const {worldPoint}=await import("../shared/simulation-units.mjs");
   Object.assign(caster,worldPoint(-760,832));
   Object.assign(attacker,worldPoint(-960,832));
   match.unitBodies.invalidate();match.vision.update(match,true);
   const at=cast(match,1),end=at+1000;
   caster.hp=100;
   send(match,0,"attack",0,{target:caster.id});
   for(let index=0;index<50&&caster.hp>0;index++)match.advance();
   assert.equal(caster.hp,0);assert(match.isNight());
   const saved=match.checkpoint();
   assert.deepEqual(saved.solarClock,{begin:at,until:end,source:caster.id,baseTime:2400+at-match.started,overrideTime:0});
   const detached={started:saved.started,frame:end-1,solarClock:restoreSolarClock(saved,[]),players:[],units:new Map()};
   assert.equal(solarTimeAt(detached),0);detached.frame=end;
   assert.equal(solarTimeAt(detached),saved.solarClock.baseTime);
   const connected=new DotaMatch(grid,data,"duel");connected.restore(saved);
   assert.equal(connected.checksum(),match.checksum());
   replay(connected,5);
   const round=connected.round,victim=connected.structures.find(unit=>unit.role==="ancient"&&unit.team===1);
   victim.hp=100;victim.invulnerable=false;
   Object.assign(connected.hero(0),{x:victim.x,y:victim.y-1024,order:{type:"hold"},idleAggro:false});
   connected.unitBodies.invalidate();connected.vision.update(connected,true);
   send(connected,0,"attack",0,{target:victim.id});
   for(let i=0;i<100&&connected.phase==="playing";i++)connected.advance();
   assert.equal(connected.phase,"ended");assert.equal(connected.winner,0);
   send(connected,0,"restart",0);connected.advance();
   assert.equal(connected.phase,"picking");assert.equal(connected.round,round+1);assert.equal(connected.solarClock,null);
   for(const [actor,key]of ["luna","nightStalker"].entries()){send(connected,actor,"pick",heroes.indexOf(key));connected.advance();}
   assert.equal(solarTimeAt(connected),2400);
   report.cases.push("actual caster death, reconnect while night is active, detached-source clock query and legal victory/restart resets the next round to 06:00");
  }
  {
   const match=fixture(1),old=match.checkpoint();
   old.frame=old.started+4799;delete old.solarClock;
   const hero=old.units.find(unit=>unit.key==="luna");
   hero.skillState.luna={...hero.skillState.luna,nightBegin:old.frame-5,nightUntil:old.frame+11};
   match.restore(old);assert.equal(solarTimeAt(match),0);
   const converted=match.checkpoint(),peer=new DotaMatch(grid,data,"duel");
   peer.restore(converted);assert.equal(peer.checksum(),match.checksum());
   for(let i=0;i<11;i++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());report.replayFrames++;}
   assert.equal(solarTimeAt(match),7210);
   const completed=match.checkpoint();peer.advance(3);peer.restore(completed);
   assert.equal(solarTimeAt(peer),7210);assert.equal(peer.checksum(),match.checksum());
   const checksum=match.checksum(),snapshot=match.checkpoint();
   assert.throws(()=>match.restore({...snapshot,solarClock:{...snapshot.solarClock,begin:snapshot.frame+1}}));
   assert.equal(match.checksum(),checksum);assert.deepEqual(match.checkpoint(),snapshot);
   hero.skillState.luna.nightUntil=old.frame;
   peer.restore(old);assert.equal(peer.solarClock,null);assert.equal(solarTimeAt(peer),7199);
   report.cases.push("actual old Luna checkpoint migration, restore after deadline at historical phase, expired old state and atomic rejection");
  }
  const match=fixture(1);
  for(const [elapsed,expected,night]of [[0,2400,false],[4799,7199,false],[4800,7200,true],[7199,9599,true],[7200,0,true],[9599,2399,true],[9600,2400,false]]){
   match.frame=match.started+elapsed;const checksum=match.checksum();
   assert.equal(solarTimeAt(match),expected);assert.equal(isSolarNight(expected),night);assert.equal(match.checksum(),checksum);
  }
  const reference=match.checksum();setTimeOverride(match,{durationMs:1000,hour:0,source:match.hero(0).id});assert.notEqual(match.checksum(),reference);replay(match,21);
  const old=match.checkpoint();delete old.solarClock;
  assert.equal(restoreSolarClock(old,[]),null);
  const legacyHero={id:1,key:"luna",skillState:{luna:{nightBegin:old.frame-5,nightUntil:old.frame+11}}};
  const migrated=restoreSolarClock(old,[legacyHero]);
  assert.equal(solarTimeAt({...old,solarClock:migrated}),0);
  const end=old.frame+11;
  assert.equal(solarTimeAt({...old,frame:end,solarClock:migrated}),solarTimeAt({...old,frame:end,solarClock:null}));
  assert.throws(()=>restoreSolarClock({...old,solarClock:{begin:old.frame,until:-1,source:1,baseTime:0,overrideTime:0}},[]));
  assert.throws(()=>setTimeOverride(match,{durationMs:0,hour:0,source:1}));assert.throws(()=>setTimeOverride(match,{durationMs:50,hour:24,source:1}));
  match.reset();assert.equal(match.solarClock,null);
  report.cases.push("integer visual thresholds, pure clock reads, serialized checksum, legacy migration, invalid values and rematch reset");
 }
 report.passed=true;
}finally{await writeFile(new URL(lifecycle?(isolated?"solar-lifecycle.json":"solar-lifecycle-registered.json"):contract?"solar-contract.json":baseline?"solar-luna-baseline.json":isolated?"solar-match.json":"solar-registered.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
