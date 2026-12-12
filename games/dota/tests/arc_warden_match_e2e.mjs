import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/arc-warden/",base);
const isolated=process.argv.includes("--isolated");
await mkdir(out,{recursive:true});
const report={passed:false,isolated,nativeRuntimeObserved:false,scope:"Real DotaMatch compact operations and JSON checkpoint replay, original English N0MK rule sources",cases:[],ranks:[],maxOperationBytes:0,frames:0};
const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
if(isolated)registerHooks({load(url,context,next){
 const loaded=next(url,context);
 if(url!==registry)return loaded;
 const source=Buffer.from(loaded.source).toString();
 if(/\barcWarden:\s*arcWardenKit\b/.test(source))return loaded;
 assert(source.includes("export const heroKeys="));
 return {...loaded,source:'import {arcWardenKit}from "./arc-warden.mjs";\n'+source.replace("export const heroKeys=","kits.arcWarden=arcWardenKit;\nexport const heroKeys=")};
}});
try{
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes,worldPoint}=await import("../shared/combat-rules.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {speedModifiers,slowModifiers}=await import("../shared/skill-modifiers.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {heroVisuals}=await import("../shared/hero-kits/registry.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 assert(heroes.includes("arcWarden"),"Arc Warden must be registered for match testing");
 const file=process.argv.slice(2).find(value=>!value.startsWith("--"));
 const combat=await readFile(file?pathToFileURL(file):new URL("assets/combat.json",base));
 const data=JSON.parse(combat);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const sha=raw=>createHash("sha256").update(raw).digest("hex");
 if(isolated){
  const raw=await readFile(new URL("data.json",out)),kit=JSON.parse(raw);
  data.heroes.arcWarden=kit.resolvedHero;Object.assign(data.abilities,kit.abilities);Object.assign(data.summonedUnits,kit.summonedUnits);data.heroKits.arcWarden=kit;report.fixtureSha256=sha(raw);
 }
 Object.assign(report,{ruleVersion,combatSha256:sha(combat),pathingSha256:sha(grid),heroCount:Object.keys(data.heroes).length});
 const blueprint=data.heroes.arcWarden;
 assert.equal(blueprint?.id,"N0MK");
 const {evasionBasisPoints}=await import("../shared/evasion.mjs");
 const {heroKit}=await import("../shared/hero-kits/registry.mjs");
 const {applyStun}=await import("../shared/status.mjs");
 assert.equal(blueprint.model,"units\\creeps\\gnollwarden\\gnollwarden.mdx");
 assert.deepEqual(blueprint.abilities,["A2M1","A2LM","A2LL","A2M0"]);
 const [flux,field,spark,double]=blueprint.abilities.map(id=>data.abilities[id]);
 if(!isolated){
  const kit=data.heroKits.arcWarden;
  for(const path of kit.resources)assert(manifest.assets[path],path);
  report.packedResources=kit.resources.length;
 }
 function send(match,type,fields={},actor=0){
  const bytes=encodeOperation({actor,type,frame:match.frame+1,sequence:match.sequences[actor]+1,...fields});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(bytes.byteLength<=20);
  assert(match.apply(decodeOperation(bytes)));
  match.advance();
 }
 function fixture(skills=[0,0,0,0],team=false){
  const playerTeams=team?[0,1,0,1]:[0,1];
  const match=new DotaMatch(grid,data,"duel",{playerTeams});
  for(const [actor,key]of (team?["arcWarden","sniper","lina","sven"]:["arcWarden","sniper"]).entries())send(match,"pick",{arg:heroes.indexOf(key)},actor);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(0),target=match.hero(1);
  for(const unit of match.players){
   match.clearOrder(unit);
   Object.assign(unit,worldPoint(-960+unit.actor*100,832),{level:25,points:25,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"},nextAttack:100000});
   match.updateVitals(unit);
   unit.hp=unit.maxHp=1000000;unit.mana=unit.maxMana=100000;
  }
  for(const [slot,rank]of skills.entries())for(let n=1;n<=rank;n++){send(match,"learn",{arg:slot});assert.equal(hero.skills[slot],n);}
  match.unitBodies.invalidate();match.vision.update(match,true);
  return {match,hero,target};
 }
 function until(match,ready,limit=70){
  for(let i=0;i<=limit;i++){const value=ready();if(value)return value;match.advance();}
  assert.fail("Expected state transition did not occur by the bounded frame limit");
 }
 function cast(match,slot,target){
  const prior=match.eventId;
  if(slot===1||slot===2)send(match,"groundCast",{arg:slot,x:Math.round(target.x/256),y:Math.round(target.y/256)});
  else send(match,"cast",{arg:slot,target:target?.id??0});
  const event=until(match,()=>match.events.find(e=>e.n>prior&&e.kind==="cast"&&e.skill===slot&&e.source===match.hero(0).id));
  match.hero(0).idleAggro=false;
  return event;
 }
 function replay(match,count){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:match.playerTeams});
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());report.frames++;}
 }
 function position(match,unit,x,y){
  assert(match.forcePosition(unit,Math.round(x*256),Math.round(y*256)));
 }
 function locateHero(match,unit){
  assert(match.transport(unit,unit.x,unit.y));
  match.vision.update(match,true);
 }
 function findUnit(match,kind,team){
  return [...match.units.values()].find(unit=>unit.kind===kind&&unit.team===team);
 }
 const events=(match,name)=>match.events.filter(event=>event.kind===name);
 const units=(match,key)=>[...match.units.values()].filter(value=>value.key===key);
 const visuals=(match,model)=>heroVisuals(match).filter(value=>value.model===model);
 function equip(match,hero,ids){
  hero.inventory=ids.map(id=>id?match.itemRules.newEntry(id,0):null);
  match.syncInventory(hero);
  const stats=match.stats(hero);
  hero.hp=hero.maxHp=stats.hp;hero.mana=hero.maxMana=stats.mana;
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0],true),other=match.hero(3),ally=match.hero(2);
  position(match,other,-610+1/256,832);
  assert(!match.canCast(hero,0,ally)&&match.canCast(hero,0,target));
  const mana=hero.mana,event=cast(match,0,target);
  assert.equal(mana-hero.mana,7500);assert.equal(hero.cooldowns[0]-event.frame,400);
  assert(hasUnitAbility(match,target,"A2LW")&&hasUnitAbility(match,target,"B0G2"));
  assert.deepEqual(slowModifiers(target,match.frame).movement,[5000]);assert(visuals(match,flux.effect.model).some(v=>v.target===target.id));
  replay(match,8);assert.equal(target.hp,target.maxHp);replay(match,1);
  assert.equal(target.maxHp-target.hp,Math.floor(750*rank*0.75));
  replay(match,110);
  const hits=events(match,"arcFlux");assert.equal(hits.length,12);
  assert(hits.every((hit,n)=>hit.sourceAtUs-event.frame*50000===450000+n*500000&&hit.raw===750*rank));
  replay(match,1);assert(hasUnitAbility(match,target,"B0G2"));replay(match,1);
  assert(!hasUnitAbility(match,target,"A2LW"));assert.deepEqual(slowModifiers(target,match.frame).movement,[]);
  report.ranks.push({flux:rank});
 }
 report.cases.push("four Flux ranks, half-second pulses starting with explicit evaluation, 250 outer neighbor and old count cleanup");
 for(const flag of ["block","immune","marker","isolated","death","upgrade"]){
  const {match,hero,target}=fixture([1,0,0,0],true),other=match.hero(3);
  position(match,other,-610,832);
  if(flag==="block")target.buffs=["B0BI"];
  if(flag==="marker")other.nativeAbilities=["A04R"];
  cast(match,0,target);
  if(flag==="block"){assert(events(match,"spellBlock").length);assert(!visuals(match,flux.effect.model).length);continue;}
  assert.equal(hasUnitAbility(match,target,"A2LW"),flag==="marker");
  replay(match,10);assert.equal(events(match,"arcFlux").length,flag==="marker"?1:0);
  position(match,other,-400,832);replay(match,1);assert(hasUnitAbility(match,target,"B0G2"));
  if(flag==="immune")target.magicImmune=true;
  if(flag==="death")match.damage(hero,target,target.hp+1,"pure");
  if(flag==="upgrade")send(match,"learn",{arg:0});
  replay(match,10);
  if(flag==="death"||flag==="immune")assert(!hasUnitAbility(match,target,"B0G2"));
  if(flag==="upgrade")assert.equal(events(match,"arcFlux")[0].raw,1500);
  if(flag==="isolated"){position(match,other,-615,832);replay(match,1);assert(!hasUnitAbility(match,target,"B0G2"));}
 }
 report.cases.push("Flux strict companion boundary, A04R, suppression and reactivation, spell shield, live upgrade, immunity and death");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0],true),ally=match.hero(2);
  const point=worldPoint(-960,832);
  position(match,ally,-660,832);
  const tower=match.structures.find(u=>u.role==="tower"&&u.team===hero.team);
  tower.hp=tower.maxHp;tower.invulnerable=false;tower.idleAggro=false;position(match,tower,-541,832);
  const mana=hero.mana,event=cast(match,1,point),duration=60+rank*10;
  assert.equal(mana-hero.mana,11000);assert.equal(hero.cooldowns[1]-event.frame,1000);
  assert(visuals(match,field.effect.model).some(v=>v.x===point.x&&v.y===point.y));
  replay(match,1);assert(!hasUnitAbility(match,hero,"ACes"));replay(match,1);
  for(const unit of [hero,ally,tower]){
   assert(hasUnitAbility(match,unit,field.levels[rank-1].book));
   assert.equal(evasionBasisPoints(match,unit,target,{}),10000);assert.equal(speedModifiers(unit,match.frame).attack,4000+1000*rank);
  }
  assert(!hasUnitAbility(match,target,"ACes"));
  const victim=rank%2?tower:ally,old=victim.hp;
  target.nextAttack=0;send(match,"attack",{target:victim.id},1);
  until(match,()=>events(match,"miss").find(e=>e.target===victim.id&&e.reason==="evasion"));
  assert.equal(victim.hp,old);send(match,"stop",{},1);target.nextAttack=999999;target.idleAggro=false;
  position(match,ally,-660+1/256,832);position(match,tower,-541+1/256,832);replay(match,2);
  assert(!hasUnitAbility(match,ally,"ACes")&&!hasUnitAbility(match,tower,"ACes"));assert.equal(speedModifiers(ally,match.frame).attack,0);
  replay(match,event.frame+duration-match.frame);assert(hasUnitAbility(match,hero,"ACes"));
  replay(match,2);assert(!hasUnitAbility(match,hero,"ACes"));assert.equal(evasionBasisPoints(match,hero,target,{}),0);
  report.ranks.push({field:rank});
 }
 report.cases.push("four fields, both native radius boundaries, real misses on ally and tower, speed, exit and strict expiry");
 {
  const {match,hero,target}=fixture([0,1,0,0],true),ally=match.hero(2);
  const creep=match.spawnSummoned(hero,data.creeps.sentinel.melee,[-920,832]);creep.idleAggro=false;
  ally.illusion=true;
  cast(match,1,hero);replay(match,2);assert(hasUnitAbility(match,ally,"ACes"));assert(!hasUnitAbility(match,creep,"ACes"));
  match.damage(target,ally,ally.hp+1,"pure");replay(match,2);assert(!hasUnitAbility(match,ally,"ACes"));
  match.damage(target,hero,hero.hp+1,"pure");replay(match,75);assert(!hero.skillState.arcWarden.fields.length);
  report.cases.push("CU1 illusion, creep exclusion, beneficiary death, source death and cleanup");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0],true),other=match.hero(3);
  position(match,target,-560,832);position(match,other,-560+1/256,832);
  const mana=hero.mana,event=cast(match,2,hero);
  assert.equal(mana-hero.mana,5000);assert.equal(hero.cooldowns[2]-event.frame,80);
  const [wraith]=units(match,"h0EG");assert.equal(wraith.animationOverride.sequence,"birth");
  replay(match,59);assert.equal(wraith.animationOverride.sequence,"birth");
  replay(match,1);assert.equal(wraith.animationOverride.sequence,"stand");
  replay(match,1);assert.equal(wraith.animationOverride.sequence,"walk");assert.equal(wraith.skillState.nativeOpacityByte,150);assert.equal(match.stats(wraith).speed,400);
  assert.equal(events(match,"arcAcquire")[0].target,target.id);
  replay(match,18);assert.equal(wraith.x,hero.x+360*256);assert.equal(target.hp,target.maxHp);
  replay(match,1);assert.equal(wraith.hp,0);assert.equal(target.maxHp-target.hp,(100+rank*50)*75);assert.equal(other.maxHp,other.hp);
  assert.equal(events(match,"arcSpark")[0].sourceAtUs-event.frame*50000,4000000);
  assert(match.corpses.some(row=>row.source===wraith.id&&row.sequence.toLowerCase()==="death"));
  report.ranks.push({spark:rank});
 }
 report.cases.push("four Spark Wraith ranks, three-second birth, arming, nearest target and 20-unit tracking movement");
 for(const flag of ["none","nearest","immune","death","turn","level","caster"]){
  const {match,hero,target}=fixture([0,0,1,0],true),other=match.hero(3);
  position(match,target,-670,832);position(match,other,-570,832);
  cast(match,2,hero);const [wraith]=units(match,"h0EG");
  if(flag==="none"){
   target.magicImmune=true;other.nativeAbilities=["A04R"];
   match.advance(1059);assert(wraith.hp>0);replay(match,1);assert(wraith.hp>0);replay(match,1);assert.equal(wraith.hp,0);continue;
  }
  if(flag==="level")send(match,"learn",{arg:2});
  if(flag==="caster")match.damage(target,hero,hero.hp+1,"pure");
  until(match,()=>events(match,"arcAcquire")[0]);
  assert.equal(events(match,"arcAcquire")[0].target,target.id);
  if(flag==="immune")target.magicImmune=true;
  if(flag==="turn"){position(match,target,-1250,832);target.hidden=true;replay(match,1);assert(wraith.x<hero.x);}
  if(flag==="death"){match.damage(hero,target,target.hp+1,"pure");assert.equal(wraith.hp,0);}
  replay(match,20);assert.equal(wraith.hp,0);
  if(flag==="immune")assert.equal(target.hp,target.maxHp);
  if(flag==="level")assert.equal(events(match,"arcSpark")[0].raw,15000);
  if(flag==="death")assert(!events(match,"arcSpark").length);
 }
 report.cases.push("wraith idle timeout, live direction, rank snapshot, original source death, immunity and target death");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture([3,2,1,rank]);
  hero.attributeRank=4;
  equip(match,hero,["I02O",null,"I0GC","I04H",null,"I09M"]);
  hero.inventory[2].charges=6;
  hero.hp=60000;hero.mana=40000;
  const event=cast(match,3),factor=[70,85,100][rank-1];
  const [clone]=units(match,"N0MM");assert(clone&&clone.controllable);clone.idleAggro=false;
  const selection=events(match,"selectUnit").filter(entry=>entry.source===hero.id&&entry.target===clone.id);
  assert.equal(selection.length,1);assert.equal(selection[0].audienceActor,hero.actor);assert(selection[0].additive);
  assert.equal(hero.cooldowns[3]-event.frame,(70-5*rank)*20);assert.equal(hero.hp,600*factor);assert.equal(hero.mana,400*factor);
  assert.equal(clone.hp,hero.hp);assert.equal(clone.mana,hero.mana);
  assert.equal(clone.level,hero.level);assert.equal(clone.attributeRank,4);assert.equal(clone.points,0);
  assert.deepEqual(clone.skills,[3,2,1,0]);assert(!hasUnitAbility(match,clone,"A2M0"));
  assert.equal(match.stats(clone).speed,match.stats(hero).speed);assert.equal(match.stats(clone).min,match.stats(hero).min);
  assert.equal(clone.inventory[2].charges,6);assert.notEqual(clone.inventory[2],hero.inventory[2]);
  assert.deepEqual(clone.inventory.map(v=>v?.id??null),hero.inventory.map(v=>v?.id??null));
  assert.deepEqual(clone.cooldowns,[0,0,0,0]);
  assert.deepEqual(heroKit(hero.key).ownedAbilities(match,hero,clone).map(e=>e.command),[0,1,2,10,11,13]);
  assert(visuals(match,double.effect.model).some(v=>v.target===clone.id&&v.attachment==="chest"));
  assert(units(match,"e00E").some(unit=>unit.ability===double.id&&unit.hidden));
  position(match,target,1000,832);
  replay(match,399);assert(clone.hp>0);replay(match,1);assert.equal(clone.hp,0);assert(clone.hidden);
  assert(visuals(match,double.effect.model).some(v=>v.kind==="ground"&&v.x===clone.x&&v.y===clone.x));
  replay(match,59);assert(match.units.has(clone.id));replay(match,1);assert(!match.units.has(clone.id));
  report.ranks.push({double:rank});
 }
 report.cases.push("three exact clone costs, copied levels and charges, independent cooldowns, hidden corpse and exact 20 plus 3 seconds");
 {
  const match=new DotaMatch(grid,data,"duel",{playerTeams:[0,1,0,1]});
  for(const [actor,key]of ["sven","sniper","arcWarden","lina"].entries())send(match,"pick",{arg:heroes.indexOf(key)},actor);
  const hero=match.hero(2);
  hero.level=6;hero.points=1;match.updateVitals(hero);
  send(match,"learn",{arg:3},2);send(match,"cast",{arg:3},2);
  const clone=until(match,()=>units(match,"N0MM")[0]);
  assert.equal(clone.ownerActor,2);
  const selection=events(match,"selectUnit").filter(entry=>entry.target===clone.id);
  assert.equal(selection.length,1);assert.equal(selection[0].audienceActor,2);assert(selection[0].additive);
  assert(!match.ownedAbilities(0,clone.id).length);replay(match,4);
  report.cases.push("Tempest Double adds to the summoning ally's selection without taking over another seat");
 }
 {
  const {match,hero,target}=fixture([1,1,1,1]);
  equip(match,hero,[...double.excludedItems,"I04D"]);cast(match,3);const [clone]=units(match,"N0MM");
  assert.deepEqual(clone.inventory.map(value=>value?.id??null),[null,null,null,null,null,"I04D"]);
  assert.deepEqual(clone.skillState.arcWardenDouble.placeholders,[0,1,2,3,4]);
  assert.equal(hero.trueSightRadius,1100);assert.equal(clone.trueSightRadius,1100);
  position(match,hero,-3100,832);position(match,clone,-960,832);target.invisible=true;
  position(match,target,140+1/256,832);assert(!match.detectedTo(hero.team,target));
  position(match,target,140,832);assert(match.detectedTo(hero.team,target));
  match.damage(target,clone,clone.hp+1,"pure");assert(clone.hidden);replay(match,60);
  assert(!match.units.has(clone.id));assert(!match.drops.some(entry=>entry.itemId==="I04D"));
  assert(!match.detectedTo(hero.team,target));
  assert.equal(hero.inventory[5].id,"I04D");
  hero.inventory[5]=null;match.syncInventory(hero);assert.equal(hero.trueSightRadius,match.blueprint(hero).trueSightRadius);
  report.cases.push("five excluded item aliases, no copied Gem drop and early clone death");
 }
 {
  const {match,hero,target}=fixture([1,1,1,1]);hero.points=0;hero.gold=0;
  const op=computerOrder(match,0);assert.equal(op.type,"cast");assert.equal(op.arg,3);
  send(match,op.type,op);until(match,()=>units(match,double.unit).length);
  const second=computerOrder(match,0);assert.equal(second.type,"cast");assert.equal(second.arg,0);assert.equal(second.target,target.id);
  send(match,second.type,second);until(match,()=>events(match,"cast").some(e=>e.skill===0&&e.source===hero.id));
  report.cases.push("player-legal AI Tempest Double and Flux");
 }
 {
  function owned(match,unit,type,arg,fields={}){
   send(match,type,{arg,unit:unit.id,...fields});
  }
  const shots=(match,unit,slot)=>events(match,"cast").filter(e=>e.source===unit.id&&e.skill===slot);
  {
   const {match,hero,target}=fixture([2,2,2,3]);
   equip(match,hero,["I02O",null,"I0GC","I04H",null,"I09M"]);hero.inventory[2].charges=6;
   cast(match,3);const [clone]=units(match,double.unit);clone.idleAggro=false;clone.nextAttack=999999;
   assert(!match.apply({actor:1,unit:clone.id,type:"unitAbilityTarget",arg:0,target:hero.id,frame:match.frame+1,sequence:match.sequences[1]+1}));
   assert(!match.apply({actor:0,unit:clone.id,type:"unitAbilityOrder",arg:3,frame:match.frame+1,sequence:match.sequences[0]+1}));
   assert(!match.apply({actor:0,unit:clone.id,type:"unitAbilityPoint",arg:2,x:8192,y:0,frame:match.frame+1,sequence:match.sequences[0]+1}));
   const before=clone.mana,mana=hero.mana;
   owned(match,clone,"unitAbilityTarget",0,{target:target.id});
   assert.equal(clone.mana,before);replay(match,5);assert(!shots(match,clone,0).length);
   replay(match,1);assert.equal(shots(match,clone,0).length,1);assert.equal(before-clone.mana,7500);
   assert(hasUnitAbility(match,target,"A2LY"));assert(hasUnitAbility(match,target,"B0G3"));
   assert.equal(hero.mana,mana);assert.equal(hero.cooldowns[0],0);
   assert.equal(clone.cooldowns[0]-match.frame,400);
   cast(match,0,target);assert(hasUnitAbility(match,target,"A2LW")&&hasUnitAbility(match,target,"A2LY"));
   assert.deepEqual(slowModifiers(target,match.frame).movement,[5000,5000]);
   owned(match,clone,"unitAbilityPoint",1,{x:-960,y:832});
   owned(match,clone,"unitAbilityPoint",2,{x:-760,y:832,queue:true});
   until(match,()=>shots(match,clone,1)[0]);replay(match,2);assert(hasUnitAbility(match,clone,"ACes")&&hasUnitAbility(match,hero,"ACes"));
   until(match,()=>shots(match,clone,2)[0]);assert(units(match,"h0EG").length===1);
   assert.equal(hero.cooldowns[1],0);assert.equal(hero.cooldowns[2],0);
   assert(clone.cooldowns[1]>match.frame&&clone.cooldowns[2]>match.frame);
   const hp=clone.hp;clone.hp-=20000;
   owned(match,clone,"unitAbilityOrder",10);
   assert(clone.hp>hp-20000);assert.equal(hero.inventory[2].charges,6);
   assert(!clone.inventory[2]||clone.inventory[2].charges===0);
   assert.equal(hero.itemCooldowns.A0JY,undefined);
   const damage=target.hp;
   owned(match,clone,"unitAbilityTarget",13,{target:target.id});
   assert(target.hp<damage-10000);assert(!Object.keys(hero.itemCooldowns).length);
   let destination;
   for(let x=-700;x<1000&&!destination;x+=20)if(match.nav.walkable(x,832))destination={x,y:832};
   assert(destination);
   owned(match,clone,"unitAbilityPoint",11,destination);
   assert.equal(clone.x,destination.x*256);assert.notEqual(clone.x,hero.x);assert(!Object.keys(hero.itemCooldowns).length);
   replay(match,90);assert(events(match,"arcSpark").length);
   report.cases.push("encoded clone unitTarget, queued unitPoint, item order, item target, blink, distinct Flux sources, cooldowns and cross-owner rejection");
  }
  for(const scenario of ["range","stop","stun","owner","block","wrong"]){
   const {match,hero,target}=fixture([4,0,0,3]);
   equip(match,hero,[null,null,null,null,null,null]);
   cast(match,3);const [clone]=units(match,double.unit);clone.nextAttack=999999;clone.idleAggro=false;
   const mana=clone.mana;
   if(scenario==="range"){
    position(match,target,60,832);match.reveal(hero,target,400,5000,{ability:field.id});match.vision.update(match,true);
   }
   if(scenario==="owner")match.damage(target,hero,hero.hp+1,"pure");
   if(scenario==="block")target.buffs=["B0BI"];
   if(scenario==="wrong"){
    assert(!match.command({actor:0,unit:clone.id,type:"unitAbilityTarget",arg:0,target:hero.id}));
    assert.equal(mana,clone.mana);continue;
   }
   owned(match,clone,"unitAbilityTarget",0,{target:target.id});
   if(scenario==="stop")send(match,"unitStop",{unit:clone.id});
   if(scenario==="stun")applyStun(match,clone,1000);
   replay(match,10);
   if(scenario==="stop"||scenario==="stun"){
    assert.equal(clone.mana,mana);assert(!clone.cooldowns[0]);assert(!shots(match,clone,0).length);continue;
   }
   if(scenario==="range"){assert.notEqual(clone.x,hero.x);until(match,()=>shots(match,clone,0)[0],110);}
   if(scenario==="block")assert(!hasUnitAbility(match,target,"A2LY"));
   else assert(hasUnitAbility(match,target,"A2LY"));
  }
  report.cases.push("clone auto-approach, stop, stun, dead owner, spell block and allied target refusal");
  {
   const {match,hero,target}=fixture([1,1,1,3],true);
   cast(match,3);const [clone]=units(match,"N0MM"),kit=heroKit(hero.key);
   const commands=match.ownedAbilities(hero.actor,clone.id),descriptor=commands.find(value=>value.command===0);
   const allowed=unit=>kit.canOwnedTarget(match,hero,clone,descriptor,unit);
   const {ownedOperation}=await import("../web/owned-targeting.mjs");
   const aim=unit=>ownedOperation(match,clone,{unit:clone.id,arg:0,abilityId:"A2M1"},{unit:true,battleId:unit.id},{x:0,y:0});
   assert(allowed(target));assert(!allowed(hero));assert(!allowed(match.hero(2)));assert(!allowed(null));
   assert.equal(aim(hero),null);assert.deepEqual(aim(target),{type:"unitAbilityTarget",fields:{unit:clone.id,arg:0,target:target.id}});
   const mana=clone.mana;clone.mana=0;assert.equal(aim(target),null);clone.mana=mana;
   assert(!allowed(findUnit(match,"structure",1)));
   for(const key of ["magicImmune","invulnerable","hidden","invisible","mechanical"]){
    target[key]=true;assert(!allowed(target));target[key]=false;
   }
   const life=target.hp;target.hp=0;assert(!allowed(target));target.hp=life;
   position(match,target,-310,832);assert(allowed(target));
   assert.equal(kit.canOwnedTarget(match,hero,clone,commands.find(value=>value.command===1),target),undefined);
   assert.equal(kit.canOwnedTarget(match,hero,clone,{command:9,itemId:"I09M",target:"unit"},target),undefined);
   hero.points=0;hero.gold=0;hero.cooldowns[0]=hero.cooldowns[1]=hero.cooldowns[2]=match.frame+50;
   position(match,target,-850,832);position(match,match.hero(3),200,832);clone.idleAggro=false;match.clearOrder(clone);
   const command=computerOrder(match,hero.actor);
   assert.equal(command.type,"unitAbilityTarget");assert.equal(command.arg,0);assert.equal(command.unit,clone.id);
   send(match,command.type,command);assert(kit.ownedOrderBusy(match,hero,clone));until(match,()=>shots(match,clone,0).length>0);
   assert(!kit.ownedOrderBusy(match,hero,clone));assert.equal(aim(target),null);
   report.cases.push("shared cursor eligibility for Flux and real legal clone AI command");
  }
  report.passed=true;
 }
}finally{
 await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
