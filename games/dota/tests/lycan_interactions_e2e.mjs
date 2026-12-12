import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {registerHooks}from "node:module";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/lycan/",base);
await mkdir(output,{recursive:true});
const isolated=process.argv.includes("--isolated");
const entries=[["lycan","lycan"],["nyxAssassin","nyx-assassin"],["batrider","batrider"]];
const report={passed:false,isolatedRegistration:isolated,nativeRuntimeObserved:false,cases:[],operations:0,maxOperationBytes:0,replayFrames:0};
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const module=next(url,context);
   if(url!==registry)return module;
   let source=String(module.source);
   for(const [key,file] of entries){
    if(new RegExp("\\b"+key+"\\s*:\\s*"+key+"Kit\\b").test(source))continue;
    source='import {'+key+'Kit}from "./'+file+'.mjs";\n'+source.replace("export const heroKeys=","kits."+key+"="+key+"Kit;\nexport const heroKeys=");
   }
   return {...module,source};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroKeys}=await import("../shared/hero-kits/registry.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 const {isPaused}=await import("../shared/status.mjs");
 const {fixed}=await import("../shared/navigation.mjs");
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 report.ruleVersion=ruleVersion;
 report.combatSha256=createHash("sha256").update(raw).digest("hex");
 report.heroCount=Object.keys(data.heroes).length;
 if(isolated){
  for(const [key,file] of entries){
   const kit=JSON.parse(await readFile(new URL("validation/"+file+"/data.json",base)));
   data.heroes[key]=kit.hero;
   Object.assign(data.abilities,kit.abilities);
   Object.assign(data.summonedUnits,kit.summonedUnits);
  }
 }else assert.deepEqual(Object.keys(data.heroes),heroKeys);
 const roster=["weaver","nyxAssassin","lycan","batrider","sniper","lion","lina","luna","sven","lich"];
 const create=()=>new DotaMatch(grid,data,"duel",{playerTeams:roster.map((key,i)=>i%2)});
 function fixture(enemy){
  const match=create();
  let peer;
  function advance(steps=1){
   for(let n=0;n<steps;n++){
    match.advance();
    if(peer){
     peer.advance();assert.equal(match.checksum(),peer.checksum());
     report.replayFrames++;
    }
   }
  }
  function mirror(){
   peer=create();
   peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
   assert.equal(match.checksum(),peer.checksum());
  }
  function send(actor,type,fields={}){
   const packet=encodeOperation({actor,type,...fields,frame:match.frame+1,sequence:match.sequences[actor]+1});
   assert(packet.byteLength<=20);
   report.operations++;
   report.maxOperationBytes=Math.max(report.maxOperationBytes,packet.byteLength);
   assert(match.apply(decodeOperation(packet)));
   if(peer)assert(peer.apply(decodeOperation(packet)));
   advance();
  }
  function cast(actor,slot,point=null){
   const before=match.eventId;
   send(actor,point&&Object.hasOwn(point,"x")?"groundCast":"cast",{arg:slot,...point});
   const event=()=>match.events.find(value=>value.n>before&&value.kind==="cast"&&value.source===actor+1&&value.skill===slot);
   for(let i=0;i<40&&!event();i++)advance();
   assert(event());
   return event();
  }
  for(const [actor,key] of roster.entries())send(actor,"pick",{arg:heroKeys.indexOf(key)});
  for(const unit of match.units.values()){
   if(unit.kind!=="hero")unit.hp=0;
   else{
    match.giveExperience(unit,data.rules.heroExperienceThresholds[15]);
    Object.assign(unit,{order:{type:"hold"},idleAggro:false,nextAttack:100000,route:[],cursor:0,target:0});
   }
  }
  const hero=match.hero(2),nyx=match.hero(1),bat=match.hero(3),target=match.hero(enemy);
  Object.assign(hero,worldPoint(-960,832));
  Object.assign(target,worldPoint(enemy===1?-710:-875,832));
  match.unitBodies.invalidate();match.vision.update(match,true);
  for(const [actor,slots] of [[1,[2,2,2,2]],[2,[0,3]],[3,[0,0,0,0,1,1,1,1,3]]]){
   for(const arg of slots)send(actor,"learn",{arg});
  }
  mirror();
  return {match,hero,nyx,bat,send,advance,mirror,cast,wolves:()=>[...match.units.values()].filter(unit=>unit.ability==="A03D"&&unit.ownerActor===2&&unit.hp>0)};
 }
 {
  const {match,hero,nyx,send,advance,mirror,cast,wolves}=fixture(1);
  cast(2,0);cast(1,2);
  const pack=wolves();
  assert.equal(pack.length,2);
  for(const wolf of pack)send(2,"unitAttack",{unit:wolf.id,target:nyx.id});
  mirror();advance(24);
  const hits=match.events.filter(event=>event.kind==="nyxReflect"&&event.source===nyx.id);
  assert.deepEqual(hits.map(v=>v.target).sort((a,b)=>a-b),pack.map(v=>v.id));
  assert(pack.every(unit=>unit.stunUntil>match.frame&&unit.hp<unit.maxHp));
  assert.equal(hero.hp,hero.maxHp);
  assert.equal(nyx.hp,nyx.maxHp);
  report.cases.push("two controlled wolves independently reflected by one Spiked Carapace without charging their owner");
 }
 {
  const {match,hero,bat,send,advance,mirror,cast}=fixture(3);
  const shape=cast(2,3);
  const leash=cast(3,3,{target:hero.id});
  assert.equal(hero.skillState.pauses.length,2);
  assert(isPaused(match,hero));
  mirror();
  send(3,"move",{x:-375,y:832});
  advance(shape.frame+30-match.frame);
  assert.equal(match.blueprint(hero).id,"E015");
  assert.equal(hero.skillState.pauses.length,1);
  assert(isPaused(match,hero));
  assert(hero.x>-960*fixed);
  mirror();
  advance(leash.frame+61-match.frame);
  assert(!isPaused(match,hero)&&!hero.pathingDisabled);
  assert.equal(match.stats(hero).speed,650);
  assert(!bat.skillState.batrider.lasso);
  assert.equal(match.blueprint(hero).id,"E015");
  report.cases.push("A19N holds an entering wolf form after the AEme token is released and restores movement at the leash deadline");
 }
 {
  const {match,hero,bat,advance,mirror,cast,wolves}=fixture(3);
  cast(2,0);
  const pack=wolves();
  assert.equal(pack.length,2);
  cast(3,0,{x:-960,y:832});
  assert(pack.every(unit=>unit.skillState.nativeIntegers[281]===1));
  cast(3,1,{x:-960,y:832});
  mirror();advance(4);
  const burns=match.events.filter(event=>event.kind==="napalmBurn"&&event.source===bat.id);
  for(const unit of pack){
   const burn=burns.find(value=>value.target===unit.id);
   assert.equal(burn.raw,1250);assert.equal(burn.amount,250);
   assert.equal(unit.maxHp-unit.hp,6250);
  }
  assert.equal(burns.find(value=>value.target===hero.id).amount,1875);
  mirror();advance(10);
  assert(!bat.skillState.batrider.pushes.length);
  report.cases.push("Flamebreak and Napalm separately apply A2TO spell resistance and nonhero burning multipliers");
 }
 report.passed=true;
}catch(error){report.failure=error.stack;throw error;}
finally{await writeFile(new URL(isolated?"interactions-isolated.json":"interactions.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
