import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint,ticks}from "../shared/combat-rules.mjs";
import {heroKit,heroVisuals}from "../shared/hero-kits/registry.mjs";
import {fixed}from "../shared/navigation.mjs";
import {clearAbilityCooldown}from "../shared/cooldowns.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";
import {slowModifiers}from "../shared/skill-modifiers.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/chen/",base);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Registered Chen original ability ranks and Scepter on actual ten-seat Match with compact input and checkpoint replay",ruleVersion,nativeRuntimeObserved:false,maxOperationBytes:0,replayFrames:0,cases:[],ranks:[]};
try{
 assert(heroes.includes("chen")&&heroKit("chen"),"Chen is not registered");
 const bytes=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base)),data=JSON.parse(bytes);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const spec=data.heroes.chen;
 assert.equal(spec.id,"H00A");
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
 function fixture(skills=[0,0,0,0],reverse=false){
  const match=new DotaMatch(grid,data,"duel",reverse?{playerTeams:layout.playerTeams.map(team=>1-team)}:layout);
  for(const [actor,key]of ["sven","lich","warlock","crystalMaiden","chen","sniper","axe","tinker","lion","lina"].entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(4),target=match.hero(5),ally=match.hero(0);
  for(const player of match.players){
   Object.assign(player,{level:16,points:15,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"}});
   match.updateVitals(player);
   player.mana=player.maxMana;
   player.hp=player.maxHp=200000;
  }
  Object.assign(hero,worldPoint(-960,832),{skills});
  Object.assign(target,worldPoint(-660,832));
  Object.assign(ally,worldPoint(-800,832));
  match.vision.update(match,true);
  return {match,hero,target,ally};
 }
 function cast(match,hero,slot,target=null){
  const before=match.eventId;
  hero.mana=hero.maxMana;
  const initial=hero.mana,rank=match.rank(hero,slot);
  send(match,hero.actor,"cast",{arg:slot,target:target?.id??0});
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
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:match.playerTeams});
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let i=0;i<frames;i++){
   match.advance();peer.advance();
   assert.equal(peer.checksum(),match.checksum());
   report.replayFrames++;
  }
 }
 function neutral(match,hero,key,offset=240){
  const row=match.neutrals.unit(key,[hero.x/fixed+offset,hero.y/fixed],"camp",match.neutrals.camps.camps[0].id,0);
  match.neutralEvents([{type:"neutral-spawn",units:[row]}]);
  const result=[...match.units.values()].find(value=>value.token===row.token);
  result.idleAggro=false;
  match.vision.update(match,true);
  return result;
 }
 function scepter(match,hero){
  hero.inventory[0]=match.itemRules.newEntry("I0IK",0);
  match.syncInventory(hero);
 }
 {
  const {match,hero,ally}=fixture();
  assert(!match.canCast(hero,5,ally));
  for(const slot of [0,1,2,3])for(let rank=1;rank<=(slot===3?3:4);rank++){
   send(match,hero.actor,"learn",{arg:slot});
   assert.equal(hero.skills[slot],rank);
   if(slot===1){
    assert.equal(match.rank(hero,5).rank,rank);
    assert(match.canCast(hero,5,ally));
    assert.equal(hero.skillState.nativeAbilityLevels.A2MC,rank);
   }
  }
  assert.equal(hero.points,0);
  assert(["Jackie Chen","Chen","Chechen"].includes(hero.properName));
  assert.equal(match.stats(hero).range,600);
  assert.equal(hero.cooldowns.length,6);
  hero.illusion=true;
  assert(!match.canCast(hero,5,ally));
  report.cases.push("H00A-15-learning-ranks-and-A2MC-independent-fifth-command-on-fifth-seat");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture([rank,0,0,0]);
  assert(!match.canCast(hero,0,ally));
  const at=cast(match,hero,0,target),percent=10+rank*4;
  const shot=match.effects.find(entry=>entry.kind==="spell"&&entry.source===hero.id);
  assert.equal(shot.projectile.model,data.abilities.A0KM.projectile.model);
  assert.equal(shot.speed,2000);
  assert(!hasUnitAbility(match,target,"B05H"));
  for(const raw of [999,1000,1001,10000]){
   const before=target.hp;
   match.damage(ally,target,raw,"pure");
   assert.equal(before-target.hp,raw+(raw>1000?Math.floor(raw*percent/100):0));
  }
  const before=target.hp;
  match.damage(ally,target,10000,"magic");
  assert.equal(before-target.hp,7500+75*percent);
  const events=match.events.filter(event=>event.kind==="chenPenitenceDamage");
  assert.equal(events.length,3);
  assert(events.every(event=>event.source===ally.id&&event.target===target.id));
  replay(match,shot.at-match.frame);
  assert(hasUnitAbility(match,target,"B05H"));
  assert.deepEqual(slowModifiers(target,match.frame).movement,[percent*100]);
  const visuals=heroVisuals(match).filter(value=>value.model===data.abilities.A0KM.art.model);
  assert.deepEqual(visuals.map(value=>value.attachment).sort(),["hand,left","hand,right"]);
  replay(match,at+(4+rank)*20-match.frame);
  const previous=target.hp;
  match.damage(ally,target,10000,"pure");
  assert.equal(previous-target.hp,10000);
  assert(hasUnitAbility(match,target,"B05H"));
  replay(match,shot.at-at);
  assert(!hasUnitAbility(match,target,"B05H"));
  report.ranks.push({penitence:rank,percent});
 }
 {
  const {match,hero,target,ally}=fixture([2,0,0,0]);
  cast(match,hero,0,target);
  match.disjoint(target);
  replay(match,10);
  assert(!hasUnitAbility(match,target,"B05H"));
  const before=target.hp;
  match.damage(ally,target,10000,"pure");
  assert.equal(before-target.hp,11800);
 }
 report.cases.push("B13-damage-greater-than-ten-post-mitigation-before-native-ANdh-missile-hit-or-disjoint");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,ally,target}=fixture([0,rank,0,0],rank%2===0);
  assert(!match.canCast(hero,1,ally));
  assert(!match.canCast(hero,5,target));
  const hp=target.hp;
  cast(match,hero,1,target);
  const hit=match.events.find(entry=>entry.kind==="chenFaithDamage");
  assert(hit.amount>=5000*rank&&hit.amount<=10000*rank&&hit.amount%100===0);
  assert.equal(hp-target.hp,hit.amount);
  assert.equal(hit.text,String(hit.amount/100));
  assert.deepEqual(hit.floatingText.colorRgba,[255,255,0,216]);
  assert(match.canCast(hero,5,ally));
  const start=[ally.x,ally.y],at=cast(match,hero,5,ally);
  assert(!match.canCast(hero,1,target));
  assert(heroVisuals(match).some(row=>row.target===ally.id&&row.model===data.abilities.A2MC.art.model));
  replay(match,(7-rank)*20-1);
  assert.deepEqual([ally.x,ally.y],start);
  match.advance();
  const [dx,dy]=hero.team===0?[-6864,-6784]:[6400,6096];
  assert(Math.abs(ally.x-dx*fixed)<=160*fixed&&Math.abs(ally.y-dy*fixed)<=160*fixed);
  assert.equal(ally.skillState.nativeIntegers[4409],1);
  assert.equal(match.frame-at,(7-rank)*20);
  replay(match,20);
  assert.equal(ally.skillState.nativeIntegers[4409],2);
  report.ranks.push({faith:rank,team:hero.team,damage:hit.amount});
 }
 {
  const {match,hero,target,ally}=fixture([0,4,0,0]);
  target.buffs=["B0BI"];
  cast(match,hero,1,target);
  assert(match.events.some(event=>event.kind==="spellBlock"));
  assert(!match.events.some(event=>event.kind==="chenFaithDamage"));
  const before=[ally.x,ally.y];
  cast(match,hero,5,ally);
  ally.skillState.nativeBooleans={80:true};
  replay(match,61);
  assert.deepEqual([ally.x,ally.y],before);
  assert(match.events.some(event=>event.kind==="chenRecallBlocked"));
 }
 {
  const {match,hero,ally}=fixture([0,4,0,0]);
  const before=[ally.x,ally.y];
  cast(match,hero,5,ally);
  const purge=data.abilities.A2MC.cancelSpells.find(code=>code==="AIpg");
  heroKit("chen").onSpellEffect(match,match.hero(5),{ability:purge,target:ally.id,kind:"item"});
  replay(match,60);
  assert.deepEqual([ally.x,ally.y],before);
  assert(!heroVisuals(match).some(value=>value.model===data.abilities.A2MC.art.model));
 }
 report.cases.push("T-damage-and-independent-F-both-team-fountain-centers-E31-cancel-80-and-SCI-SBI");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture([0,0,rank,0]);
  const unit=neutral(match,hero,"ncnk"),initial=unit.maxHp;
  unit.mana=1;
  assert(!match.canCast(hero,2,target));
  assert(!match.canCast(hero,2,ally));
  const at=cast(match,hero,2,unit);
  assert.equal(unit.kind,"summoned");
  assert.equal(unit.team,hero.team);
  assert.equal(unit.ownerActor,hero.actor);
  assert.equal(unit.playerColor,hero.playerColor);
  assert.equal(unit.maxHp,initial+7500*rank);
  assert.equal(unit.hp,unit.maxHp);
  assert.equal(unit.mana,unit.maxMana);
  assert(!unit.expires);
  assert(["Aeth","A12G",["A0KO","A0KQ","A0KR","A0KP"][rank-1]].every(id=>hasUnitAbility(match,unit,id)));
  assert(!match.neutrals.state.units.find(record=>record.id===unit.id).alive);
  const proxy=[...match.units.values()].find(value=>value.key==="e00E"&&value.ability==="A069");
  assert(proxy?.hidden&&proxy.invulnerable&&!proxy.idleAggro);
  assert.equal(proxy.expires,at+400);
  assert(!submit(match,0,"unitMove",{unit:unit.id,x:-450,y:832}));
  send(match,hero.actor,"unitMove",{unit:unit.id,x:-450,y:832});
  assert.equal(unit.order.type,"move");
  hero.hp=0;
  hero.respawn=match.frame+200;
  replay(match,20);
  assert(unit.hp>0);
  report.ranks.push({persuasion:rank});
 }
 {
  const {match,hero}=fixture([0,4,1,0]);
  const first=neutral(match,hero,"ncen"),second=neutral(match,hero,"ndtr",325);
  cast(match,hero,2,first);
  clearAbilityCooldown(hero,2,0);
  cast(match,hero,2,second);
  assert(first.hp>0&&second.hp>0);
  replay(match,1);
  assert.equal([first,second].filter(unit=>unit.hp>0).length,1);
  const survivor=first.hp>0?first:second;
  assert.equal(hero.lastHits,0);
  cast(match,hero,5,hero);
  Object.assign(hero,worldPoint(-1100,820));
  replay(match,59);
  assert(Math.abs(survivor.x-hero.x)>150*fixed);
  replay(match,1);
  const landing=match.events.findLast(event=>event.kind==="chenRecall"&&event.target===survivor.id);
  assert(landing?.moved&&landing.frame===match.frame);
  assert(match.nav.walkableFor(survivor,landing.x/fixed,landing.y/fixed,match.blueprint(survivor)));
  assert.equal((landing.x-hero.x)**2+(landing.y-hero.y)**2,15392*fixed**2);
  assert((landing.x-survivor.x)**2+(landing.y-survivor.y)**2<=Math.ceil(match.stats(survivor).speed*fixed/20)**2);
  clearAbilityCooldown(hero,5,0);
  cast(match,hero,5,survivor);
  assert(Math.abs(survivor.x+6864*fixed)<=160*fixed);
 }
 {
  const {match,hero}=fixture([0,0,3,0]);
  const unit=neutral(match,hero,"nbwm");
  assert(!match.canCast(hero,2,unit));
  scepter(match,hero);
  assert.equal(match.rank(hero,2).nativeAbility,"A2YN");
  assert(match.canCast(hero,2,unit));
  cast(match,hero,2,unit);
  assert(unit.controllable&&unit.ownerHeroId===hero.id);
 }
 report.cases.push("A069-real-neutral-transfer-AIml-bonus-AT3-zero-timer-random-limit-ancient-and-self-recall");
 for(let rank=1;rank<=3;rank++){
  for(const enhanced of [false,true]){
   const {match,hero,target,ally}=fixture([0,0,rank,rank]);
   const unit=neutral(match,hero,"ncnk");
   cast(match,hero,2,unit);
   if(enhanced)scepter(match,hero);
   unit.hp=100;
   unit.nextAttack=match.frame+200;
   const other=match.spawnSummoned(ally,match.blueprint(unit),[-820,720],{controllable:true});
   other.hp=100;
   other.nextAttack=match.frame+200;
   const inside=match.hero(1),threshold=match.hero(2),outside=match.hero(3);
   Object.assign(inside,worldPoint(-5000,3500),{hp:101});
   Object.assign(threshold,worldPoint(-5050,3500),{hp:100});
   Object.assign(outside,worldPoint(8000,7100),{hp:20000});
   ally.hp=90000;
   target.hp=90000;
   const at=cast(match,hero,3);
   assert.equal(hero.cooldowns[3]-at,(enhanced?30:180-rank*20)*20);
   assert.equal(inside.hp,101+10000*(1+rank));
   assert.equal(threshold.hp,100);
   assert.equal(outside.hp,20000);
   assert.equal(ally.hp,90000+10000*(1+rank));
   assert.equal(target.hp,90000);
   assert(!match.events.some(event=>event.kind==="chenHandOfGod"&&event.target===target.id));
   assert.equal(unit.hp,unit.maxHp);
   assert.equal(other.hp,100);
   assert(heroVisuals(match).some(value=>value.model===data.abilities.A0LT.art.model&&value.target===ally.id));
   replay(match,24);
  }
  report.ranks.push({handOfGod:rank});
 }
 report.cases.push("B53-strict-life-and-playable-bounds-B63-only-owned-converts-A1CS-30-second-cooldown");
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
