import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/gyrocopter/",base);
const isolated=process.argv.includes("--isolated");
await mkdir(out,{recursive:true});
const report={passed:false,isolated,nativeRuntimeObserved:false,scope:"Real DotaMatch compact operations and JSON checkpoint replay, original English E02N rule sources",cases:[],ranks:[],maxOperationBytes:0,frames:0};
const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
if(isolated)registerHooks({load(url,context,next){
 const loaded=next(url,context);
 if(url!==registry)return loaded;
 const source=Buffer.from(loaded.source).toString();
 if(/\bgyrocopter:\s*gyrocopterKit\b/.test(source))return loaded;
 assert(source.includes("export const heroKeys="));
 return {...loaded,source:'import {gyrocopterKit}from "./gyrocopter.mjs";\n'+source.replace("export const heroKeys=","kits.gyrocopter=gyrocopterKit;\nexport const heroKeys=")};
}});
try{
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes,worldPoint}=await import("../shared/combat-rules.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {slowModifiers}=await import("../shared/skill-modifiers.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {heroVisuals}=await import("../shared/hero-kits/registry.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 assert(heroes.includes("gyrocopter"),"Gyrocopter must be registered for match testing");
 const file=process.argv.slice(2).find(value=>!value.startsWith("--"));
 const combat=await readFile(file?pathToFileURL(file):new URL("assets/combat.json",base));
 const data=JSON.parse(combat);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const sha=raw=>createHash("sha256").update(raw).digest("hex");
 if(isolated){
  const raw=await readFile(new URL("data.json",out)),kit=JSON.parse(raw);
  data.heroes.gyrocopter=kit.resolvedHero;Object.assign(data.abilities,kit.abilities);Object.assign(data.summonedUnits,kit.summonedUnits);data.heroKits.gyrocopter=kit;report.fixtureSha256=sha(raw);
 }
 Object.assign(report,{ruleVersion,combatSha256:sha(combat),pathingSha256:sha(grid),heroCount:Object.keys(data.heroes).length});
 const blueprint=data.heroes.gyrocopter;
 assert.equal(blueprint?.id,"E02N");
 const {applyBlind}=await import("../shared/blind.mjs");
 const {directSightTo}=await import("../shared/detection.mjs");
 const {weaponDamageOptions}=await import("../shared/native-damage.mjs");
 assert.equal(blueprint.model,"units\\human\\gyrocopter\\gyrocopter_v1.mdx");
 assert.deepEqual(blueprint.abilities,["A1SO","A1SQ","A229","A1T5"]);
 const [spray,missile,flak,down]=blueprint.abilities.map(id=>data.abilities[id]);
 if(!isolated){
  const kit=data.heroKits.gyrocopter;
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
  for(const [actor,key]of (team?["gyrocopter","sniper","lina","sven"]:["gyrocopter","sniper"]).entries())send(match,"pick",{arg:heroes.indexOf(key)},actor);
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
  if(slot===3)send(match,"groundCast",{arg:slot,x:Math.round(target.x/256),y:Math.round(target.y/256)});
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
 const missiles=match=>[...match.units.values()].filter(unit=>unit.ability===missile.id);
 const events=(match,kind)=>match.events.filter(e=>e.kind===kind);
 function equip(match,hero,enabled){
  hero.inventory[0]=enabled?match.itemRules.newEntry(down.scepter.item,0):null;
  match.syncInventory(hero);
 }
 function weapon(match,unit,victim){
  const source=match.blueprint(unit);
  return match.damage(unit,victim,10000,"physical",weaponDamageOptions(source,source.attackType,match.data.attackRules.rangedWeaponTypes));
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0],true),other=match.hero(3);
  position(match,target,-560,832);position(match,other,-560+1/256,832);
  const mana=hero.mana,event=cast(match,0);
  assert.equal(mana-hero.mana,9000);assert.equal(hero.cooldowns[0]-event.frame,150-10*rank);
  assert(hasUnitAbility(match,hero,"A1SP"));assert(!hero.skillState.channel);
  replay(match,1);assert(!match.effects.length);replay(match,1);
  const first=match.effects.find(shot=>shot.skill===0);
  assert.equal(first.target,target.id);assert.equal(first.speed,900);assert.equal(first.projectile.model,spray.projectile.model);
  assert(first.homing);assert.equal(first.amount,(7+4*rank)*100);
  replay(match,57);assert(hasUnitAbility(match,hero,"A1SP"));assert.equal(events(match,"gyroRocket").length,29);
  replay(match,1);assert(!hasUnitAbility(match,hero,"A1SP"));assert.equal(events(match,"gyroRocket").length,30);
  replay(match,12);
  const hits=events(match,"gyroRocketHit");
  assert.equal(hits.length,30);assert(hits.every(hit=>hit.target===target.id&&hit.amount===(7+4*rank)*75));
  assert(!match.effects.some(effect=>effect.skill===0));assert.equal(other.hp,other.maxHp);
  report.ranks.push({spray:rank});
 }
 report.cases.push("30 moving homing rounds in 3 seconds, private marker, all damage levels and exact 400 edge");
 {
  const {match,hero,target}=fixture([1,0,0,0],true),other=match.hero(3);
  target.hidden=true;other.magicImmune=true;
  cast(match,0);replay(match,10);assert(!events(match,"gyroRocket").length);
  target.hidden=false;other.magicImmune=false;
  send(match,"learn",{arg:0});replay(match,20);
  const shots=events(match,"gyroRocket");
  assert.deepEqual([...new Set(shots.map(e=>e.target))].sort(),[target.id,other.id]);
  assert(shots.every(shot=>shot.rank===1));
  const before=hero.x;
  send(match,"move",{x:-700,y:832});replay(match,4);
  assert.notEqual(hero.x,before);assert(events(match,"gyroRocket").length>shots.length);
  const fired=events(match,"gyroRocket").length;
  match.damage(target,hero,hero.hp+1,"pure");replay(match,30);
  assert.equal(events(match,"gyroRocket").length,fired);assert(!hasUnitAbility(match,hero,"A1SP"));
  report.cases.push("empty target cycle, hidden and immune enemies, deterministic distribution, captured level, movement and death cleanup");
 }
 for(const reason of ["immune","disjoint","death"]){
  const {match,hero,target}=fixture([2,0,0,0]);
  position(match,target,-600,832);cast(match,0);replay(match,2);
  const shot=match.effects.find(e=>e.skill===0);assert(shot);
  if(reason==="immune")target.magicImmune=true;
  if(reason==="disjoint"){target.hidden=true;match.disjoint(target);}
  if(reason==="death")match.damage(hero,target,target.hp+1,"pure");
  replay(match,10);assert(!events(match,"gyroRocketHit").length);
  if(reason!=="death")assert.equal(target.hp,target.maxHp);
 }
 report.cases.push("already launched barrage handles death, disjoint and immunity during flight");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0]);
  position(match,target,-160,832);
  const mana=hero.mana,event=cast(match,1,target);
  assert.equal(mana-hero.mana,(110+rank*10)*100);assert.equal(hero.cooldowns[1]-event.frame,(23-rank*3)*20);
  const [unit]=missiles(match),start=hero.x;
  assert.equal(unit.key,["h0CG","h0C1","h0CF","h0CH"][rank-1]);assert.equal(unit.x,start+150*256);
  assert.equal(unit.hp,[300,300,400,500][rank-1]);assert.equal(unit.ownerHeroId,hero.id);
  assert(!unit.controllable&&match.canAttack(target,unit,true));
  const mark=heroVisuals(match).find(v=>v.model===missile.targetEffect.model);
  assert.deepEqual(mark.audienceTeams,[hero.team]);assert(mark.observers&&mark.target===target.id);
  replay(match,59);assert.equal(unit.x,start+150*256);
  replay(match,1);assert.equal(unit.x,start+150*256+Math.round(340*0.02*256));
  assert.equal(match.stats(unit).speed,340);assert.equal(match.blueprint(unit).moveSpeed,1);
  replay(match,19);assert(!directSightTo(match,target.team,unit));
  replay(match,1);assert(directSightTo(match,target.team,unit));
  assert.equal(match.stats(unit).speed,360);
  assert(match.reveals.some(v=>v.source===unit.id&&v.team===target.team&&v.radius===400&&v.x===unit.x&&v.y===unit.y));
  replay(match,15);assert(unit.hp>0);assert.equal(target.x-unit.x,5370);
  replay(match,1);assert.equal(unit.hp,0);
  const hit=events(match,"gyroMissileHit")[0];assert(hit&&hit.target===target.id);
  assert(Math.abs(target.x-hit.x)<20*256);assert.equal(hit.rank,rank);
  assert.equal(hit.raw,Math.round(Math.abs(hit.x-start)*12500*rank/(1500*256)));
  assert.equal(hit.amount,Math.floor(hit.raw*75/100));assert.equal(target.stunUntil-hit.frame,40+rank*4);
  const proxy=[...match.units.values()].find(unit=>unit.ability==="A0X6");
  assert(proxy&&proxy.ownerHeroId===target.id&&proxy.skillState.nativeAbilityLevels.A0X6===[13,15,17,19][rank-1]);
  assert(!match.reveals.some(v=>v.source===unit.id));assert(!directSightTo(match,target.team,unit));
  report.ranks.push({missile:rank});
 }
 report.cases.push("four real missile units, 150 and 200 native evaluations, two-team vision and DD1 duration by current rank");
 for(let rank=1;rank<=4;rank++)for(const sourceKind of ["hero","structure"]){
  const {match,hero,target}=fixture([0,rank,0,0]);cast(match,1,target);
  const [unit]=missiles(match),before=target.gold,credit=sourceKind==="hero";
  const creep=[...match.units.values()].find(u=>u.kind==="creep"&&u.team===target.team);
  const tower=match.structures.find(u=>u.role==="tower"&&u.team===target.team);
  unit.skillState.buffs=["Bslow"];unit.skillState.slows=[{buff:"Bslow",until:match.frame+50,moveBasisPoints:800}];
  assert.equal(weapon(match,creep,unit),0);assert(!hasUnitAbility(match,unit,"Bslow"));assert.deepEqual(slowModifiers(unit,match.frame).movement,[]);
  const amount=credit?100:50;
  const count=[3,3,4,5][rank-1]*(credit?1:2);
  for(let n=1;n<=count;n++){
   assert.equal(weapon(match,credit?target:tower,unit),amount);
   assert.equal(unit.hp,(count-n)*amount);
  }
  if(credit)assert(target.gold-before>=20&&target.gold-before<=30);
  replay(match,70);
  assert(!events(match,"gyroMissileHit").length);assert.equal(target.hp,target.maxHp);assert(!hero.skillState.gyrocopter.missiles.length);
 }
 report.cases.push("three Assk layers, armor-independent hero or tower hits, creep immunity, buff clearing, reward and destruction");
 for(const scenario of ["block","death","casterDeath","immune","upgrade","cap","near","turn","attack","filter","boundary"]){
  const {match,hero,target}=fixture([0,1,0,0],true),ally=match.hero(2);
  if(scenario==="filter"){
   assert(!match.canCast(hero,1,ally));for(const field of ["hidden","magicImmune","mechanical","invulnerable"]){target[field]=true;assert(!match.canCast(hero,1,target));target[field]=false;}
   continue;
  }
  if(scenario==="block")target.buffs=["B0EV"];
  if(scenario==="boundary"){position(match,hero,7440,0);position(match,target,7500,0);position(match,ally,7500,0);}
  if(scenario==="attack")position(match,target,-680,832);
  assert(match.canCast(hero,1,target),scenario);
  const launch=cast(match,1,target);
  if(scenario==="block"){assert.equal(missiles(match).length,0);assert(events(match,"spellBlock").length);continue;}
  const [unit]=missiles(match);
  if(scenario==="boundary"){assert.equal(unit.x,data.globalEntry.rect.boundsFixed256[2]-50*256);continue;}
  if(scenario==="death"){match.damage(hero,target,target.hp+1,"pure");assert.equal(unit.hp,0);continue;}
  if(scenario==="casterDeath")match.damage(target,hero,hero.hp+1,"pure");
  if(scenario==="immune")target.magicImmune=true;
  if(scenario==="upgrade"){send(match,"learn",{arg:1});position(match,target,-360,832);}
  if(scenario==="cap")position(match,target,900,832);
  if(scenario==="turn"){position(match,target,-1560,832);target.hidden=true;replay(match,10);assert(Math.abs(unit.facing)>3000);}
  if(scenario==="attack"){
   target.nextAttack=0;send(match,"attack",{target:unit.id},1);
   until(match,()=>unit.hp===200);send(match,"stop",{},1);target.idleAggro=false;
   assert.equal(unit.hp,200);
   replay(match,launch.frame+59-match.frame);assert.equal(unit.x,-810*256);
   replay(match,1);assert.equal(unit.x,-810*256+Math.round(6.8*256)+Math.round(6.808*256));
   continue;
  }
  replay(match,scenario==="cap"?180:120);
  const event=events(match,"gyroMissileHit")[0];assert(event);assert.equal(unit.hp,0);
  if(scenario==="near"||scenario==="casterDeath")assert.equal(event.raw,5000);
  if(scenario==="cap")assert.equal(event.raw,12500);
  if(scenario==="immune"){assert.equal(event.amount,0);assert(!target.stunUntil);}
  if(scenario==="upgrade"){assert.equal(event.rank,2);assert.equal(unit.key,"h0CG");assert(event.raw>9000);}
 }
 report.cases.push("spell block, target and owner death, immunity, upgrade, turn, real weapon, bounds, distance floor and cap");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0],true),other=match.hero(3),ally=match.hero(2);
  position(match,other,40,832);
  const mana=hero.mana,event=cast(match,2);
  assert.equal(mana-hero.mana,5000);assert.equal(hero.cooldowns[2]-event.frame,600);
  assert.equal(match.blueprint(hero).id,"E02O");assert(hasUnitAbility(match,hero,"A1TW"));
  hero.nextAttack=0;send(match,"attack",{target:target.id});
  const shot=until(match,()=>match.effects.find(shot=>shot.secondary));
  const primary=match.effects.find(shot=>shot.target===target.id&&!shot.secondary);
  assert(primary&&primary.projectile.speed===3000&&primary.projectile.launchZ===290);
  assert.equal(shot.target,other.id);assert.equal(shot.projectile.model,flak.secondaryProjectile.model);assert.equal(shot.projectile.speed,800);
  assert.equal(shot.projectile.arcBasisPoints,800);assert.equal(shot.projectile.launchZ,290);
  assert.equal(shot.amount,primary.amount);assert(shot.disjointable);
  replay(match,shot.at-match.frame);assert(other.hp<other.maxHp);
  until(match,()=>match.blueprint(hero).id==="E02N",220);
  assert.equal(events(match,"gyroFlak").length,rank+2);
  assert.equal(ally.hp,ally.maxHp);assert(!hasUnitAbility(match,hero,"A1TW"));assert(!hasUnitAbility(match,hero,"B0DJ"));
  report.ranks.push({flak:rank});
 }
 report.cases.push("Flak alternate form, normal rifle primary, secondary projectiles, exact 1000 range and 3 through 6 successful attacks");
 for(const cause of ["timeout","dead","hex","illusion","below","expired","blind","structure","outside","scepter"]){
  const {match,hero,target}=fixture([0,0,2,1],true),other=match.hero(3);
  if(cause==="illusion"){hero.illusion=true;assert(!match.canCast(hero,2));continue;}
  if(cause==="scepter")equip(match,hero,true);
  const event=cast(match,2);
  if(cause==="dead"){match.damage(target,hero,hero.hp+1,"pure");assert.equal(match.blueprint(hero).id,"E02N");continue;}
  if(["hex","timeout","scepter"].includes(cause)){
   if(cause==="hex")hero.buffs=["BOhx"];
   if(cause==="scepter")assert.equal(match.rank(hero,3).nativeAbility,"A235");
   replay(match,event.frame+299-match.frame);assert.equal(match.blueprint(hero).id,"E02O");replay(match,1);
   if(cause==="hex"){
    assert.equal(match.blueprint(hero).id,"E02O");assert(!hasUnitAbility(match,hero,"A1TW"));
    hero.buffs=[];replay(match,1);assert.equal(match.blueprint(hero).id,"E02O");replay(match,1);
   }
   assert.equal(match.blueprint(hero).id,"E02N");
   if(cause==="scepter")assert.equal(match.rank(hero,3).nativeAbility,"A235");
   continue;
  }
  let victim=target;
  if(cause==="structure"){
   victim=match.structures.find(u=>u.role==="tower"&&u.team===target.team);victim.hp=victim.maxHp;victim.invulnerable=false;victim.idleAggro=false;position(match,victim,-840,832);
  }
  if(cause==="blind")assert(applyBlind(match,hero,1500));
  if(cause==="outside")position(match,other,40+1/256,832);
  hero.nextAttack=0;send(match,"attack",{target:victim.id});assert(hero.windup);
  const count=()=>hero.skillState.gyrocopter.flak.count;
  if(cause==="blind"||cause==="outside"){
   replay(match,hero.windup.at-match.frame);if(cause==="outside")assert(!match.effects.some(shot=>shot.secondary));
   replay(match,3);assert.equal(count(),cause==="blind"?1:2);continue;
  }
  send(match,"stop");hero.idleAggro=false;
  if(cause==="structure"){match.damage(hero,victim,100,"pure");assert.equal(count(),2);continue;}
  if(cause==="expired")replay(match,40);
  match.damage(hero,victim,2000,"pure");assert.equal(count(),1);
  match.damage(hero,victim,2001,"pure");assert.equal(count(),cause==="expired"?1:2);
 }
 report.cases.push("Flak 15 second expiry, delayed hex restore, illusion rejection, structures, 2 s strict watcher, misses, range, Scepter and death");
 for(const upgraded of [false,true])for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture([0,0,0,rank],true),other=match.hero(3),ally=match.hero(2);
  if(upgraded)equip(match,hero,true);
  const point=worldPoint(upgraded?3456:-640,832);
  position(match,target,point.x/256+625,832);position(match,other,point.x/256+625+1/256,832);
  position(match,ally,point.x/256,832);
  const mana=hero.mana,event=cast(match,3,point);
  assert.equal(mana-hero.mana,12500);assert.equal(hero.cooldowns[3]-event.frame,1200-100*rank);
  assert.equal(match.rank(hero,3).castRange,upgraded?99999:1000);
  const glint=heroVisuals(match).find(v=>v.model===down.warning.model);
  assert(glint&&glint.x===point.x&&glint.y===point.y&&glint.observers);assert.deepEqual(glint.audienceTeams,[hero.team]);
  assert(match.reveals.some(v=>v.source===hero.id&&v.radius===350&&v.until-event.frame===80));
  replay(match,2);assert(heroVisuals(match).some(v=>v.model===down.launch.model&&v.target===hero.id&&v.attachment==="chest"));
  replay(match,14);assert.equal(heroVisuals(match).filter(v=>v.model===down.launch.model).length,2);
  replay(match,16);assert(heroVisuals(match).some(v=>v.model===down.fall.model&&v.x===point.x));
  replay(match,7);assert.equal(target.hp,target.maxHp);replay(match,1);
  assert.equal(target.maxHp-target.hp,(200+50*rank)*75);assert.equal(other.hp,other.maxHp);
  assert(hasUnitAbility(match,target,"B0DE"));assert.deepEqual(slowModifiers(target,match.frame).movement,[3000]);
  assert(heroVisuals(match).some(v=>v.model===down.impact.model&&v.sequence==="death"));
  position(match,target,point.x/256+700,832);position(match,other,point.x/256,832);
  replay(match,32);assert(heroVisuals(match).some(v=>v.model===down.fall.model&&v.x===point.x));
  replay(match,7);assert.equal(other.hp,other.maxHp);replay(match,1);
  assert(!hasUnitAbility(match,target,"B0DE"));assert(!hasUnitAbility(match,target,"B0DG"));
  assert.equal(other.maxHp-other.hp,(50+50*rank+(upgraded?75:0))*75);
  assert(hasUnitAbility(match,other,"B0DG"));assert.deepEqual(slowModifiers(other,match.frame).movement,[6000]);
  assert.equal(ally.hp,ally.maxHp);assert(!match.reveals.some(v=>v.radius===350));
  assert.deepEqual(events(match,"gyroCallDown").map(e=>e.sourceAtUs-event.frame*50000),[100000,800000,1600000,2000000,3600000,4000000]);
  replay(match,59);assert(hasUnitAbility(match,other,"B0DG"));replay(match,1);
  assert(!hasUnitAbility(match,other,"B0DG"));assert.deepEqual(slowModifiers(other,match.frame).movement,[]);
  report.ranks.push({callDown:rank,upgraded});
 }
 report.cases.push("Call Down six casts, independent first and second impacts, sky effects, warning visibility, live radius, vision and timed slows");
 for(const reason of ["immune","death","casterDeath","ancient","marker","exception","upgrade","drop"]){
  const {match,hero,target}=fixture([0,0,0,1]);
  if(reason==="drop")equip(match,hero,true);
  if(reason==="immune")target.magicImmune=true;
  if(reason==="marker")target.nativeAbilities=["A04R"];
  if(reason==="ancient")target.ancient=true;
  let extra;
  if(reason==="exception"){
   extra=match.spawnSummoned(target,{...data.creeps.scourge.melee,id:down.noSlowTypes[0],hp:2000},[-830,832]);
   extra.idleAggro=false;
  }
  const event=cast(match,3,target);
  if(reason==="casterDeath")match.damage(target,hero,hero.hp+1,"pure");
  replay(match,40);
  if(reason==="exception"){assert(extra.hp<extra.maxHp);assert(!hasUnitAbility(match,extra,"B0DE"));}
  if(reason==="death"){match.damage(hero,target,target.hp+1,"pure");assert(!hasUnitAbility(match,target,"B0DE"));}
  if(reason==="upgrade"){send(match,"learn",{arg:3});equip(match,hero,true);}
  if(reason==="drop")equip(match,hero,false);
  replay(match,event.frame+80-match.frame);
  const hits=events(match,"gyroCallHit").filter(e=>e.target===target.id);
  if(reason==="marker"||reason==="ancient"){assert.equal(hits.length,0);continue;}
  if(reason==="death"){assert.equal(hits.length,1);continue;}
  if(reason==="immune"){assert.equal(target.hp,target.maxHp);assert(hasUnitAbility(match,target,"B0DG"));continue;}
  assert.equal(hits.length,2);
  assert.equal(hits[1].raw,reason==="upgrade"?22500:10000);
  assert.deepEqual(slowModifiers(target,match.frame).movement,[6000]);
 }
 report.cases.push("CA1 and BJ1 filters, immunity, death, second hit uses live rank and current Scepter book");
 {
  const {match,hero,target}=fixture([1,1,1,1]);
  hero.points=0;hero.gold=0;
  for(const slot of [3,1,0,2]){
   const action=computerOrder(match,0);assert.equal(action.type,slot===3?"groundCast":"cast");assert.equal(action.arg,slot);
   if(slot===1)assert.equal(action.target,target.id);
   send(match,action.type,action);until(match,()=>events(match,"cast").some(e=>e.skill===slot));
  }
  replay(match,120);assert(events(match,"gyroMissileHit").length&&events(match,"gyroCallHit").length);
  report.cases.push("legal computer casts all four abilities, simultaneous timers and projectiles");
 }
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
