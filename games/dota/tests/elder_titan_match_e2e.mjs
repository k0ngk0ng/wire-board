import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";
import {pathToFileURL}from "node:url";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {isDisarmed}from "../shared/disarm.mjs";
import {spellDamageTakenBasisPoints}from "../shared/spell-protection.mjs";
import {slowModifiers,speedModifiers,skillAttackBonus}from "../shared/skill-modifiers.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/elder-titan/",base);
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
   if(/\belderTitan\s*:\s*elderTitanKit\b/.test(source))return loaded;
   assert(source.includes("export const heroKeys="));
   return {...loaded,source:source.replace("export const heroKeys=",'import {elderTitanKit} from "./elder-titan.mjs";\nkits.elderTitan=elderTitanKit;\nexport const heroKeys=')};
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
  data.heroes.elderTitan=prepared.hero;
  Object.assign(data.abilities,prepared.abilities);
  data.heroKits.elderTitan=prepared;
 }
 assert(heroes.includes("elderTitan")&&data.heroes.elderTitan,"Tauren Chieftain absent from actual registered hero data");
 assert.equal(data.heroes.elderTitan.id,"O015");
 const kit=heroKit("elderTitan");
 const layout=[0,0,1,1];
 function send(match,actor,type,fields={}){
  const bytes=encodeOperation({actor,type,...fields,frame:match.frame+1,sequence:match.sequences[actor]+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)),type);
  match.advance();
 }
 function fixture(ranks=[0,0,0,0],distance=600,opponent="axe"){
  const game=new DotaMatch(grid,data,"duel",{playerTeams:layout});
  for(const [actor,key]of ["sven","elderTitan","sniper",opponent].entries())send(game,actor,"pick",{arg:heroes.indexOf(key)});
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
  if(typeof value==="number")assert(Number.isSafeInteger(value),"Noninteger Tauren Chieftain checkpoint field: "+value);
  if(value&&typeof value==="object")for(const item of Object.values(value))checkIntegerState(item);
 }
 function replay(game,frames){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:layout});
  peer.restore(JSON.parse(JSON.stringify(game.checkpoint())));
  for(let n=0;n<frames;n++){
   game.advance();peer.advance();
   checkIntegerState(game.hero(1).skillState?.elderTitan);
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
  if(slot===1||slot===3)send(game,1,"groundCast",{arg:slot,x:Math.round(target.x/256),y:Math.round(target.y/256)});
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
 function equip(game,hero,id){
  hero.inventory[0]=id?{id,charges:0,acquiredAtMs:0}:null;
  game.syncInventory(hero);
 }
 function summon(game,hero,x){
  cast(game,1,worldPoint(x,0));
  hero.idleAggro=false;
  const event=records(game,"elderTitanSpirit").at(-1);
  const spirit=game.units.get(event.unit);
  assert.equal(spirit.key,"h07U");assert.equal(spirit.ownerActor,hero.actor);
  assert(spirit.invulnerable&&spirit.controllable);
  assert.equal(game.stats(spirit).speed,game.stats(hero).speed);
  return spirit;
 }
 function rejected(game,actor,unit,arg){
  const next={actor,frame:game.frame+1,sequence:game.sequences[actor]+1,type:"unitAbilityOrder",arg,unit:unit.id};
  assert.equal(game.apply(decodeOperation(encodeOperation(next))),false);
 }
 for(let rank=1;rank<=4;rank++){
  const {game,hero,target,secondary}=fixture([rank,0,0,0],475);
  place(game,secondary,500);
  const mana=hero.mana;
  const castAt=cast(game,0).frame;
  assert.equal(hero.mana,mana-10000);
  assert.equal(hero.cooldowns[0],castAt+300);
  assert(hero.skillState.channel&&hero.skillState.nativeIntegers[4269]===1);
  assert(heroVisuals(game).some(row=>row.model===data.abilities.A1A8.image.model));
  replay(game,27);assert(!records(game,"elderTitanEcho").length);
  replay(game,1);
  const echo=records(game,"elderTitanEcho").at(-1);
  assert.equal(echo.frame,castAt+28);
  assert.equal(echo.centers.length,1);
  assert.equal(echo.hits.length,2);
  for(const hit of echo.hits){assert.equal(hit.raw,(70+rank*10)*100);assert.equal(hit.magic,(70+rank*10)*75);assert(hit.physical>0);}
  assert(game.isSleeping(target));assert(!game.isSleeping(secondary));
  assert.equal(hero.skillState.nativeIntegers[4269],2);
  assert(heroVisuals(game).some(item=>item.model===data.abilities.A1AA.explosion.model));
  assert(heroVisuals(game).some(item=>item.attachment==="overhead"&&item.target===target.id));
  replay(game,(1+rank)*20-1);assert(game.isSleeping(target));
  replay(game,1);assert(!game.isSleeping(target));
  report.cases.push("Echo-Stomp-Cast-Finish-two-damage-components-and-sleep-"+rank);
 }
 {
  const {game,hero,target}=fixture([1,0,0,0],200);
  cast(game,0);send(game,1,"stop");replay(game,32);
  assert(!game.isSleeping(target)&&!records(game,"elderTitanEcho").length);
  assert.equal(hero.skillState.nativeIntegers[4269],2);
  assert(!hero.skillState.elderTitan.channel);
  report.cases.push("R93-interruption-cleans-up-temporary-image");
 }
 {
  const {game,hero,ally,target}=fixture([4,1,0,0],350);
  cast(game,0);until(game,()=>game.isSleeping(target));replay(game,12);
  game.damage(ally,target,100,"pure");assert(game.isSleeping(target));
  replay(game,1);
  const creep=game.spawnSummoned(hero,data.creeps.sentinel.melee,[80,300]);
  creep.ownerHeroId=0;creep.ownerActor=undefined;creep.owner=0;
  game.damage(creep,target,100,"pure");assert(game.isSleeping(target));
  summon(game,hero,550);game.advance();assert(game.isSleeping(target));
  game.damage(ally,target,100,"pure");assert(!game.isSleeping(target));
  report.cases.push("R63-R33-650ms-delay-player-enemy-and-PA3-exemption");
 }
 for(let rank=1;rank<=4;rank++){
  const {game,hero,target,secondary}=fixture([0,rank,0,0],475);
  place(game,secondary,475,150);secondary.illusion=true;
  const creep=game.spawnSummoned(target,data.creeps.scourge.melee,[425,-175]);
  creep.idleAggro=false;creep.nextAttack=3000;creep.maxHp=creep.hp=1000000;
  const spirit=summon(game,hero,50);
  assert.equal(spirit.x,300*256);assert.equal(hero.skillState.nativeIntegers[4270],1);
  assert(!kit.abilityAvailable(game,hero,1)&&kit.abilityAvailable(game,hero,5));
  assert(game.reveals.some(row=>row.ability==="A1A8"&&row.radius===450&&row.x===spirit.x));
  replay(game,3);
  const hits=records(game,"elderTitanSpiritHit");
  assert.equal(hits.length,3);
  assert.equal(hits.find(row=>row.target===target.id).amount,(30+30*rank)*75);
  assert.equal(hits.find(row=>row.target===secondary.id).bonusDamage,0);
  send(game,1,"unitMove",{unit:spirit.id,x:620,y:0});replay(game,4);
  assert(spirit.x>300*256);assert.equal(hero.x,0);
  const cooldown=hero.cooldowns[1];send(game,1,"abilityOrder",{arg:5});
  until(game,()=>!hero.skillState.elderTitan.spirit);
  const merged=records(game,"elderTitanReturn").at(-1);
  assert.equal(merged.damage,13*rank);assert.equal(merged.speedRank,6);
  assert.equal(records(game,"elderTitanSpiritHit").length,3);
  assert.equal(skillAttackBonus(hero,game.frame),1300*rank);
  assert.equal(speedModifiers(hero,game.frame).move,600);
  assert.equal(hero.cooldowns[1],cooldown);
  assert.equal(hero.skillState.nativeIntegers[4270],2);
  assert(!game.reveals.some(row=>row.ability==="A1A8"));
  assert(kit.abilityAvailable(game,hero,1)&&!kit.abilityAvailable(game,hero,5));
  replay(game,179);assert.equal(speedModifiers(hero,game.frame).move,600);
  replay(game,1);assert.equal(speedModifiers(hero,game.frame).move,0);
  assert.equal(skillAttackBonus(hero,game.frame),1300*rank);
  replay(game,2);assert.equal(skillAttackBonus(hero,game.frame),0);
  report.cases.push("Q13-Q03-PA3-unique-contact-recall-and-distinct-bonus-clocks-"+rank);
 }
 {
  const {game,hero,target,secondary}=fixture([2,1,0,0],220);
  place(game,secondary,1010);
  const spirit=summon(game,hero,1000);
  const descriptors=kit.ownedAbilities(game,hero,spirit);
  assert.deepEqual(descriptors,[{command:0,abilityId:"A2LK",target:"none",rank:1},{command:1,abilityId:"A2NI",target:"none",rank:1}]);
  assert.deepEqual(kit.ownedAbilities(game,target,spirit),[]);
  rejected(game,2,spirit,0);rejected(game,1,spirit,2);
  send(game,1,"unitAbilityOrder",{unit:spirit.id,arg:0});
  until(game,()=>hero.skillState.channel);
  replay(game,28);
  const result=records(game,"elderTitanEcho").at(-1);
  assert.equal(result.centers.length,2);
  assert.equal(result.hits.find(row=>row.target===target.id).magic,0);
  assert.equal(result.hits.find(row=>row.target===secondary.id).physical,0);
  assert(game.isSleeping(target)&&game.isSleeping(secondary));
  assert(!kit.ownedAbilities(game,hero,spirit).some(row=>row.command===0));
  send(game,1,"unitAbilityOrder",{unit:spirit.id,arg:1});
  replay(game,35);assert(!hero.skillState.elderTitan.spirit);
  assert.equal(records(game,"elderTitanReturn").at(-1).damage,20);
  report.cases.push("A2LK-owned-stomp-two-centers-spirit-recall-and-seat-rejection");
 }
 {
  const {game,hero}=fixture([1,1,0,0],600);
  const image=summon(game,hero,570);
  assert.deepEqual(kit.ownedAbilities(game,hero,image).map(value=>value.command),[0,1]);
  if(!isolated||typeof game.ownedAbilities==="function"){
   send(game,1,"unitAbilityOrder",{unit:image.id,arg:1});
   replay(game,18);assert(!hero.skillState.elderTitan.spirit);
   report.cases.push("simultaneous-A2LK-A2NI-independently-addressable");
  }else report.awaitingPluralCommandSupport=true;
 }
 {
  const {game,hero}=fixture([0,1,0,0],600);
  const spirit=summon(game,hero,600);
  replay(game,160);assert.equal(spirit.x,600*256);
  replay(game,1);assert.equal(spirit.x,576*256);
  replay(game,18);assert(!hero.skillState.elderTitan.spirit);
  report.cases.push("Q03-400-evaluations-and-12-per-20ms-automatic-return");
 }
 {
  const {game,hero,target}=fixture([1,1,0,0],900);
  const spirit=summon(game,hero,900);
  game.advance(150);cast(game,0);replay(game,15);
  assert.equal(spirit.x,900*256);
  const mana=hero.mana;game.damage(target,hero,hero.hp,"pure");
  assert(!hero.skillState.elderTitan.spirit&&!hero.skillState.elderTitan.channel);
  assert(!game.reveals.some(row=>row.ability==="A1A8"));assert.equal(hero.mana,mana);
  assert(!records(game,"elderTitanReturn").length);
  report.cases.push("return-paused-during-echo-and-death-cancellation");
 }
 for(let rank=1;rank<=4;rank++){
  const {game,hero,target,secondary}=fixture([0,1,rank,0],300);
  place(game,secondary,740);
  const base=game.stats(target);
  until(game,()=>target.skillState.buffs?.includes("B0BP"),7);
  const level=data.abilities.A1CD.levels[rank-1];
  assert.equal(spellDamageTakenBasisPoints(game,target),level.damageTakenBasisPoints);
  const armorDelta=Math.trunc(game.blueprint(target).armorBaseHundredths*level.armorReductionBasisPoints/10000)+Math.floor(base.AGI*rank/28)*100;
  assert.equal(game.stats(target).armor100,base.armor100-armorDelta);
  summon(game,hero,500);replay(game,6);
  assert.equal(spellDamageTakenBasisPoints(game,secondary),level.damageTakenBasisPoints);
  assert.equal(spellDamageTakenBasisPoints(game,target),level.damageTakenBasisPoints);
  assert.equal(target.skillState.armorBonuses.filter(row=>row.source===hero.id).length,1);
  assert(heroVisuals(game).some(row=>row.model===data.abilities.A1CD.aura.model));
  place(game,target,1200);replay(game,6);
  assert.equal(game.stats(target).armor100,base.armor100);
  assert.equal(spellDamageTakenBasisPoints(game,target),10000);
  report.cases.push("RE3-RD3-spellbooks-GA1-and-union-of-original-aura-centers-"+rank);
 }
 for(const scepter of [false,true])for(let rank=1;rank<=3;rank++){
  const {game,hero,target,secondary}=fixture([0,0,0,rank],600);
  place(game,target,600,325);place(game,secondary,2600);
  if(scepter)equip(game,hero,"I016");
  const start=cast(game,3,worldPoint(580,0));
  assert.equal(hero.cooldowns[3],start.frame+2000);
  replay(game,4);assert.equal(records(game,"elderTitanCrack").length,0);
  replay(game,1);
  assert.equal(records(game,"elderTitanCrack").at(-1).x,200*256);
  assert(heroVisuals(game).some(row=>row.kind==="ubersplat"&&row.ubersplat==="THNE"));
  replay(game,48);
  assert.equal(records(game,"elderTitanCrack").length,12);assert.equal(records(game,"elderTitanCrack").at(-1).x,2400*256);
  assert.equal(game.reveals.filter(row=>row.ability==="A1A1"||row.ability==="A2ZH").length,12);
  replay(game,9);assert(!records(game,"elderTitanImplosion").length);
  replay(game,1);
  const impact=records(game,"elderTitanImplosion").at(-1);
  assert.equal(impact.atUs-start.frame*50000,3140000);assert.equal(impact.finalX,2200*256);
  assert.equal(impact.hits.length,1);assert.equal(impact.hits[0].target,target.id);
  assert.equal(impact.hits[0].rawPart,175000);assert.equal(impact.hits[0].magic,131250);assert(impact.hits[0].physical>0);
  assert.deepEqual(slowModifiers(target,game.frame).movement,[(rank+2)*1000]);
  assert.equal(isDisarmed(game,target),scepter);assert.equal(secondary.hp,secondary.maxHp);
  assert(heroVisuals(game).some(row=>row.model===data.abilities.A1A1.quake.model));
  replay(game,(rank+2+Number(scepter))*20-1);
  assert.deepEqual(slowModifiers(target,game.frame).movement,[(rank+2)*1000]);
  replay(game,1);assert(!isDisarmed(game,target));assert(!slowModifiers(target,game.frame).movement.length);
  report.cases.push("Earth-Splitter-circles-projection-half-damage-and-live-scepter-"+rank+"-"+scepter);
 }
 {
  const {game,hero,target,secondary}=fixture([0,0,0,1],600);
  place(game,target,600,150);place(game,secondary,700,320);
  cast(game,3,worldPoint(1000,0));game.advance(10);
  equip(game,hero,"I0RA");game.damage(target,hero,hero.hp,"pure");
  replay(game,53);
  const result=records(game,"elderTitanImplosion").at(-1);
  assert(result.scepter&&result.hits.length===1&&result.hits[0].target===target.id);
  assert.equal(target.y,0);assert(isDisarmed(game,target));
  report.cases.push("RW3-live-scepter-deduplicate-and-scalloped-area-beyond-caster-death");
 }
 {
  const {game,hero,target}=fixture([1,1,1,1],180);
  hero.points=0;hero.gold=0;
  const op=computerOrder(game,1);assert.equal(op.actor,1);assert.equal(op.type,"cast");assert.equal(op.arg,0);
  target.invisible=true;assert.equal(kit.aiOrder(game,hero,target),null);
  report.cases.push("actor-aware-bot-and-hidden-target");
 }
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
