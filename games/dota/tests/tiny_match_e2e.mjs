import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";
import {pathToFileURL}from "node:url";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {isPaused,applyPause,removePause}from "../shared/status.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/tiny/",base);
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
   if(/\btiny\s*:\s*tinyKit\b/.test(source))return loaded;
   assert(source.includes("export const heroKeys="));
   return {...loaded,source:source.replace("export const heroKeys=",'import {tinyKit} from "./tiny.mjs";\nkits.tiny=tinyKit;\nexport const heroKeys=')};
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
  data.heroes.tiny=prepared.hero;
  Object.assign(data.abilities,prepared.abilities);
  data.heroKits.tiny=prepared;
 }
 assert(heroes.includes("tiny")&&data.heroes.tiny,"Tiny absent from actual registered hero data");
 assert.equal(data.heroes.tiny.id,"Ucrl");
 const kit=heroKit("tiny");
 const layout=[0,0,1,1];
 function send(match,actor,type,fields={}){
  const bytes=encodeOperation({actor,type,...fields,frame:match.frame+1,sequence:match.sequences[actor]+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)),type);
  match.advance();
 }
 function fixture(ranks=[0,0,0,0],distance=600,opponent="axe"){
  const game=new DotaMatch(grid,data,"duel",{playerTeams:layout});
  for(const [actor,key]of ["sven","tiny","sniper",opponent].entries())send(game,actor,"pick",{arg:heroes.indexOf(key)});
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
  if(typeof value==="number")assert(Number.isSafeInteger(value),"Noninteger Tiny checkpoint field: "+value);
  if(value&&typeof value==="object")for(const item of Object.values(value))checkIntegerState(item);
 }
 function replay(game,frames){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:layout});
  peer.restore(JSON.parse(JSON.stringify(game.checkpoint())));
  for(let n=0;n<frames;n++){
   game.advance();peer.advance();
   checkIntegerState(game.hero(1).skillState?.tiny);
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
  if(slot===0)send(game,1,"groundCast",{arg:slot,x:Math.round(target.x/256),y:Math.round(target.y/256)});
  else send(game,1,"cast",{arg:slot,target:target.id});
  const event=()=>game.events.find(value=>value.n>previous&&value.kind==="cast"&&value.source===game.hero(1).id&&value.skill===slot);
  until(game,event);
  return event();
 }
 function records(game,kind){return game.events.filter(entry=>entry.kind===kind);}
 function equip(game,hero,item){
  hero.inventory[0]=item?{id:item,charges:0,acquiredAtMs:0}:null;
  game.syncInventory(hero);
 }
 function place(game,unit,x,y=0){
  Object.assign(unit,worldPoint(x,y));
  game.vision.update(game,true);game.unitBodies.invalidate();
 }
 for(let rank=1;rank<=4;rank++){
  const {game,hero,ally,target,secondary}=fixture([rank,0,0,0],300);
  place(game,ally,300,100);place(game,secondary,575);
  const mana=hero.mana,at=cast(game,0,target).frame;
  assert.equal(hero.cooldowns[0],at+340);assert.equal(hero.mana,mana-12000);
  assert.equal(records(game,"tinyAvalancheEvaluation").length,1);
  const rockets=()=>heroVisuals(game).filter(item=>item.model===data.abilities.A0LL.rockets.art.model);
  assert.equal(rockets().length,1);assert.equal(rockets()[0].kind,"projectile");
  replay(game,5);
  assert.equal(rockets().length,[3,3,4,4][rank-1]);
  assert(new Set(rockets().map(item=>item.x+","+item.y)).size>1);
  assert.equal(records(game,"tinyAvalanchePulse").length,0);
  assert(target.stunUntil<=game.frame);
  replay(game,10);
  assert.equal(records(game,"tinyAvalanchePulse").length,0);
  assert.equal(target.stunUntil,at+35);
  assert.equal(secondary.stunUntil,at+35);
  const stunArt=()=>heroVisuals(game).filter(row=>row.target===target.id&&row.model===data.abilities.A0LL.rockets.buff.model&&row.attachment==="overhead");
  if(!data.statuses.BNcs)assert.equal(stunArt().length,1);
  replay(game,1);
  const amount=[1875,3375,4875,5625][rank-1];
  assert.equal(records(game,"tinyAvalanchePulse").length,1);
  assert.equal(target.hp,target.maxHp-amount);assert.equal(secondary.hp,secondary.maxHp-amount);
  assert.equal(target.stunUntil,at+35);assert.equal(ally.hp,ally.maxHp);
  place(game,secondary,575+1/256);
  replay(game,5);assert(!records(game,"tinyAvalanchePulse").at(-1).hits.some(hit=>hit.target===secondary.id));
  place(game,secondary,575);replay(game,1);
  assert.equal(secondary.stunUntil,game.frame+20);
  assert.equal(records(game,"tinyAvalancheMissile").length,12);
  assert.equal(records(game,"tinyAvalancheMissile").at(-1).atUs,at*50000+11*(110000-10000*rank));
  replay(game,9);
  assert.equal(records(game,"tinyAvalanchePulse").length,4);
  assert.equal(records(game,"tinyAvalancheEvaluation").length,7);
  assert.equal(target.stunUntil,at+35);
  assert.deepEqual(records(game,"tinyAvalanchePulse").map(entry=>entry.atUs-at*50000),[770000,1020000,1270000,1520000]);
  assert.equal(hero.skillState.tiny.avalanches.length,0);
  assert.equal(records(game,"tinyAvalancheExtra").length,0);
  replay(game,4);assert.equal(stunArt().length,0);
  report.cases.push("I64-ANcs-pulses-stun-boundaries-and-I54-dormant-AOws-"+rank);
 }
 {
  const {game,target}=fixture([1,0,0,0],70);
  const at=cast(game,0,target).frame;
  until(game,()=>records(game,"tinyAvalanchePulse").length>0);
  const contact=records(game,"tinyAvalancheContact").at(-1);
  const pulse=records(game,"tinyAvalanchePulse")[0];
  assert(contact.atUs>at*50000&&contact.atUs-at*50000<750000);
  assert.equal(pulse.atUs-contact.atUs,20000);
  report.cases.push("RNcs-short-range-first-rocket-clock-and-XNcs-damage-delay");
 }
 for(let rank=1;rank<=4;rank++){
  const {game,hero,target,secondary}=fixture([0,rank,0,0],200);
  place(game,secondary,900);
  const at=cast(game,1,secondary).frame;
  assert.equal(hero.cooldowns[1],at+180);
  assert(isPaused(game,target)&&target.pathingDisabled);
  assert.equal(target.skillState.nativeIntegers[4268],1);
  assert(heroVisuals(game).some(effect=>effect.target===target.id&&effect.model===data.abilities.A0BZ.flight.model));
  applyPause(game,target,{token:"external"});
  send(game,2,"move",{x:0,y:-100});assert.equal(records(game,"rejected").at(-1).actor,2);
  replay(game,12);assert.equal(hero.skillState.tiny.tosses[0].evaluation,32);
  assert.equal(target.skillState.nativeFlyHeightFixed,774*256);
  assert(target.x>200*256&&target.x<900*256);
  replay(game,12);assert.equal(records(game,"tinyLanding").length,0);
  replay(game,1);
  const end=records(game,"tinyLanding").at(-1);
  assert.equal(end.frame,at+26);assert.equal(end.riderRawHundredths,1500*rank);
  assert.equal(end.riderAmount,1125*rank);
  assert.equal(end.hits.find(row=>row.target===secondary.id).amount,5625*rank);
  assert.equal(end.hits.find(row=>row.target===target.id).amount,5625*rank);
  assert.equal(target.skillState.nativeIntegers[4268],2);assert.equal(target.skillState.nativeFlyHeightFixed,0);
  assert(!target.pathingDisabled&&isPaused(game,target));
  removePause(game,target,"external");assert(!isPaused(game,target));
  assert.equal(hero.skillState.tiny.tosses.length,0);
  assert(heroVisuals(game).some(effect=>effect.kind==="terrain-ripple"));
  assert(heroVisuals(game).some(effect=>effect.model===data.abilities.A0BZ.landing.model));
  assert(!game.scriptUnitReferences.some(entry=>entry.token.startsWith("tiny:")));
  report.cases.push("UK3-UJ3-flight-paused-command-height-landing-and-knockup-"+rank);
 }
 for(const [delta,follow]of [[1000,true],[1000+1/256,false]]){
  const {game,hero,ally,target}=fixture([0,1,0,0],650);
  place(game,ally,275);
  cast(game,1,target);
  assert(isPaused(game,ally));
  place(game,target,650+delta);
  replay(game,26);
  const landing=records(game,"tinyLanding").at(-1);
  assert.equal(landing.x,(follow?1650:650)*256);assert.equal(landing.riderAmount,0);assert.equal(ally.hp,ally.maxHp);
  assert.equal(landing.hits.some(row=>row.target===target.id),follow);
  assert(!hero.skillState.tiny.tosses.length);
  report.cases.push("UJ3-follow-origin-and-friendly-rider-"+delta*256);
 }
 {
  const {game,hero,target,ally,secondary}=fixture([0,1,0,0],650);
  place(game,ally,275+1/256);place(game,secondary,220);secondary.invisible=true;
  const mana=hero.mana;send(game,1,"cast",{arg:1,target:target.id});hero.idleAggro=false;game.advance(4);
  assert.equal(hero.mana,mana);assert(hero.cooldowns[1]<=game.frame);
  assert.equal(records(game,"tinyTossRejected").at(-1).reason,"candidate");
  assert(!game.canCast(hero,1,hero));
  secondary.invisible=false;secondary.ancient=true;
  send(game,1,"cast",{arg:1,target:target.id});hero.idleAggro=false;game.advance(2);
  assert.equal(records(game,"tinyTossRejected").length,2);
  secondary.ancient=false;secondary.abilities=["A04R"];
  send(game,1,"cast",{arg:1,target:target.id});hero.idleAggro=false;game.advance(2);
  assert.equal(records(game,"tinyTossRejected").length,3);
  secondary.abilities=[];
  cast(game,1,ally);assert(isPaused(game,secondary));
  report.cases.push("UX3-invisible-ancient-A04R-and-exact-radius-ally-target");
 }
 {
  const passengers=new Set();
  for(const seed of [1,2]){
   const {game,ally,target,secondary}=fixture([0,1,0,0],50);
   place(game,ally,250);place(game,secondary,650);
   game.seed=seed;
   cast(game,1,secondary);const event=records(game,"tinyToss").at(-1);
   passengers.add(event.passenger);
   replay(game,2);
   assert(isPaused(game,game.units.get(event.passenger)));
  }
  assert.equal(passengers.size,2);
  report.cases.push("UY3-random-choice-instead-of-always-nearest");
 }
 for(const scepter of [false,true])for(let rank=1;rank<=3;rank++){
  const {game,hero,target}=fixture([0,4,0,rank],150);
  if(scepter)equip(game,hero,"I016");
  cast(game,1,target);replay(game,26);
  const landing=records(game,"tinyLanding").at(-1);
  assert.equal(landing.riderRawHundredths,300*(20+15*(rank+Number(scepter))));
  report.cases.push("UJ3-grow-and-scepter-enemy-rider-"+rank+"-"+scepter);
 }
 {
  const {game,hero,target}=fixture([4,4,0,0],200);
  cast(game,1,target);cast(game,0,target);
  replay(game,31);
  const extra=records(game,"tinyAvalancheExtra");
  assert.equal(extra.length,5);
  assert(extra.every(event=>event.amount===5625&&event.target===target.id));
  assert(!isPaused(game,target)&&!hero.skillState.tiny.avalanches.length);
  report.cases.push("I44-Toss-Avalanche-overlap-and-LY-4268-release");
 }
 {
  const {game,hero,target,secondary}=fixture([1,1,0,0],200);
  target.magicImmune=true;place(game,secondary,400);
  cast(game,1,secondary);cast(game,0,secondary);
  replay(game,30);
  assert.equal(target.hp,target.maxHp);
  assert(target.stunUntil<=game.frame);
  assert.equal(records(game,"tinyLanding").at(-1).riderAmount,0);
  assert(!hero.skillState.tiny.tosses.length);
  report.cases.push("UY3-immune-passenger-still-moves-without-spell-damage");
 }
 {
  const {game,hero,target,secondary}=fixture([0,1,0,0],200);
  place(game,secondary,400);cast(game,1,secondary);
  game.damage(hero,target,target.hp,"pure");game.damage(secondary,hero,hero.hp,"pure");
  replay(game,26);
  assert.equal(records(game,"tinyLanding").length,1);
  assert(!isPaused(game,target)&&!target.pathingDisabled);
  assert.equal(target.skillState.nativeFlyHeightFixed,0);
  assert(!game.scriptUnitReferences.some(entry=>entry.token.startsWith("tiny:")));
  report.cases.push("UJ3-timer-persists-beyond-rider-and-caster-death");
 }
 {
  const {game,hero,target}=fixture([0,1,0,0],200);
  const tower=game.structures.find(unit=>unit.team!==hero.team&&unit.role==="tower"&&unit.tier===1);
  Object.assign(tower,{hp:100000,invulnerable:false,idleAggro:false,nextAttack:3000});place(game,tower,375);
  cast(game,1,target);replay(game,26);
  const impact=records(game,"tinyLanding").at(-1).hits.find(hit=>hit.target===tower.id);
  assert.equal(impact.rawHundredths,2500);
  report.cases.push("UV3-building-one-third-landing");
 }
 for(let rank=1;rank<=4;rank++){
  const {game,hero,target}=fixture([0,0,0,0],325-1/256);
  const base=game.stats(hero);
  for(let count=0;count<rank;count++)send(game,1,"learn",{arg:2});
  assert.equal(game.stats(hero).armor100,base.armor100+100*(1+rank));
  target.nextAttack=0;game.seed=0;
  send(game,2,"attack",{target:hero.id});
  until(game,()=>records(game,"tinyCraggy").some(e=>e.applied),2600);
  const event=records(game,"tinyCraggy").find(e=>e.applied);
  assert(event.roll>0&&event.roll<=5+rank*5);
  assert.equal(event.amount,(15+rank*10)*75);
  assert.equal(target.stunUntil,event.frame+15+5*rank);
  assert(!target.windup);assert.equal(game.units.get(event.proxy).ownerActor,hero.actor);
  assert(heroVisuals(game).some(effect=>effect.model===data.abilities.A19Q.bolt.art.model));
  replay(game,5);
  report.cases.push("IO4-Craggy-armor-chance-attack-interruption-and-A0BV-"+rank);
 }
 for(const [distance,state] of [[325,"distance"],[245,"magicImmune"],[245,"mechanical"]]){
  const {game,hero,target}=fixture([0,0,4,0],distance);
  if(state!=="distance")target[state]=true;
  target.nextAttack=0;
  send(game,2,"attack",{target:hero.id});replay(game,100);
  assert(!records(game,"tinyCraggy").some(event=>event.applied));
  report.cases.push("IO4-invalid-bolt-"+state);
 }
 {
  const {game,hero}=fixture();
  const base=game.stats(hero);
  for(let rank=1;rank<=3;rank++){
   send(game,1,"learn",{arg:3});const stats=game.stats(hero);
   assert.equal(stats.min,base.min+rank*50);assert.equal(stats.max,base.max+rank*50);
   assert.equal(stats.speed,base.speed+30+rank*10);
   assert(stats.interval>base.interval);
   if(rank===1)assert.equal(stats.modelScaleBasisPoints,15000);
   if(rank>1)assert.equal(stats.modelScaleBasisPoints,10000+(rank-1)*5000);
   replay(game,40);
   assert.equal(game.stats(hero).modelScaleBasisPoints,10000+rank*5000);
   assert.equal(game.stats(hero).range,128);
   assert.deepEqual(game.stats(hero),game.stats(hero));
   assert.equal(hero.skillState.tiny.grow.rank,rank);
  }
  report.cases.push("I14-UU3-three-Grow-ranks-and-refresh-clock");
 }
 {
  const {game,hero,target,secondary}=fixture([0,0,0,1],210);
  place(game,secondary,610);equip(game,hero,"I016");
  assert.equal(game.stats(hero).range,235);
  hero.nextAttack=0;send(game,1,"attack",{target:target.id});
  until(game,()=>records(game,"tinyCleave").length);
  const cleave=records(game,"tinyCleave").at(-1);
  assert.equal(cleave.target,secondary.id);assert.equal(cleave.amount,Math.floor(cleave.rawAttack/2));
  assert.equal(secondary.hp,secondary.maxHp-cleave.amount);
  assert(heroVisuals(game).some(row=>row.model===data.abilities.A0CY.scepter.cleaveEffect.model));
  equip(game,hero,null);assert.equal(game.stats(hero).range,128);
  report.cases.push("X8O-U01X-Scepter-range-and-cleave");
 }
 {
  const {game,hero}=fixture([0,0,0,1]);
  const tower=game.structures.find(unit=>unit.team!==hero.team&&unit.role==="tower"&&unit.tier===1);
  Object.assign(tower,{hp:100000,invulnerable:false,idleAggro:false,nextAttack:3000});place(game,tower,200);
  equip(game,hero,"I0MG");hero.nextAttack=0;send(game,1,"attack",{target:tower.id});
  until(game,()=>records(game,"tinyDemolish").length);
  const event=records(game,"tinyDemolish").at(-1);
  assert.equal(event.modified,Math.round(event.rawAttack*175/100));
  assert(!records(game,"tinyCleave").length);
  report.cases.push("A1W4-structure-only-175-percent");
 }
 {
  const {game,hero,target}=fixture([1,1,1,1],200);
  hero.points=0;hero.gold=0;
  const order=computerOrder(game,1);
  assert.equal(order.type,"groundCast");assert.equal(order.actor,1);assert.equal(order.arg,0);
  target.invisible=true;
  assert.equal(kit.aiOrder(game,hero,target),null);
  assert(!game.canCast(hero,1,target));
  report.cases.push("team-seat-AI-and-hidden-Toss-destination");
 }
 {
  const {game,secondary,target}=fixture([0,1,0,0],615,"dragonKnight");
  place(game,secondary,210);
  send(game,3,"learn",{arg:3});
  send(game,3,"cast",{arg:3});
  until(game,()=>game.blueprint(secondary).id==="H00F");
  assert.equal(game.blueprint(secondary).defaultFlyHeight,250);
  const before=secondary.skillState.nativeFlyHeightFixed;
  cast(game,1,target);
  replay(game,13);
  assert(isPaused(game,secondary)&&secondary.pathingDisabled);
  assert.equal(secondary.skillState.nativeFlyHeightFixed,before);
  replay(game,13);
  assert(!isPaused(game,secondary)&&!secondary.pathingDisabled);
  assert.equal(secondary.skillState.nativeFlyHeightFixed,before);
  report.cases.push("RNI-preserves-actual-elder-dragon-height");
 }
 for(const scepter of [false,true]){
  const {game,hero,secondary}=fixture([0,0,0,1],350);
  if(scepter)equip(game,hero,"I016");
  send(game,1,"learn",{arg:3});
  assert.equal(game.stats(hero).modelScaleBasisPoints,15000);
  const base=game.blueprint(hero);
  const image=game.spawnSummoned(secondary,base,[120,120],{controllable:false,durationMs:5000});
  image.illusion=true;image.idleAggro=false;
  assert.equal(base.id,scepter?"U01X":"Ucrl");
  assert.equal(game.stats(image).modelScaleBasisPoints,20000);
  send(game,1,"learn",{arg:3});replay(game,45);
  assert.equal(game.stats(hero).modelScaleBasisPoints,25000);
  assert.equal(game.stats(image).modelScaleBasisPoints,20000);
  report.cases.push("II4-replica-scale-at-creation-"+base.id);
 }
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
