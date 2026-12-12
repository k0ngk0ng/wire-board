import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint,ticks}from "../shared/combat-rules.mjs";
import {heroKit,heroVisuals}from "../shared/hero-kits/registry.mjs";
import {fixed}from "../shared/navigation.mjs";
import {isInvisible}from "../shared/detection.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";
import {isRooted,isAttackDisabled}from "../shared/status.mjs";
import {speedModifiers,slowModifiers}from "../shared/skill-modifiers.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/treant-protector/",base);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Registered Treant Protector original ability ranks and Scepter on actual ten-seat Match with compact input and checkpoint replay",ruleVersion,nativeRuntimeObserved:false,maxOperationBytes:0,replayFrames:0,cases:[],ranks:[]};
try{
 assert(heroes.includes("treantProtector")&&heroKit("treantProtector"),"Treant Protector is not registered");
 const bytes=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base)),data=JSON.parse(bytes);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const spec=data.heroes.treantProtector;
 assert.equal(spec.id,"Hamg");
 report.combatSha256=createHash("sha256").update(bytes).digest("hex");
 report.heroCount=Object.keys(data.heroes).length;
 const layout={playerTeams:[0,0,0,0,0,1,1,1,1,1]};
 function send(match,actor,type,fields={}){
  const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)));
  match.advance();
 }
 function fixture(skills=[0,0,0,0]){
  const match=new DotaMatch(grid,data,"duel",layout);
  for(const [actor,key]of ["sven","lich","warlock","crystalMaiden","treantProtector","sniper","axe","tinker","lion","lina"].entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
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
 const tree=data.destructibles.entries.find(value=>value.hp>0&&value.type==="ATtr"&&value.x>-5000*fixed&&value.x<5000*fixed&&value.y>-5000*fixed&&value.y<5000*fixed);
 const treePoint={x:Math.round(tree.x/fixed),y:Math.round(tree.y/fixed)};
 {
  const {match,hero}=fixture();
  for(const slot of [0,1,2,3])for(let rank=1;rank<=(slot===3?3:4);rank++){
   send(match,hero.actor,"learn",{arg:slot});
   assert.equal(hero.skills[slot],rank);
  }
  assert.equal(hero.points,0);
  assert.equal(hero.properName,"Rooftrellen");
  assert.equal(match.canCast(hero,5),false);
  assert.equal(match.stats(hero).range,128);
  report.cases.push("fifth-seat-all-original-15-learning-ranks-mobile-melee-no-default-scepter");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,ally}=fixture([rank,0,0,0]);
  Object.assign(hero,{x:tree.x+100*fixed,y:tree.y});
  Object.assign(ally,{x:tree.x+180*fixed,y:tree.y});
  match.vision.update(match,true);
  const at=cast(match,hero,0,ally);
  assert.equal(speedModifiers(ally,match.frame).move,1000);
  assert.equal(isInvisible(match,ally),false);
  replay(match,39);
  assert.equal(isInvisible(match,ally),false);
  match.advance();
  assert(isInvisible(match,ally));
  assert(hasUnitAbility(match,ally,"B021"));
  assert.equal(ally.skillState.invisibility.find(value=>value.ability==="A01Z").until,at+300*rank);
  Object.assign(ally,worldPoint(0,0));
  assert(!match.destructibles.livingTrees().some(value=>Math.abs(value.x)<=375*fixed&&Math.abs(value.y)<=375*fixed));
  replay(match,20);
  assert(isInvisible(match,ally));
  match.advance(2);
  assert(!isInvisible(match,ally));
  assert.equal(speedModifiers(ally,match.frame).move,0);
  report.ranks.push({guise:rank});
 }
 {
  const {match,hero,ally,target}=fixture([1,0,1,0]);
  Object.assign(hero,{x:tree.x+96*fixed,y:tree.y});
  Object.assign(ally,{x:tree.x+196*fixed,y:tree.y});
  Object.assign(target,{x:tree.x+144*fixed,y:tree.y});
  match.vision.update(match,true);
  cast(match,hero,0,hero);match.advance(40);
  assert(isInvisible(match,hero));
  cast(match,hero,2,ally);assert(isInvisible(match,hero));
  send(match,hero.actor,"attack",{target:target.id});
  assert(!isInvisible(match,hero));
 }
 report.cases.push("guise-fade-grace-speed-self-spelling-and-attack-break");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,ally,target}=fixture([0,rank,0,0]);
  ally.hp=100000;
  const at=cast(match,hero,1,target);
  assert.deepEqual(slowModifiers(target,match.frame).movement,[2800]);
  replay(match,1);
  assert(heroVisuals(match).some(visual=>visual.model===data.abilities.A26N.missile.model));
  replay(match,89);
  const pulses=match.events.filter(event=>event.kind==="treantSeedPulse"&&event.source===hero.id);
  assert.deepEqual(pulses.map(event=>event.frame-at),[1,20,40,60,80,90]);
  assert(pulses.every(event=>event.amount===1125*rank));
  assert.deepEqual(slowModifiers(target,match.frame).movement,[]);
  replay(match,30);
  const healing=match.events.filter(event=>event.kind==="treantSeedHeal"&&event.target===ally.id);
  assert.equal(healing.length,6);
  assert(healing.every(event=>event.amount===1500*rank));
  report.ranks.push({seed:rank});
 }
 {
  const {match,hero,target}=fixture([0,1,0,0]);
  target.buffs=["B0BI"];cast(match,hero,1,target);match.advance(100);
  assert(match.events.some(event=>event.kind==="spellBlock"));
  assert(!match.events.some(event=>event.kind==="treantSeedPulse"));
 }
 report.cases.push("seed-six-original-pulses-slow-tracked-healing-and-block");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,ally,target}=fixture([0,0,rank,0]);
  ally.hp=100000;
  cast(match,hero,2,ally);
  assert(hasUnitAbility(match,ally,"B0G5"));
  for(const amount of [499,500,501]){
   const before=ally.hp;
   match.damage(target,ally,amount,"pure");
   assert.equal(ally.hp,before-(amount>500?0:amount));
  }
  replay(match,20);
  assert(match.events.some(event=>event.kind==="treantArmorRegen"&&event.amount===[400,700,1000,1300][rank-1]));
  for(let n=1;n<rank+3;n++){
   assert(hasUnitAbility(match,ally,"B0G5"));
   const before=ally.hp;
   match.damage(target,ally,10000,"pure");
   assert.equal(ally.hp,before-10000+2000*rank);
  }
  assert(!hasUnitAbility(match,ally,"B0G5"));
  report.ranks.push({armor:rank});
 }
 {
  const {match,hero,target}=fixture([0,0,1,0]);
  const tower=match.structures.find(unit=>unit.team===hero.team&&unit.role==="tower");
  tower.hp=tower.maxHp;tower.invulnerable=false;tower.idleAggro=false;
  match.vision.update(match,true);
  cast(match,hero,2,null,{x:Math.round(tower.x/fixed),y:Math.round(tower.y/fixed)});
  assert(hasUnitAbility(match,tower,"B0G5"));
  match.damage(target,tower,2500,"pure");
  assert.equal(tower.hp,tower.maxHp-2500);
  replay(match,1);
  assert.equal(tower.hp,tower.maxHp-500);
  replay(match,299);
  assert(!hasUnitAbility(match,tower,"B0G5"));
 }
 report.cases.push("armor-threshold-and-charges-regeneration-nearest-visible-building-deferred-life");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture([0,0,0,rank]);
  const outside=match.hero(6);
  Object.assign(target,{x:hero.x+700*fixed,y:hero.y});
  Object.assign(outside,{x:target.x+1,y:target.y});
  const at=cast(match,hero,3);
  assert(isRooted(match,target)&&isAttackDisabled(match,target));
  assert(!isRooted(match,outside));
  assert(heroVisuals(match).some(visual=>visual.model===data.abilities.A07Z.art.model));
  replay(match,ticks([3000,3750,4500][rank-1])-1);
  assert(isRooted(match,target));
  match.advance();
  assert(!isRooted(match,target));
  assert(!isAttackDisabled(match,target));
  report.ranks.push({overgrowth:rank,at});
 }
 report.cases.push("overgrowth-700-inclusive-adjacent-limit-original-roots-and-expiry");
 {
  const {match,hero,target}=fixture([0,0,0,3]);
  hero.inventory[0]=match.itemRules.newEntry("I0RK",0);match.syncInventory(hero);
  Object.assign(hero,{x:tree.x+96*fixed,y:tree.y});
  Object.assign(target,{x:tree.x-825*fixed,y:tree.y});
  const outside=match.hero(6);
  Object.assign(outside,{x:target.x-1,y:target.y});
  match.vision.update(match,true);
  assert(match.canCast(hero,5));
  cast(match,hero,5,null,treePoint);
  assert(match.reveals.some(value=>value.ability==="A01V"&&value.team===hero.team&&value.radius===800));
  cast(match,hero,3);
  assert(isRooted(match,target)&&!isRooted(match,outside));
  replay(match,20);
  assert(match.events.some(event=>event.kind==="treantEyeDamage"&&event.amount===13125));
  assert(match.destructibles.killTree(tree.id));
  replay(match,2);
  assert(!match.reveals.some(value=>value.ability==="A01V"));
 }
 report.cases.push("scepter-F-original-tree-eight-hundred-sight-825-adjacent-radius-175-damage-and-tree-death");
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
