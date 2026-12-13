import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint,ticks}from "../shared/combat-rules.mjs";
import {heroKit,heroVisuals}from "../shared/hero-kits/registry.mjs";
import {fixed}from "../shared/navigation.mjs";
import {isRooted,isAttackDisabled}from "../shared/status.mjs";
import {spiritBearFor}from "../shared/bear-inventory.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";
import {clearAbilityCooldown}from "../shared/cooldowns.mjs";
import {speedModifiers}from "../shared/skill-modifiers.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/lone-druid/",base);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Registered Lone Druid, Synergy, Spirit Bear and True Form on actual ten-seat Match with compact input and checkpoint replay",ruleVersion,nativeRuntimeObserved:false,maxOperationBytes:0,replayFrames:0,cases:[],ranks:[]};
try{
 assert(heroes.includes("loneDruid")&&heroKit("loneDruid"),"Lone Druid is not registered");
 const bytes=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base)),data=JSON.parse(bytes);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const spec=data.heroes.loneDruid;
 assert.equal(spec.id,"N01O");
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
  for(const [actor,key]of ["sven","lich","warlock","crystalMaiden","loneDruid","sniper","axe","tinker","lion","lina"].entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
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
 function summon(match,hero){
  clearAbilityCooldown(hero,0,0);
  cast(match,hero,0);
  const bear=spiritBearFor(match,hero.actor);
  assert(bear?.controllable);
  bear.idleAggro=false;
  match.clearOrder(bear);
  return bear;
 }
 function seedFor(value){
  for(let seed=1;seed<10000;seed++)if(((Math.imul(seed,1664525)+1013904223)>>>0)%101===value)return seed;
  assert.fail("Missing attack roll seed");
 }
 {
  const {match,hero}=fixture();
  assert(!match.canCast(hero,5));
  for(const slot of [0,1,2,3])for(let rank=1;rank<=(slot===3?3:4);rank++){
   send(match,hero.actor,"learn",{arg:slot});
   assert.equal(hero.skills[slot],rank);
  }
  assert.equal(hero.points,0);
  assert.equal(hero.properName,"Syllabear");
  assert(!match.canCast(hero,2));
  assert.equal(match.stats(hero).range,550);
  assert.equal(match.stats(hero).projectile,900);
  assert.equal(match.rank(hero,1).nativeAbility,"A1EG");
  report.cases.push("N01O-15-learning-ranks-Syllabear-human-weapon-and-engineering-replacements");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0]),bear=summon(match,hero);
  assert.equal(bear.key,["n004","n018","n01C","n01G"][rank-1]);
  assert.equal(bear.hp,[140000,180000,230000,270000][rank-1]);
  assert.equal(bear.maxMana,30000);
  assert.equal(bear.expires,0);
  assert.equal(bear.ownerActor,4);
  assert.equal(bear.playerColor,hero.playerColor);
  assert.equal(match.stats(bear).min,28);
  assert.equal(match.stats(bear).max,38);
  assert.equal(match.stats(bear).speed,[320,320,330,340][rank-1]);
  assert(!submit(match,0,"unitMove",{unit:bear.id,x:-540,y:832}));
  send(match,hero.actor,"unitMove",{unit:bear.id,x:-550,y:832});
  replay(match,6);
  assert(bear.x>hero.x);
  const raw=match.damage(target,bear,10000,"magic");
  assert.equal(raw,rank===4?6700:10000);
  assert(!match.canCast(hero,0));
  clearAbilityCooldown(hero,0,0);
  assert(!match.canCast(hero,0));
  replay(match,60);
  assert(!match.canCast(hero,0));
  replay(match,4);
  assert(match.canCast(hero,0));
  const renewed=summon(match,hero);
  assert.equal(bear.id,renewed.id);
  assert.equal(renewed.hp,renewed.maxHp);
  assert(Math.abs(renewed.x-hero.x)<=100*fixed);
  report.ranks.push({summon:rank,unit:bear.key});
 }
 {
  const {match,hero}=fixture();
  send(match,hero.actor,"learn",{arg:0});
  let bear=summon(match,hero);
  for(let rank=2;rank<=4;rank++){
   bear.hp=bear.maxHp/2;
   const old=bear,x=bear.x,y=bear.y;
   send(match,hero.actor,"learn",{arg:0});
   bear=spiritBearFor(match,hero.actor);
   assert.notEqual(old.id,bear.id);
   assert(old.hidden&&old.hp===0);
   assert.equal(bear.hp,bear.maxHp/2);
   assert.deepEqual([bear.x,bear.y],[x,y]);
   assert(!submit(match,hero.actor,"unitMove",{unit:old.id,x:-400,y:800}));
   replay(match,4);
  }
 }
 report.cases.push("TW3-one-bear-heal-and-return-T33-damage-lock-and-TE3-preserves-life-ratio");
 {
  const {match,hero,target}=fixture([2,0,0,0]),bear=summon(match,hero);
  assert.equal(match.ownedAbility(hero.actor,bear.id).abilityId,"A0A7");
  assert(!submit(match,0,"unitAbilityOrder",{unit:bear.id,arg:0}));
  for(const raw of [199,200]){
   match.damage(target,bear,raw,"pure");
   assert.equal(match.ownedAbility(hero.actor,bear.id).abilityId,"A0A7");
  }
  match.damage(target,bear,201,"pure");
  assert.equal(match.ownedAbility(hero.actor,bear.id),null);
  assert(!submit(match,hero.actor,"unitAbilityOrder",{unit:bear.id,arg:0}));
  replay(match,60);
  assert.equal(match.ownedAbility(hero.actor,bear.id),null);
  replay(match,4);
  Object.assign(bear,worldPoint(1900,1500));
  send(match,hero.actor,"unitAbilityOrder",{unit:bear.id,arg:0});
  assert(Math.abs(bear.x-hero.x)<=50*fixed&&Math.abs(bear.y-hero.y)<=50*fixed);
  const cooldown=match.ownedAbilities(hero.actor,bear.id).find(value=>value.abilityId==="A0A7");
  assert.equal(cooldown?.until,match.frame+100);
  assert.equal(match.ownedAbility(hero.actor,bear.id),null);
  assert.equal(heroKit("loneDruid").ownedAbility(match,hero,bear),null);
  assert.equal(bear.skillState.cooldowns[0].untilFrame,cooldown.until);
  const where=[bear.x,bear.y];
  send(match,hero.actor,"unitAbilityOrder",{unit:bear.id,arg:0});
  assert.deepEqual([bear.x,bear.y],where);
  assert(match.events.some(event=>event.kind==="rejected"&&event.type==="unitAbilityOrder"&&event.frame===match.frame));
  replay(match,99);
  assert.equal(match.ownedAbility(hero.actor,bear.id).abilityId,"A0A7");
 }
 report.cases.push("Return-owned-unit-command-damage-threshold-200-hundredths-strict-3s-and-five-second-cooldown");
 for(let rank=1;rank<=4;rank++){
  for(let synergy=0;synergy<=4;synergy++){
   const {match,hero}=fixture([4,rank,synergy,0]),bear=summon(match,hero);
   assert.equal(match.stats(bear).min,28+10*synergy);
   assert.equal(match.stats(bear).speed,340+10*synergy);
   const at=cast(match,hero,1);
   assert.equal(match.rank(hero,1).nativeAbility,["A1EF","A1EE","A1EH","A1EI","A1EG"][synergy]);
   for(const unit of [hero,bear]){
    assert(hasUnitAbility(match,unit,"B016"));
    assert.deepEqual(speedModifiers(unit,match.frame),{attack:rank*1000,move:rank*500});
    assert.equal(unit.skillState.speedBonuses.find(value=>value.buff==="B016").until,at+(synergy+1)*200);
    assert.equal(match.stats(unit).modelScaleBasisPoints,12000+1000*rank);
   }
   assert.equal(heroVisuals(match).filter(row=>row.model.includes("bloodlust")).length,4);
   replay(match,5);
   if(rank===1&&synergy===0){
    replay(match,194);
    assert(hasUnitAbility(match,bear,"B016"));
    match.advance();
    assert(!hasUnitAbility(match,bear,"B016"));
    assert(!hasUnitAbility(match,hero,"B016"));
   }
  }
  report.ranks.push({rabid:rank,synergyProfiles:5});
 }
 {
  const {match,hero}=fixture([3,0,0,0]),bear=summon(match,hero);
  for(let i=1;i<=4;i++){
   send(match,hero.actor,"learn",{arg:2});
   assert.equal(match.stats(bear).max,38+i*10);
   assert.equal(match.stats(bear).speed,330+i*10);
   report.ranks.push({synergy:i});
  }
 }
 report.cases.push("20-Rabid-by-Synergy-combinations-two-targets-10-through-50-seconds-and-R000");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,ally}=fixture([4,0,2,rank]),bear=summon(match,hero),baseStats=match.stats(hero);
  const morphBegin=match.frame;
  const at=cast(match,hero,3);
  assert.equal(at-morphBegin,1+ticks(500));
  assert.equal(hero.animationOverride.sequence,"morph");
  assert(!match.canCast(hero,5));
  replay(match,39);
  assert.equal(match.stats(hero).range,550);
  match.advance();
  assert.equal(match.frame,at+40);
  const formed=match.stats(hero);
  assert.equal(match.blueprint(hero).id,["N013","N014","N015"][rank-1]);
  assert(match.blueprint(hero).animationProperties.includes("alternate"));
  assert.equal(formed.range,128);
  assert.equal(formed.speed,280);
  assert.equal(formed.projectile,0);
  assert.equal(formed.hp-baseStats.hp,[25000,40000,60000][rank-1]+20000);
  assert.equal(formed.armor100-baseStats.armor100,(2+2*rank)*100);
  assert.equal(formed.AGI,baseStats.AGI);
  assert(match.canCast(hero,5));
  const bearStats=match.stats(bear);
  Object.assign(bear,{x:hero.x+1000*fixed,y:hero.y});
  const cryBegin=match.frame;
  const cryAt=cast(match,hero,5);
  assert.equal(cryAt-cryBegin,1+ticks(300));
  assert.equal(match.stats(hero).min-formed.min,25+25*rank);
  assert.equal(match.stats(bear).max-bearStats.max,25+25*rank);
  assert.equal(match.stats(bear).armor100-bearStats.armor100,500*rank);
  assert(!hasUnitAbility(match,ally,"B019"));
  assert(heroVisuals(match).some(value=>value.target===bear.id&&value.model.includes("roartarget")));
  replay(match,119);
  assert(hasUnitAbility(match,bear,"B019"));
  match.advance();
  assert(!hasUnitAbility(match,bear,"B019"));
  cast(match,hero,3);
  replay(match,40);
  assert.equal(match.blueprint(hero).id,"N01O");
  assert.equal(match.stats(hero).hp,baseStats.hp);
  assert.equal(match.stats(hero).projectile,900);
  assert(!match.canCast(hero,5));
  report.ranks.push({trueForm:rank});
 }
 report.cases.push("Abrf-two-second-morph-three-forms-Battle-Cry-both-units-1000-range-R001-and-reverse");
 for(const [gap,roll,expected]of [[1100*fixed,19,false],[1100*fixed-1,20,false],[1100*fixed-1,19,true]]){
  const {match,hero,target}=fixture([4,0,0,0]),bear=summon(match,hero);
  Object.assign(bear,{x:hero.x+gap,y:hero.y});
  Object.assign(target,{x:bear.x+70*fixed,y:bear.y});
  match.vision.update(match,true);
  match.seed=seedFor(roll);
  send(match,hero.actor,"unitAttack",{unit:bear.id,target:target.id});
  if(gap===1100*fixed){
   assert(!bear.windup);
   assert.equal(bear.order,null);
  }else assert(bear.windup);
  bear.idleAggro=false;
  replay(match,12);
  match.clearOrder(bear);
  assert.equal(isRooted(match,target),expected);
  if(expected){
   assert(isAttackDisabled(match,target));
   assert(hasUnitAbility(match,target,"B0C1"));
   assert.equal(bear.skillState.nativeIntegers[4343],1);
   replay(match,60);
   assert(!isRooted(match,target));
   const hits=match.events.filter(event=>event.kind==="spiritBearEntangleDamage");
   assert(hits.length>=5&&hits.length<=6);
   assert(hits.every(event=>event.damageHundredths===3000&&event.source===hero.id));
   replay(match,40);
   assert.equal(bear.skillState.nativeIntegers[4343],2);
  }
 }
 {
  const {match,hero}=fixture([4,0,0,0]),bear=summon(match,hero);
  const tower=match.structures.find(unit=>unit.team!==hero.team&&unit.role==="tower");
  tower.hp=tower.maxHp;
  tower.invulnerable=false;
  tower.idleAggro=false;
  Object.assign(tower,{x:hero.x+140*fixed,y:hero.y});
  const hit=match.launchAttack(bear,tower);
  assert.equal(hit.amount,Math.round(hit.spiritBearBaseDamage*14000/10000));
 }
 report.cases.push("TQ3-strict-1100-and-roll-19-vs-20-TR3-TT3-TN3-T83-pulses-and-A0AH-Demolish");
 for(const xp of [0,24,25,26,10000]){
  const {match,hero,target}=fixture([4,0,0,0]),bear=summon(match,hero);
  hero.xp=xp;
  const hp=hero.hp,gold=target.gold,level=hero.level,before=match.eventId;
  match.damage(target,bear,bear.hp,"pure");
  assert.equal(hero.xp,xp);
  assert.equal(hero.level,level);
  const recent=match.events.filter(e=>e.n>before);
  assert.equal(recent.find(e=>e.kind==="spiritBearDeath")?.xpLoss,0);
  assert(!recent.some(e=>e.kind==="level"&&e.source===hero.id));
  assert.equal(hero.hp,hp-Math.floor(hero.maxHp/10));
  assert.equal(target.gold,gold+300);
  assert.equal(spiritBearFor(match,4),null);
  const next=summon(match,hero);
  match.damage(target,hero,hero.hp,"pure");
  assert.equal(next.hp,0);
  assert.equal(spiritBearFor(match,4),null);
  replay(match,4);
 }
 report.cases.push("RO3-owner-life-experience-and-bear-300-gold-TM3-owner-death-cleanup");
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
