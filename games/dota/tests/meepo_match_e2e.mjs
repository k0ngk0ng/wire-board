import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint,ticks}from "../shared/combat-rules.mjs";
import {heroKit,heroVisuals}from "../shared/hero-kits/registry.mjs";
import {fixed}from "../shared/navigation.mjs";
import {isRooted,isAttackDisabled}from "../shared/status.mjs";
import {isScriptUnitRetained}from "../shared/script-unit-references.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";
import {clearAbilityCooldown}from "../shared/cooldowns.mjs";
import {slowModifiers}from "../shared/skill-modifiers.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL(process.env.DOTA_HERO_EXPECT==="1"?"validation/nearby-rewards/hero-expect/meepo/":"validation/meepo/",base);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Registered Meepo original ability ranks and Scepter on actual ten-seat Match with compact input and checkpoint replay",ruleVersion,nativeRuntimeObserved:false,maxOperationBytes:0,replayFrames:0,cases:[],ranks:[]};
try{
 assert(heroes.includes("meepo")&&heroKit("meepo"),"Meepo is not registered");
 const bytes=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base)),data=JSON.parse(bytes);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const spec=data.heroes.meepo;
 assert.equal(spec.id,"H00I");
 report.combatSha256=createHash("sha256").update(bytes).digest("hex");
 report.heroCount=Object.keys(data.heroes).length;
 const layout={playerTeams:[0,0,0,0,0,1,1,1,1,1]};
 function submit(match,actor,type,fields={}){
  const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  return match.apply(decodeOperation(bytes));
 }
 function send(match,actor,type,fields={}){
  assert(submit(match,actor,type,fields));
  match.advance();
 }
 function fixture(skills=[0,0,0,0]){
  const match=new DotaMatch(grid,data,"duel",layout);
  for(const [actor,key]of ["sven","lich","warlock","crystalMaiden","meepo","sniper","axe","tinker","lion","lina"].entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(4),target=match.hero(5),ally=match.hero(0);
  for(const player of match.players){
   Object.assign(player,{level:18,points:17,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"}});
   match.updateVitals(player);
   player.mana=player.maxMana;
   player.hp=player.maxHp=200000;
  }
  Object.assign(hero,worldPoint(-960,832),{skills});
  Object.assign(target,worldPoint(-660,832));
  Object.assign(ally,worldPoint(-800,832));
  hero.hp=hero.maxHp=match.stats(hero).hp;
  match.vision.update(match,true);
  return {match,hero,target,ally};
 }
 function cast(match,hero,slot,target=null,point=null){
  const before=match.eventId;
  hero.mana=hero.maxMana;
  const initial=hero.mana,rank=match.rank(hero,slot);
  send(match,hero.actor,point?"groundCast":"cast",{arg:slot,target:target?.id??0,...point});
  for(let i=0;i<120;i++){
   const event=match.events.find(entry=>entry.n>before&&entry.kind==="cast"&&entry.skill===slot&&entry.source===hero.id);
   if(event){
    assert.equal(initial-hero.mana,rank.mana*100);
    assert.equal(hero.cooldowns[slot],event.frame+ticks(rank.cooldownMs));
    match.clearOrder(hero);
    hero.idleAggro=false;
    return event.frame;
   }
   match.advance();
  }
  assert.fail("No cast for slot "+slot);
 }
 function replay(match,frames){
  const peer=new DotaMatch(grid,data,"duel",layout);
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let i=0;i<frames;i++){
   match.advance();peer.advance();
   assert.equal(peer.checksum(),match.checksum());
   report.replayFrames++;
  }
 }
 function copies(match,hero){
  return [...match.units.values()].filter(unit=>unit.key==="H00J"&&unit.ownerHeroId===hero.id&&!unit.illusion);
 }
 function addClone(match,hero){
  const previous=copies(match,hero).length;
  send(match,hero.actor,"learn",{arg:3});
  const units=copies(match,hero);
  assert.equal(units.length,previous+1);
  const unit=units.at(-1);
  unit.idleAggro=false;
  match.clearOrder(unit);
  return unit;
 }
 {
  const {match,hero}=fixture();
  for(const [level,minRank]of [[2,0],[3,1],[9,1],[10,2],[16,2],[17,3]]){
   hero.level=level;
   send(match,hero.actor,"learn",{arg:3});
   assert.equal(hero.skills[3],minRank);
   assert.equal(copies(match,hero).length,minRank);
  }
  hero.level=18;
  for(const slot of [0,1,2])for(let rank=1;rank<=4;rank++){
   send(match,hero.actor,"learn",{arg:slot});
   assert.equal(hero.skills[slot],rank);
   for(const clone of copies(match,hero))assert.equal(clone.skills[slot],rank);
  }
  assert.equal(hero.points,2);
  assert(["Meepo","MeePwn"].includes(hero.properName));
  assert.equal(match.players.length,10);
  assert.equal(match.stats(hero).range,128);
  assert(!match.canCast(hero,2)&&!match.canCast(hero,3));
  assert.equal(match.damage(match.hero(5),hero,10000,"magic"),6450);
  assert.equal(match.damage(match.hero(5),copies(match,hero)[0],10000,"magic"),6450);
  report.cases.push("H00I-ultimate-ranks-3-10-17-clone-skills-sync-hidden-spell-resistance-and-ten-seat-layout");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture([rank,0,0,0]);
  const edge=match.hero(6),outside=match.hero(7),blocked=match.hero(8),immune=match.hero(9);
  Object.assign(edge,{x:target.x,y:target.y+245*fixed});
  Object.assign(outside,{x:edge.x,y:edge.y+1});
  Object.assign(blocked,{x:target.x,y:target.y+80*fixed,buffs:["A04R"]});
  Object.assign(immune,{x:target.x,y:target.y+110*fixed,magicImmune:true});
  const at=cast(match,hero,0,null,{x:-660,y:832});
  const shot=[...match.units.values()].find(unit=>unit.key==="h00C");
  assert(shot&&!shot.controllable&&shot.pathingDisabled&&!shot.idleAggro);
  assert.equal(Number(match.blueprint(shot).modelScale),2);
  replay(match,6);
  assert(shot.x>hero.x&&shot.x<target.x);
  assert(!isRooted(match,target));
  replay(match,1);
  assert.equal(match.frame,at+7);
  assert(isRooted(match,target)&&isRooted(match,edge));
  assert(!isAttackDisabled(match,target));
  for(const unit of [outside,blocked,immune,ally])assert(!isRooted(match,unit));
  assert.equal(shot.hp,0);
  assert.equal(target.hp,target.maxHp);
  assert(heroVisuals(match).some(value=>value.model===data.abilities.A0NB.art.model&&value.target===target.id));
  assert(match.events.some(event=>event.kind==="meepoEarthbind"&&event.atMs===at*50+315));
  replay(match,43);
  assert(hasUnitAbility(match,target,"B078"));
  match.advance();
  assert(!isRooted(match,target));
  report.ranks.push({earthbind:rank,at});
 }
 report.cases.push("LA4-original-h00C-flight-35ms-30-step-245-inclusive-and-adjacent-B078-expiry");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0]);
  const clone=addClone(match,hero);
  Object.assign(clone,worldPoint(-360,832));
  const departure=match.hero(6),arrival=match.hero(7),outside=match.hero(8);
  Object.assign(departure,{x:hero.x-400*fixed,y:hero.y});
  Object.assign(arrival,{x:clone.x+400*fixed,y:clone.y});
  Object.assign(outside,{x:arrival.x+1,y:arrival.y});
  match.vision.update(match,true);
  const begin=match.frame,at=rank%2?cast(match,hero,1,clone):cast(match,hero,1,null,{x:-340,y:832});
  assert.equal(at-begin,31);
  assert.deepEqual([hero.x,hero.y],[clone.x,clone.y]);
  const amount=(60+20*rank)*75;
  assert.equal(target.maxHp-target.hp,2*amount);
  assert.equal(departure.maxHp-departure.hp,amount);
  assert.equal(arrival.maxHp-arrival.hp,amount);
  assert.equal(outside.maxHp-outside.hp,0);
  assert.equal(heroVisuals(match).filter(value=>value.model===data.abilities.A0N8.groundArt.model).length,2);
  replay(match,12);
  report.ranks.push({poof:rank,damageHundredths:amount});
 }
 {
  const {match,hero,target}=fixture([0,2,0,0]);
  const before=hero.mana;
  send(match,hero.actor,"cast",{arg:1,target:target.id});
  replay(match,15);
  send(match,hero.actor,"stop");
  hero.idleAggro=false;
  replay(match,18);
  assert.equal(hero.mana,before);
  assert(!match.events.some(value=>value.kind==="meepoPoof"));
  cast(match,hero,1,target);
  assert.deepEqual([hero.x,hero.y],[-960*fixed,832*fixed]);
  assert.equal(target.maxHp-target.hp,15000);
 }
 report.cases.push("L14-unit-and-point-nearest-own-Meepo-two-400-radius-damage-passes-and-cancel");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0]),clone=addClone(match,hero);
  target.x=hero.x+120*fixed;
  hero.nextAttack=clone.nextAttack=match.frame;
  send(match,hero.actor,"attack",{target:target.id});
  send(match,hero.actor,"unitAttack",{unit:clone.id,target:target.id});
  for(let i=0;i<18&&match.events.filter(value=>value.kind==="meepoGeostrike").length<2;i++)match.advance();
  match.clearOrder(hero);
  match.clearOrder(clone);
  hero.idleAggro=clone.idleAggro=false;
  assert.deepEqual(slowModifiers(target,match.frame).movement,[1000*rank]);
  assert(hasUnitAbility(match,target,"B079"));
  replay(match,22);
  const ticks=match.events.filter(value=>value.kind==="meepoGeostrikeTick");
  assert.equal(ticks.length,2);
  assert.equal(new Set(ticks.map(value=>value.source)).size,2);
  assert(ticks.every(value=>value.damageHundredths===700*rank));
  replay(match,20);
  assert.equal(match.events.filter(value=>value.kind==="meepoGeostrikeTick").length,4);
  assert(!hasUnitAbility(match,target,"B079"));
  assert.deepEqual(slowModifiers(target,match.frame).movement,[]);
  report.ranks.push({geostrike:rank});
 }
 report.cases.push("Aven-per-source-additive-slow-and-independent-damage-expiry");
 {
  const {match,hero}=fixture([1,1,1,0]);
  hero.xp=17000;
  const first=addClone(match,hero),second=addClone(match,hero);
  addClone(match,hero);
  assert.equal(first.xp,17000);
  assert.equal(second.xp,17000);
  assert.equal(first.ownerActor,hero.actor);
  assert(isScriptUnitRetained(match,first.id));
  assert(!submit(match,0,"unitMove",{unit:first.id,x:-400,y:832}));
  send(match,hero.actor,"unitMove",{unit:first.id,x:-400,y:832});
  hero.xp+=111;
  first.xp+=222;
  second.xp+=333;
  replay(match,10);
  for(const unit of [hero,...copies(match,hero)])assert.equal(unit.xp,17666);
  replay(match,12);
  for(const unit of [hero,...copies(match,hero)])assert.equal(unit.xp,17666);
  assert(first.x>hero.x);
  hero.inventory[0]=match.itemRules.newEntry("I02O",0);
  hero.inventory[1]=match.itemRules.newEntry("I045",0);
  hero.inventory[2]=match.itemRules.newEntry("I05Y",0);
  match.syncInventory(hero);
  const strength=match.stats(first).STR;
  assert.deepEqual(first.inventory.filter(Boolean).map(value=>value.id),["I05Y"]);
  assert.equal(match.stats(first).speed,365);
  hero.inventory[3]=match.itemRules.newEntry("I0NX",0);
  match.syncInventory(hero);
  match.syncInventory(hero);
  assert.equal(copies(match,hero).length,4);
  replay(match,6);
  assert.equal(match.stats(first).STR,strength+18);
  for(const copy of copies(match,hero)){
   assert.deepEqual(copy.skills,hero.skills);
   assert.equal(copy.xp,hero.xp);
   assert.deepEqual(copy.inventory.filter(Boolean).map(value=>value.id),["I05Y"]);
   assert.equal(copy.ownerActor,hero.actor);
  }
  hero.inventory[2]=null;
  match.syncInventory(hero);
  assert.equal(first.inventory[0].id,"I02O");
  report.cases.push("LL4-shared-XP-without-duplication-MZ4-boot-priority-LD4-stat-capture-and-one-extra-X9O-clone");
 }
 report.sharedDeaths=[];
 for(const killed of ["clone","primary","aegis","primaryAegis"]){
  const {match,hero,target}=fixture([1,1,1,0]);
  const clone=addClone(match,hero);
  addClone(match,hero);
  const victims=[hero,...copies(match,hero)],ids=victims.map(unit=>unit.id);
  const aegis=killed==="aegis"||killed==="primaryAegis",primary=killed==="primary"||killed==="primaryAegis";
  if(aegis){hero.inventory[0]=match.itemRules.newEntry(data.roshan.aegis.itemId,0);match.syncInventory(hero);}
  const gold=target.gold,kills=target.kills,xp=target.xp,previous=match.eventId;
  const victim=primary?hero:clone;
  for(const [index,unit]of victims.entries())Object.assign(unit,worldPoint(unit===victim?-960:-2600-100*index,832));
  match.unitBodies.invalidate();
  assert.equal(victim.level,18);
  assert.deepEqual(victims.filter(unit=>(unit.x-target.x)**2+(unit.y-target.y)**2<=(1325*fixed)**2).map(unit=>unit.id),[victim.id]);
  match.damage(target,victim,victim.hp,"pure");
  assert(victims.every(unit=>unit.hp===0));
  const main=aegis?0:200+18*9,nearby=primary&&!aegis?40+7*18:0,first=primary&&aegis?0:150;
  const awards=match.events.filter(event=>event.n>previous&&event.kind==="bountyGold").map(event=>[event.reason,event.gold,event.recipient]);
  const result={killed,frame:match.frame,gold:target.gold-gold,xp:target.xp-xp,reliable:target.skillState.buyback?.reliableGold??0,awards};
  report.sharedDeaths.push(result);
  assert.equal(target.kills-kills,aegis?0:1);
  assert.equal(result.gold,main+nearby+first);
  assert.equal(result.reliable,main+nearby+first);
  assert.deepEqual(awards,[["nearby",nearby,target.id],["heroKill",main,target.id],["firstBlood",first,target.id]].filter(([,amount])=>amount>0));
  assert.equal(result.xp,primary?(aegis?0:1600+360):1600);
  assert.equal(match.firstBloodClaimed,first>0);
  assert.equal(hero.deaths,aegis?0:1);
  const at=match.frame;
  replay(match,3);
  const seconds=aegis?5:Math.floor(data.rules.heroRespawn.secondsAtLevel[hero.level-1]*8/10);
  assert.equal(hero.respawn-at,seconds*20);
  match.advance(Math.max(0,hero.respawn-match.frame-2));
  const poll=ticks(data.rules.heroRespawn.pollMs);
  const reviveAt=match.started+(Math.floor((hero.respawn-match.started)/poll)+1)*poll;
  replay(match,reviveAt-match.frame);
  assert(victims.every(unit=>unit.hp>0));
  assert(match.events.some(event=>event.kind==="meepoRevive"&&event.frame===reviveAt));
  assert(match.events.some(event=>event.kind==="respawn"&&event.source===hero.id&&event.frame===reviveAt));
  assert.deepEqual([hero,...copies(match,hero)].map(unit=>unit.id),ids);
  assert(victims.every(unit=>Math.abs(unit.x-hero.x)<100*fixed&&Math.abs(unit.y-hero.y)<100*fixed));
  replay(match,10);
  report.ranks.push({divided:killed});
 }
 report.cases.push("MG4-primary-or-clone-death-credits-once-80-percent-respawn-IOO-retained-handles-and-Aegis");
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
