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
import {clearAbilityCooldown}from "../shared/cooldowns.mjs";
import {speedModifiers,slowModifiers}from "../shared/skill-modifiers.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/beastmaster/",base);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Registered Beastmaster original ability ranks and Scepter on actual ten-seat Match with compact input and checkpoint replay",ruleVersion,nativeRuntimeObserved:false,maxOperationBytes:0,replayFrames:0,cases:[],ranks:[]};
try{
 assert(heroes.includes("beastmaster")&&heroKit("beastmaster"),"Beastmaster is not registered");
 const bytes=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base)),data=JSON.parse(bytes);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const spec=data.heroes.beastmaster;
 assert.equal(spec.id,"H00D");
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
  for(const [actor,key]of ["sven","lich","warlock","crystalMaiden","beastmaster","sniper","axe","tinker","lion","lina"].entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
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
 function summoned(match,key){
  return [...match.units.values()].filter(value=>value.hp>0&&value.kind==="summoned"&&value.key===key);
 }
 {
  const {match,hero}=fixture();
  assert(!match.canCast(hero,5));
  for(const slot of [0,1,2,3])for(let rank=1;rank<=(slot===3?3:4);rank++){
   send(match,hero.actor,"learn",{arg:slot});
   assert.equal(hero.skills[slot],rank);
   if(slot===2){
    assert.equal(match.rank(hero,5).rank,rank);
    assert(match.canCast(hero,5));
    assert.equal(hero.skillState.nativeAbilityLevels.A2U5,rank);
   }
  }
  assert.equal(hero.points,0);
  assert.equal(hero.properName,"Rexxar");
  assert(!match.canCast(hero,1));
  assert.equal(match.stats(hero).range,128);
  hero.illusion=true;
  assert(!match.canCast(hero,5));
  report.cases.push("H00D-15-learning-ranks-two-independent-command-buttons-on-fifth-seat");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture([rank,0,0,0]);
  const proximate=match.hero(6),excluded=match.hero(7),immune=match.hero(8);
  Object.assign(proximate,{x:hero.x+100*fixed,y:hero.y});
  Object.assign(excluded,{x:hero.x+80*fixed,y:hero.y,buffs:["A04R"]});
  Object.assign(immune,{x:hero.x+100*fixed,y:hero.y,magicImmune:true});
  const at=rank%2?cast(match,hero,0,target):cast(match,hero,0,null,{x:-660,y:832});
  const axes=summoned(match,"e01T");
  assert.equal(axes.length,2);
  assert(axes.every(unit=>unit.x===hero.x&&unit.y===hero.y&&unit.ownerActor===hero.actor&&!unit.controllable&&unit.pathingDisabled));
  assert(axes.every(unit=>match.sight(unit)===500));
  replay(match,1);
  assert(axes[0].y>hero.y&&axes[1].y<hero.y);
  assert.equal(axes[0].y-hero.y,hero.y-axes[1].y);
  assert(Math.abs(axes[0].x-hero.x-16*fixed)<fixed);
  assert(Math.abs(axes[0].y-hero.y-24*fixed)<fixed);
  const first=match.events.filter(value=>value.kind==="wildAxeHit"&&value.target===proximate.id);
  assert.equal(first.length,2);
  assert(first.every(value=>value.atMs===at*50+25));
  replay(match,11);
  assert(axes.every(unit=>unit.x>hero.x+200*fixed));
  Object.assign(hero,worldPoint(-1088,940));
  replay(match,9);
  assert(axes.every(unit=>unit.x< -960*fixed));
  replay(match,56);
  assert.equal(summoned(match,"e01T").length,0);
  const hits=match.events.filter(value=>value.kind==="wildAxeHit");
  for(const victim of [target,proximate,immune]){
   const records=hits.filter(value=>value.target===victim.id);
   assert.equal(records.length,2);
   assert.equal(new Set(records.map(value=>value.axe)).size,2);
   assert(records.every(value=>value.damageHundredths===(40+30*rank)*100&&value.amount>0));
  }
  assert(!hits.some(value=>value.target===ally.id||value.target===excluded.id));
  report.ranks.push({axes:rank,hits:hits.length});
 }
 {
  const {match,hero}=fixture([1,0,0,0]);
  const tree=data.destructibles.entries.find(value=>value.hp>0&&value.type==="ATtr"&&Math.abs(value.x)<4000*fixed&&Math.abs(value.y)<4000*fixed);
  Object.assign(hero,{x:tree.x+150*fixed,y:tree.y+150*fixed});
  cast(match,hero,0,null,{x:Math.round(hero.x/fixed),y:Math.round(hero.y/fixed)});
  assert(match.destructibles.alive(tree.id));
  replay(match,2);
  assert(!match.destructibles.alive(tree.id));
  replay(match,60);
  assert.equal(summoned(match,"e01T").length,0);
 }
 report.cases.push("UF2-two-original-axe-units-radian-control-points-UA2-each-target-once-150-tree-box-and-return");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture([0,rank,0,0]);
  const outside=match.hero(1),before=match.stats(ally);
  Object.assign(ally,{x:hero.x+900*fixed,y:hero.y,invulnerable:true});
  Object.assign(outside,{x:ally.x+1,y:hero.y});
  match.advance();
  const bonus=500+rank*1000;
  assert.equal(speedModifiers(hero,match.frame).attack,bonus);
  assert.equal(speedModifiers(ally,match.frame).attack,bonus);
  assert.equal(speedModifiers(outside,match.frame).attack,0);
  assert.equal(speedModifiers(target,match.frame).attack,0);
  assert.equal(match.stats(ally).speed,before.speed);
  assert(match.stats(ally).interval<before.interval);
  assert(heroVisuals(match).some(value=>value.model===data.abilities.A0BD.art.model&&value.target===ally.id));
  replay(match,10);
  assert.equal(ally.skillState.speedBonuses.filter(value=>value.buff==="B00E").length,1);
  ally.x++;
  match.advance();
  assert(!hasUnitAbility(match,ally,"B00E"));
  hero.hp=0;
  hero.respawn=match.frame+100;
  match.advance();
  assert(!hasUnitAbility(match,hero,"B00E"));
  report.ranks.push({innerBeast:rank,bonus});
 }
 report.cases.push("AOae-900-inclusive-and-adjacent-fixed256-attack-only-single-bonus-death-and-invulnerable-allies");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0]);
  const at=cast(match,hero,2),hawk=summoned(match,["n01Q","n0NX","n0NV","n0NW"][rank-1])[0];
  assert(hawk?.controllable&&hawk.ownerHeroId===hero.id&&hawk.ownerActor===hero.actor);
  assert.equal(hawk.expires,at+1200);
  assert.equal(match.stats(hawk).max,0);
  assert.equal(match.stats(hawk).speed,200+rank*50);
  assert(!submit(match,0,"unitMove",{unit:hawk.id,x:-430,y:832}));
  assert(match.canCast(hero,5));
  assert(!match.canCast(hero,2));
  const second=cast(match,hero,5);
  const boar=summoned(match,["n0NT","n01M","n0NS","n0NU"][rank-1])[0];
  assert(boar?.controllable&&boar.ownerActor===hero.actor);
  assert.equal(boar.expires,second+1200);
  assert.equal(match.stats(boar).max,rank*15);
  assert.equal(hero.cooldowns[2],at+800);
  assert.equal(hero.cooldowns[5],second+800);
  send(match,hero.actor,"unitAttack",{unit:boar.id,target:target.id});
  for(let frame=0;frame<32&&!match.effects.some(value=>value.source===boar.id);frame++)match.advance();
  const missile=match.effects.find(value=>value.source===boar.id);
  assert(missile);
  assert.equal(missile.projectile.model,match.blueprint(boar).projectile);
  match.clearOrder(boar);
  boar.idleAggro=false;
  replay(match,missile.at-match.frame);
  assert.deepEqual(slowModifiers(target,match.frame),{attack:1000*rank,movement:[1000*rank]});
  assert(heroVisuals(match).some(value=>value.model===data.abilities.A2U5.art.model&&value.target===target.id));
  assert(match.frame<at+80);
  replay(match,at+80-match.frame);
  assert(!isInvisible(match,hawk));
  replay(match,1);
  assert.equal(isInvisible(match,hawk),rank>=3);
  replay(match,missile.at+59-match.frame);
  assert(hasUnitAbility(match,target,"B06Z"));
  replay(match,1);
  assert(!hasUnitAbility(match,target,"B06Z"));
  send(match,hero.actor,"unitMove",{unit:hawk.id,x:-430,y:832});
  replay(match,3);
  assert(!isInvisible(match,hawk));
  assert(hawk.x>hero.x);
  if(rank===4){
   clearAbilityCooldown(hero,2,0);
   cast(match,hero,2);
   assert.equal(summoned(match,"n0NW").length,2);
   hero.hp=0;
   hero.respawn=match.frame+2000;
   match.advance(at+1198-match.frame);
   replay(match,1);
   assert(hawk.hp>0);
   replay(match,1);
   assert.equal(hawk.hp,0);
   assert.equal(summoned(match,"n0NW").length,1);
  }
  report.ranks.push({callOfTheWild:rank,hawk:hawk.key,boar:boar.key});
 }
 report.cases.push("I43-eight-model-profiles-BTLF-controlled-flight-and-boar-Aven-attack-stationary-UU2-fade-movement-break-and-overlap");
 for(let rank=1;rank<=3;rank++){
  for(const enhanced of [false,true]){
   const {match,hero,target,ally}=fixture([0,0,0,rank]);
   if(enhanced){
    hero.inventory[0]=match.itemRules.newEntry("I0O0",0);
    match.syncInventory(hero);
    assert.equal(match.rank(hero,3).nativeAbility,"A289");
    assert.equal(match.rank(hero,3).castRange,950);
   }
   const side=match.hero(6),edge=match.hero(7),outside=match.hero(8),far=match.hero(9);
   Object.assign(side,{x:hero.x+250*fixed,y:hero.y+80*fixed});
   Object.assign(edge,{x:hero.x+250*fixed,y:hero.y+325*fixed});
   Object.assign(outside,{x:edge.x,y:edge.y+1});
   Object.assign(far,{x:hero.x+850*fixed,y:hero.y+100*fixed});
   const origin=[side.x,side.y],primary=[target.x,target.y],raw=(150+50*rank)*100;
   const at=cast(match,hero,3,target);
   assert.equal(hero.cooldowns[3],at+(enhanced?45:85-rank*5)*20);
   assert.equal(summoned(match,"o00Y").length,enhanced?4:3);
   assert.equal(side.hp,side.maxHp-raw*75/100);
   assert.equal(edge.hp,edge.maxHp-raw*75/100);
   assert.equal(outside.hp,outside.maxHp);
   assert.equal(far.hp,far.maxHp-(enhanced?raw*75/100:0));
   assert.equal(ally.hp,ally.maxHp);
   assert.equal(target.hp,target.maxHp);
   assert.deepEqual(slowModifiers(side,match.frame),{attack:5000,movement:[5000]});
   assert.deepEqual(slowModifiers(edge,match.frame),{attack:0,movement:[]});
   replay(match,1);
   assert.equal(target.hp,target.maxHp-raw*75/100);
   assert.equal(target.stunUntil,match.frame+50+10*rank);
   assert.equal(target.stunBuff,"BPSE");
   assert(side.y>origin[1]);
   replay(match,12);
   assert.deepEqual([target.x,target.y],primary);
   assert(match.events.some(event=>event.kind==="beastmasterPushEnd"&&event.steps===20&&event.sourceAtMs===at*50+630));
   assert.equal(match.events.filter(event=>event.kind==="beastmasterRoarSide"&&event.target===side.id).length,1);
   replay(match,at+(rank+1)*20-match.frame);
   assert(!hasUnitAbility(match,side,"B06Q"));
   assert.equal(summoned(match,"o00Y").length,0);
  }
  report.ranks.push({primalRoar:rank});
 }
 {
  const {match,hero,target}=fixture([0,0,0,3]);
  target.buffs=["B0BI"];
  cast(match,hero,3,target);
  replay(match,15);
  assert.equal(target.hp,target.maxHp);
  assert.equal(target.stunUntil,0);
  assert.equal(summoned(match,"o00Y").length,0);
  assert(match.events.some(value=>value.kind==="spellBlock"));
 }
 report.cases.push("AHtb-BPSE-caster-wave-overlap-325-vs-300-primary-exclusion-20-side-steps-and-Scepter-950");
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
