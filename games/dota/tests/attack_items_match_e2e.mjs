import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {heroVisuals}from "../shared/hero-kits/registry.mjs";
import {evasionBasisPoints}from "../shared/evasion.mjs";
import {speedModifiers}from "../shared/skill-modifiers.mjs";
import {applyBlind}from "../shared/blind.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/attack-items/",base);
const fixtureData=process.argv.includes("--fixture")||process.argv.includes("--candidate");
await mkdir(out,{recursive:true});
const sha=raw=>createHash("sha256").update(raw).digest("hex");
const report={passed:false,ruleVersion,fixtureData,nativeRuntimeObserved:false,cases:[],frames:0,operations:0,maxOperationBytes:0,scope:"DotaMatch decoded controls, attacks, inventory, original effects and JSON peer replay"};
try{
 const path=process.argv.slice(2).find(value=>!value.startsWith("--"));
 const raw=await readFile(path?pathToFileURL(path):new URL("assets/combat.json",base)),data=JSON.parse(raw);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 if(fixtureData){
  const fragment=await readFile(new URL("data.json",out));
  const entries=JSON.parse(fragment);
  Object.assign(data.itemCatalog,entries);
  report.fixtureSha256=sha(fragment);
  Object.assign(data.explicitSounds,data.itemCatalog.I08Y.active.explicitSounds);
  for(const {active}of Object.values(entries)){
   active.family="attack";
   delete active.explicitSounds;
  }
 }
 const before=sha(JSON.stringify(data.itemCatalog));
 Object.assign(report,{combatSha256:sha(raw),pathingSha256:sha(grid),heroCount:Object.keys(data.heroes).length});
 for(const id of ["I0A5","I0K7","I0A8","I0KP","I0BE","I0AI","I08Y","I0AB","I00M","I00Q"]){
  const active=data.itemCatalog[id]?.active;
  assert(active?.abilityId,"Missing registered attack item "+id);
  assert.equal(active.family,"attack");
  assert.equal(data.itemCatalog[id].unresolvedAbilities.length,0);
  if(!fixtureData)for(const path of active.effects)assert(manifest.assets[path],path);
  if(!fixtureData&&active.lightning)for(const value of Object.values(active.lightning))assert(manifest.assets[value.texture],value.texture);
  if(!fixtureData&&active.soundKey){
   assert.deepEqual(data.sounds[active.soundKey],data.explicitSounds[active.soundKey].paths);
   for(const path of data.sounds[active.soundKey])assert(manifest.assets[path],path);
  }
 }
 function send(match,type,fields={},actor=0){
  const bytes=encodeOperation({actor,type,frame:match.frame+1,sequence:match.sequences[actor]+1,...fields});
  assert(bytes.byteLength<=20);
  report.operations++;
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)));
  match.advance();
 }
 function put(match,hero,id,slot=0){
  hero.inventory[slot]=id?match.itemRules.newEntry(id,(match.frame-match.started)*50):null;
  match.syncInventory(hero);
  match.updateVitals(hero);
 }
 function fixture(id,slot=0,large=false){
  const playerTeams=large?[0,1,0,1,1,1,1,0]:[0,1,0,1];
  const keys=["sven","sniper","lina","pudge","kunkka","gyrocopter","huskar","arcWarden"];
  const match=new DotaMatch(grid,data,"duel",{playerTeams});
  for(let actor=0;actor<playerTeams.length;actor++)send(match,"pick",{arg:heroes.indexOf(keys[actor])},actor);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const unit of match.players){
   match.clearOrder(unit);
   Object.assign(unit,worldPoint(-960+unit.actor*90,832),{level:25,skills:[0,0,0,0],points:25,idleAggro:false,order:{type:"hold"},nextAttack:100000});
   match.updateVitals(unit);
   unit.hp=unit.maxHp;
   unit.mana=unit.maxMana;
  }
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  const [hero,target,ally,other]=match.players;
  if(id)put(match,hero,id,slot);
  return {match,hero,target,ally,other};
 }
 function replay(match,frames){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:match.playerTeams});
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let index=0;index<frames;index++){
   match.advance();
   peer.advance();
   assert.equal(match.checksum(),peer.checksum());
   report.frames++;
  }
 }
 function record(match,name){
  report.cases.push({name,frame:match.frame,checksum:match.checksum()});
 }
 function visual(match,tail,unit){
  return heroVisuals(match).find(v=>v.model?.endsWith(tail)&&v.target===unit.id);
 }
 function use(match,arg=0,target=null,actor=0){
  const prior=match.eventId;
  send(match,target?"useTarget":"use",target?{arg,target:target.id}:{arg},actor);
  return match.events.find(event=>event.n>prior&&event.kind==="item"&&event.source===match.hero(actor).id);
 }
 {
  const {match,hero}=fixture(null);
  hero.gold=5000;
  const recipe=data.recipes.find(row=>row.index===69);
  assert.equal(recipe.result,"I00R");
  for(const item of recipe.effectiveComponents){
   const shop=match.shops.find(value=>value.stock.includes(item)&&value.x<0&&value.y<0);
   assert(shop,item);
   Object.assign(hero,{x:shop.x,y:shop.y});
   send(match,"buy",{arg:match.itemIds.indexOf(item),target:shop.orderId});
   assert(match.events.some(event=>event.kind==="buy"&&event.itemId===item));
  }
  assert(match.events.some(event=>event.kind==="combine"&&event.result==="I00R"));
  assert.equal(hero.inventory[0].id,"I00Q");
  assert.deepEqual(hero.bag,[match.itemIds.indexOf("I00Q")]);
  assert(use(match));
  assert.equal(hero.inventory[0].id,"I00M");
  const drop={id:match.nextId++,itemId:"I00R",owner:hero.id,x:hero.x,y:hero.y,charges:0};
  match.drops.push(drop);
  send(match,"pickup",{target:drop.id});
  replay(match,3);
  assert.equal(hero.inventory.filter(Boolean).length,1);
  assert.equal(hero.inventory[0].id,"I00M");
  assert(!match.drops.some(entry=>entry.id===drop.id));
  assert(match.drops.some(entry=>entry.owner===hero.id&&["I00Q","I00R"].includes(entry.itemId)));
  record(match,"Shop recipe 69 and F3O convert the courier Armlet and EUO rejects a duplicate pickup");
 }
 {
  const {match,hero,target}=fixture("I0A5",3);
  const acquired=hero.inventory[3].acquiredAtMs;
  assert(applyBlind(match,hero,10000,"",{missBasisPoints:10000}));
  const hit=match.launchAttack(hero,target);
  assert(hit.neverMiss&&!hit.miss);
  assert(use(match,3));
  assert.equal(hero.inventory[3].id,"I0K7");
  assert.equal(hero.inventory[3].acquiredAtMs,acquired);
  assert(!use(match,3));
  const blind=match.launchAttack(hero,target);
  assert(!blind.neverMiss&&blind.miss&&blind.missReason==="blind");
  hero.skillState.blinds=[];
  let interrupted=false;
  for(let i=0;i<50&&!interrupted;i++){
   target.hp=target.maxHp;
   target.teleport={until:match.frame+90};
   match.launchAttack(hero,target);
   interrupted=target.stunUntil>match.frame&&!target.teleport;
  }
  assert(interrupted);
  assert.equal(target.stunUntil-match.frame,1);
  replay(match,58);
  assert(use(match,3));
  assert.equal(hero.inventory[3].id,"I0A5");
  record(match,"True Strike switch preserves slot, cooldown and mini-bash interruption while off");
 }
 {
  const {match,hero,target}=fixture(null);
  put(match,target,"I0A5");
  Object.assign(target,worldPoint(-510,832));
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  let proc;
  for(let n=0;n<12&&!proc;n++){
   const hit=match.launchAttack(target,hero);
   assert(hit.neverMiss&&!hit.miss&&hit.at>match.frame);
   if(hit.monkeyKingBar)proc=hit;
   else replay(match,hit.at-match.frame);
  }
  assert(proc);
  assert.equal(target.skillState.nativeCriticalPrd.A061.counter,1);
  const remaining=proc.at-match.frame;
  replay(match,remaining-1);
  assert(!(hero.stunUntil>match.frame));
  const previous=hero.hp;
  replay(match,1);
  assert(hero.hp<previous&&hero.stunUntil>match.frame);
  record(match,"Ranged True Strike and bash defer their hit and stun until contact");
 }
 {
  const {match,hero,target,ally,other}=fixture("I0A8",2);
  put(match,ally,"I0A8");
  target.hp-=10000;
  Object.assign(target,worldPoint(-236,832));
  Object.assign(ally,worldPoint(-960,832));
  Object.assign(other,worldPoint(-234,832));
  replay(match,19);
  const prior=target.hp;
  assert.equal(prior,target.maxHp-10000);
  replay(match,1);
  assert.equal(target.hp,prior+match.stats(target).hpRegen-3750);
  assert.equal(other.hp,other.maxHp);
  assert(visual(match,"healingsalvetarget.mdx",target));
  assert(!visual(match,"healingsalvetarget.mdx",ally));
  assert(use(match,2));
  assert.equal(hero.inventory[2].id,"I0KP");
  assert(!use(match,2));
  put(match,ally,null);
  replay(match,58);
  assert(!visual(match,"healingsalvetarget.mdx",target));
  assert(use(match,2));
  assert.equal(hero.inventory[2].id,"I0A8");
  target.magicImmune=true;
  replay(match,19);
  const immuneHp=target.hp;
  replay(match,1);
  assert(target.hp>=immuneHp);
  target.magicImmune=false;
  target.skillState.buffs??=[];
  target.skillState.buffs.push("A04R");
  replay(match,20);
  assert(!visual(match,"healingsalvetarget.mdx",target));
  target.skillState.buffs=[];
  match.damage(target,hero,hero.hp+100,"pure");
  replay(match,20);
  assert.equal(hero.hp,0);
  assert(!visual(match,"healingsalvetarget.mdx",target));
  record(match,"Radiance 725 edge, nonstacking 990ms lock, switch, immunity, marker and bearer death");
 }
 {
  const {match,hero,target,ally,other}=fixture("I0BE",0,true);
  const mana=hero.mana;
  assert(!use(match,0,target));
  assert.equal(hero.mana,mana);
  assert(use(match,0,ally));
  assert.equal(hero.mana,mana-5000);
  assert(visual(match,"lightningshieldtarget.mdx",ally));
  assert(!use(match,0,hero));
  put(match,match.hero(7),"I0BE");
  Object.assign(match.hero(7),worldPoint(-850,750));
  assert(!use(match,0,ally,7));
  for(let n=0;n<6;n++)match.damage(target,ally,500,"pure");
  assert.equal(target.hp,target.maxHp);
  for(let n=0;n<100&&target.hp===target.maxHp;n++)match.damage(target,ally,501,"pure");
  assert.equal(target.hp,target.maxHp-15000);
  assert.equal(other.hp,other.maxHp-15000);
  const forks=heroVisuals(match).filter(row=>row.kind==="lightning"&&row.type==="FORK");
  assert.equal(forks.length,5);
  assert.equal(new Set(forks.map(row=>row.target)).size,5);
  assert(forks.every(row=>row.texture&&row.source===hero.id));
  for(let n=0;n<30;n++)match.damage(target,ally,501,"pure");
  assert.equal(target.hp,target.maxHp-15000);
  replay(match,20);
  const recovering=target.hp;
  for(let n=0;n<100&&target.hp===recovering;n++)match.damage(target,ally,501,"pure");
  assert.equal(target.hp,recovering-15000);
  replay(match,280);
  assert(!visual(match,"lightningshieldtarget.mdx",ally));
  record(match,"Static Charge validates target, threshold, five distinct hits, proc lock and expiry");
 }
 {
  const {match,hero,ally,target}=fixture("I0BE");
  put(match,ally,data.roshan.aegis.itemId);
  put(match,ally,"I0AB",1);
  put(match,ally,"I08Y",2);
  assert(use(match,0,ally));
  assert(use(match,1,null,2));
  assert(use(match,2,null,2));
  match.damage(target,ally,ally.hp+1,"pure");
  assert.equal(ally.hp,0);
  assert(!ally.skillState.lifestealOverride);
  assert.equal(speedModifiers(ally,match.frame).attack,0);
  replay(match,112);
  assert(ally.hp>0&&hero.hp>0);
  assert(visual(match,"lightningshieldtarget.mdx",ally));
  assert(!visual(match,"vamppotioncaster.mdx",ally));
  record(match,"Aegis resurrection retains J4O timer but cancels rage, Berserk and lifesteal override");
 }
 {
  const {match,hero,target,other}=fixture(null);
  hero.nextAttack=match.frame;
  send(match,"attack",{target:target.id});
  replay(match,11);
  assert(match.events.some(event=>event.kind==="strike"&&event.source===hero.id));
  send(match,"hold");
  hero.nextAttack=100000;
  put(match,hero,"I0BE");
  for(let i=0;i<80&&!heroVisuals(match).some(row=>row.type==="CLPB")&&other.hp===other.maxHp;i++){
   target.hp=target.maxHp;
   match.launchAttack(hero,target);
   match.advance();
  }
  assert(heroVisuals(match).some(row=>row.type==="CLPB"));
  replay(match,5);
  assert(heroVisuals(match).some(row=>row.type==="CLSB"));
  assert.equal(other.hp,other.maxHp);
  replay(match,4);
  assert.equal(other.hp,other.maxHp-11250);
  record(match,"Mjollnir attack chain uses CLPB then CLSB and never returns to the same enemy");
 }
 {
  const {match,hero}=fixture("I0AI",4);
  const before=match.stats(hero);
  assert.equal(evasionBasisPoints(match,hero),3500);
  assert(use(match,4));
  assert.equal(hero.inventory[4].id,"I0RH");
  assert.equal(speedModifiers(hero,match.frame).move,2000);
  const changed=match.stats(hero);
  assert.equal(before.min,changed.min);
  assert.equal(before.interval,changed.interval);
  assert(changed.speed>before.speed);
  replay(match,1);
  assert.equal(evasionBasisPoints(match,hero),0);
  assert(!use(match,4));
  [hero.inventory[1],hero.inventory[4]]=[hero.inventory[4],hero.inventory[1]];
  match.syncInventory(hero);
  replay(match,157);
  assert.equal(hero.inventory[1].id,"I0RH");
  replay(match,1);
  assert.equal(hero.inventory[1].id,"I0AI");
  assert.equal(evasionBasisPoints(match,hero),3500);
  assert.equal(match.stats(hero).speed,before.speed);
  assert(!use(match,1));
  record(match,"Flutter trades evasion and retains damage, restores in the actual slot at 8 seconds");
 }
 {
  const {match,hero,target}=fixture("I0AI");
  assert(use(match));
  match.damage(target,hero,hero.hp+100,"pure");
  assert.equal(hero.inventory[0].id,"I0AI");
  assert.equal(speedModifiers(hero,match.frame).move,0);
  replay(match,5);
  record(match,"Flutter reverts on death before the timer");
 }
 {
  const {match,hero,target}=fixture("I08Y");
  const before=match.stats(hero),mana=hero.mana;
  assert(use(match));
  assert.equal(hero.mana,mana-2500);
  const sounds=match.events.filter(event=>event.kind==="skillSound"&&event.itemId==="I08Y");
  assert.equal(sounds.length,1);
  assert.equal(data.explicitSounds[sounds[0].key].source.label,"BerserkerRage");
  assert.equal(sounds[0].source,hero.id);
  assert(!sounds[0].global&&!sounds[0].loop);
  assert.deepEqual([sounds[0].x,sounds[0].y],[Math.round(hero.x/256),Math.round(hero.y/256)]);
  assert.deepEqual(speedModifiers(hero,match.frame),{move:3000,attack:10000});
  assert(match.stats(hero).interval<before.interval&&match.stats(hero).speed>before.speed);
  assert(visual(match,"headhunterweaponsleft.mdx",hero)&&visual(match,"headhunterweaponsright.mdx",hero));
  assert.equal(match.damage(target,hero,10000,"magic"),9750);
  const old=hero.hp,prior=target.hp;
  match.launchAttack(hero,target);
  assert(Math.abs(hero.hp-old-Math.round((prior-target.hp)/5))<=1);
  replay(match,239);
  assert.equal(match.damage(target,hero,1000,"pure"),1300);
  replay(match,1);
  assert.equal(match.damage(target,hero,1000,"pure"),1000);
  assert.equal(match.stats(hero).speed,before.speed);
  assert(!visual(match,"headhunterweaponsleft.mdx",hero));
  record(match,"Berserk applies movement, attack rate, lifesteal, extra damage and dual weapon art for 12 seconds");
 }
 {
  const {match,hero,target}=fixture(null);
  const initial=match.stats(hero);
  put(match,hero,"I0AB");
  const withItem=match.stats(hero);
  assert.equal(withItem.min,initial.min+45);
  assert.equal(withItem.STR,initial.STR+25);
  hero.hp=10000;
  function ratio(scale){
   const old=hero.hp,prior=target.hp;
   match.launchAttack(hero,target);
   assert(Math.abs(hero.hp-old-Math.round((prior-target.hp)*scale))<=1);
  }
  ratio(0.25);
  assert(use(match));
  assert(visual(match,"vamppotioncaster.mdx",hero));
  ratio(2);
  replay(match,69);
  ratio(2);
  replay(match,1);
  ratio(0.25);
  assert(!visual(match,"vamppotioncaster.mdx",hero));
  record(match,"Satanic passive 25 percent to 200 percent override for 3.5 seconds and back");
 }
 {
  const {match,hero}=fixture(null);
  const original=match.stats(hero);
  put(match,hero,"I00Q",5);
  const before=match.stats(hero),hp=hero.hp;
  assert.equal(before.hpRegen,original.hpRegen+700);
  assert(use(match,5));
  assert.equal(hero.inventory[5].id,"I00M");
  assert.equal(hero.hp,hp-400);
  assert.equal(match.stats(hero).STR,original.STR);
  assert(visual(match,"orbdarkness.mdx",hero));
  replay(match,7);
  assert.equal(match.stats(hero).STR,original.STR+12);
  assert.equal(hero.maxHp-hero.hp,1600);
  replay(match,7);
  const on=match.stats(hero);
  assert.equal(on.STR,original.STR+25);
  assert.equal(on.min,before.min+56);
  assert.equal(hero.maxHp-hp,25*data.heroes.sven.hpPerStrength*100);
  assert.equal(hero.maxHp-hero.hp,3200);
  hero.hp=140;
  replay(match,2);
  assert.equal(hero.hp,100);
  assert(use(match,5));
  assert.equal(hero.hp,100);
  assert.equal(hero.maxHp,hp);
  assert.equal(match.stats(hero).STR,original.STR);
  assert(!visual(match,"orbdarkness.mdx",hero));
  assert(use(match,5));
  replay(match,5);
  put(match,hero,null,5);
  assert.equal(match.stats(hero).STR,original.STR);
  replay(match,4);
  record(match,"Armlet 28ms strength ramp, 100ms nonlethal life drain, fast switching and removal");
 }
 {
  const {match,hero,target}=fixture("I00Q");
  assert(use(match));
  hero.skillState.nativeIntegers??={};
  hero.skillState.nativeIntegers[4310]=1;
  replay(match,10);
  assert.equal(hero.maxHp-hero.hp,400);
  hero.skillState.nativeIntegers[4310]=2;
  replay(match,2);
  assert.equal(hero.maxHp-hero.hp,800);
  match.damage(target,hero,hero.hp+1,"pure");
  replay(match,20);
  assert.equal(hero.hp,0);
  record(match,"Armlet pauses while infesting and cannot resurrect a dead carrier");
 }
 assert.equal(before,sha(JSON.stringify(data.itemCatalog)));
 report.staticDataMutated=false;
 report.passed=true;
}finally{
 await writeFile(new URL(fixtureData?"match-fixture.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
