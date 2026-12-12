import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint,ticks}from "../shared/combat-rules.mjs";
import {heroKit,heroVisuals}from "../shared/hero-kits/registry.mjs";
import {fixed}from "../shared/navigation.mjs";
import {autocastState}from "../shared/ability-commands.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";
import {slowModifiers}from "../shared/skill-modifiers.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/enchantress/",base);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Registered Enchantress original ability ranks and Scepter on actual ten-seat Match with compact input and checkpoint replay",ruleVersion,nativeRuntimeObserved:false,maxOperationBytes:0,replayFrames:0,cases:[],ranks:[]};
try{
 assert(heroes.includes("enchantress")&&heroKit("enchantress"),"Enchantress is not registered");
 const bytes=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base)),data=JSON.parse(bytes);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const spec=data.heroes.enchantress;
 assert.equal(spec.id,"Emoo");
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
  for(const [actor,key]of ["sven","lich","warlock","crystalMaiden","enchantress","sniper","axe","tinker","lion","lina"].entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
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
  const peer=new DotaMatch(grid,data,"duel",layout);
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let i=0;i<frames;i++){
   match.advance();peer.advance();
   assert.equal(peer.checksum(),match.checksum());
   report.replayFrames++;
  }
 }
 {
  const {match,hero}=fixture();
  for(const slot of [0,1,2,3])for(let rank=1;rank<=(slot===3?3:4);rank++){
   send(match,hero.actor,"learn",{arg:slot});
   assert.equal(hero.skills[slot],rank);
  }
  assert.equal(hero.points,0);
  assert(["Aiushtha","Bambi"].includes(hero.properName));
  assert.equal(match.canCast(hero,0),false);
  assert.equal(match.stats(hero).range,550);
  assert.deepEqual(autocastState(match,hero,1),{enabled:false});
  assert.deepEqual(autocastState(match,hero,3),{enabled:false});
  report.cases.push("original-Emoo-fifth-seat-15-learning-ranks-autocast-off-and-550-range");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0]);
  const before=match.stats(target).interval;
  send(match,target.actor,"attack",{target:hero.id});
  const proxy=[...match.units.values()].find(unit=>unit.key==="e00E"&&unit.ability==="A0B0");
  assert(proxy?.hidden&&proxy.pathingDisabled&&proxy.invulnerable);
  assert.deepEqual([proxy.x,proxy.y,proxy.expires],[target.x,target.y,match.frame+400]);
  assert(hasUnitAbility(match,target,"B043"));
  assert.equal(slowModifiers(target,match.frame).attack,rank*3000);
  assert(match.stats(target).interval>before);
  assert(heroVisuals(match).some(value=>value.model===data.abilities.A0DW.art.model&&value.target===target.id));
  send(match,target.actor,"stop");
  target.idleAggro=false;
  replay(match,78);
  assert.equal(proxy.idleAggro,false);
  assert.equal(proxy.nextAttack,0);
  assert.equal(target.hp,target.maxHp);
  assert(hasUnitAbility(match,target,"B043"));
  match.advance();
  assert(!hasUnitAbility(match,target,"B043"));
  assert.equal(match.stats(target).interval,before);
  report.ranks.push({untouchable:rank});
 }
 {
  const {match,hero}=fixture([4,0,0,0]),caster=match.hero(8);
  Object.assign(caster,{x:hero.x+400*fixed,y:hero.y,skills:[0,1,0,0]});
  match.vision.update(match,true);
  cast(match,caster,1,hero);
  assert.equal(slowModifiers(caster,match.frame).attack,12000);
  assert.equal(slowModifiers(hero,match.frame).attack,0);
 }
 {
  const {match,hero,target}=fixture([2,0,0,0]);
  send(match,target.actor,"attack",{target:hero.id});
  send(match,target.actor,"stop");
  target.idleAggro=false;
  match.advance(50);
  target.nextAttack=match.frame;
  send(match,target.actor,"attack",{target:hero.id});
  send(match,target.actor,"stop");
  target.idleAggro=false;
  replay(match,35);
  assert.equal(slowModifiers(target,match.frame).attack,6000);
  assert.equal(target.skillState.slows.filter(entry=>entry.buff==="B043").length,1);
  target.magicImmune=true;
  match.advance();
  assert(!hasUnitAbility(match,target,"B043"));
 }
 report.cases.push("attack-start-cancel-and-targeted-spell-trigger-source-slow-expiry");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture([0,rank,0,0]);
  assert(!match.canCast(hero,1,ally));
  for(const key of ["magicImmune","ancient","mechanical","invulnerable"]){
   target[key]=true;
   assert(!match.canCast(hero,1,target));
   delete target[key];
  }
  const before=match.stats(target).speed;
  cast(match,hero,1,target);
  assert.equal(target.kind,"hero");
  assert.deepEqual(slowModifiers(target,match.frame).movement,[1000+1000*rank]);
  assert(match.stats(target).speed<before);
  assert(heroVisuals(match).some(value=>value.model===data.abilities.A0DX.art.model&&value.target===target.id));
  replay(match,109);
  assert(hasUnitAbility(match,target,"Bslo"));
  match.advance();
  assert(!hasUnitAbility(match,target,"Bslo"));
  report.ranks.push({enchant:rank});
 }
 {
  const {match,hero,target}=fixture([0,1,0,0]);
  target.buffs=["B0BI"];
  cast(match,hero,1,target);
  assert(match.events.some(event=>event.kind==="spellBlock"));
  assert(!hasUnitAbility(match,target,"Bslo"));
 }
 {
  const {match,hero,target}=fixture([0,1,0,0]);
  send(match,hero.actor,"autocastOn",{arg:1});
  assert.deepEqual(autocastState(match,hero,1),{enabled:true});
  match.advance(10);
  assert(!hasUnitAbility(match,target,"Bslo"));
  match.clearOrder(hero);
  replay(match,10);
  assert(hasUnitAbility(match,target,"Bslo"));
  send(match,hero.actor,"autocastOff",{arg:1});
  assert.deepEqual(autocastState(match,hero,1),{enabled:false});
 }
 report.cases.push("Aslo-friend-enemy-hero-immunity-block-class-duration-and-idle-autocast");
 {
  const {match,hero}=fixture([0,1,0,0]);
  match.spawnWave();
  const unit=[...match.units.values()].find(value=>value.hp>0&&value.kind==="creep"&&value.team!==hero.team&&value.role==="melee");
  Object.assign(unit,{x:hero.x+240*fixed,y:hero.y,idleAggro:false,nextPath:match.frame+100});
  match.vision.update(match,true);
  const id=unit.id,before=unit.hp,model=match.blueprint(unit).model;
  const at=cast(match,hero,1,unit);
  assert.equal(match.units.get(id),unit);
  assert.equal(unit.kind,"summoned");
  assert.equal(unit.hp,before);
  assert.equal(match.blueprint(unit).model,model);
  assert.deepEqual([unit.team,unit.ownerActor,unit.ownerHeroId,unit.playerColor],[hero.team,hero.actor,hero.id,hero.playerColor]);
  assert.equal(unit.expires,at+1600);
  assert(["Bslo","BTLF","Aeth","A12G"].every(code=>hasUnitAbility(match,unit,code)));
  assert(!submit(match,0,"unitMove",{unit:id,x:-400,y:832}));
  send(match,hero.actor,"unitMove",{unit:id,x:-400,y:832});
  assert.equal(unit.order.type,"move");
  assert(!hasUnitAbility(match,unit,"Bslo"));
  hero.hp=0;
  hero.respawn=match.frame+3000;
  replay(match,10);
  assert(unit.hp>0);
 }
 {
  const {match,hero}=fixture([0,1,0,0]);
  match.neutralEvents(match.neutrals.spawnCamps(0,[...match.units.values()]));
  const unit=[...match.units.values()].find(value=>value.kind==="neutral"&&value.maxMana>0&&match.blueprint(value).unitTypes.length===0);
  Object.assign(unit,{mana:0,x:hero.x+250*fixed,y:hero.y,idleAggro:false});
  match.vision.update(match,true);
  const record=match.neutrals.state.units.find(value=>value.id===unit.id),hits=hero.lastHits;
  assert(record.alive);
  cast(match,hero,1,unit);
  assert(!record.alive);
  assert.equal(unit.mana,unit.maxMana);
  assert.equal(unit.ownerActor,hero.actor);
  assert.equal(hero.lastHits,hits);
  send(match,hero.actor,"unitMove",{unit:unit.id,x:-5400,y:-5100});
  match.advance(1578);
  assert(unit.hp>0);
  replay(match,20);
  assert(unit.hp>0);
  replay(match,1);
  assert.equal(unit.hp,0);
  assert.equal(hero.lastHits,hits);
  assert(!match.events.some(event=>event.kind==="neutral-reward"&&event.id===unit.id));
 }
 report.cases.push("FK3-live-lane-and-neutral-identity-permissions-color-timed-life-mana-and-no-bounty");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture([0,0,rank,0]);
  const outside=match.hero(1),marked=match.hero(2);
  Object.assign(ally,{x:hero.x+300*fixed,y:hero.y,hp:30000});
  Object.assign(outside,{x:ally.x+1,y:hero.y,hp:30000});
  Object.assign(marked,{x:hero.x+100*fixed,y:hero.y,hp:30000,buffs:["A04R"]});
  target.hp=30000;
  const count=1+rank*2,wisps=()=>[...match.units.values()].filter(unit=>unit.key==="u00I"&&unit.hp>0&&unit.ownerHeroId===hero.id);
  const begin=cast(match,hero,2);
  assert.equal(wisps().length,1);
  replay(match,19);
  assert.equal(wisps().length,count);
  assert(wisps().every(unit=>!unit.controllable&&unit.pathingDisabled&&unit.idleAggro===false&&hasUnitAbility(match,unit,"Aloc")));
  assert(wisps().some(unit=>unit.x!==hero.x||unit.y!==hero.y));
  assert(!match.events.some(event=>event.kind==="attendantHeal"));
  for(let number=1;number<=11;number++){
   replay(match,number===1?1:20);
   assert.equal(match.frame,begin+number*20);
   const events=match.events.filter(event=>event.kind==="attendantHeal"&&event.frame===match.frame);
   assert.equal(events.length,count);
   assert(events.every(event=>event.amount===1000&&event.target===ally.id));
  }
  replay(match,20);
  assert(!match.events.some(event=>event.kind==="attendantHeal"&&event.frame===match.frame));
  assert.equal(wisps().length,0);
  report.ranks.push({attendants:rank,pulses:11,wisps:count});
 }
 {
  const {match,hero,ally}=fixture([0,0,1,0]);
  cast(match,hero,2);
  replay(match,19);
  ally.hp=ally.maxHp-1;
  match.advance();
  const events=match.events.filter(value=>value.kind==="attendantHeal");
  assert.equal(events.length,1);
  assert.equal(events[0].amount,1);
  hero.hp=0;
  hero.respawn=match.frame+300;
  ally.hp-=30000;
  replay(match,20);
  assert.equal(match.events.filter(value=>value.kind==="attendantHeal"&&value.frame===match.frame).length,3);
 }
 report.cases.push("AUls-wisp-release-and-11-FB3-pulses-per-wisp-300-inclusive-fixed256-boundary-and-reselection");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture();
  for(let i=0;i<rank;i++)send(match,hero.actor,"learn",{arg:3});
  hero.nextAttack=match.frame;
  cast(match,hero,3,target);
  const shot=match.effects.find(hit=>hit.source===hero.id&&hit.kind==="attack");
  assert(shot?.attackAbility?.costPaid&&shot.attackAbility.manual);
  assert.equal(shot.projectile.model,data.abilities.A0DY.projectile.model);
  assert.deepEqual([shot.projectile.speed,shot.projectile.arcBasisPoints],[1500,5300]);
  const distance=rank===3?2600:400;
  target.x=hero.x+distance*fixed;
  const before=target.hp;
  replay(match,shot.at-match.frame);
  const events=match.events.filter(event=>event.kind==="impetus");
  assert.equal(events.length,1);
  const expected=(10+5*rank)*Math.min(2500,distance);
  assert.equal(events[0].amount,expected);
  assert.equal(events[0].text,"+"+String(Math.floor(expected/100)));
  assert.deepEqual(events[0].floatingText.colorRgba,[3,216,216,216]);
  const visual=heroVisuals(match).find(entry=>entry.target===target.id&&entry.model===data.abilities.A0DY.art.model);
  assert.equal(visual.attachment,data.abilities.A0DY.art.attachment);
  assert.equal(visual.elapsedMs,0);
  replay(match,2);
  assert.equal(heroVisuals(match).find(entry=>entry.key===visual.key).elapsedMs,100);
  assert(before-target.hp>expected);
  assert(!hasUnitAbility(match,target,"B03U"));
  report.ranks.push({impetus:rank,distance,bonusHundredths:expected});
 }
 {
  const {match,hero,target}=fixture();
  send(match,hero.actor,"learn",{arg:3});
  hero.nextAttack=match.frame;
  cast(match,hero,3,target);
  send(match,hero.actor,"learn",{arg:3});
  replay(match,10);
  assert(match.events.some(value=>value.kind==="impetus"&&value.amount===6000));
 }
 for(const reason of ["miss","disjoint","no-mana","off","illusion"]){
  const {match,hero,target}=fixture();
  send(match,hero.actor,"learn",{arg:3});
  send(match,hero.actor,"autocastOn",{arg:3});
  assert.deepEqual(autocastState(match,hero,3),{enabled:true});
  if(reason==="off")send(match,hero.actor,"autocastOff",{arg:3});
  if(reason==="no-mana")hero.mana=0;
  if(reason==="illusion")hero.illusion=true;
  const start=hero.mana;
  hero.nextAttack=match.frame;
  send(match,hero.actor,"attack",{target:target.id});
  for(let i=0;i<20&&!match.effects.some(value=>value.source===hero.id);i++)match.advance();
  const shot=match.effects.find(value=>value.source===hero.id);
  assert(shot);
  assert.equal(start-hero.mana,["miss","disjoint"].includes(reason)?5500:0);
  match.clearOrder(hero);
  if(reason==="miss")shot.miss=true;
  if(reason==="disjoint")target.disjointGeneration++;
  replay(match,8);
  assert(!match.events.some(value=>value.kind==="impetus"));
 }
 {
  const {match,hero,target}=fixture();
  send(match,hero.actor,"learn",{arg:3});
  hero.inventory[0]=match.itemRules.newEntry("I0MP",0);
  match.syncInventory(hero);
  assert.equal(match.stats(hero).range,740);
  assert.equal(match.rank(hero,3).nativeAbility,"A1WB");
  assert.equal(match.rank(hero,3).castRange,740);
  target.x=hero.x+730*fixed;
  match.vision.update(match,true);
  send(match,hero.actor,"autocastOn",{arg:3});
  hero.nextAttack=match.frame;
  const mana=hero.mana;
  send(match,hero.actor,"attack",{target:target.id});
  for(let i=0;i<20&&!match.effects.some(value=>value.source===hero.id);i++)match.advance();
  assert(match.effects.some(value=>value.source===hero.id&&value.projectile.model===data.abilities.A0DY.projectile.model));
  assert.equal(mana-hero.mana,5500);
  match.clearOrder(hero);
  replay(match,15);
  assert.equal(match.events.filter(value=>value.kind==="impetus"&&value.amount===10950).length,1);
 }
 report.cases.push("manual-and-auto-Impetus-one-mana-charge-at-release-and-current-rank-distance-at-impact-Scepter-740");
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
