import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/obsidian-destroyer/",base);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated"),key="obsidianDestroyer",actor=2,playerTeams=[0,1,0,1,1];
const report={passed:false,isolatedRegistration:isolated,nativeRuntimeObserved:false,playerTeams,actor,replayFrames:0,maxOperationBytes:0,commands:0,cases:[],failures:[]};
function run(name,fn){
 try{fn();report.cases.push(name);}
 catch(error){report.failures.push({name,stack:error.stack});}
}
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const result=next(url,context);
   if(url!==registry)return result;
   const source=Buffer.from(result.source).toString();
   if(/\bobsidianDestroyer\s*:\s*obsidianDestroyerKit\b/.test(source))return result;
   assert(source.includes("export const heroKeys="));
   return {...result,source:'import {obsidianDestroyerKit}from "./obsidian-destroyer.mjs";\n'+source.replace("export const heroKeys=","kits.obsidianDestroyer=obsidianDestroyerKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {heroKit,heroVisuals}=await import("../shared/hero-kits/registry.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {changeNativeIntelligence,nativeIntelligence,nativeAttributeAdjustments}=await import("../shared/native-attributes.mjs");
 const {isPaused,applyStun}=await import("../shared/status.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 Object.assign(report,{ruleVersion,combatSha256:createHash("sha256").update(raw).digest("hex"),heroCount:Object.keys(data.heroes).length});
 if(isolated){
  const candidate=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes[key]=candidate.hero;
  Object.assign(data.abilities,candidate.abilities);
 }
 assert(heroes.includes(key)&&data.heroes[key]?.id==="U00P","U00P missing from the real roster or combat archive");
 assert.equal(heroKit(key),(await import("../shared/hero-kits/obsidian-destroyer.mjs")).obsidianDestroyerKit);
 function send(match,type,fields={}){
  const seat=fields.actor??actor;
  const bytes=encodeOperation({actor:seat,type,...fields,frame:match.frame+1,sequence:match.sequences[seat]+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)));
  report.commands++;
  match.advance();
 }
 function replay(match,frames){
  assert(Number.isSafeInteger(frames)&&frames>=0);
  const peer=new DotaMatch(grid,data,"duel");peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(match.checksum(),peer.checksum());
  for(let n=0;n<frames;n++){
   match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());
   report.replayFrames++;
  }
 }
 function cast(match,hero,slot,target){
  const prior=match.eventId;
  send(match,slot===3?"groundCast":"cast",slot===3?{arg:slot,x:target[0],y:target[1]}:{arg:slot,target:target?.id??0});
  for(let i=0;i<30;i++){
   const event=match.events.find(value=>value.n>prior&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);
   if(event){hero.idleAggro=false;hero.target=0;return event;}
   match.advance();
  }
  assert.fail("cast did not reach effect: "+slot);
 }
 function place(unit,x,y=832){
  Object.assign(unit,worldPoint(x,y),{order:{type:"hold"},nextAttack:100000,route:[],cursor:0,target:0,idleAggro:false});
 }
 function refresh(match){match.unitBodies.invalidate();match.vision.update(match,true);}
 function fixture(ranks){
  const match=new DotaMatch(grid,data,"duel",{playerTeams});
  for(const [seat,name]of ["sven","sniper",key,"lina","zeus"].entries())send(match,"pick",{actor:seat,arg:heroes.indexOf(name)});
  const hero=match.hero(actor),target=match.hero(1),ally=match.hero(0),far=match.hero(3),side=match.hero(4);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const [unit,x,y]of [[hero,-960,832],[target,-840,832],[far,-520,1320],[side,-650,460],[ally,-1300,832]]){
   place(unit,x,y);Object.assign(unit,{level:16,points:15,facing:0});
   match.updateVitals(unit);unit.hp=unit.maxHp;unit.mana=unit.maxMana;
  }
  refresh(match);
  for(const [slot,count]of ranks.entries())for(let i=0;i<count;i++)send(match,"learn",{arg:slot});
  assert.deepEqual(hero.skills,ranks);
  match.advance(21-match.frame+match.started);
  return {match,hero,ally,target,far,side};
 }
 function until(match,frame){replay(match,frame-match.frame);}
 function ownEvents(match,hero,kind){return match.events.filter(entry=>entry.kind===kind&&entry.source===hero.id);}
 function state(hero){return hero.skillState.obsidianDestroyer;}
 const kit=heroKit(key);
 function requestRoll(match,roll){
  for(let n=1;n<10000;n++){
   const seed=Math.imul(n,2654435769)>>>0;
   if(1+((Math.imul(seed,1664525)+1013904223)>>>0)%100===roll){match.seed=seed;return;}
  }
  assert.fail("no deterministic seed for "+roll);
 }
 function fire(match,hero,target,manual){
  hero.nextAttack=0;
  if(manual)send(match,"cast",{arg:0,target:target.id});
  else send(match,"attack",{target:target.id});
  assert.equal(hero.windup?.type,"attack");until(match,hero.windup.at);
  const shot=match.effects.find(hit=>hit.kind==="attack"&&hit.source===hero.id&&hit.target===target.id);
  assert(shot);return shot;
 }
 function stop(match,hero){send(match,"stop");hero.idleAggro=false;hero.nextAttack=100000;hero.target=0;}
 function scepter(match,hero){
  const item={id:match.nextId++,itemId:"I0AY",charges:0,x:hero.x,y:hero.y};
  match.drops.push(item);send(match,"pickup",{target:item.id});replay(match,2);
  assert(hero.inventory.some(entry=>entry?.id==="I0ML"));
 }
 run("seat two, alternate pose, four rank trees and deterministic AI",()=>{
  const {match,hero,target}=fixture([4,4,4,3]);
  assert.equal(hero.points,0);assert.equal(hero.properName,"Harbinger");
  assert.deepEqual(match.blueprint(hero).animationProperties,["alternate"]);
  assert.equal(match.stats(hero).range,450);assert.equal(match.stats(hero).projectile,900);
  assert(!match.canCast(hero,2));assert(!match.canCast(hero,0,hero));
  const checksum=match.checksum(),candidate=kit.aiOrder(match,hero,target);
  assert.equal(checksum,match.checksum());assert(candidate);
  const op=computerOrder(match,actor);assert.equal(op.actor,actor);
  assert(["cast","groundCast","autocastOn"].includes(op.type));
  send(match,op.type,op);replay(match,8);
 });
 run("four manual Arcane Orb levels, cost paid once and current mana at impact",()=>{
  for(let rank=1;rank<=4;rank++){
   const {match,hero,target}=fixture([rank,0,0,0]),mana=hero.mana;
   const shot=fire(match,hero,target,true);
   assert.equal(mana-hero.mana,10000);
   assert.equal(shot.projectile.speed,1500);assert(shot.projectile.model.endsWith("illidanmissile.mdx"));
   hero.mana=30000;
   until(match,shot.at);
   const event=ownEvents(match,hero,"obsidianOrb").at(-1);
   assert.equal(event.target,target.id);assert.equal(event.amount,400*(rank+5));assert(event.manual);
   assert.equal(event.text,"+"+String(4*(5+rank)));
   assert(!hasUnitAbility(match,target,"B06Y"));
   assert(!ownEvents(match,hero,"obsidianOrbRestore").length);
  }
 });
 run("autocast toggle, insufficient mana, canceled shot, disjoint, ordinary projectile and summoning bonus",()=>{
  const {match,hero,target,far}=fixture([3,0,0,0]);
  send(match,"autocastOn",{arg:0});assert(kit.autocastState(match,hero,0).enabled);
  hero.nextAttack=0;
  const mana=hero.mana;send(match,"attack",{target:target.id});stop(match,hero);
  assert.equal(hero.mana,mana);
  const shot=fire(match,hero,target,false);
  assert.equal(shot.projectile.speed,1500);assert.equal(hero.mana,mana-10000);
  match.disjoint(target);until(match,shot.at);assert(!ownEvents(match,hero,"obsidianOrb").length);
  stop(match,hero);
  hero.mana=100;const ordinary=fire(match,hero,target,false);assert.equal(ordinary.projectile.speed,900);
  until(match,ordinary.at);stop(match,hero);
  send(match,"autocastOff",{arg:0});assert(!kit.autocastState(match,hero,0).enabled);
  const image=match.spawnSummoned(far,match.blueprint(far),[-820,832],{ability:"illusion"});
  image.illusion=true;image.hp=image.maxHp=100000;place(image,-820);refresh(match);
  hero.mana=40000;
  const magical=fire(match,hero,image,true);
  until(match,magical.at);
  const effect=ownEvents(match,hero,"obsidianOrb").at(-1);
  assert.equal(effect.summonBonus,30000);
  assert.equal(effect.amount,Math.round((effect.mana+10000)*8/100)+30000);
  target.mechanical=true;assert(!match.canCast(hero,0,target));
  target.mechanical=false;target.magicImmune=true;assert(!match.canCast(hero,0,target));
 });
 run("Essence Aura distinct 75-point helpers, 40 percent gate, 1000 aura and strict 1400 spell gate",()=>{
  for(let rank=1;rank<=4;rank++){
   const {match,hero,ally,target}=fixture([0,0,rank,0]);
   const base=data.heroes[key].baseMana+match.stats(hero).INT*data.heroes[key].manaPerIntelligence;
   assert.equal(hero.maxMana,(base+rank*75)*100);
   assert(hasUnitAbility(match,hero,"B06X")&&hasUnitAbility(match,ally,"B06X"));
   assert(!hasUnitAbility(match,target,"B06X"));
   assert(heroVisuals(match).some(value=>value.attachment==="origin"&&value.target===ally.id&&value.model.endsWith("generalauratarget.mdx")));
   const expected=Math.round(ally.maxMana*(rank+1)*5/100);
   ally.mana=0;
   requestRoll(match,41);
   match.notifySpellEffect(ally,{ability:"A190",kind:"hero",slot:0});
   assert.equal(ally.mana,0);
   requestRoll(match,40);
   match.notifySpellEffect(ally,{ability:"A190",kind:"hero",slot:0});
   assert.equal(ally.mana,expected);
   assert(heroVisuals(match).some(value=>value.attachment==="overhead"&&value.target===ally.id));
   const seed=match.seed;
   for(const ability of ["A0MP","A1C0",data.abilities.A0IF.itemExclusions[0]])match.notifySpellEffect(ally,{ability,kind:"hero",slot:0});
   assert.equal(match.seed,seed);assert.equal(ally.mana,expected);
   place(ally,-2360);requestRoll(match,1);
   match.notifySpellEffect(ally,{ability:"A190",kind:"hero",slot:0});
   assert.equal(ally.mana,expected);
   ally.x++;requestRoll(match,1);
   match.notifySpellEffect(ally,{ability:"A190",kind:"hero",slot:0});
   assert.equal(ally.mana,expected*2);
   replay(match,2);assert(!hasUnitAbility(match,ally,"B06X"));
  }
 });
 run("automatic Orb rolls at hit use a different 10 percent per level gate than manual spell effects",()=>{
  for(const [rank,roll]of [[1,10],[1,11],[4,40],[4,41]]){
   const {match,hero,target}=fixture([1,0,rank,0]);
   hero.mana=30000;send(match,"autocastOn",{arg:0});
   const shot=fire(match,hero,target,false);until(match,shot.at-1);
   requestRoll(match,roll);
   const before=hero.mana;replay(match,1);
   assert.equal(hero.mana,before+(roll<=rank*10?Math.round(hero.maxMana/4):0));
   assert.equal(ownEvents(match,hero,"obsidianOrbRestore").length,roll<=rank*10?1:0);
   assert.equal(ownEvents(match,hero,"obsidianAuraRoll").length,0);
   stop(match,hero);send(match,"autocastOff",{arg:0});
   const single=fire(match,hero,target,true);
   until(match,single.at);
   assert.equal(ownEvents(match,hero,"obsidianAuraRoll").length,1);
   assert.equal(ownEvents(match,hero,"obsidianOrbRestore").length,roll<=rank*10?1:0);
  }
 });
 run("Astral hero-only targeting, target-side viewer, clocked selection restoration, four 50 second exchanges",()=>{
  for(let rank=1;rank<=4;rank++){
   const {match,hero,target}=fixture([0,rank,0,0]);
   const amount=1+3*rank,sourceInt=nativeIntelligence(match,hero),before=nativeIntelligence(match,target),mana=hero.mana,targetMana=target.mana;
   const event=cast(match,hero,1,target);
   assert.equal(hero.cooldowns[1],event.frame+[360,320,280,240][rank-1]);
   assert.equal(hero.mana,mana-[12000,14000,16000,18000][rank-1]+amount*1300);
   assert.equal(target.mana,targetMana-amount*1300);
   assert.equal(nativeIntelligence(match,hero),sourceInt+amount);
   assert.equal(nativeIntelligence(match,target),before-amount);
   assert(target.invulnerable&&target.hidden&&isPaused(match,target)&&!match.visibleTo(hero.team,target));
   assert.equal(hero.skillState.nativeHandles[748],target.id);
   assert.equal(target.skillState.nativeIntegers[4303],1);
   const viewer=[...match.units.values()].find(unit=>unit.key==="o019");
   assert(viewer&&viewer.ownerActor===target.actor&&viewer.expires===event.frame+(rank+1)*20);
   assert(heroVisuals(match).some(art=>art.model.endsWith("zombifytarget.mdx")&&art.kind==="ground"&&art.x===target.x));
   until(match,event.frame+rank*20-1);assert(target.hidden);replay(match,1);
   assert(!target.hidden&&!target.invulnerable&&!isPaused(match,target));
   assert.equal(target.skillState.nativeIntegers[4303],2);
   assert.equal(hero.skillState.nativeHandles[748],undefined);
   assert(match.events.some(entry=>entry.kind==="selectUnit"&&entry.target===target.id&&entry.audienceActor===target.actor));
   match.advance(event.frame+996-match.frame);until(match,event.frame+999);
   assert.equal(nativeIntelligence(match,target),before-amount);replay(match,1);
   assert.equal(nativeIntelligence(match,target),before);assert.equal(nativeIntelligence(match,hero),sourceInt);
   assert.equal(state(hero).exchanges.length,0);
  }
 });
 run("Astral ally disable-help, self, enemy spell block, base intelligence cap and early death rollback",()=>{
  for(const mode of ["self","ally","disabled","blocked","low","casterDead"]){
   const {match,hero,target,ally}=fixture([0,4,0,0]);
   const unit=mode==="self"?hero:mode==="ally"||mode==="disabled"?ally:target;
   if(mode==="disabled"){
    ally.skillState??={};ally.skillState.nativePlayerBooleans={139:true};
    const mana=hero.mana;
    send(match,"cast",{arg:1,target:ally.id});replay(match,8);
    assert(!ally.hidden&&hero.mana===mana&&!hero.cooldowns[1]);
    assert(ownEvents(match,hero,"interfaceError").some(entry=>entry.audienceActor===actor));
    continue;
   }
   if(mode==="blocked"){target.skillState??={};target.skillState.buffs=["BNss"];}
   if(mode==="low"){changeNativeIntelligence(match,target,2-nativeIntelligence(match,target));target.attributeRank=3;match.updateVitals(target);}
   const event=cast(match,hero,1,unit);
   if(mode==="blocked"){
    assert(!target.hidden&&!isPaused(match,target)&&!state(hero).exchanges.length);
    assert([...match.units.values()].some(value=>value.key==="o019"&&value.ownerActor===target.actor));continue;
   }
   assert(unit.hidden&&isPaused(match,unit));
   if(mode==="low")assert.equal(nativeIntelligence(match,target),0);
   if(unit.team===hero.team)assert(!state(hero).exchanges.length);
   if(mode==="casterDead"){
    match.damage(target,hero,hero.maxHp*3,"pure");assert(!state(hero).exchanges.length);
    assert.deepEqual(nativeAttributeAdjustments(target),{STR:0,AGI:0,INT:0});
   }
   until(match,event.frame+80);assert(!unit.hidden&&!isPaused(match,unit));
  }
 });
 run("overlapping intelligence timers return both sides on target death",()=>{
  const {match,hero,target}=fixture([0,2,0,0]);
  cast(match,hero,1,target);
  match.advance(hero.cooldowns[1]-match.frame);
  place(hero,-960);place(target,-840);refresh(match);
  cast(match,hero,1,target);
  assert.equal(state(hero).exchanges.length,2);assert.equal(nativeAttributeAdjustments(hero).INT,14);
  replay(match,40);
  match.damage(hero,target,target.maxHp*2,"pure");
  assert.equal(nativeAttributeAdjustments(hero).INT,0);assert.equal(nativeAttributeAdjustments(target).INT,0);
  replay(match,4);
 });
 run("three normal and Scepter Eclipse ranks, threshold neighbors, 400 to 600 real radius and original nine effects",()=>{
  for(const upgraded of [false,true])for(let rank=1;rank<=3;rank++){
   const {match,hero,target,far,side,ally}=fixture([0,0,0,rank]);
   if(upgraded)scepter(match,hero);
   const radius=300+100*rank,limit=[10,30,50][rank-1],source=nativeIntelligence(match,hero,true),multiplier=7+rank+Number(upgraded);
   assert.equal(match.rank(hero,3).castRange,(upgraded?650:550)+50*rank);
   for(const [unit,gap,x]of [[target,limit-1,-840],[far,limit,-840+radius],[side,1,-840+radius]]){
    place(unit,x);
    changeNativeIntelligence(match,unit,source-gap-nativeIntelligence(match,unit,true));
    unit.mana=unit.maxMana;
   }
   side.x++;refresh(match);
   const before=hero.mana;
   const event=cast(match,hero,3,[-840,832]);
   assert.equal(hero.cooldowns[3],event.frame+3200);assert.equal(before-hero.mana,[17500,25000,32500][rank-1]);
   const hits=ownEvents(match,hero,"obsidianEclipseHit");
   assert.equal(hits.length,2);assert(!hits.some(hit=>hit.target===side.id||hit.target===ally.id));
   assert.equal(hits.find(hit=>hit.target===target.id).amount,(limit-1)*multiplier*75);
   assert.equal(target.mana,Math.floor(target.maxMana/4));assert.equal(far.mana,upgraded?Math.floor(far.maxMana/4):far.maxMana);
   assert.equal(heroVisuals(match).filter(row=>row.model.endsWith("markofchaostarget.mdx")).length,9);
   assert(heroVisuals(match).some(row=>row.model.endsWith("spellbreakerattack.mdx")&&row.attachment==="overhead"));
   replay(match,7);
  }
 });
 run("Eclipse hidden Astral exception uses strict range and restores invulnerability on surviving victims",()=>{
  for(const offset of [0,1]){
   const {match,hero,target}=fixture([0,4,0,1]);
   const prison=cast(match,hero,1,target),hp=target.hp;
   cast(match,hero,3,[-440-offset,832]);
   assert.equal(target.hp<hp,Boolean(offset));
   assert(target.hidden&&target.invulnerable);
   until(match,prison.frame+80);assert(!target.invulnerable&&!target.hidden);
  }
 });
 run("nonpositive difference cannot inflict Eclipse damage or consume mana, magical immunity is separate",()=>{
  const {match,hero,target,far,side}=fixture([0,0,0,3]);
  const source=nativeIntelligence(match,hero,true);
  for(const [unit,diff]of [[target,0],[far,-4],[side,20]]){
   place(unit,-930+unit.id*70);changeNativeIntelligence(match,unit,source-diff-nativeIntelligence(match,unit,true));unit.mana=unit.maxMana;
  }
  side.magicImmune=true;refresh(match);cast(match,hero,3,[-840,832]);
  for(const unit of [target,far]){assert.equal(unit.hp,unit.maxHp);assert.equal(unit.mana,unit.maxMana);}
  assert.equal(side.hp,side.maxHp);assert.equal(side.mana,Math.floor(side.maxMana/4));replay(match,10);
 });
 report.passed=!report.failures.length&&report.maxOperationBytes<=20;
}finally{
 await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
assert(report.passed);
