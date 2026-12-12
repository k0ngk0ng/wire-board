import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {fixed}from "../shared/navigation.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/mobility-items/",base);
const candidate=process.argv.includes("--candidate");
await mkdir(out,{recursive:true});
const report={passed:false,candidate,nativeRuntimeObserved:false,browserObserved:false,cases:[],replayFrames:0,operations:0,maxOperationBytes:0};
try{
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {heroVisuals}=await import("../shared/hero-kits/registry.mjs");
 report.ruleVersion=ruleVersion;
 const raw=await readFile(process.argv[2]&&!candidate?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base));
 report.combatSha256=createHash("sha256").update(raw).digest("hex");
 const data=JSON.parse(raw);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const ids=["I02T","I05Y","I05Z","I0GJ","I06B","I0HI","I0LL"];
 if(candidate){
  const active=JSON.parse(await readFile(new URL("data.json",out)));
  for(const id of ids){
   const {explicitSounds,...fields}=active[id];
   data.itemCatalog[id].active={...fields,family:"mobility"};
   Object.assign(data.explicitSounds,explicitSounds);
  }
 }
 for(const id of ids){
  const item=data.itemCatalog[id];
  assert(item.active,"Missing active "+id);
  assert.equal(item.active.family,"mobility");
  if(!candidate){
   assert(!item.unresolvedAbilities.includes(item.active.abilityId));
   for(const path of [...item.active.effects,...(item.active.ubersplat?[item.active.ubersplat.texture]:[])])assert(manifest.assets[path],path);
   if(item.active.soundKey){
    const sound=data.explicitSounds[item.active.soundKey];
    assert(sound);
    assert.deepEqual(sound.paths,data.sounds[item.active.soundKey]);
    for(const path of sound.paths)assert(manifest.assets[path],path);
   }
  }
 }
 const teams=[0,0,1,1];
 function send(game,type,fields={},actor=1){
  const bytes=encodeOperation({actor,type,...fields,frame:game.frame+1,sequence:game.sequences[actor]+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  report.operations++;
  assert(bytes.byteLength<=20);
  const before=game.eventId;
  assert(game.apply(decodeOperation(bytes)),type);
  game.advance();
  return game.events.filter(event=>event.n>before);
 }
 function place(game,unit,x,y=-480){
  Object.assign(unit,worldPoint(x,y));
  game.unitBodies.invalidate();
  game.vision.update(game,true);
 }
 function setup(items=[],key="sven"){
  const game=new DotaMatch(grid,data,"duel",{playerTeams:teams});
  for(const [actor,hero]of ["axe",key,"sniper","tiny"].entries())send(game,"pick",{arg:heroes.indexOf(hero)},actor);
  for(const unit of game.units.values())if(unit.kind!=="hero")unit.hp=0;
  const [ally,hero,enemy,other]=game.players;
  for(const [index,unit]of game.players.entries()){
   Object.assign(unit,{...worldPoint([-280,0,280,3000][index],-480),level:12,points:12,idleAggro:false,order:{type:"hold"},nextAttack:5000});
   game.updateVitals(unit);
  }
  for(const [slot,id]of items.entries())if(id)hero.inventory[slot]=game.itemRules.newEntry(id,0);
  game.syncInventory(hero);game.updateVitals(hero);
  game.unitBodies.invalidate();game.vision.update(game,true);
  return {game,ally,hero,enemy,other};
 }
 function records(game,kind){return game.events.filter(event=>event.kind===kind);}
 function use(game,slot=0,aim={},ok=true){
  const events=send(game,aim.x!==undefined?"usePoint":aim.target?"useTarget":"use",{arg:slot,...aim});
  assert.equal(events.some(event=>event.kind==="item"&&event.slot===slot),ok,JSON.stringify(events.map(e=>[e.kind,e.type,e.slot,e.itemId])));
  return events;
 }
 function cooldown(game,id,ms){
  const group=data.itemCatalog[id].cooldownGroup;
  const until=game.hero(1).itemCooldowns[group];
  assert.equal(until,(game.frame-game.started)*50+ms);
  assert.equal(game.hero(1).skillState.itemCooldowns[group].untilMs,until);
 }
 function checkIntegerState(value){
  if(typeof value==="number")assert(Number.isSafeInteger(value),"Non-integer mobility state "+value);
  else if(value&&typeof value==="object")for(const child of Object.values(value))checkIntegerState(child);
 }
 function visuals(game){
  return heroVisuals(game).filter(value=>value.key.startsWith("mobility:"));
 }
 function replay(game,frames){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:teams});
  peer.restore(JSON.parse(JSON.stringify(game.checkpoint())));
  for(let index=0;index<frames;index++){
   game.advance();peer.advance();
   checkIntegerState(game.hero(1).skillState.mobilityItems);
   assert.equal(game.checksum(),peer.checksum(),"Mobility replay at frame "+game.frame);
   assert.deepEqual(visuals(game),visuals(peer));
   report.replayFrames++;
  }
 }
 function restoreUnit(game,kind,role,x,y=-480,team=0){
  const unit=[...game.units.values()].find(candidate=>candidate.team===team&&candidate.kind===kind&&candidate.role===role&&candidate.hp===0);
  assert(unit,kind+" "+role);
  Object.assign(unit,{hp:unit.maxHp,stunUntil:game.frame+500,order:{type:"hold"},nextAttack:5000});
  place(game,unit,x,y);
  return unit;
 }
 function waitFor(game,predicate,limit=60){
  for(let index=0;index<limit&&!predicate();index++)game.advance();
  assert(predicate(),"Expected item phase did not occur");
 }
 for(const id of ids){
  const {game,hero}=setup();
  hero.gold=20000;
  const recipe=data.recipes.find(entry=>entry.result===id);
  for(const part of recipe.effectiveComponents){
   const shop=game.shops.find(candidate=>candidate.stock.includes(part));
   assert(shop,part);
   place(game,hero,shop.x/fixed,shop.y/fixed);
   if(hero.inventory.some(entry=>entry?.id===part))game.advance(Math.ceil(shop.offers.find(offer=>offer.itemId===part).stock.regenerationMs/50));
   send(game,"buy",{target:shop.orderId,arg:game.itemIds.indexOf(part)});
  }
  assert.equal(hero.inventory[0]?.id,id);
  assert.deepEqual(hero.bag,[game.itemIds.indexOf(id)]);
  assert.equal(records(game,"combine").at(-1).result,id);
  replay(game,1);
  report.cases.push("shop-recipe-"+id);
 }
 {
  const {game,hero}=setup([null,null,null,null,"I02T"]);
  const baseStats=game.stats(hero),entry=hero.inventory[4];
  hero.hp=Math.round(hero.maxHp*0.37);hero.mana=Math.round(hero.maxMana*0.61);
  const initial={hp:hero.hp,mana:hero.mana};
  for(const [index,id]of ["I05Y","I05Z","I02T"].entries()){
   const old={hp:hero.hp,mana:hero.mana,maxHp:hero.maxHp,maxMana:hero.maxMana};
   use(game,4);
   assert.equal(hero.inventory[4].id,id);assert.equal(hero.inventory[4].acquiredAtMs,entry.acquiredAtMs);
   assert.deepEqual(hero.bag,[game.itemIds.indexOf(id)]);
   const stats=game.stats(hero);
   assert.equal(stats.STR,baseStats.STR+(index===0?8:0));
   assert.equal(stats.INT,baseStats.INT+(index===1?8:0));
   assert.equal(stats.AGI,baseStats.AGI-(index===2?0:8));
   assert.equal(hero.maxHp,stats.hp);assert.equal(hero.maxMana,stats.mana);
   assert.equal(hero.hp,Math.round(old.hp*hero.maxHp/old.maxHp));assert.equal(hero.mana,Math.round(old.mana*hero.maxMana/old.maxMana));
   assert.equal(baseStats.speed,stats.speed);
   cooldown(game,id,0);replay(game,1);
  }
  assert(Math.abs(hero.hp-initial.hp)<=1&&Math.abs(hero.mana-initial.mana)<=1);
  use(game,4);hero.hp=1;use(game,4);assert.equal(hero.hp,1);
  report.cases.push("NZO-three-switches-original-slot-stat-fractions-low-life");
 }
 {
  const {game,hero}=setup([null,null,"I05Y","I06B"]);
  const drop={id:game.nextId++,itemId:"I05Z",owner:hero.id,charges:0,x:hero.x,y:hero.y};
  game.drops.push(drop);send(game,"pickup",{target:drop.id});
  assert.equal(hero.inventory.filter(Boolean).length,2);
  assert.equal(hero.inventory[2].id,"I05Y");
  assert.deepEqual(hero.bag,["I05Y","I06B"].map(key=>game.itemIds.indexOf(key)));
  assert(game.drops.some(value=>value.itemId==="I05Z"&&value.x===hero.x&&value.y===hero.y));
  assert.equal(game.stats(hero).speed,game.blueprint(hero).moveSpeed+100);
  replay(game,1);
  report.cases.push("EUO-duplicate-treads-drop-and-nonstacking-movement");
 }
 {
  const {game,hero}=setup(["I05Y"],"meepo");
  send(game,"learn",{arg:3});
  const clone=game.units.get(hero.skillState.meepo.clones[0]);
  assert.equal(game.blueprint(clone).id,"H00J");
  assert.equal(clone.inventory[0].id,"I05Y");
  assert(!game.ownedAbilities(hero.actor,clone.id).some(row=>row.itemId==="I05Y"));
  use(game);assert.equal(hero.inventory[0].id,"I05Z");
  assert.equal(clone.inventory[0].id,"I05Z");
  replay(game,2);
  report.cases.push("NZO-H00J-Meepo-copy-only-follows-original-switch");
 }
 {
  const {game,hero,ally}=setup(["I0GJ"]);
  place(game,ally,60);
  hero.skillState.buffs=["Bpsh"];
  const before=game.stats(hero).speed;
  assert(game.unitBodies.blocked(hero,hero.x,hero.y,ally.x,ally.y));
  use(game);cooldown(game,"I0GJ",8000);
  assert.equal(game.stats(hero).speed,Math.min(522,Math.round(before*1.16)));
  assert(!hero.invisible&&!hero.pathingDisabled&&!hero.skillState.buffs.includes("Bpsh"));
  assert(hero.skillState.buffs.includes("B09Y")&&game.unitBodies.phased(hero));
  assert(!game.unitBodies.blocked(hero,hero.x,hero.y,ally.x,ally.y));
  const tree=game.destructibles.livingTrees().find(value=>!game.nav.walkable(value.x/fixed,value.y/fixed));
  assert(tree&&!game.unitBodies.standable(hero,tree.x,tree.y));
  assert(records(game,"skillSound").some(row=>data.explicitSounds[row.key]?.source?.label==="ShadowMeld"));
  use(game,0,{},false);replay(game,78);
  assert(game.unitBodies.phased(hero));replay(game,1);
  assert(!game.unitBodies.phased(hero)&&!hero.skillState.buffs.includes("B09Y"));
  assert.equal(game.stats(hero).speed,before);
  game.advance(79);use(game);assert(game.unitBodies.phased(hero));
  report.cases.push("JUO-Bpsh-speed-collision-terrain-expiry-and-cooldown");
 }
 {
  const {game,hero}=setup(["I0GJ"]);
  send(game,"learn",{arg:2});
  hero.skillState.unitCollisionPhasingUntil=game.frame+200;
  use(game);send(game,"cast",{arg:2});
  waitFor(game,()=>hero.warcryUntil>game.frame);
  assert(!hero.skillState.buffs.includes("B09Y")&&game.unitBodies.phased(hero));
  replay(game,3);
  report.cases.push("phase-own-spell-cancels-only-owned-collision-window");
 }
 for(const mode of ["purge","death"]){
  const {game,hero,enemy}=setup(["I0GJ"]);
  use(game);
  if(mode==="purge")hero.skillState.buffs=[];
  else game.damage(enemy,hero,hero.hp,"pure");
  replay(game,1);
  assert(!game.unitBodies.phased(hero)&&!hero.skillState.buffs.includes("B09Y"));
  report.cases.push("phase-restores-collision-"+mode);
 }
 for(const id of ["I02T","I0GJ","I0LL"]){
  const {game,hero}=setup([id]);
  send(game,"move",{x:300,y:-480});
  assert.equal(hero.order?.type,"move");
  use(game);assert.equal(hero.order?.type,"move");
  replay(game,2);
  report.cases.push("instant-item-keeps-movement-"+id);
 }
 for(const gap of [324,325]){
  const {game,hero,enemy}=setup(["I06B","I05I"]);
  const creep=restoreUnit(game,"creep","melee",1300);
  const tower=restoreUnit(game,"structure","tower",1300+gap);
  const expected=gap<325?tower:creep;
  const before=hero.mana;
  use(game,0,{x:1300,y:-480});cooldown(game,"I06B",50000);
  assert.equal(hero.mana,before-7500);
  assert.equal(hero.skillState.channel?.target,expected.id);
  assert.equal(hero.skillState.nativeIntegers[4256],1);
  assert.deepEqual(records(game,"skillSound").filter(event=>event.key==="itemTravelHint").map(event=>event.audienceActor),[0]);
  assert.deepEqual(records(game,"minimapPing").map(event=>event.audienceActor),[0]);
  assert.equal(visuals(game).filter(value=>value.ubersplat==="SCTP").length,1);
  assert.equal(visuals(game).filter(value=>value.model?.includes("massteleport")).length,3);
  assert(game.reveals.some(row=>row.source===hero.id&&row.ability==="A231"&&row.team===hero.team&&row.radius===200&&row.trueSightRadius===0&&row.x===expected.x&&row.until===game.frame+60));
  game.damage(enemy,hero,500,"pure");
  replay(game,58);assert(hero.skillState.channel);
  use(game,1,{x:1300,y:-480},false);
  assert(hero.skillState.channel);
  if(expected===creep)place(game,creep,1450,-604);
  replay(game,1);
  assert(!hero.skillState.channel&&!visuals(game).some(value=>value.ubersplat));
  assert.equal(hero.x,expected.x-fixed);assert.equal(hero.y,expected.y-fixed);
  assert.equal(hero.skillState.nativeIntegers[4256],2);
  assert.equal(visuals(game).filter(value=>value.model?.endsWith("massteleporttarget.mdx")).length,2);
  report.cases.push("XTO-strict-structure-priority-shared-cooldown-moving-target-"+gap);
 }
 {
  const {game,hero,ally}=setup(["I06B"]);
  place(game,ally,-4000);
  restoreUnit(game,"creep","melee",1300);
  game.spawnSummoned(ally,data.summonedUnits.e02R,[1250,-480],{controllable:false});
  const invalid=restoreUnit(game,"creep","ranged",1250);
  invalid.nativeAbilities=["Asud"];
  use(game,0,{x:1250,y:-480});
  assert.equal(game.units.get(hero.skillState.channel.target).role,"melee");
  assert(!records(game,"skillSound").some(event=>event.key==="itemTravelHint"));
  assert.deepEqual(records(game,"minimapPing").map(event=>event.audienceActor),[0]);
  replay(game,2);
  report.cases.push("XNO-excludes-flying-Asud-hint-audience-independent-of-minimap-ping");
 }
 {
  const {game,hero,ally,enemy}=setup(["I06B"]);
  game.wave=data.rules.siegeEveryWaves-1;game.spawnWave();
  for(const unit of game.units.values())if(unit.kind==="creep")unit.hp=0;
  const siege=restoreUnit(game,"creep","siege",1650);
  siege.nativeAbilities=["A04R"];
  const excluded=restoreUnit(game,"creep","melee",1500);
  excluded.nativeAbilities=["A04R"];
  const clone=restoreUnit(game,"creep","ranged",1500);
  clone.illusion=true;
  place(game,ally,1500);place(game,enemy,1500);
  use(game,0,{x:1500,y:-480});
  assert.equal(hero.skillState.channel.target,siege.id);
  replay(game,1);
  report.cases.push("XNO-siege-exception-no-heroes-illusions-or-other-marked-creeps");
 }
 {
  const {game,hero}=setup(["I06B"]);
  const fountain=restoreUnit(game,"structure","fountain",-7296,-7200);
  use(game,0,{x:-7296,y:-7200});
  assert.equal(hero.skillState.channel.target,fountain.id);replay(game,3);
  report.cases.push("XLO-XMO-fountain-A04R-exception");
 }
 for(const reason of ["stop","stun","death","destination"]){
  const {game,hero,enemy}=setup(["I06B"]);
  place(game,enemy,-2800);
  const creep=restoreUnit(game,"creep","melee",1300);
  use(game,0,{x:1300,y:-480});assert(hero.skillState.channel);
  game.advance(5);
  if(reason==="stop")send(game,"stop");
  if(reason==="stun")hero.stunUntil=game.frame+10;
  if(reason==="death")game.damage(enemy,hero,hero.hp,"pure");
  if(reason==="destination")game.damage(enemy,creep,creep.hp,"pure");
  replay(game,2);
  assert.equal(hero.skillState.nativeIntegers[4256],2);
  assert(!hero.skillState.channel&&!visuals(game).some(value=>value.ubersplat||value.model?.includes("massteleport")));
  game.advance(55);assert.equal(hero.x,0);
  report.cases.push("YIO-channel-interrupt-"+reason);
 }
 {
  const {game,hero}=setup(["I06B"]);
  const before=hero.mana;
  use(game,0,{x:800,y:-480},false);
  assert.equal(hero.mana,before);assert(!hero.itemCooldowns.A0CX);
  restoreUnit(game,"creep","melee",1300);
  hero.mana=7499;
  use(game,0,{x:1300,y:-480},false);
  assert.equal(hero.mana,7499);assert(!hero.itemCooldowns.A0CX);
  report.cases.push("Y2O-no-eligible-target-or-insufficient-mana");
 }
 {
  const {game,hero}=setup(["I06B"]);
  const tree=game.destructibles.livingTrees()[0];
  restoreUnit(game,"creep","melee",tree.x/fixed+1,tree.y/fixed+1);
  use(game,0,{x:tree.x/fixed,y:tree.y/fixed});
  game.advance(59);assert(game.destructibles.alive(tree.id));
  replay(game,1);assert(!game.destructibles.alive(tree.id));
  assert.equal(hero.x,tree.x);assert.equal(hero.y,tree.y);
  report.cases.push("YIO-UPI-clears-native-arrival-trees");
 }
 for(const subject of ["self","ally","enemy","groundItem"]){
  const {game,hero,ally,enemy}=setup(["I0HI"]);
  const pushed=subject==="ally"?ally:subject==="enemy"?enemy:hero;
  const drop={id:game.nextId++,itemId:"I02O",owner:hero.id,charges:0,...worldPoint(100,-480)};
  if(subject==="groundItem")game.drops.push(drop);
  const x=pushed.x,y=pushed.y,mana=hero.mana;
  pushed.facing=0;
  use(game,0,{target:subject==="groundItem"?drop.id:pushed.id});
  cooldown(game,"I0HI",20000);
  assert.equal(hero.mana,mana-2500);
  assert.equal(pushed.x,x);assert.equal(pushed.skillState.nativeIntegers[4414],1);
  pushed.facing=1571;
  replay(game,1);assert.equal(pushed.x,x+60*fixed);
  assert(visuals(game).some(value=>value.model?.endsWith("flaktarget.mdx")&&value.x===pushed.x));
  replay(game,3);assert.equal(pushed.x,x+300*fixed);
  replay(game,4);assert.equal(pushed.x,x+600*fixed);assert.equal(pushed.y,y);
  replay(game,1);assert.equal(pushed.x,x+600*fixed);
  game.advance(50);assert.equal(pushed.skillState.nativeIntegers[4414],1);
  replay(game,1);assert.equal(pushed.skillState.nativeIntegers[4414],2);
  if(subject==="groundItem")assert(game.drops.some(row=>row.id===drop.id));
  report.cases.push("K2O-KOO-ten-native-steps-facing-4414-and-cooldown-"+subject);
 }
 for(const flag of [4260,4306,4324,"B08V","B0FG"]){
  const {game,enemy}=setup(["I0HI"]);
  const x=enemy.x;
  use(game,0,{target:enemy.id});
  if(typeof flag==="string")enemy.skillState.buffs=[flag];
  else enemy.skillState.nativeIntegers[flag]=1;
  replay(game,4);assert.equal(enemy.x,x);
  if(typeof flag==="string")enemy.skillState.buffs=[];
  else enemy.skillState.nativeIntegers[flag]=2;
  replay(game,5);assert.equal(enemy.x,x+(flag===4260?0:300*fixed));
  report.cases.push("KOO-blocked-versus-aborted-steps-"+flag);
 }
 for(const subject of ["caster","target"]){
  const {game,hero,enemy}=setup(["I0HI"]);
  const x=enemy.x;
  use(game,0,{target:enemy.id});replay(game,1);
  if(subject==="caster")game.damage(enemy,hero,hero.hp,"pure");
  else game.damage(hero,enemy,enemy.hp,"pure");
  replay(game,8);
  assert.equal(enemy.x,x+(subject==="caster"?600:60)*fixed);
  report.cases.push("KOO-death-"+subject);
 }
 {
  const {game,hero}=setup(["I0HI"]);
  place(game,hero,-1000,120);hero.facing=0;
  use(game,0,{target:hero.id});replay(game,8);
  assert.equal(hero.x,-600*fixed);
  report.cases.push("K2O-LN-inside-edge-search-towards-origin");
 }
 {
  const {game,hero}=setup(["I0HI"]);
  place(game,hero,7400,-480);
  use(game,0,{target:hero.id});replay(game,8);
  assert(Math.abs(hero.x-7502*fixed)<=4);
  report.cases.push("PTI-PUI-fifty-unit-playable-margin");
 }
 {
  const {game,hero}=setup(["I0HI"]);
  const tree=game.destructibles.livingTrees()[0];
  place(game,hero,tree.x/fixed-60,tree.y/fixed);
  use(game,0,{target:hero.id});replay(game,1);assert(!game.destructibles.alive(tree.id));
  assert.equal(game.vision.updated,Math.floor(game.frame/4));
  report.cases.push("KOO-flak-trail-and-UPI-tree-death");
 }
 {
  const {game,hero,enemy}=setup(["I0HI"]);
  const tower=restoreUnit(game,"structure","tower",200,-480,1);
  const mana=hero.mana;
  use(game,0,{target:tower.id},false);
  enemy.hidden=true;use(game,0,{target:enemy.id},false);
  enemy.hidden=false;enemy.hp=0;use(game,0,{target:enemy.id},false);
  assert.equal(hero.mana,mana);assert(!hero.itemCooldowns.A19M);
  report.cases.push("K4O-invalid-targets-reject-before-spending");
 }
 {
  const {game,hero,ally,enemy}=setup(["I0HI"]);
  ally.skillState.nativePlayerBooleans={139:true};
  use(game,0,{target:ally.id},false);
  enemy.magicImmune=true;
  use(game,0,{target:enemy.id},false);
  assert(!hero.itemCooldowns.A19M);
  ally.skillState.nativePlayerBooleans={139:false};
  ally.magicImmune=true;
  use(game,0,{target:ally.id});replay(game,9);
  assert.equal(ally.x,320*fixed);
  report.cases.push("K4O-ally-disable-help-and-immunity-admission");
 }
 {
  const {game,hero,ally}=setup(["I0HI"]);
  place(game,ally,830);
  use(game,0,{target:ally.id},false);assert.equal(hero.order?.type,"useItem");
  assert(!hero.itemCooldowns.A19M);
  waitFor(game,()=>hero.itemCooldowns.A19M>0);
  replay(game,9);assert.equal(ally.x,1430*fixed);
  report.cases.push("A19M-approach-before-triggering");
 }
 {
  const {game,hero}=setup(["I0HI"]);
  const drop={id:game.nextId++,owner:hero.id,itemId:"I02O",charges:0,...worldPoint(830,-480)};
  game.drops.push(drop);
  use(game,0,{target:drop.id},false);
  assert.equal(hero.order?.type,"useItem");
  assert(!hero.itemCooldowns.A19M);
  game.drops=[];
  replay(game,1);assert(!hero.order&&!hero.itemCooldowns.A19M);
  report.cases.push("K2O-distant-ground-item-needs-approach-and-revalidation");
 }
 {
  const {game,hero,enemy}=setup(["I0GJ","I0HI","I06B"]);
  const mana=hero.mana;
  use(game,0,{target:enemy.id},false);
  use(game,1,{x:100,y:-480},false);
  use(game,2,{target:hero.id},false);
  assert.equal(hero.mana,mana);
  assert.equal(Object.keys(hero.itemCooldowns).length,0);
  report.cases.push("self-unit-and-point-order-shapes-rejected-before-cost");
 }
 {
  const {game,hero,enemy}=setup(["I0HI"]);
  const roshan=game.spawnSummoned(enemy,data.roshan.unit,[220,-480],{controllable:false});
  const flying=game.spawnSummoned(enemy,data.summonedUnits.e02R,[300,-480],{controllable:false});
  game.vision.update(game,true);
  use(game,0,{target:flying.id},false);
  use(game,0,{target:roshan.id},false);
  assert(!hero.itemCooldowns.A19M);
  report.cases.push("A19M-ground-only-and-K4O-Roshan-exclusion");
 }
 for(const hp of [1,100,15000,15100,15101,30000]){
  const {game,hero}=setup(["I0LL"]);
  hero.hp=hp;hero.mana=0;
  use(game);cooldown(game,"I0LL",30000);
  assert.equal(hero.hp,hp>15100?hp-15000:100);
  assert.equal(hero.mana,15000);
  assert(visuals(game).some(row=>row.target===hero.id&&row.model?.endsWith("spiritlinkzaptarget.mdx")));
  const life=hero.hp;
  use(game,0,{},false);assert.equal(hero.hp,life);
  replay(game,1);
  report.cases.push("KLO-nonlethal-HP-"+hp);
 }
 for(const [free,spend,refund,recall]of [[22000,0,0,15000],[22000,9000,0,6000],[22000,19000,0,0],[6000,0,0,6000],[6000,5000,5000,6000],[6000,11000,9000,4000],[0,10000,10000,0],[0,0,0,0]]){
  const {game,hero}=setup(["I0LL"]);
  const maximum=hero.maxMana;
  hero.mana=maximum-free;use(game);
  const after=hero.mana;
  assert.equal(after,Math.min(maximum,maximum-free+15000));
  hero.mana-=spend;
  replay(game,1);
  assert.equal(hero.mana,after-spend+refund);
  assert.equal(hero.maxMana,maximum);
  game.advance(38);
  assert(visuals(game).some(row=>row.model?.endsWith("spiritlinkzaptarget.mdx")));
  replay(game,1);assert(!visuals(game).some(row=>row.model?.endsWith("spiritlinkzaptarget.mdx")));
  game.advance(159);
  const previous=hero.mana;
  replay(game,1);
  assert.equal(hero.mana,previous-recall);
  assert(!hero.skillState.mobilityItems?.rings?.length);
  report.cases.push("KHO-overflow-spend-and-exact-200-evaluation-"+free+"-"+spend);
 }
 {
  const {game,hero}=setup(["I0LL",null,"I05Z"]);
  hero.mana=10000;
  use(game);use(game,2);
  assert.equal(hero.inventory[2].id,"I02T");
  const change=hero.mana;
  assert(change<25000);
  game.advance(198);
  const before=hero.mana;
  replay(game,1);
  assert(Math.abs(before-hero.mana-15000)<=1);
  report.cases.push("KHO-samples-percent-not-integer-mana-on-treads-change");
 }
 {
  const {game,hero}=setup(["I0LL"]);
  send(game,"learn",{arg:2});use(game);
  assert.equal(hero.mana,hero.maxMana);
  send(game,"cast",{arg:2});
  waitFor(game,()=>hero.warcryUntil>game.frame);
  assert.equal(hero.mana,hero.maxMana-2500);
  replay(game,1);assert.equal(hero.mana,hero.maxMana);
  report.cases.push("KHO-real-warcry-spend-replenished-on-next-period");
 }
 {
  const {game,hero,enemy}=setup(["I0LL"]);
  hero.mana=0;use(game);game.damage(enemy,hero,hero.hp,"pure");
  replay(game,1);assert(!hero.skillState.mobilityItems?.rings?.length);
  assert(!visuals(game).length);
  game.advance(200);assert.equal(hero.mana,15000);
  report.cases.push("KHO-U5I-death-terminates-both-timers");
 }
 report.passed=true;
}finally{
 await writeFile(new URL(candidate?"candidate.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
process.stdout.write(JSON.stringify(report)+"\n");
