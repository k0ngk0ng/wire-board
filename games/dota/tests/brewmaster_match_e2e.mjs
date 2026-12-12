import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";
import {pathToFileURL}from "node:url";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {isPaused}from "../shared/status.mjs";
import {isBlinded,blindMissBasisPoints}from "../shared/blind.mjs";
import {evasionBasisPoints}from "../shared/evasion.mjs";
import {slowModifiers,speedModifiers}from "../shared/skill-modifiers.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/brewmaster/",base);
const isolated=process.argv.includes("--isolated");
await mkdir(out,{recursive:true});
const report={passed:false,isolated,nativeRuntimeObserved:false,releaseReady:false,maxOperationBytes:0,replayFrames:0,cases:[]};
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const loaded=next(url,context);
   if(url!==registry)return loaded;
   const source=String(loaded.source);
   if(/\bbrewmaster\s*:\s*brewmasterKit\b/.test(source))return loaded;
   assert(source.includes("export const heroKeys="));
   return {...loaded,source:source.replace("export const heroKeys=",'import {brewmasterKit} from "./brewmaster.mjs";\nkits.brewmaster=brewmasterKit;\nexport const heroKeys=')};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {heroKit,heroVisuals}=await import("../shared/hero-kits/registry.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 report.ruleVersion=ruleVersion;
 const raw=await readFile(process.argv[2]&&!process.argv[2].startsWith("--")?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base));
 report.combatSha256=createHash("sha256").update(raw).digest("hex");
 const data=JSON.parse(raw),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 if(isolated){
  const prepared=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.brewmaster=prepared.hero;
  Object.assign(data.abilities,prepared.abilities);Object.assign(data.summonedUnits,prepared.summonedUnits);
  data.heroKits.brewmaster=prepared;
 }
 assert(heroes.includes("brewmaster")&&data.heroes.brewmaster,"Pandaren Brewmaster absent from actual registered hero data");
 assert.equal(data.heroes.brewmaster.id,"Npbm");
 const kit=heroKit("brewmaster");
 const layout=[0,0,1,1];
 function send(match,actor,type,fields={}){
  const bytes=encodeOperation({actor,type,...fields,frame:match.frame+1,sequence:match.sequences[actor]+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)),type);
  match.advance();
 }
 function fixture(ranks=[0,0,0,0],distance=600,opponent="axe"){
  const game=new DotaMatch(grid,data,"duel",{playerTeams:layout});
  for(const [actor,key]of ["sven","brewmaster","sniper",opponent].entries())send(game,actor,"pick",{arg:heroes.indexOf(key)});
  for(const unit of game.units.values())if(unit.kind!=="hero")unit.hp=0;
  const [ally,hero,target,secondary]=game.players;
  for(const [actor,unit]of game.players.entries()){
   const point=worldPoint(...[[-1000,180],[0,0],[distance,0],[2800,0]][actor]);
   Object.assign(unit,point,{level:16,points:16,idleAggro:false,order:{type:"hold"},nextAttack:3000});
   game.updateVitals(unit);unit.hp=unit.maxHp=1000000;unit.mana=unit.maxMana=1000000;
  }
  game.unitBodies.invalidate();game.vision.update(game,true);
  for(const [slot,rank]of ranks.entries())for(let level=1;level<=rank;level++){
   send(game,1,"learn",{arg:slot});
   assert.equal(hero.skills[slot],level);
  }
  return {game,hero,ally,target,secondary};
 }
 function checkIntegerState(value){
  if(typeof value==="number")assert(Number.isSafeInteger(value),"Noninteger Pandaren Brewmaster checkpoint field: "+value);
  if(value&&typeof value==="object")for(const item of Object.values(value))checkIntegerState(item);
 }
 function replay(game,frames){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:layout});
  peer.restore(JSON.parse(JSON.stringify(game.checkpoint())));
  for(let n=0;n<frames;n++){
   game.advance();peer.advance();
   checkIntegerState(game.hero(1).skillState?.brewmaster);
   assert.equal(game.checksum(),peer.checksum());
   report.replayFrames++;
  }
 }
 function until(game,predicate,limit=100){
  for(let n=0;n<limit&&!predicate();n++)game.advance();
  assert(predicate(),"Expected original spell phase missing");
 }
 function cast(game,slot,target){
  const previous=game.eventId;
  send(game,1,"cast",{arg:slot,target:target?.id??0});
  const event=()=>game.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===game.hero(1).id&&value.skill===slot);
  until(game,event);
  return event();
 }
 function records(game,kind){return game.events.filter(entry=>entry.kind===kind);}
 function place(game,unit,x,y=0){
  Object.assign(unit,worldPoint(x,y));
  game.vision.update(game,true);game.unitBodies.invalidate();
 }
 function splitGame(rank=1,scepter=false,skills=[0,0,0]){
  const party=fixture([...skills,rank],820);
  const {game,hero}=party;
  if(scepter){hero.inventory[0]={id:"I016",charges:0,acquiredAtMs:0};game.syncInventory(hero);}
  const event=cast(game,3);
  const split=records(game,"brewmasterSplit").at(-1);assert(split);
  const [fire,storm,earth]=split.units.map(id=>game.units.get(id));
  for(const unit of [fire,storm,earth]){unit.nextAttack=3000;unit.idleAggro=false;}
  return {...party,fire,storm,earth,split,at:event.frame};
 }
 function owned(game,hero,unit,command,fields={}){
  const descriptor=kit.ownedAbilities(game,hero,unit).find(row=>row.command===command);
  assert(descriptor);
  const type={none:"unitAbilityOrder",unit:"unitAbilityTarget",point:"unitAbilityPoint"}[descriptor.target];
  if(!isolated||typeof game.ownedAbilities==="function")send(game,hero.actor,type,{unit:unit.id,arg:command,...fields});
  else{
   report.awaitingTargetedSummonProtocol=true;
   const op={actor:hero.actor,type,unit:unit.id,arg:command,...fields};
   assert(kit.onOwnedAbilityOrder(game,hero,unit,command,op));
   game.advance();
  }
 }
 function ownedCast(game,unit,id){return records(game,"brewmasterOwnedCast").find(row=>row.source===unit.id&&row.ability===id);}
 for(let rank=1;rank<=4;rank++){
  const {game,hero,ally,target,secondary}=fixture([rank,0,0,0],400);
  place(game,ally,100);place(game,secondary,400+1/256);
  const creep=game.spawnSummoned(target,data.creeps.scourge.melee,[255,0]);
  creep.maxHp=creep.hp=300000;creep.idleAggro=false;
  const level=game.rank(hero,0),previous=hero.mana;
  const start=cast(game,0);
  assert.equal(hero.mana,previous-level.mana*100);
  assert.equal(hero.cooldowns[0],start.frame+260);
  assert.equal(target.hp,target.maxHp-level.damageHundredths*75/100);
  assert.equal(secondary.hp,secondary.maxHp);assert.equal(ally.hp,ally.maxHp);
  assert.equal(slowModifiers(target,game.frame).attack,level.attackSlowBasisPoints);
  assert.deepEqual(slowModifiers(target,game.frame).movement,[level.moveSlowBasisPoints]);
  assert(heroVisuals(game).some(row=>row.model===data.abilities.A06M.effect.model));
  assert(heroVisuals(game).some(row=>row.model===data.abilities.A06M.buff.model&&row.target===target.id));
  replay(game,79);assert(slowModifiers(target,game.frame).attack>0);
  replay(game,1);assert(!slowModifiers(target,game.frame).attack&&slowModifiers(creep,game.frame).attack);
  replay(game,80);assert(!slowModifiers(creep,game.frame).attack);
  report.cases.push("A06M-clap-two-durations-and-boundary-"+rank);
 }
 for(let rank=1;rank<=4;rank++){
  const {game,hero,target,secondary}=fixture([0,rank,0,0],600);
  place(game,secondary,800);
  const start=cast(game,1,target),level=game.rank(hero,1);
  const flight=()=>heroVisuals(game).find(row=>row.kind==="projectile"&&row.model===data.abilities.Acdh.projectile.model);
  assert(flight());assert.equal(hero.cooldowns[1],start.frame+160);
  replay(game,2);assert(flight().x>hero.x&&!isBlinded(game,target));
  until(game,()=>isBlinded(game,target));
  assert.equal(blindMissBasisPoints(game,target),level.missBasisPoints);
  assert.deepEqual(slowModifiers(secondary,game.frame).movement,[level.moveSlowBasisPoints]);
  assert(heroVisuals(game).some(row=>row.model===data.abilities.Acdh.buff.model&&row.target===target.id));
  game.executeUnit(hero,secondary,{purge:true,nativeDamageProfile:{damage:0}});
  replay(game,1);assert(!isBlinded(game,secondary));
  replay(game,158);assert(isBlinded(game,target));replay(game,1);assert(!isBlinded(game,target));
  report.cases.push("Acdh-ANdh-movement-aoe-blind-and-purge-"+rank);
 }
 for(const condition of ["disjoint","blocked","immune"]){
  const {game,hero,target}=fixture([0,1,0,0],620);
  if(condition==="blocked")target.skillState.buffs=["B0BI"];
  cast(game,1,target);
  if(condition==="disjoint")game.disjoint(target);
  if(condition==="immune")target.magicImmune=true;
  replay(game,15);assert(!isBlinded(game,target));assert(!hero.skillState.brewmaster.shots.length);
  report.cases.push("Acdh-rejected-at-impact-"+condition);
 }
 for(let rank=1;rank<=4;rank++){
  const {game,hero,target}=fixture([0,0,rank,0],100);
  const brawler=hero.skillState.brewmaster.brawler,level=game.rank(hero,2);
  assert.equal(evasionBasisPoints(game,hero,target,{}),level.evasionBasisPoints);
  game.advance(brawler.lastAttack+level.idleMs/50-game.frame);
  assert(!brawler.ready);
  replay(game,10);assert(brawler.ready);
  assert(heroVisuals(game).some(row=>row.model===data.abilities.A0MX.weapon.model));
  hero.nextAttack=0;send(game,1,"attack",{target:target.id});send(game,1,"stop");hero.idleAggro=false;
  assert(brawler.ready);
  game.damage(hero,target,4000,"pure");assert(brawler.ready);
  game.damage(hero,target,4001,"pure");assert(!brawler.ready);
  hero.nextAttack=0;game.advance(level.idleMs/50+10);assert(brawler.ready);
  send(game,1,"attack",{target:target.id});
  until(game,()=>records(game,"critical").some(event=>event.source===hero.id));
  const hit=records(game,"critical").at(-1);
  assert(hit.forced&&hit.amount===hit.baseAmount*2);
  assert(!brawler.ready);
  report.cases.push("RI5-R05-TU5-strict-timer-damage-and-crit-"+rank);
 }
 for(const scepter of [false,true])for(let rank=1;rank<=3;rank++){
  const {game,hero,fire,storm,earth,split,at}=splitGame(rank,scepter,[2,3,4]);
  const level=data.abilities.A0MQ.levels[rank-1];
  assert.equal(split.scepter,scepter);assert.deepEqual([fire.key,storm.key,earth.key],level.units);
  assert(hero.hidden&&hero.invulnerable&&isPaused(game,hero));
  assert([fire,storm,earth].every(unit=>unit.ownerActor===1&&unit.ownerHeroId===hero.id&&unit.controllable));
  assert.equal(hero.cooldowns[3],at+level.cooldownMs/50);
  assert.equal(evasionBasisPoints(game,fire,game.hero(2),{}),scepter?2500:0);
  assert.deepEqual(kit.ownedAbilities(game,hero,fire),[]);
  assert.deepEqual(kit.ownedAbilities(game,hero,earth).map(row=>row.abilityId),scepter?["ACtb","A06M"]:["ACtb"]);
  assert.deepEqual(kit.ownedAbilities(game,hero,storm).map(row=>row.abilityId),scepter?["Adsm","ACcy","ANwk","Acdh"]:["Adsm","ACcy","ANwk"]);
  assert(!game.ownedAbility(2,earth.id));
  assert(heroVisuals(game).some(row=>row.model===data.abilities.A0MQ.fire.model));
  send(game,1,"unitMove",{unit:earth.id,x:420,y:0});replay(game,12);
  assert.equal(earth.x-hero.x,game.stats(earth).speed*256/20);
  send(game,1,"unitHold",{unit:earth.id});
  assert.equal(earth.x,hero.x);assert.equal(earth.y,hero.y);
  game.advance(at+level.durationMs/50-game.frame-1);
  assert(hero.hidden);replay(game,1);
  assert(!hero.hidden&&!hero.invulnerable&&!isPaused(game,hero));
  assert.equal(records(game,"brewmasterReturn").at(-1).survivor,earth.id);
  assert([fire,storm,earth].every(unit=>unit.hp===0||!game.units.has(unit.id)));
  report.cases.push("ANef-original-spawns-scepter-inheritance-replay-and-Earth-return-"+rank+"-"+scepter);
 }
 for(const remaining of ["storm","fire","none"]){
  const {game,hero,fire,storm,earth,target,at}=splitGame();
  game.damage(target,earth,earth.hp,"pure");
  if(remaining!=="storm")game.damage(target,storm,storm.hp,"pure");
  if(remaining==="none"){
   game.damage(target,fire,fire.hp,"pure");
   assert.equal(hero.hp,0);assert.equal(target.kills,1);assert(!hero.hidden);
   assert(!hero.skillState.brewmaster.split);
  }else{
   game.advance(at+299-game.frame);replay(game,1);
   assert.equal(records(game,"brewmasterReturn").at(-1).survivor,remaining==="storm"?storm.id:fire.id);
   assert(hero.hp>0&&!hero.hidden);
  }
  report.cases.push("ANef-last-survivor-and-credit-"+remaining);
 }
 {
  const {game,hero,earth,storm,target,secondary}=splitGame(3,true,[4,4,4]);
  place(game,earth,80);place(game,target,340);place(game,storm,-120);
  owned(game,hero,earth,0,{target:target.id});
  until(game,()=>target.stunUntil>game.frame);
  assert.equal(target.stunUntil-game.frame,40);
  assert.equal(records(game,"brewmasterBoulder").at(-1).amount,3750);
  const boulder=kit.ownedAbilities(game,hero,earth).find(row=>row.command===0);
  assert(boulder.until>game.frame);
  owned(game,hero,earth,1,{});
  until(game,()=>ownedCast(game,earth,"A06M"));
  assert.deepEqual(slowModifiers(target,game.frame).movement,[5500]);
  place(game,secondary,390);
  owned(game,hero,storm,3,{target:secondary.id});
  until(game,()=>isBlinded(game,secondary));assert.equal(blindMissBasisPoints(game,secondary),7500);
  replay(game,5);
  report.cases.push("ACtb-and-independent-Scepter-clap-and-haze");
 }
 {
  const {game,hero,storm,target}=splitGame(3,false);
  place(game,storm,100);place(game,target,390);
  const mana=storm.mana;
  owned(game,hero,storm,1,{target:target.id});
  until(game,()=>isPaused(game,target));replay(game,6);
  assert(target.invulnerable&&target.skillState.nativeFlyHeightFixed>0);
  assert(storm.mana<=mana-15000+100);
  assert(heroVisuals(game).some(row=>row.model===data.abilities.ACcy.effect.model));
  owned(game,hero,storm,0,{x:390,y:0});until(game,()=>ownedCast(game,storm,"Adsm"));
  assert(!target.invulnerable&&!isPaused(game,target));
  assert.equal(target.skillState.nativeFlyHeightFixed,0);
  owned(game,hero,storm,2);until(game,()=>ownedCast(game,storm,"ANwk"));
  replay(game,12);assert(game.isInvisible(storm));
  assert.equal(speedModifiers(storm,game.frame).move,5000);
  storm.nextAttack=0;send(game,1,"unitAttack",{unit:storm.id,target:target.id});
  until(game,()=>records(game,"brewmasterWindHit").length);
  assert.equal(records(game,"brewmasterWindHit").at(-1).bonus,10000);
  assert(!game.isInvisible(storm));replay(game,4);
  report.cases.push("storm-cyclone-dispel-guard-and-Wind-Walk-one-hit");
 }
 {
  const {game,hero,fire,target,at}=splitGame(3,true);
  place(game,fire,150);place(game,target,360);
  assert.deepEqual(kit.ownedAbilities(game,hero,fire),[]);
  game.advance(at+20-game.frame);
  assert.equal(records(game,"brewmasterImmolation").at(-1).hits.find(hit=>hit.target===target.id).amount,3375);
  assert.equal(kit.ownedAbilities(game,hero,game.units.get(hero.skillState.brewmaster.split.storm)).length,3);
  report.cases.push("Apig-second-pulse-and-unlearned-copies-hidden");
 }
 {
  const {game,hero,storm,earth,target}=splitGame(3,true,[1,1,1]);
  place(game,storm,80);place(game,target,370);
  for(const [caster,command]of [[storm,1],[storm,3],[earth,0]]){
   const descriptor=kit.ownedAbilities(game,hero,caster).find(row=>row.command===command);
   assert(!kit.canOwnedTarget(game,hero,caster,descriptor));
   assert(!kit.canOwnedTarget(game,hero,caster,descriptor,hero));
   assert(!kit.canOwnedTarget(game,target,caster,descriptor,target));
   assert(!kit.canOwnedTarget(game,hero,caster,{...descriptor,command:99},target));
   target.invisible=true;
   assert(!kit.canOwnedTarget(game,hero,caster,descriptor,target));
   target.invisible=false;target.magicImmune=true;
   assert(!kit.canOwnedTarget(game,hero,caster,descriptor,target));
   target.magicImmune=false;
   assert(kit.canOwnedTarget(game,hero,caster,descriptor,target));
  }
  owned(game,hero,storm,1,{target:target.id});
  assert(kit.ownedOrderBusy(game,hero,storm));assert(!kit.ownedOrderBusy(game,hero,earth));
  assert.equal(storm.order.type,"hold");
  if(!isolated||typeof game.ownedAbilities==="function"){
   send(game,hero.actor,"unitAbilityPoint",{arg:0,unit:storm.id,x:370,y:0,queue:true});
   assert.equal(storm.skillState.orderQueue.length,1);
   assert.equal(storm.skillState.orderQueue[0].arg,0);
   assert.equal(storm.skillState.orderQueue[0].type,"unitAbilityPoint");
   assert(!ownedCast(game,storm,"ACcy")&&!ownedCast(game,storm,"Adsm"));
   replay(game,3);
   assert.equal(storm.skillState.orderQueue.length,1);
   until(game,()=>ownedCast(game,storm,"ACcy"));
   const first=ownedCast(game,storm,"ACcy");
   const started=records(game,"queuedOrderStart").find(row=>row.source===storm.id);
   assert(started&&started.n>first.n&&started.frame>=first.frame);
   assert.equal(storm.skillState.orderQueue.length,0);
   assert(kit.ownedOrderBusy(game,hero,storm)&&isPaused(game,target));
   until(game,()=>ownedCast(game,storm,"Adsm"));
   assert(ownedCast(game,storm,"Adsm").frame>first.frame);
   assert(!isPaused(game,target)&&!kit.ownedOrderBusy(game,hero,storm));
   assert(!records(game,"queuedOrderRejected").length);
   report.cases.push("Shift-point-dispel-starts-only-after-Cyclone-release");
  }else{
   until(game,()=>ownedCast(game,storm,"ACcy"));
   assert(!kit.ownedOrderBusy(game,hero,storm));
   report.cases.push("spirit-hold-order-busy-for-cast-lifetime");
  }
 }
 {
  const {game,hero,target}=fixture([1,1,1,1],200);
  hero.points=0;hero.gold=0;
  const op=computerOrder(game,1);assert.equal(op.actor,1);assert.equal(op.type,"cast");assert.equal(op.arg,0);
  target.invisible=true;assert.equal(kit.aiOrder(game,hero,target),null);
  report.cases.push("team-aware-AI-and-invisible-target-refusal");
 }
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
