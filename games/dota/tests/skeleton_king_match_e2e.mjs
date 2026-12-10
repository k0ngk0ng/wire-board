import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {baseUnit,heroes}from "../shared/combat-rules.mjs";
import {ticks,worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const output=new URL("validation/skeleton-king/",base);
await mkdir(output,{recursive:true});
const report={passed:false,scope:"Real DotaMatch command pipeline and isolated original-map combat fixtures",cases:[],ranks:[],maxOperationBytes:0,nativeWarcraftRuntimeObserved:false};
await writeFile(new URL("match.json",output),JSON.stringify(report));
try{
 const {skeletonKingKit}=await import("../shared/hero-kits/skeleton-king.mjs");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base)));
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 assert(heroes.includes("skeletonKing"),"The registry must include the complete Skeleton King kit");
 assert(data.heroes.skeletonKing,"The source reader must prepare Skeleton King stats");
 function fixture(skills=[1,1,1,1]){
  const match=new DotaMatch(grid,data,"duel");
  for(const [actor,key]of [[0,"skeletonKing"],[1,"sniper"]]){
   assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();
  }
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(0),target=match.hero(1);
  let origin;
  for(let y=704;y<=1280&&!origin;y+=64)for(let x=-1600;x<=-800;x+=64){
   if(match.nav.walkable(x,y)&&match.nav.walkable(x+350,y)&&match.nav.walkable(x+900,y)&&match.vision.height(x*256,y*256)===match.vision.height((x+350)*256,y*256)){origin=[x,y];break;}
  }
  assert(origin);
  Object.assign(hero,worldPoint(...origin),{level:16,skills:[...skills],idleAggro:false,order:{type:"hold"}});
  Object.assign(target,worldPoint(origin[0]+350,origin[1]),{level:16,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"}});
  match.updateVitals(hero);match.updateVitals(target);match.vision.update(match,true);
  if(hero.skills[1]){const rank=hero.skills[1];hero.skills[1]=1;skeletonKingKit.onLearn(match,hero,1);hero.skills[1]=rank;}
  assert(match.visibleTo(0,target));
  return {match,hero,target,origin};
 }
 function send(match,actor,type,fields={}){
  const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)));
 }
 function impact(match,hero,target){
  send(match,0,"cast",{arg:0,target:target.id});
  for(let n=0;n<100;n++){
   match.advance();
   const emitted=match.events.find(e=>e.kind==="impact"&&e.source===hero.id&&e.skill===0);
   if(emitted){match.clearOrder(hero);hero.idleAggro=false;return emitted.frame;}
   assert.equal(target.stunUntil,0);
  }
  assert.fail("The original homing hellfire projectile must reach the target");
 }
 function restore(match){
  const restored=new DotaMatch(grid,data,"duel");restored.restore(match.checkpoint());return restored;
 }
 function creep(match,team,role,point){
  const def=data.creeps[team===0?"sentinel":"scourge"][role];
  const unit=baseUnit(match.nextId++,"creep",team,def.id,point,1000);
  Object.assign(unit,{role,order:{type:"hold"},idleAggro:false,nextAttack:100000,nextPath:100000,lane:"middle"});
  match.units.set(unit.id,unit);return unit;
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0]),hp=target.hp,mana=hero.mana;
  const at=impact(match,hero,target);
  assert.equal(target.stunUntil,at+40);assert.equal(target.stunBuff,"BPSE");
  assert.equal(hp-target.hp,[3750,7500,11250,15000][rank-1]);
  assert(hero.mana<=mana-14000+match.stats(hero).manaRegen);
  assert.equal(hero.cooldowns[0]-match.events.find(e=>e.kind==="cast"&&e.source===hero.id).frame,160);
  const restored=restore(match),startHp=target.hp;
  let regen=0;
  for(let frame=at+1;frame<=at+80;frame++){
   if((frame-match.started)%20===0)regen+=match.stats(target).hpRegen;
   match.advance();restored.advance();assert.equal(match.checksum(),restored.checksum());
   const pulses=(frame>=at+60?1:0)+(frame>=at+80?1:0);
   assert.equal(startHp+regen-target.hp,Math.floor(data.abilities.AHtb.levels[rank-1].damagePerSecond*100*75/100)*pulses);
   if(frame===at+39)assert.equal(match.canCast(target,0),false);
   if(frame===at+40){
    assert(target.skillState.slows.some(s=>s.ability==="AHtb"&&s.moveBasisPoints===2000&&s.until===at+80));
   }
  }
  assert(!target.skillState.slows.some(s=>s.ability==="AHtb"));
  assert(match.events.some(e=>e.kind==="skillEffect"&&e.phase==="fire"&&e.attachment==="chest"));
  report.ranks.push({rank,impactFrame:at,stunUntil:at+40,damagePulseFrames:[at+60,at+80]});
 }
 report.cases.push("four-rank-command-mana-cooldown-impact-stun-slow-and-delayed-fire","checkpoint-replay-through-original-fire-pulses");
 {
  const {match,hero,target}=fixture([1,0,0,0]);
  send(match,0,"cast",{arg:0,target:target.id});
  while(!match.effects.some(value=>value.kind==="spell"))match.advance();
  hero.skills[0]=4;
  while(!match.events.some(event=>event.kind==="impact"&&event.source===hero.id))match.advance();
  match.clearOrder(hero);hero.idleAggro=false;
  assert.equal(target.maxHp-target.hp,3750);
  assert.equal(hero.skillState.skeletonKing.blasts[0].rank,4);
  const before=target.hp,at=match.frame;
  let regen=0;
  while(match.frame<at+60){if((match.frame+1-match.started)%20===0)regen+=match.stats(target).hpRegen;match.advance();}
  assert.equal(before+regen-target.hp,3750);
  report.cases.push("native-shot-damage-and-impact-time-jass-rank-capture");
 }
 {
  const {match,hero,target}=fixture();
  for(const slot of [1,2,3]){assert.equal(skeletonKingKit.target(slot),"passive");assert.equal(match.canCast(hero,slot,target),false);}
  const ally=creep(match,0,"melee",[Math.round(target.x/256),Math.round(target.y/256)]);
  assert.equal(match.canCast(hero,0,ally),false);
  const building=match.structures.find(u=>u.team===1);building.hp=building.maxHp;
  assert.equal(match.canCast(hero,0,building),false);
  target.magicImmune=true;assert.equal(match.canCast(hero,0,target),false);target.magicImmune=false;
  target.invulnerable=true;assert.equal(match.canCast(hero,0,target),false);
  report.cases.push("original-active-targets-and-passive-rejection");
 }
 {
  const {match,hero,target,origin}=fixture([0,0,4,0]);
  Object.assign(target,worldPoint(origin[0]+80,origin[1]),{hp:target.maxHp});
  const seeded=restore(match),rolls=[];
  for(let n=0;n<100;n++){
   target.hp=target.maxHp;seeded.hero(1).hp=seeded.hero(1).maxHp;
   const a={amount:10000},b={amount:10000};
   skeletonKingKit.onAttackRoll(match,hero,target,a);skeletonKingKit.onAttackRoll(seeded,seeded.hero(0),seeded.hero(1),b);
   assert.equal(a.amount,b.amount);assert([10000,30000].includes(a.amount));rolls.push(a.amount);
  }
  assert(rolls.includes(10000)&&rolls.includes(30000));assert.equal(match.checksum(),seeded.checksum());
  report.cases.push("fourth-rank-critical-multiplier-and-checkpoint-random-replay");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,origin}=fixture([0,rank,0,0]);
  Object.assign(target,worldPoint(origin[0]+80,origin[1]));hero.hp=10000;
  const before=hero.hp;match.launchAttack(hero,target);
  const actual=target.maxHp-target.hp;
  assert.equal(hero.hp-before,Math.floor(actual*data.abilities.AUav.levels[rank-1].lifestealBasisPoints/10000));
  const ranged=creep(match,0,"ranged",[origin[0]+899,origin[1]]);ranged.hp=10000;
  match.advance(4);const checkpoint=restore(match);
  const membership=hero.skillState.skeletonKing.aura.members.find(m=>m.id===ranged.id);
  assert(membership&&membership.expires>match.frame,JSON.stringify({frame:match.frame,rank,hero:[hero.x,hero.y],ranged:[ranged.id,ranged.x,ranged.y,ranged.hp],aura:hero.skillState.skeletonKing.aura}));
  const visuals=skeletonKingKit.visuals(match,hero),keys=visuals.map(value=>value.key),checksum=match.checksum();
  assert(visuals.some(value=>value.target===hero.id&&value.model===data.abilities.AUav.ownerEffect.model));
  assert(visuals.some(value=>value.target===ranged.id&&value.buff==="B0H4"));
  assert.equal(match.checksum(),checksum);
  for(let n=0;n<7;n++){match.advance();checkpoint.advance();assert.equal(match.checksum(),checkpoint.checksum());assert.deepEqual(skeletonKingKit.visuals(match,hero).map(value=>value.key),keys);}
 }
 report.cases.push("four-rank-post-mitigation-owner-lifesteal-and-ranged-refresh","aura-state-checkpoint-replay");
 {
  const {match,hero,target,origin}=fixture([0,4,0,0]);
  const source=creep(match,0,"ranged",[origin[0]+80,origin[1]]);source.illusion=true;source.hp=10000;
  match.advance(4);
  assert(hero.skillState.skeletonKing.aura.members.some(member=>member.id===source.id&&member.special));
  source.nextAttack=match.frame;match.attack(source,target,match.stats(source));match.clearOrder(source);source.nextAttack=100000;
  const aura=hero.skillState.skeletonKing.aura;
  assert.equal(aura.watches.length,1);
  source.nextAttack=match.frame;match.attack(source,target,match.stats(source));match.clearOrder(source);source.nextAttack=100000;assert.equal(aura.watches.length,1);
  const hp=source.hp;
  match.damage(source,target,0,"magic");assert.equal(source.hp,hp);assert.equal(aura.watches.length,1);
  const before=target.hp;match.damage(source,target,1000,"magic");
  assert.equal(source.hp-hp,Math.floor((before-target.hp)*3000/10000));assert.equal(aura.watches.length,0);
  match.advance(5);source.nextAttack=match.frame;match.attack(source,target,match.stats(source));match.clearOrder(source);source.nextAttack=100000;
  assert.equal(aura.watches.length,1);
  const restored=restore(match);match.advance(50);restored.advance(50);assert.equal(match.checksum(),restored.checksum());
  const expiredHp=source.hp;match.damage(source,target,1000,"magic");assert.equal(source.hp,expiredHp);
  report.cases.push("special-ranged-attack-start-guard-first-positive-spell-damage-and-timeout","damage-watch-checkpoint-replay");
 }
 {
  const {match,hero,target,origin}=fixture([0,4,0,0]);
  const ranged=creep(match,0,"ranged",[origin[0]+925,origin[1]]),outside=creep(match,0,"ranged",[origin[0]+926,origin[1]]);
  ranged.hp=outside.hp=10000;match.advance(4);
  assert(hero.skillState.skeletonKing.aura.members.some(m=>m.id===ranged.id));
  assert(!hero.skillState.skeletonKing.aura.members.some(m=>m.id===outside.id));
  Object.assign(ranged,worldPoint(origin[0]+926,origin[1]));match.advance(4);
  const member=hero.skillState.skeletonKing.aura.members.find(m=>m.id===ranged.id);
  assert(member&&!member.active&&member.expires>match.frame);
  match.advance(60);assert(!hero.skillState.skeletonKing.aura.members.some(m=>m.id===ranged.id));
  assert(!skeletonKingKit.visuals(match,hero).some(value=>value.target===ranged.id));
  report.cases.push("ranged-925-acquisition-and-three-second-buff-linger");
 }
 {
  const {match,hero,target,origin}=fixture([0,1,0,0]);
  const ranged=creep(match,0,"ranged",[origin[0]+900,origin[1]]);match.advance(4);
  const member=hero.skillState.skeletonKing.aura.members.find(value=>value.id===ranged.id);assert(member);
  match.damage(target,hero,hero.hp*2,"pure");match.advance();
  assert(!skeletonKingKit.visuals(match,hero).some(value=>value.target===hero.id));
  assert(skeletonKingKit.visuals(match,hero).some(value=>value.target===ranged.id));
  const restored=restore(match);
  while(match.frame<member.expires){match.advance();restored.advance();assert.equal(match.checksum(),restored.checksum());assert.deepEqual(skeletonKingKit.visuals(match,hero),skeletonKingKit.visuals(restored,restored.hero(0)));}
  assert(!skeletonKingKit.visuals(match,hero).some(value=>value.target===ranged.id));
  report.cases.push("owner-death-persistent-attachment-cleanup-and-native-ranged-linger-replay");
 }
 for(const rank of [1,2,3]){
  const {match,hero,target}=fixture([0,0,0,rank]);hero.mana=16000;
  const at=match.frame,position=[hero.x,hero.y],kills=target.kills,deaths=hero.deaths,gold=target.gold;
  match.damage(target,hero,hero.hp*2,"pure");
  assert.equal(hero.hp,0);assert.equal(hero.deaths,deaths);assert.equal(target.kills,kills);assert.equal(target.gold,gold);
  assert.equal(hero.cooldowns[3],at+ticks(data.abilities.A01Y.levels[rank-1].cooldownMs));
  assert(target.skillState.slows.some(s=>s.ability==="A01Y"&&s.moveBasisPoints===7500&&s.attackBasisPoints===7500&&s.until===at+100));
  const restored=restore(match);match.advance(59);restored.advance(59);assert.equal(hero.hp,0);assert.equal(match.checksum(),restored.checksum());
  match.advance();restored.advance();assert.equal(match.checksum(),restored.checksum());
  assert.equal(hero.hp,hero.maxHp);assert.equal(hero.mana,hero.maxMana);assert.deepEqual([hero.x,hero.y],position);
  report.ranks.push({reincarnationRank:rank,deathFrame:at,reviveFrame:match.frame});
 }
 report.cases.push("three-rank-death-slow-no-bounty-exact-revive-position-and-checkpoint");
 for(const mana of [13999,14000,14001,15999,16000,16001]){
  const {match,hero,target}=fixture([0,0,0,1]);hero.mana=mana;
  match.damage(target,hero,hero.hp*2,"pure");
  assert.equal(hero.skillState?.skeletonKing?.reincarnation!==undefined,mana>=16000);
  assert.equal(target.skillState?.slows?.some(s=>s.ability==="A01Y")??false,mana>=14000);
  assert.equal(hero.deaths,mana>=16000?0:1);
 }
 report.cases.push("native-160-mana-and-independent-140-script-slow-boundaries");
 {
  const {match,hero,target}=fixture([1,0,0,1]);
  assert.equal(skeletonKingKit.aiOrder(match,hero,target)?.arg,0);
  hero.cooldowns[0]=match.frame+1;assert.equal(skeletonKingKit.aiOrder(match,hero,target),null);
  hero.cooldowns[0]=match.frame;assert.equal(skeletonKingKit.aiOrder(match,hero,target)?.arg,0);
  const aegis=Object.values(data.itemCatalog).find(item=>item.active?.type==="aegis");assert(aegis);
  hero.inventory[0]=match.itemRules.newEntry(aegis.id,0);match.syncInventory(hero);hero.mana=hero.maxMana;
  match.damage(target,hero,hero.hp*2,"pure");assert.equal(hero.cooldowns[3],0);assert(!hero.skillState?.skeletonKing?.reincarnation);
  assert(!target.skillState?.slows?.some(s=>s.ability==="A01Y"));
  report.cases.push("ai-same-command-cooldown-boundaries-and-aegis-priority");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{
 await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
