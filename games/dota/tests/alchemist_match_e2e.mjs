import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";
import {pathToFileURL}from "node:url";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {skillArmor}from "../shared/skill-modifiers.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/alchemist/",base);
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
   if(/\balchemist\s*:\s*alchemistKit\b/.test(source))return loaded;
   assert(source.includes("export const heroKeys="));
   return {...loaded,source:source.replace("export const heroKeys=",'import {alchemistKit} from "./alchemist.mjs";\nkits.alchemist=alchemistKit;\nexport const heroKeys=')};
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
  data.heroes.alchemist=prepared.hero;
  Object.assign(data.abilities,prepared.abilities);Object.assign(data.summonedUnits,prepared.summonedUnits);
  data.heroKits.alchemist=prepared;
 }
 assert(heroes.includes("alchemist")&&data.heroes.alchemist,"Alchemist absent from actual registered hero data");
 assert.equal(data.heroes.alchemist.id,"N01I");
 const kit=heroKit("alchemist");
 const layout=[0,0,1,1];
 function send(match,actor,type,fields={}){
  const bytes=encodeOperation({actor,type,...fields,frame:match.frame+1,sequence:match.sequences[actor]+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)),type);
  match.advance();
 }
 function fixture(ranks=[0,0,0,0],distance=600,opponent="axe"){
  const game=new DotaMatch(grid,data,"duel",{playerTeams:layout});
  for(const [actor,key]of ["sven","alchemist","sniper",opponent].entries())send(game,actor,"pick",{arg:heroes.indexOf(key)});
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
  if(typeof value==="number")assert(Number.isSafeInteger(value),"Noninteger Alchemist checkpoint field: "+value);
  if(value&&typeof value==="object")for(const item of Object.values(value))checkIntegerState(item);
 }
 function replay(game,frames){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:layout});
  peer.restore(JSON.parse(JSON.stringify(game.checkpoint())));
  for(let n=0;n<frames;n++){
   game.advance();peer.advance();
   checkIntegerState(game.hero(1).skillState?.alchemist);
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
  const {game,hero,target,secondary}=fixture([rank,0,0,0],625);
  place(game,secondary,650);secondary.magicImmune=true;
  const start=cast(game,0,worldPoint(0,0));
  assert.equal(hero.cooldowns[0],start.frame+440);
  const area=records(game,"alchemistAcid").at(-1);
  assert.equal(game.units.get(area.unit).key,"e01E");
  assert.equal(skillArmor(target,game.frame),-(3+rank)*100);assert.equal(skillArmor(secondary,game.frame),0);
  replay(game,19);assert.equal(records(game,"alchemistAcidDamage").length,0);
  replay(game,1);
  const damage=records(game,"alchemistAcidDamage").at(-1);
  assert.equal(damage.rawHundredths,(8+4*rank)*100);
  assert.deepEqual(damage.hits.map(row=>row.target),[target.id,secondary.id]);
  assert(damage.hits.every(hit=>hit.amount>0));
  place(game,target,625+1/256);place(game,secondary,650+1/256);
  replay(game,39);assert(skillArmor(target,game.frame)<0);
  replay(game,1);assert.equal(skillArmor(target,game.frame),0);
  game.advance(start.frame+339-game.frame);assert.equal(records(game,"alchemistAcidDamage").length,16);
  replay(game,1);assert.equal(records(game,"alchemistAcidDamage").length,17);
  replay(game,20);
  assert.equal(game.units.get(area.unit)?.hp??0,0);assert(!hero.skillState.alchemist.pools.length);
  report.cases.push("QW2-zero-through-sixteen-armor-linger-physical-immunity-"+rank);
 }
 {
  const {game,hero,target}=fixture([1,0,0,0],240);
  cast(game,0,worldPoint(0,0));send(game,1,"learn",{arg:0});game.damage(target,hero,hero.hp,"pure");
  replay(game,20);
  assert.equal(records(game,"alchemistAcidDamage").at(-1).rawHundredths,1600);
  assert.equal(skillArmor(target,game.frame),-400);
  report.cases.push("QW2-live-rank-and-captured-AHad-after-owner-death");
 }
 for(let rank=1;rank<=4;rank++){
  const {game,hero,target,secondary}=fixture([0,rank,0,0],650);
  place(game,secondary,850);
  const start=cast(game,1);
  assert.equal(hero.cooldowns[1],start.frame+320);
  assert(!kit.abilityAvailable(game,hero,1)&&kit.abilityAvailable(game,hero,5));
  const label=records(game,"alchemistCountdown").at(-1);
  assert.equal(label.text,"5.0");assert.deepEqual(label.audienceTeams,[hero.team]);assert(label.observers);
  const marker=heroVisuals(game).find(row=>row.model===data.abilities.A1NI.marker.model);
  assert(marker&&marker.audienceActor===1&&!marker.observers);
  assert.deepEqual(game.blueprint(hero).vertexColor,[255,175,175]);
  replay(game,10);assert.equal(records(game,"alchemistCountdown").at(-1).text,"4.5");
  assert.deepEqual(game.blueprint(hero).vertexColor,[255,125,125]);
  replay(game,85);
  cast(game,5,target);
  const shot=records(game,"alchemistThrow").at(-1);
  assert.equal(shot.chargedMs,5000);
  assert.equal(game.units.get(shot.unit).key,"h0BD");
  assert.equal(hero.cooldowns[1],start.frame+320);
  assert(kit.abilityAvailable(game,hero,1)&&!kit.abilityAvailable(game,hero,5));
  assert.deepEqual(game.blueprint(hero).vertexColor,[255,255,255]);
  replay(game,2);assert.equal(game.units.get(shot.unit).x,90*256);
  replay(game,13);
  const hit=records(game,"alchemistExplosion").at(-1);
  assert.equal(hit.reason,"impact");assert.equal(hit.rawHundredths,(80+70*rank)*100);
  assert.deepEqual(hit.hits.map(entry=>entry.target),[target.id,secondary.id]);
  assert.equal(hit.hits[0].duration,[1750,2500,3250,4000][rank-1]);
  assert.equal(game.units.get(hit.hits[0].proxy).ownerActor,target.actor);
  assert.equal(target.stunUntil-hit.frame,[35,50,65,80][rank-1]);
  assert(heroVisuals(game).some(item=>item.model===data.abilities.A1NI.explosion.model));
  report.cases.push("Q52-DD1-full-charge-target-aoe-and-captured-clock-"+rank);
 }
 {
  const {game,hero,target,secondary}=fixture([0,1,0,0],650);
  place(game,secondary,850+1/256);
  cast(game,1);cast(game,5,target);send(game,1,"learn",{arg:1});replay(game,15);
  const result=records(game,"alchemistExplosion").at(-1);
  assert.equal(result.chargedMs,250);assert.equal(result.rawHundredths,1100);
  assert.equal(result.hits.length,1);assert.equal(result.hits[0].duration,250);
  assert.equal(result.hits[0].target,target.id);
  assert.equal(hero.skills[1],2);
  report.cases.push("QI2-live-rank-with-preserved-quarter-second-charge-and-DD1-minimum");
 }
 {
  const {game,hero,target}=fixture([0,4,0,0],775);
  cast(game,1);replay(game,105);cast(game,5,target);
  place(game,target,1100);
  replay(game,11);assert.equal(records(game,"alchemistExplosion").length,0);
  replay(game,20);
  const event=records(game,"alchemistExplosion").at(-1);
  assert.equal(event.reason,"impact");assert.equal(event.chargedMs,5000);assert.equal(event.hits[0].target,target.id);
  assert.equal(hero.hp,hero.maxHp);
  report.cases.push("Q12-homing-continues-past-fuse-after-5-point-5-throw");
 }
 for(const cause of ["death","timeout"]){
  const {game,hero,target}=fixture([0,2,0,0],180);
  const start=cast(game,1);hero.idleAggro=false;
  if(cause==="death")game.damage(target,hero,hero.hp,"pure");
  else{
   replay(game,110);assert(hero.skillState.alchemist.brew);
   assert.deepEqual(game.blueprint(hero).vertexColor,[255,0,0]);
   replay(game,9);assert(!records(game,"alchemistExplosion").length);
   replay(game,1);
  }
  const event=records(game,"alchemistExplosion").at(-1);
  assert.equal(event.reason,cause);assert.equal(event.rawHundredths,22000);
  assert.equal(records(game,"alchemistExplosion").length,1);
  assert(target.hp<target.maxHp&&!hero.skillState.alchemist.brew);
  if(cause==="timeout"){
   assert.equal(event.frame,start.frame+120);assert(hero.hp<hero.maxHp);
   assert.equal(hero.stunUntil,game.frame+50);
  }
  report.cases.push("Q52-self-blast-"+cause);
 }
 {
  const {game,hero,target,ally}=fixture([0,1,0,0],500);
  cast(game,1);
  assert(!game.canCast(hero,5,ally));target.magicImmune=true;assert(!game.canCast(hero,5,target));
  target.magicImmune=false;target.skillState.buffs=["B0BI"];
  cast(game,5,target);replay(game,30);
  assert(!records(game,"alchemistThrow").length&&!records(game,"alchemistExplosion").length);
  assert.equal(records(game,"spellBlock").length,1);assert(!hero.skillState.alchemist.brew);
  report.cases.push("A1NH-invalid-target-and-NNI-block");
 }
 for(let rank=1;rank<=4;rank++){
  const {game,hero,target}=fixture([0,0,rank,0],1200);
  const create=()=>game.spawnSummoned(target,data.creeps.scourge.melee,[350,0]);
  const baseGold=hero.gold;
  const credits=[];
  for(let i=0;i<10;i++){
   const victim=create();game.damage(hero,victim,victim.hp,"pure");
   const e=records(game,"alchemistGold").at(-1);credits.push(e.amount);
   assert.equal(e.amount,Math.min(4+8*rank,4+2*rank+3*i));
   assert.equal(e.text,"+"+e.amount);assert.equal(e.audienceActor,1);assert.equal(e.observers,false);
  }
  assert.equal(hero.skillState.alchemist.totalGold,credits.reduce((a,b)=>a+b,0));
  assert(hero.gold>=baseGold+hero.skillState.alchemist.totalGold);
  const illusion=create();illusion.illusion=true;game.damage(hero,illusion,illusion.hp,"pure");
  const ally=game.spawnSummoned(hero,data.creeps.sentinel.melee,[450,0]);game.damage(hero,ally,ally.hp,"pure");
  assert.equal(hero.skillState.nativeIntegers[27],10);
  game.advance(599);assert.equal(hero.skillState.nativeIntegers[27],10);
  replay(game,1);assert.equal(hero.skillState.nativeIntegers[27],0);
  game.damage(hero,target,target.hp,"pure");
  assert.equal(records(game,"alchemistGold").at(-1).amount,4+2*rank);
  report.cases.push("QA2-Greed-direct-kills-original-cap-private-text-and-expiry-"+rank);
 }
 for(let rank=1;rank<=3;rank++){
  const {game,hero}=fixture([0,0,0,rank],1400);
  const mana=hero.mana,base=game.stats(hero),start=cast(game,3);
  assert.equal(hero.mana,mana-rank*5000);assert.equal(hero.cooldowns[3],start.frame+900);
  replay(game,6);assert.equal(game.blueprint(hero).id,"N01I");
  replay(game,1);
  const form=game.blueprint(hero),stats=game.stats(hero);
  assert.equal(form.id,["N01H","N01T","N01J"][rank-1]);assert(form.animationProperties.includes("alternate"));
  assert.equal(form.baseAttackTimeMs,[1400,1200,1000][rank-1]);assert(stats.interval<base.interval);
  assert.equal(stats.speed,[325,335,355][rank-1]);
  assert.equal(stats.hpRegen-base.hpRegen,[4975,7475,9975][rank-1]);
  assert.equal(stats.manaRegen-base.manaRegen,[299,749,1199][rank-1]);
  game.advance(499);assert.equal(game.blueprint(hero).id,form.id);
  replay(game,1);assert.equal(hero.animationOverride.sequence,"morph");
  replay(game,7);assert.equal(game.blueprint(hero).id,"N01I");
  assert.equal(game.stats(hero).interval,base.interval);
  report.cases.push("ANcr-captured-mana-two-transformations-and-rank-"+rank);
 }
 {
  const {game,hero,target}=fixture([1,1,1,1],600);
  hero.points=0;hero.gold=0;
  const op=computerOrder(game,1);assert.equal(op.actor,1);assert.equal(op.type,"groundCast");assert.equal(op.arg,0);
  cast(game,1);replay(game,90);
  assert.equal(kit.aiOrder(game,hero,target).arg,5);target.invisible=true;
  assert.equal(kit.aiOrder(game,hero,target),null);
  report.cases.push("actor-aware-AI-brew-and-throw-switch");
 }
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
