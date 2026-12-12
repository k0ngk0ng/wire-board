import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/kunkka/",base);
const isolated=process.argv.includes("--isolated");
await mkdir(out,{recursive:true});
const report={passed:false,isolated,nativeRuntimeObserved:false,scope:"Real DotaMatch compact operations and JSON checkpoint replay, original English H06S rule sources",cases:[],ranks:[],maxOperationBytes:0,frames:0};
const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
if(isolated)registerHooks({load(url,context,next){
 const loaded=next(url,context);
 if(url!==registry)return loaded;
 const source=Buffer.from(loaded.source).toString();
 if(/\bkunkka:\s*kunkkaKit\b/.test(source))return loaded;
 assert(source.includes("export const heroKeys="));
 return {...loaded,source:'import {kunkkaKit}from "./kunkka.mjs";\n'+source.replace("export const heroKeys=","kits.kunkka=kunkkaKit;\nexport const heroKeys=")};
}});
try{
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes,worldPoint,ticks}=await import("../shared/combat-rules.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {speedModifiers,slowModifiers}=await import("../shared/skill-modifiers.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {heroVisuals}=await import("../shared/hero-kits/registry.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {abilityAvailable}=await import("../shared/ability-commands.mjs");
 assert(heroes.includes("kunkka"),"Kunkka must be registered for match testing");
 const file=process.argv.slice(2).find(value=>!value.startsWith("--"));
 const combat=await readFile(file?pathToFileURL(file):new URL("assets/combat.json",base));
 const data=JSON.parse(combat);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const sha=raw=>createHash("sha256").update(raw).digest("hex");
 if(isolated){
  const raw=await readFile(new URL("data.json",out)),kit=JSON.parse(raw);
  data.heroes.kunkka=kit.resolvedHero;Object.assign(data.abilities,kit.abilities);Object.assign(data.summonedUnits,kit.summonedUnits);data.heroKits.kunkka=kit;report.fixtureSha256=sha(raw);
 }
 Object.assign(report,{ruleVersion,combatSha256:sha(combat),pathingSha256:sha(grid),heroCount:Object.keys(data.heroes).length});
 const blueprint=data.heroes.kunkka;
 assert.equal(blueprint?.id,"H06S");
 const {isPaused,applyPause,removePause}=await import("../shared/status.mjs");
 const {applyBlind}=await import("../shared/blind.mjs");
 const {abilityCooldownWindow}=await import("../shared/cooldowns.mjs");
 assert.equal(blueprint.model,"units\\other\\proudmoore\\proudmoore.mdx");
 assert.deepEqual(blueprint.abilities,["A136","A13T","A11N","A11K"]);
 assert.equal(blueprint.auxiliaryAbilities[0].abilityId,"A13D");
 const [torrent,tide,mark,ship]=blueprint.abilities.map(id=>data.abilities[id]);
 if(!isolated){
  const kit=data.heroKits.kunkka;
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
  for(const [actor,key]of (team?["kunkka","sniper","lina","sven"]:["kunkka","sniper"]).entries())send(match,"pick",{arg:heroes.indexOf(key)},actor);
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
  if(slot===0||slot===3)send(match,"groundCast",{arg:slot,x:Math.round(target.x/256),y:Math.round(target.y/256)});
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
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0],true),ally=match.hero(2),outside=match.hero(3);
  const point=worldPoint(-640,832);
  position(match,target,-390,832);position(match,outside,-390+1/256,832);
  const mana=hero.mana,event=cast(match,0,point);
  assert.equal(mana-hero.mana,12000);assert.equal(hero.cooldowns[0]-event.frame,240);
  const warning=heroVisuals(match).filter(v=>v.model===torrent.warning.model);
  assert.equal(warning.length,6);
  for(const entry of warning){
   assert.deepEqual(entry.audienceTeams,[hero.team]);assert(entry.observers);
   assert(Math.abs(Math.hypot(entry.x-point.x,entry.y-point.y)-40*256)<1);
  }
  replay(match,31);assert.equal(target.hp,target.maxHp);assert(!isPaused(match,target));
  replay(match,1);assert.equal(target.maxHp-target.hp,2250*(rank+1));
  assert(isPaused(match,target)&&target.pathingDisabled);
  assert(!isPaused(match,ally)&&!isPaused(match,outside));
  const visuals=heroVisuals(match);
  assert(!visuals.some(v=>v.model===torrent.warning.model));
  assert(visuals.some(v=>v.ubersplat==="THNN"));
  for(const effect of torrent.impacts)assert(visuals.some(v=>v.model===effect.model));
  assert(match.reveals.some(reveal=>reveal.source===hero.id&&reveal.radius===400&&reveal.until-reveal.from===80));
  replay(match,15);assert.equal(target.skillState.nativeFlyHeightFixed,500*256);
  replay(match,15);assert.equal(target.skillState.nativeFlyHeightFixed,125*256);
  const events=match.events.filter(e=>e.kind==="kunkkaTorrentDamage"&&e.target===target.id);
  assert.equal(events.length,11);
  assert.equal(events.reduce((sum,v)=>sum+v.raw,0),6000*(rank+1));
  assert.equal(events.at(-1).sourceAtUs-event.frame*50000,3100000);
  assert(isPaused(match,target));
  replay(match,1);
  assert(!isPaused(match,target)&&!target.pathingDisabled);assert.equal(target.skillState.nativeFlyHeightFixed,0);
  assert(hasUnitAbility(match,target,"B09Q"));
  assert.deepEqual(slowModifiers(target,match.frame).movement,[3500]);
  const proxy=[...match.units.values()].find(unit=>unit.key==="e00E"&&unit.ability==="A11L");
  assert(proxy&&proxy.hidden&&proxy.ownerHeroId===hero.id);
  replay(match,20*rank-1);assert(hasUnitAbility(match,target,"B09Q"));
  replay(match,1);assert(!hasUnitAbility(match,target,"B09Q"));assert.deepEqual(slowModifiers(target,match.frame).movement,[]);
  report.ranks.push({torrent:rank});
 }
 report.cases.push("four Torrent ranks, private warnings, exact 250 edge, eruption, 30 ms air path and all 11 damage events, proxy slow expiry");
 for(const flag of ["magicImmune","ancient","marker","death","casterDeath","pause","fixedHeight"]){
  const {match,hero,target}=fixture([1,0,0,0]);
  if(flag==="marker")target.nativeAbilities=["A04R"];
  if(flag==="magicImmune"||flag==="ancient")target[flag]=true;
  const enemy=flag==="fixedHeight"?match.spawnSummoned(target,{...data.creeps.scourge.melee,id:torrent.fixedHeightTypes[0]},[-860,832]):target;
  enemy.idleAggro=false;
  cast(match,0,target);
  if(flag==="casterDeath")match.damage(target,hero,hero.hp+1,"pure");
  replay(match,35);
  if(["magicImmune","ancient","marker"].includes(flag)){assert(!isPaused(match,target));continue;}
  assert(isPaused(match,enemy));
  if(flag==="fixedHeight")assert.equal(enemy.skillState.nativeFlyHeightFixed,undefined);
  if(flag==="pause")applyPause(match,enemy,{token:"other"});
  if(flag==="death"){match.damage(hero,enemy,enemy.hp+1,"pure");assert(!isPaused(match,enemy));}
  replay(match,28);
  if(flag==="pause"){assert(isPaused(match,enemy));removePause(match,enemy,"other");}
  assert(!isPaused(match,enemy)&&!enemy.pathingDisabled);
  assert.equal(hasUnitAbility(match,enemy,"B09Q"),flag!=="death");
 }
 report.cases.push("CE1 exclusions, RNI exception, independent pause ownership, and caster or victim death");
 function arm(match,hero,rank){
  const threshold=(16-3*rank)*20;
  assert(!match.canCast(hero,1));
  match.advance(threshold-match.frame);
  assert(!hasUnitAbility(match,hero,"A11O"));
  const ready=until(match,()=>hasUnitAbility(match,hero,"A11O"),10);assert(ready);
  assert(match.frame>threshold&&match.frame<=threshold+10);
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0],true),victim=match.hero(3),base=match.stats(hero);
  const radius=rank===4?600:500;
  position(match,victim,-860+radius,832);arm(match,hero,rank);
  assert.equal(match.stats(hero).min-base.min,15*rank);assert.equal(match.stats(hero).max-base.max,15*rank);
  const level=tide.levels[rank-1];
  for(const id of ["A11R",level.book,level.cleave])assert(hasUnitAbility(match,hero,id));
  assert.equal(heroVisuals(match).filter(v=>v.model===tide.weaponEffects[0].model).length,2);
  hero.nextAttack=0;send(match,"attack",{target:target.id});
  const event=until(match,()=>match.events.find(e=>e.kind==="kunkkaCleave"));
  assert.equal(event.target,victim.id);assert(event.raw>=(base.min+rank*15)*100&&event.raw<=(base.max+rank*15)*100);
  assert.equal(victim.maxHp-victim.hp,event.raw);
  assert.equal(match.stats(hero).min,base.min);assert(!hasUnitAbility(match,hero,"A11O"));
  assert(heroVisuals(match).some(v=>v.model===tide.impact.model&&v.target===victim.id));
  const window=abilityCooldownWindow(hero,1);
  assert.equal(window.untilFrame-window.beginFrame,(16-3*rank)*20);
  send(match,"stop");hero.idleAggro=false;
  match.advance(window.untilFrame-match.frame);
  assert(!hasUnitAbility(match,hero,"A11O"));
  replay(match,10);assert(hasUnitAbility(match,hero,"A11O"));
  report.ranks.push({tidebringer:rank});
 }
 report.cases.push("four Tidebringer ranks, strict cooldown, weapon art, bonus, hit consumption, 500 or 600 cleave and recharge");
 for(const cause of ["threshold","expired","blind","death","deny","structure","siege","upgrade","outside"]){
  const rank=cause==="upgrade"?1:4;
  const {match,hero,target}=fixture([0,rank,0,0],true);
  arm(match,hero,rank);hero.nextAttack=0;
  if(cause==="death"){
   match.damage(target,hero,hero.hp+1,"pure");assert(!hasUnitAbility(match,hero,"A11O"));continue;
  }
  if(cause==="deny"){
   const ally=findUnit(match,"creep",hero.team);ally.hp=100;ally.nextPath=100000;ally.idleAggro=false;position(match,ally,-860,832);
   send(match,"attack",{target:ally.id});until(match,()=>ally.hp===0);
   assert(hasUnitAbility(match,hero,"A11O"));assert.equal(hero.denies,1);continue;
  }
  if(cause==="structure"||cause==="siege"){
   const victim=cause==="structure"?findUnit(match,"structure",target.team):match.spawnSummoned(target,{...data.creeps.scourge.melee,id:"umtw"},[-860,832]);
   victim.invulnerable=false;victim.idleAggro=false;victim.hp=victim.maxHp;position(match,victim,-860,832);
   send(match,"attack",{target:victim.id});assert(hero.windup);
   match.damage(hero,victim,1,"pure");assert(!hasUnitAbility(match,hero,"A11O"));continue;
  }
  if(cause==="blind")assert(applyBlind(match,hero,1000));
  if(cause==="upgrade"){const before=match.stats(hero).min;send(match,"learn",{arg:1});assert.equal(match.stats(hero).min,before);}
  if(cause==="outside")position(match,match.hero(3),-260+1/256,832);
  match.damage(hero,target,4001,"pure");assert(hasUnitAbility(match,hero,"A11O"));
  send(match,"attack",{target:target.id});assert(hero.windup);
  if(cause==="blind"||cause==="upgrade"||cause==="outside"){
   replay(match,hero.windup.at-match.frame);
   assert.equal(hasUnitAbility(match,hero,"A11O"),cause==="blind");
   assert.equal(match.events.some(e=>e.kind==="kunkkaCleave"),cause==="upgrade");continue;
  }
  send(match,"stop");hero.idleAggro=false;
  match.damage(hero,target,4000,"pure");assert(hasUnitAbility(match,hero,"A11O"));
  if(cause==="expired")replay(match,50);
  match.damage(hero,target,4001,"pure");assert.equal(hasUnitAbility(match,hero,"A11O"),cause==="expired");
 }
 report.cases.push("Tidebringer attack watch, strict damage threshold, expiry, miss, building, siege, deny, live upgrade, outer edge and death");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0]);
  locateHero(match,target);
  const point={x:target.x,y:target.y},mana=hero.mana;
  assert(!abilityAvailable(match,hero,5));assert(abilityAvailable(match,hero,2));
  const event=cast(match,2,target);
  assert.equal(mana-hero.mana,8000);assert.equal(hero.cooldowns[2]-event.frame,(22-3*rank)*20);
  assert(!abilityAvailable(match,hero,2)&&abilityAvailable(match,hero,5));
  const marker=heroVisuals(match).find(v=>v.ubersplat===mark.ubersplat.id);
  assert.equal(marker.x,point.x);assert.equal(marker.y,point.y);assert.deepEqual(marker.createColor,[255,0,0,255]);assert(!marker.audienceTeams);
  assert(heroVisuals(match).some(v=>v.model===mark.effect.model&&v.target===target.id));
  assert.equal(target.skillState.nativeIntegers[4401],1);
  const vision=[...match.units.values()].find(u=>u.key==="o01Z");
  assert.equal(vision.expires-event.frame,100);
  position(match,target,0,832);
  replay(match,79);assert.equal(target.x,0);replay(match,1);
  assert.equal(target.x,point.x);assert.equal(target.y,point.y);
  assert(abilityAvailable(match,hero,2)&&!abilityAvailable(match,hero,5));
  assert(!heroVisuals(match).some(v=>v.ubersplat===mark.ubersplat.id));
  replay(match,20);assert.equal(target.skillState.nativeIntegers[4401],2);assert.equal(vision.hp,0);
  report.ranks.push({mark:rank});
 }
 report.cases.push("all X ranks, exact enemy return, image, visible mark, 5 second independent proxy and SCI lifetime");
 for(const cause of ["ally","self","manual","blocked","immune","hidden","death","casterDeath","disableHelp","filters"]){
  const {match,hero,target}=fixture([1,0,2,0],true),ally=match.hero(2);
  const victim=cause==="self"?hero:cause==="ally"||cause==="disableHelp"?ally:target;
  locateHero(match,victim);
  if(cause==="filters"){
   assert(!match.canCast(hero,2,findUnit(match,"creep",1)));
   for(const flag of ["mechanical","invulnerable","hidden","magicImmune"]){target[flag]=true;assert(!match.canCast(hero,2,target));target[flag]=false;}
   continue;
  }
  if(cause==="disableHelp"){
   ally.skillState.nativePlayerBooleans={139:true};const mana=hero.mana;
   send(match,"cast",{arg:2,target:ally.id});replay(match,10);
   assert(!abilityAvailable(match,hero,5)&&!hero.cooldowns[2]);assert.equal(hero.mana,mana);
   assert(match.events.some(e=>e.kind==="interfaceError"&&e.audienceActor===hero.actor));continue;
  }
  if(cause==="blocked"||cause==="ally")victim.buffs=["B0BI"];
  const point={x:victim.x,y:victim.y},event=cast(match,2,victim),cooldown=hero.cooldowns[2];
  if(cause==="blocked"){assert(!abilityAvailable(match,hero,5));assert(match.events.some(e=>e.kind==="spellBlock"));continue;}
  const allied=victim.team===hero.team;
  if(allied)assert.deepEqual(heroVisuals(match).find(v=>v.ubersplat===mark.ubersplat.id).audienceTeams,[hero.team]);
  position(match,victim,0,832);
  if(cause==="immune")victim.magicImmune=true;
  if(cause==="hidden"){victim.hidden=true;victim.order={type:"hold"};}
  if(cause==="death"){match.damage(hero,victim,victim.hp+1,"pure");assert(!abilityAvailable(match,hero,5));}
  if(cause==="casterDeath")match.damage(victim,hero,hero.hp+1,"pure");
  if(cause==="manual"){
   cast(match,0,point);assert(abilityAvailable(match,hero,5));
   const recalled=cast(match,5);assert.equal(hero.cooldowns[5]-recalled.frame,100);assert.equal(hero.cooldowns[2],cooldown);
  }else{
   replay(match,event.frame+(allied?159:79)-match.frame);assert.equal(victim.x,0);replay(match,1);
  }
  assert.equal(victim.x,cause==="death"||cause==="immune"?0:point.x);
  if(cause==="hidden")assert.equal(victim.order.type,"hold");
  assert(!abilityAvailable(match,hero,5));
 }
 report.cases.push("X ally and self duration, manual return, hidden position, blocking, immunity, disabled help, filters and target or caster death");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture([0,0,0,rank],true),ally=match.hero(2),outside=match.hero(3);
  position(match,ally,-1960,832+425);position(match,target,489.5,832);position(match,outside,489.5+1/256,832);
  const mana=hero.mana,event=cast(match,3,worldPoint(-660,832));
  assert.equal(mana-hero.mana,(100+50*rank)*100);assert.equal(hero.cooldowns[3]-event.frame,(70-rank*10)*20);
  const vessel=[...match.units.values()].find(u=>ship.models.includes(u.key)),wake=[...match.units.values()].find(u=>u.key===ship.wake);
  assert(vessel&&wake&&vessel.pathingDisabled);assert.equal(vessel.x,-1960*256);assert.equal(vessel.skillState.nativeOpacityByte,0);
  assert.equal(match.stats(vessel).speed,667);assert.equal(match.stats(wake).speed,667);assert.equal(match.blueprint(vessel).moveSpeed,1);
  const warning=heroVisuals(match).find(v=>v.model===ship.effect.model);
  assert.equal(warning.x,40*256);assert.deepEqual(warning.audienceTeams,[hero.team]);assert(warning.observers);
  replay(match,1);assert.equal(vessel.x,-1960*256+Math.round(2*13.33*256));assert.equal(vessel.skillState.nativeOpacityByte,25);
  assert.equal(wake.x,vessel.x);assert.equal(wake.skillState.nativeOpacityByte,25);
  assert(hasUnitAbility(match,ally,"B09U"));assert.equal(speedModifiers(ally,match.frame).move,1000);
  assert.equal(heroVisuals(match).filter(v=>v.target===ally.id&&v.model===ship.rum.buff.model).length,3);
  replay(match,7);assert.equal(vessel.skillState.nativeOpacityByte,190);assert.equal(wake.skillState.nativeOpacityByte,185);
  replay(match,47);assert(wake.hp>0&&vessel.hp>0);replay(match,1);assert.equal(wake.hp,0);
  assert.equal(wake.x,-1960*256+Math.round(139*13.33*256));
  replay(match,3);assert.equal(target.hp,target.maxHp);assert(vessel.hp>0);
  replay(match,1);
  assert.equal(vessel.hp,0);assert.equal(vessel.x,39.5*256);
  assert.equal(target.stunUntil-match.frame,28);assert.equal(target.stunBuff,"BPSE");
  assert.equal(target.maxHp-target.hp,(300+100*rank)*75);
  assert.equal(outside.hp,outside.maxHp);assert.equal(outside.stunUntil,0);
  assert.equal(ally.hp,ally.maxHp);assert.equal(hero.hp,hero.maxHp);
  assert.equal(match.events.filter(e=>e.kind==="kunkkaRum"&&e.target===hero.id).length,1);
  assert(!hasUnitAbility(match,target,"B09U"));
  const proxy=[...match.units.values()].find(unit=>unit.key==="e00E"&&unit.ability==="A0X6");
  assert(proxy&&proxy.hidden&&proxy.ownerHeroId===target.id&&proxy.skillState.nativeAbilityLevels.A0X6===7);
  report.ranks.push({ship:rank,model:vessel.key});
 }
 report.cases.push("three Ghost Ship ranks, destination, private whirlpool, 20 ms movement, opacity, rum boundary, wake, crash radius and victim-owned stun");
 for(const cause of ["death","immune","blocked","credit","facing","edge","alt"]){
  const {match,hero,target}=fixture([0,0,0,1],true),ally=match.hero(2);
  position(match,target,40,832);position(match,ally,-1960,832);
  if(cause==="edge")position(match,hero,7300,832);
  if(cause==="immune")target.magicImmune=true;
  if(cause==="blocked")target.nativeAbilities=["A04R"];
  if(cause==="facing")hero.facing=3142;
  if(cause==="alt"){
   for(let n=0;n<20;n++){
    const before=match.seed,draw=match.random(0,5);
    if(draw===0){match.seed=before;break;}
   }
  }
  const point=cause==="edge"?worldPoint(7450,832):cause==="facing"?hero:worldPoint(-660,832);
  cast(match,3,point);
  const vessel=[...match.units.values()].find(u=>ship.models.includes(u.key));
  if(cause==="facing"){assert(vessel.x>hero.x);continue;}
  if(cause==="alt")assert.equal(vessel.key,"h0DJ");
  if(cause==="credit")target.hp=100;
  replay(match,1);
  if(cause==="death"){match.damage(target,ally,ally.maxHp+1,"pure");assert.equal(speedModifiers(ally,match.frame).move,0);}
  replay(match,59);
  if(cause==="edge")assert.equal(vessel.x,data.globalEntry.rect.boundsFixed256[2]-50*256);
  if(cause==="credit"){assert.equal(target.hp,0);assert.equal(hero.kills,1);}
  if(cause==="blocked"||cause==="immune"){assert.equal(target.hp,target.maxHp);assert.equal(target.stunUntil,0);}
  if(cause==="death"){replay(match,350);assert.equal(ally.hp,0);assert(!hasUnitAbility(match,ally,"B09U"));}
 }
 report.cases.push("native facing fallback, clamped destination, rare hull, magical immunity, structure marker, owner credit and dead rum recipient");
 {
  const {match,hero,target}=fixture([0,0,0,2],true),ally=match.hero(2);
  position(match,ally,-1960,832);
  const extra=match.spawnSummoned(hero,data.creeps.sentinel.melee,[-1960,832]);extra.idleAggro=false;
  const event=cast(match,3,worldPoint(-720,832));replay(match,1);
  assert(!hasUnitAbility(match,extra,"B09U"));
  assert(hasUnitAbility(match,ally,"B09U"));
  const full=ally.hp;
  match.damage(target,ally,10000,"pure");assert.equal(full-ally.hp,10000);
  match.damage(target,ally,10000,"pure");assert.equal(full-ally.hp,15000);
  match.damage(target,ally,10000,"magic");assert.equal(full-ally.hp,18750);
  replay(match,event.frame+200-match.frame);assert.equal(speedModifiers(ally,match.frame).move,1000);
  replay(match,1);assert.equal(speedModifiers(ally,match.frame).move,0);assert(!hasUnitAbility(match,ally,"B09U"));
  const before=ally.hp;match.damage(target,ally,10000,"pure");assert.equal(before-ally.hp,10000);
  replay(match,19);assert(!match.events.some(e=>e.kind==="kunkkaDebt"&&e.target===ally.id));
  replay(match,1);
  const debt=()=>match.events.filter(e=>e.kind==="kunkkaDebt"&&e.target===ally.id);
  assert.equal(debt()[0].amount,1375);
  assert.equal(debt()[0].sourceAtUs-event.frame*50000,11030000);
  replay(match,160);assert.equal(debt().length,9);
  ally.hp=101;replay(match,20);assert.equal(debt().length,10);assert.equal(ally.hp,100);
  replay(match,25);assert.equal(debt().length,10);
  assert(!hero.skillState.kunkka.rums.length);
  report.cases.push("Rum one application, max-life cap, damage after armor, 10.01 s capture, ten direct life installments and one HP floor");
 }
 {
  const {match,hero,target}=fixture([1,1,2,1]);hero.points=0;hero.gold=0;
  const first=computerOrder(match,0);assert.equal(first.type,"cast");assert.equal(first.arg,2);assert.equal(first.target,target.id);
  send(match,first.type,first);until(match,()=>abilityAvailable(match,hero,5));
  const second=computerOrder(match,0);assert.equal(second.type,"groundCast");assert.equal(second.arg,0);
  assert.equal(second.x,Math.round(target.x/256));assert.equal(second.y,Math.round(target.y/256));
  send(match,second.type,second);until(match,()=>match.events.some(e=>e.kind==="cast"&&e.skill===0));
  position(match,target,20,832);match.advance(12);
  const third=computerOrder(match,0);assert.equal(third.type,"cast");assert.equal(third.arg,5);
  send(match,third.type,third);until(match,()=>!abilityAvailable(match,hero,5));
  assert.notEqual(target.x,20*256);
  report.cases.push("player-legal computer mark, torrent, and timed return");
 }
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
