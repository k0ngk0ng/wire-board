import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";
import {parseArgs} from "node:util";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/weaver/",base);
await mkdir(out,{recursive:true});
const {values}=parseArgs({options:{isolated:{type:"boolean"},registered:{type:"boolean"},combat:{type:"string"},assets:{type:"string"},sha256:{type:"string"}}});
const isolated=Boolean(values.isolated);
assert(!(isolated&&values.registered));
const report={passed:false,nativeRuntimeObserved:false,isolatedRegistration:isolated,cases:[],replayFrames:0,maxOperationBytes:0};
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const loaded=next(url,context);
   if(url!==registry)return loaded;
   const source=String(loaded.source);
   if(/\bweaver\s*:\s*weaverKit\b/.test(source))return loaded;
   assert(source.includes("export const heroKeys="));
   return {...loaded,source:'import {weaverKit}from "./weaver.mjs";\n'+source.replace("export const heroKeys=","kits.weaver=weaverKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroKeys:heroes,heroVisuals,heroKit}=await import("../shared/hero-kits/registry.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {isInvisible}=await import("../shared/detection.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {fixed}=await import("../shared/navigation.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 const dir=values.assets?pathToFileURL(values.assets.replace(/\/?$/,"/")):new URL("assets/",base);
 const manifest=JSON.parse(await readFile(new URL("manifest.json",dir)));
 const grid=new Uint8Array(await readFile(new URL(manifest.assets["dota-pathing.bin"].file,dir)));
 const raw=await readFile(values.combat?pathToFileURL(values.combat):new URL("combat.json",dir));
 const data=JSON.parse(raw);
 report.combatSha256=createHash("sha256").update(raw).digest("hex");
 report.ruleVersion=ruleVersion;
 report.heroCount=Object.keys(data.heroes).length;
 if(values.sha256)assert.equal(report.combatSha256,values.sha256);
 if(isolated){
  const candidate=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.weaver=candidate.hero;
  Object.assign(data.abilities,candidate.abilities);
  Object.assign(data.summonedUnits,candidate.summonedUnits);
 }else{
  assert.deepEqual(Object.keys(data.heroes),heroes);
  assert(heroes.includes("weaver"),"Weaver not registered");
  for(const path of data.heroKits.weaver.resources){
   const entry=manifest.assets[path];
   assert(entry,path);
   assert.equal(createHash("sha256").update(await readFile(new URL(entry.file,dir))).digest("hex"),entry.sha256,path);
  }
 }
 assert.equal(data.heroes.weaver.id,"Ubal");
 assert.deepEqual(data.heroes.weaver.abilities,["A1QW","A0CA","A0CG","A0CT"]);
 assert(heroes.includes("weaver"));
 const create=()=>new DotaMatch(grid,data,"duel");
 function send(match,type,fields={}){
  const actor=fields.actor??0;
  const bytes=encodeOperation({type,actor,...fields,sequence:match.sequences[actor]+1,frame:match.frame+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(bytes.byteLength<=20&&match.apply(decodeOperation(bytes)));
  match.advance();
 }
 function setup(ranks,distance=250){
  const match=create();
  for(const [actor,key] of ["weaver","sniper"].entries())send(match,"pick",{actor,arg:heroes.indexOf(key)});
  const hero=match.hero(0),target=match.hero(1),creep=[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team===1);
  for(const unit of match.units.values()){
   if(unit.kind!=="hero"&&unit!==creep)unit.hp=0;
   unit.idleAggro=false;
  }
  match.giveExperience(hero,data.rules.heroExperienceThresholds[14]);
  for(const [unit,x] of [[hero,-960],[target,-960+distance],[creep,2200]]){
   Object.assign(unit,worldPoint(x,832),{order:{type:"hold"},idleAggro:false});
   if(unit!==hero)unit.hp=unit.maxHp=200000;
  }
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  for(const [arg,rank] of ranks.entries())for(let n=0;n<rank;n++)send(match,"learn",{arg});
  assert.deepEqual(hero.skills,ranks);
  return {match,hero,target,creep};
 }
 function waitFor(match,predicate,limit=75){
  for(let i=0;i<limit&&!predicate();i++)match.advance();
  assert(predicate(),"expected state transition at "+match.frame);
 }
 function cast(match,slot){
  const previous=match.eventId;
  if(slot===0)send(match,"groundCast",{arg:0,x:1500,y:832});
  else send(match,"cast",{arg:slot});
  const event=()=>match.events.find(row=>row.n>previous&&row.kind==="cast"&&row.source===1&&row.skill===slot);
  waitFor(match,event);
  const hero=match.hero(0);
  hero.idleAggro=false;
  return event();
 }
 function replay(match,frames){
  const peer=create();
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let i=0;i<frames;i++){
   match.advance();peer.advance();
   assert.equal(match.checksum(),peer.checksum());
   report.replayFrames++;
  }
 }
 const parasites=match=>[...match.units.values()].filter(unit=>unit.hp>0&&unit.ability==="A1QW");
 {
  const {match,hero,target,creep}=setup([1,0,0,0]);
  cast(match,0);
  assert.equal(parasites(match).length,12);
  assert(parasites(match).every(unit=>unit.invulnerable&&unit.ownerActor===0&&!unit.controllable));
  match.advance();
  const latched=parasites(match).filter(unit=>!unit.invulnerable);
  assert.equal(latched.length,1);
  const ward=latched[0];
  assert.equal(ward.hp,400);
  assert.equal(target.skillState.nativeIntegers[4290],1);
  assert.equal(match.damage(target,ward,8000,"physical",{origin:"weapon",attack:true}),100);
  assert.equal(ward.hp,300);
  assert.equal(match.damage(creep,ward,8000,"physical",{origin:"weapon",attack:true}),50);
  assert.equal(ward.hp,250);
  for(let n=0;n<5;n++)match.damage(creep,ward,8000,"physical",{origin:"weapon",attack:true});
  assert.equal(ward.hp,0);
  assert.equal(target.skillState.nativeIntegers[4290],2);
  assert(!hasUnitAbility(match,target,"A1QZ"));
  assert(!hero.skillState.weaver.attached.some(record=>record.unit===ward.id));
 }
 report.cases.push("real summoned wards take 100 or 50 hundredths per weapon strike and clean the attachment on death");
 {
  const {match,hero,target}=setup([1,0,0,0]);
  cast(match,0);match.advance();
  const ward=parasites(match).find(unit=>!unit.invulnerable);
  assert(ward&&match.canAttack(target,ward,true));
  assert(!match.apply({type:"unitMove",actor:hero.actor,unit:ward.id,x:0,y:0,sequence:match.sequences[hero.actor]+1,frame:match.frame+1}));
  send(match,"attack",{actor:target.actor,target:ward.id});
  for(let i=1;i<=4;i++){
   waitFor(match,()=>match.effects.some(hit=>hit.source===target.id&&hit.target===ward.id));
   replay(match,1);
   waitFor(match,()=>ward.hp<=400-i*100);
   assert.equal(ward.hp,400-i*100);
  }
  assert.equal(match.events.filter(event=>event.kind==="attackImpact"&&event.source===target.id&&event.target===ward.id).length,4);
  assert.equal(target.skillState.nativeIntegers[4290],2);
 }
 report.cases.push("a single enemy attack order produces four actual impacts, with replay in flight and no ward control");
 for(let n=1;n<=4;n++){
  const {match,hero,target}=setup([n,0,0,0]);
  const mana=hero.mana;
  const event=cast(match,0);
  assert.equal(mana-hero.mana,10000);
  assert.equal(hero.cooldowns[0]-event.frame,[720,660,600,540][n-1]);
  assert(parasites(match).every(unit=>unit.key===["u01K","u01H","u01J","u01L"][n-1]));
  const armor=match.stats(target).armor100;
  replay(match,4);
  const ward=parasites(match).find(unit=>!unit.invulnerable);
  assert(ward);
  assert.equal(ward.expires-event.frame,1+(12+2*n)*20);
  assert.equal(match.stats(ward).min,10+5*n);
  assert.equal(match.stats(target).armor100,armor-100);
  assert(heroVisuals(match).some(entry=>entry.model===data.abilities.A1QW.strike.model));
  replay(match,27);
  assert.equal(match.stats(target).armor100,armor-200);
  assert.equal(parasites(match).filter(unit=>!unit.invulnerable).length,1);
  match.advance(70);
  assert.equal(parasites(match).length,1);
  if(n===1){
   match.advance(ward.expires-match.frame-1);
   assert(ward.hp>0);
   replay(match,1);
  }else if(n===2){
   target.invisible=true;
   replay(match,1);
  }else if(n===3){
   match.killNoReward(null,target,"test-death");
  }else{
   for(let i=0;i<4;i++)match.damage(target,ward,5000,"physical",{origin:"weapon",attack:true});
  }
  assert.equal(ward.hp,0);
  assert.equal(match.stats(target).armor100,armor);
  assert.equal(parasites(match).length,0);
 }
 report.cases.push("all four swarm ranks, native attack power, repeated armor loss, one host, 167th poll and four removal cases");
 for(const range of [399,400,401]){
  const {match,target}=setup([1,0,0,0],range+18);
  cast(match,0);match.advance();
  assert.equal(Boolean(target.skillState?.nativeIntegers?.[4290]),range<=400);
 }
 report.cases.push("swarm group enumeration at 399, 400 and 401 from the moving center");
 for(let n=1;n<=4;n++){
  const {match,hero,target}=setup([0,n,0,0],175);
  const mana=hero.mana,hp=target.hp;
  const event=cast(match,1);
  assert.equal(mana-hero.mana,6000);
  assert.equal(hero.cooldowns[1]-event.frame,[240,200,160,120][n-1]);
  assert.equal(match.stats(hero).speed,522);
  assert.equal(hero.skillState.nativeAbilityLevels.A0C9,n);
  replay(match,4);
  assert(!isInvisible(match,hero));
  assert.equal(hp-target.hp,[5625,7500,9375,11250][n-1]);
  const prior=target.hp,wholeSeconds=Math.floor((match.frame-match.started)/20);
  replay(match,1);
  assert(isInvisible(match,hero));
  assert(match.unitBodies.standable(hero,target.x,target.y));
  assert(!match.visibleTo(1,hero));
  replay(match,10);
  const healed=(Math.floor((match.frame-match.started)/20)-wholeSeconds)*match.stats(target).hpRegen;
  assert.equal(target.hp,prior+healed);
  match.advance(64);
  assert(isInvisible(match,hero));
  replay(match,1);
  assert(!isInvisible(match,hero));
  assert(!hasUnitAbility(match,hero,"A0C9"));
  assert(!match.unitBodies.standable(hero,target.x,target.y));
 }
 report.cases.push("Shukuchi pulse, fade, movement and buff polling across all four ranks");
 for(const [gap,flag,hit] of [[174,null,true],[176,null,false],[175,"magicImmune",false],[175,"mechanical",false],[175,"invulnerable",false]]){
  const {match,target}=setup([0,1,0,0],gap);
  if(flag)target[flag]=true;
  const before=target.hp;
  cast(match,1);match.advance(3);
  assert.equal(target.hp<before,hit);
 }
 report.cases.push("Shukuchi organic check, 174 and 176 adjacent points and immunity");
 for(let n=1;n<=4;n++){
  const {match,hero,target}=setup([0,1,n,0]);
  assert(!match.canCast(hero,2,target));
  match.launchAttack(hero,target);
  assert.equal(hero.cooldowns[2],0);
  cast(match,1);match.advance(5);
  assert(isInvisible(match,hero));
  send(match,"attack",{target:target.id});
  assert(!isInvisible(match,hero));
  waitFor(match,()=>hero.cooldowns[2]>match.frame);
  assert.equal(hero.cooldowns[2]-match.frame,[120,100,80,60][n-1]);
  const primary=match.effects.find(hit=>hit.kind==="attack"&&hit.source===hero.id&&!hit.weaverGeminate);
  assert.equal(primary.projectile.speed,900);
  replay(match,1);
  const extra=match.effects.find(hit=>hit.weaverGeminate);
  assert.equal(extra.projectile.speed,1500);
  assert.equal(extra.weaverGeminate.rank,n);
  const until=hero.cooldowns[2];
  replay(match,8);
  assert.equal(hero.cooldowns[2],until);
  assert.equal(match.events.filter(row=>row.kind==="weaverGeminate").length,1);
 }
 report.cases.push("ordered attacks trigger distinct native AHfa missiles once per cooldown and reveal the attacker");
 for(let n=1;n<=3;n++){
  const {match,hero}=setup([0,0,0,n]);
  const origin=worldPoint(-960,832);
  match.advance(115);
  assert.equal(hero.skillState.weaver.history.length,10);
  const prior=hero.skillState.weaver.history.at(-1);
  assert(match.transport(hero,-700*fixed,832*fixed));
  hero.hp=40000;
  hero.mana=17000;
  const [gold,xp]=[hero.gold,hero.xp],passive=data.rules.passiveGold,period=passive.periodMs/50;
  const priorTicks=Math.floor((match.frame-match.started)/period);
  hero.skillState.buffs??=[];
  hero.skillState.buffs.push("B02U","B00S");
  hero.skillState.slows=[{ability:"A0FZ",buff:"B02U",until:match.frame+100,moveBasisPoints:3000}];
  hero.cooldowns[0]=match.frame+80;
  const next=hero.cooldowns[0];
  const event=cast(match,3);
  assert.deepEqual([hero.x,hero.y],[origin.x,origin.y]);
  assert.equal(hero.hp,prior.hp);assert.equal(hero.mana,prior.mana);
  const earned=(Math.floor((match.frame-match.started)/period)-priorTicks)*passive.normal;
  assert.deepEqual([hero.gold,hero.xp,hero.cooldowns[0]],[gold+earned,xp,next]);
  assert.equal(hero.cooldowns[3]-event.frame,[1200,1000,800][n-1]);
  assert(!hasUnitAbility(match,hero,"B02U"));assert(hasUnitAbility(match,hero,"B00S"));
  assert.equal(hero.skillState.slows.length,0);
  assert(heroVisuals(match).some(effect=>effect.model===data.abilities.A0CT.effect.model));
  hero.mana=10;
  replay(match,1);
  assert.equal(hero.mana,prior.mana);
 }
 report.cases.push("Time Lapse rolls back position, life and mana only, removes negatives and replays zero-delay mana restoration");
 for(const life of [99,100,101]){
  const {match,hero}=setup([0,0,0,3]);
  hero.hp=life;hero.mana=0;
  match.advance(105);
  for(const sample of hero.skillState.weaver.history){sample.hp=life;sample.mana=0;}
  hero.hp=34000;
  const before=hero.hp;
  cast(match,3);
  if(life===101){assert.equal(hero.hp,101);assert.equal(hero.mana,100);}
  else assert(hero.hp>=before);
 }
 for(const life of [99,100,101]){
  const {match,hero}=setup([0,0,0,0]);
  match.advance(99);
  assert.equal(hero.skillState.weaver.history.length,9);
  send(match,"learn",{arg:3});
  assert.equal(hero.skillState.weaver.history.length,10);
  const saved=hero.skillState.weaver.history[0];
  assert(match.transport(hero,-700*fixed,832*fixed));
  const now=hero.x;
  hero.hp=life;
  cast(match,3);
  assert.equal(hero.x,life===101?saved.x:now);
  assert.equal(hero.hp,life===101?saved.hp:life);
 }
 {
  const {match,hero}=setup([0,0,0,3]);
  const old=hero.x;
  cast(match,3);
  assert.equal(hero.x,old);
  assert(!heroVisuals(match).some(effect=>effect.skill===3));
  assert.equal(heroKit("weaver").target(2),"passive");
 }
 report.cases.push("incomplete historical samples, strict one life boundary and minimum one mana");
 report.passed=true;
}catch(error){report.failure=error.stack;throw error;}
finally{await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
