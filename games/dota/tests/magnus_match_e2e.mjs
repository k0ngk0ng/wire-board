import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";
import {pathToFileURL}from "node:url";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {slowModifiers}from "../shared/skill-modifiers.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/magnus/",base);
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
   if(/\bmagnus\s*:\s*magnusKit\b/.test(source))return loaded;
   assert(source.includes("export const heroKeys="));
   return {...loaded,source:source.replace("export const heroKeys=",'import {magnusKit} from "./magnus.mjs";\nkits.magnus=magnusKit;\nexport const heroKeys=')};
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
  data.heroes.magnus=prepared.hero;
  Object.assign(data.abilities,prepared.abilities);
  data.heroKits.magnus=prepared;
 }
 assert(heroes.includes("magnus")&&data.heroes.magnus,"Magnataur absent from actual registered hero data");
 assert.equal(data.heroes.magnus.id,"UC11");
 const kit=heroKit("magnus");
 const layout=[0,0,1,1];
 function send(match,actor,type,fields={}){
  const bytes=encodeOperation({actor,type,...fields,frame:match.frame+1,sequence:match.sequences[actor]+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)),type);
  match.advance();
 }
 function fixture(ranks=[0,0,0,0],distance=600,opponent="axe"){
  const game=new DotaMatch(grid,data,"duel",{playerTeams:layout});
  for(const [actor,key]of ["sven","magnus","sniper",opponent].entries())send(game,actor,"pick",{arg:heroes.indexOf(key)});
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
  if(typeof value==="number")assert(Number.isSafeInteger(value),"Noninteger Magnataur checkpoint field: "+value);
  if(value&&typeof value==="object")for(const item of Object.values(value))checkIntegerState(item);
 }
 function replay(game,frames){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:layout});
  peer.restore(JSON.parse(JSON.stringify(game.checkpoint())));
  for(let n=0;n<frames;n++){
   game.advance();peer.advance();
   checkIntegerState(game.hero(1).skillState?.magnus);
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
  if(slot===0||slot===2)send(game,1,"groundCast",{arg:slot,x:Math.round(target.x/256),y:Math.round(target.y/256)});
  else send(game,1,"cast",{arg:slot,target:target?.id??0});
  const event=()=>game.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===game.hero(1).id&&value.skill===slot);
  until(game,event);
  return event();
 }
 function records(game,kind){return game.events.filter(entry=>entry.kind===kind);}
 function place(game,unit,x,y=0){
  Object.assign(unit,worldPoint(x,y));
  game.vision.update(game,true);game.unitBodies.invalidate();
 }
 for(let rank=1;rank<=4;rank++){
  const {game,hero,ally,target,secondary}=fixture([rank,0,0,0],280);
  place(game,ally,150);place(game,secondary,780,150);
  const mana=hero.mana,start=cast(game,0,worldPoint(450,0));
  assert.equal(hero.mana,mana-9000);assert.equal(hero.cooldowns[0],start.frame+220-20*rank);
  const projectile=()=>heroVisuals(game).find(value=>value.model===data.abilities.A02S.projectile.model);
  assert.equal(projectile().kind,"projectile");assert.equal(projectile().x,0);
  replay(game,2);assert.equal(projectile().x,105*256);assert.equal(target.hp,target.maxHp);
  game.advance();assert.equal(target.hp,target.maxHp-5625*rank);
  replay(game,17);
  const impacts=records(game,"magnusShockwaveHit");
  assert.deepEqual(impacts.map(event=>event.target),[target.id,secondary.id]);assert.equal(ally.hp,ally.maxHp);
  assert(impacts.every(event=>event.amount===5625*rank));
  assert.equal(projectile().sequence,"death");assert.equal(projectile().x,1000*256);
  replay(game,8);assert(!projectile());
  report.cases.push("AOsh-Swept-wave-rank-"+rank);
 }
 for(const excluded of ["magicImmune","mechanical","invulnerable"]){
  const {game,hero,target,secondary}=fixture([1,0,0,0],250);
  target[excluded]=true;place(game,secondary,755,150+1/256);
  cast(game,0,worldPoint(500,0));game.damage(target,hero,hero.hp,"pure");replay(game,20);
  assert(!records(game,"magnusShockwaveHit").length);
  report.cases.push("AOsh-origin-caster-death-and-exclusion-"+excluded);
 }
 for(let rank=1;rank<=4;rank++){
  const {game,hero,ally,target,secondary}=fixture([0,rank,0,0],180);
  place(game,ally,90);place(game,secondary,380);
  assert(game.canCast(hero,1,hero));assert(!game.canCast(hero,1,target));
  const previous=game.stats(ally),start=cast(game,1,ally),level=data.abilities.A037.levels[rank-1];
  assert.equal(hero.cooldowns[1],start.frame+level.cooldownMs/50);
  assert.equal(game.stats(ally).min,Math.floor(previous.min*(110+rank*10)/100));
  assert.equal(game.stats(ally).max,Math.floor(previous.max*(110+rank*10)/100));
  assert(ally.skillState.buffs.includes("B00U"));assert(ally.nativeAbilities.includes(level.book));
  const visual=()=>heroVisuals(game).filter(row=>row.target===ally.id&&row.model===data.abilities.A037.buff.model);
  assert.deepEqual(visual().map(item=>item.attachment),["hand,left","hand,right"]);
  const audio=records(game,"skillSound").find(row=>row.key==="magnusEmpower");
  assert(audio&&!audio.global&&audio.target===ally.id);
  ally.nextAttack=0;send(game,0,"attack",{target:target.id});
  until(game,()=>records(game,"magnusEmpowerCleave").length);
  const cleave=records(game,"magnusEmpowerCleave").at(-1);
  assert.equal(cleave.source,ally.id);assert.equal(cleave.target,secondary.id);
  assert.equal(cleave.amount,Math.floor(cleave.rawAttack*level.cleaveBasisPoints/10000));
  send(game,0,"stop");ally.idleAggro=false;
  game.advance(start.frame+799-game.frame);assert(ally.skillState.buffs.includes("B00U"));
  replay(game,1);assert.equal(game.stats(ally).min,previous.min);
  assert(!ally.skillState.buffs.includes("B00U")&&!ally.nativeAbilities.includes(level.book));
  assert(!visual().length||visual().every(row=>row.sequence==="death"));
  report.cases.push("A037-Empower-allied-melee-bonus-cleave-live-clock-"+rank);
 }
 {
  const {game,hero}=fixture([0,4,0,0]);
  const previous=game.stats(hero).max;
  cast(game,1,hero);replay(game,7);
  hero.skillState.buffs=hero.skillState.buffs.filter(id=>id!=="B00U");
  replay(game,12);assert(hero.nativeAbilities.includes("A1Q3"));
  replay(game,1);assert.equal(game.stats(hero).max,previous);
  assert(!hero.nativeAbilities.includes("A1Q3"));
  report.cases.push("RO4-B00U-removal-on-next-one-second-poll");
 }
 {
  const {game,hero,target}=fixture([0,1,0,0]);
  cast(game,1,hero);send(game,1,"learn",{arg:1});
  game.advance(hero.cooldowns[1]-game.frame);
  cast(game,1,hero);assert.equal(hero.skillState.attackPercentBonuses.filter(row=>row.source===hero.id).length,1);
  assert(hero.nativeAbilities.includes("A1Q1"));
  game.damage(target,hero,hero.hp,"pure");
  assert(!hero.nativeAbilities.includes("A1Q1")&&!hero.skillState.buffs.includes("B00U"));
  report.cases.push("R24-refresh-and-death-cleanup");
 }
 for(let rank=1;rank<=4;rank++){
  const {game,hero,target,secondary}=fixture([0,0,rank,0],120);
  place(game,secondary,245);
  const start=cast(game,2,worldPoint(4000,0)),level=data.abilities.A1RD.levels[rank-1];
  assert.equal(hero.cooldowns[2],start.frame+600);
  assert(hero.pathingDisabled);assert.equal(kit.presentation(game,hero).timeScaleMilli,1500);
  assert.equal(hero.animationOverride.sequence,"walk fast");
  assert(heroVisuals(game).some(value=>value.attachment==="head"&&value.model===data.abilities.A1RD.tusk.model));
  replay(game,1);assert.equal(hero.x,38*256);assert.equal(target.x,hero.x);
  assert(target.pathingDisabled);assert.equal(target.skillState.nativeIntegers[4404],1);
  replay(game,2);assert(secondary.pathingDisabled);
  assert(heroVisuals(game).some(row=>row.model===data.abilities.A1RD.boulder.model));
  until(game,()=>!hero.skillState.magnus.skewer);
  const end=records(game,"magnusSkewerEnd").at(-1);
  assert.equal(end.steps,Math.floor(level.maximumDistance/19)+1);
  assert.equal(end.x,19*256*end.steps);
  assert.equal(end.atUs-start.frame*50000,end.steps*20000);
  assert.deepEqual(end.passengers,[target.id,secondary.id]);
  assert.equal(hero.order.target,target.id);assert(!hero.pathingDisabled&&!target.pathingDisabled&&!secondary.pathingDisabled);
  assert.equal(kit.presentation(game,hero).timeScaleMilli,1000);
  assert.equal(records(game,"magnusSkewerHit").length,2);
  assert(records(game,"magnusSkewerHit").every(row=>row.amount===5250*rank));
  assert.deepEqual(slowModifiers(target,game.frame).movement,[4000]);
  replay(game,49);assert.deepEqual(slowModifiers(target,game.frame).movement,[4000]);
  replay(game,1);assert(!slowModifiers(target,game.frame).movement.length);
  assert(!target.nativeAbilities.includes("A1Q6")&&!target.skillState.buffs.includes("B0CX"));
  game.advance(101);assert.equal(target.skillState.nativeIntegers[4404],2);
  report.cases.push("RF4-R64-R54-travel-delivery-slow-markers-and-attack-"+rank);
 }
 for(const [distance,steps]of [[0,1],[18,1],[19,2],[38,3]]){
  const {game,hero}=fixture([0,0,1,0],1000);
  cast(game,2,worldPoint(distance,0));replay(game,3);
  const end=records(game,"magnusSkewerEnd").at(-1);
  assert.equal(end.steps,steps);assert.equal(hero.x,19*256*steps);
  report.cases.push("R64-strict-limit-plus-final-step-"+distance);
 }
 {
  const {game,hero,target,secondary}=fixture([0,0,1,0],115);
  place(game,secondary,125);target.magicImmune=true;secondary.abilities=["A04R"];
  const images=[];
  for(let n=0;n<8;n++){
   const copy=game.spawnSummoned(target,game.blueprint(target),[130+n,0],{durationMs:5000});
   copy.idleAggro=false;copy.illusion=true;copy.nextAttack=3000;copy.hp=1000000;images.push(copy.id);
  }
  const creep=game.spawnSummoned(target,data.creeps.scourge.melee,[110,0],{durationMs:5000});
  creep.idleAggro=false;creep.nextAttack=3000;
  cast(game,2,worldPoint(390,0));replay(game,1);
  assert.equal(hero.skillState.magnus.skewer.passengers.length,2);
  replay(game,8);
  assert.deepEqual(records(game,"magnusSkewerEnd").at(-1).passengers,images.slice(0,7));
  assert(!creep.pathingDisabled&&!target.pathingDisabled&&!secondary.pathingDisabled);
  report.cases.push("D21-seven-slots-one-per-evaluation-and-hero-filter");
 }
 {
  const {game,hero,target}=fixture([0,0,1,0],100);
  cast(game,2,worldPoint(500,0));game.advance();
  assert(target.pathingDisabled);game.damage(target,hero,hero.hp,"pure");
  assert(!target.pathingDisabled&&!hero.pathingDisabled&&!hero.skillState.magnus.skewer);
  assert.equal(records(game,"magnusSkewerEnd").at(-1).reason,"death");
  replay(game,6);
  report.cases.push("R64-death-restores-all-pathing");
 }
 {
  const {game,hero}=fixture([0,0,1,0]);
  const [,,,top]=data.abilities.A1RD.bounds;
  place(game,hero,0,top/256-100);
  cast(game,2,worldPoint(0,8191));replay(game,8);
  assert.equal(records(game,"magnusSkewerEnd").at(-1).y,top);
  report.cases.push("Q0I-75-playable-area-margin");
 }
 for(let rank=1;rank<=3;rank++){
  const {game,hero,target,secondary,ally}=fixture([0,0,0,rank],434);
  place(game,secondary,434+1/256);place(game,ally,300);
  hero.facing=0;const start=cast(game,3);
  const impact=records(game,"magnusReversePolarity").at(-1);
  assert.equal(impact.frame,start.frame);
  assert.equal(hero.cooldowns[3],start.frame+(130-10*rank)*20);
  assert.deepEqual(impact.pulled,[target.id]);
  assert.equal(impact.hits.length,1);assert.equal(impact.hits[0].amount,(75*rank-25)*75);
  assert(target.x>=120*256&&target.x<=170*256&&target.y===0);
  assert.equal(target.stunUntil,start.frame+[45,60,75][rank-1]);
  assert.equal(game.units.get(impact.proxy).ownerActor,hero.actor);
  assert(heroVisuals(game).some(row=>row.model===data.abilities.A29L.effect.model));
  replay(game,12);
  report.cases.push("RI4-R04-exact-434-pull-before-410-stomp-"+rank);
 }
 {
  const {game,hero,target,secondary}=fixture([0,0,0,2],430);
  target.magicImmune=true;secondary.mechanical=true;place(game,secondary,420);
  cast(game,3);replay(game,1);
  const impact=records(game,"magnusReversePolarity").at(-1);
  assert.equal(impact.pulled.length,2);assert.equal(impact.hits.length,1);
  assert.equal(impact.hits[0].target,target.id);assert.equal(impact.hits[0].amount,0);
  assert(target.stunUntil>game.frame&&secondary.stunUntil<=game.frame);
  assert.equal(target.hp,target.maxHp);assert.equal(hero.key,"magnus");
  report.cases.push("R04-separate-pull-stun-and-magic-damage-rules");
 }
 {
  const {game,hero,target}=fixture([1,1,1,1],190);
  hero.points=0;hero.gold=0;
  const order=computerOrder(game,1);assert.equal(order.actor,1);assert.equal(order.type,"cast");assert.equal(order.arg,3);
  const mana=hero.mana;
  send(game,1,"cast",{arg:3,target:0});send(game,1,"stop");replay(game,9);
  assert.equal(hero.mana,mana);assert(!records(game,"magnusReversePolarity").length);
  target.invisible=true;assert.equal(kit.aiOrder(game,hero,target),null);
  report.cases.push("AI-actor-invisible-target-and-interrupted-RP");
 }
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
