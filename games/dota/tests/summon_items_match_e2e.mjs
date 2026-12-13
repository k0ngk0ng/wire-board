import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint,ticks}from "../shared/combat-rules.mjs";
import {fixed}from "../shared/navigation.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";
import {speedModifiers}from "../shared/skill-modifiers.mjs";
import {detectedTo}from "../shared/detection.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/summon-items/",base);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Original seven item actions through controlled ten-seat Match and compact item and unit operations",ruleVersion,nativeRuntimeObserved:false,maxOperationBytes:0,replayFrames:0,cases:[]};
try{
 const {summonItems}=await import("../shared/summon-items.mjs");
 const raw=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base));
 const data=JSON.parse(raw),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 report.combatSha256=createHash("sha256").update(raw).digest("hex");
 report.heroCount=Object.keys(data.heroes).length;
 const layout={playerTeams:[0,0,0,0,0,1,1,1,1,1]};
 function submit(match,actor,type,fields={}){
  const payload=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,payload.byteLength);
  return match.apply(decodeOperation(payload));
 }
 function send(match,actor,type,fields={}){
  assert(submit(match,actor,type,fields));
  match.advance();
 }
 function fixture(reverse=false,easy=false){
  const match=new DotaMatch(grid,data,"duel",{...layout,easy});
  for(const [actor,key]of ["sven","lich","warlock","crystalMaiden","sniper","lina","axe","tinker","lion","tiny"].entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const player of match.players){
   Object.assign(player,{level:18,points:17,skills:[0,0,0,0],idleAggro:false,nextAttack:100000,order:{type:"hold"}});
   match.updateVitals(player);
   player.mana=player.maxMana=200000;
   player.hp=player.maxHp=2000000;
  }
  const hero=match.hero(reverse?5:4),target=match.hero(reverse?4:5),ally=match.hero(reverse?9:0);
  Object.assign(hero,worldPoint(-960,832),{facing:0});
  Object.assign(target,worldPoint(-760,832));
  Object.assign(ally,worldPoint(-860,832));
  match.vision.update(match,true);
  return {match,hero,target,ally};
 }
 function equip(match,hero,slot,id){
  hero.inventory[slot]=match.itemRules.newEntry(id,(match.frame-match.started)*50);
  match.syncInventory(hero);
 }
 function use(match,hero,slot,target=null){
  const entry=hero.inventory[slot],active=data.itemCatalog[entry.id].active,initial=hero.mana;
  assert(active,entry.id);
  send(match,hero.actor,target?"useTarget":"use",{arg:slot,target:target?.id??0});
  assert.equal(initial-hero.mana,active.manaCostHundredths);
  assert.equal(hero.itemCooldowns[data.itemCatalog[entry.id].cooldownGroup],(match.frame-match.started)*50+active.cooldownMs);
  return match.frame;
 }
 function neutral(match,hero,key,offset=250){
  const row=match.neutrals.unit(key,[hero.x/fixed+offset,hero.y/fixed],"camp",match.neutrals.camps.camps[0].id,0);
  match.neutralEvents([{type:"neutral-spawn",units:[row]}]);
  const unit=[...match.units.values()].find(value=>value.token===row.token);
  unit.idleAggro=false;
  match.vision.update(match,true);
  return unit;
 }
 function owned(match,hero,code){
  return [...match.units.values()].filter(unit=>unit.kind==="summoned"&&unit.hp>0&&unit.ownerActor===hero.actor&&(!code||unit.key===code));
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
 function pickup(match,hero,unit,itemId){
  const entry=match.itemRules.newEntry(itemId,0),drop={id:match.nextId++,itemId,charges:entry.charges,owner:hero.id,x:unit.x+12*fixed,y:unit.y};
  match.drops.push(drop);
  assert(summonItems.pickupAllowed(match,unit,drop.id));
  assert(!submit(match,hero.actor===4?5:4,"unitPickup",{unit:unit.id,target:drop.id}));
  send(match,hero.actor,"unitPickup",{unit:unit.id,target:drop.id});
  assert(!match.drops.some(value=>value.id===drop.id));
  return drop;
 }
 function command(match,hero,unit,abilityId,target=null){
  const descriptor=match.ownedAbilities(hero.actor,unit.id).find(value=>value.abilityId===abilityId);
  assert(descriptor,abilityId);
  send(match,hero.actor,target?"unitAbilityTarget":"unitAbilityOrder",{unit:unit.id,arg:descriptor.command,target:target?.id??0});
  return descriptor;
 }
 for(const easy of [false,true]){
  const {match,hero,target,ally}=fixture(false,easy);
  equip(match,hero,0,"I06D");
  const n=neutral(match,hero,"ncnk"),high=neutral(match,hero,"nbwm",350);
  for(const invalid of [hero,target,ally,high]){
   const before=hero.mana;
   send(match,hero.actor,"useTarget",{arg:0,target:invalid.id});
   assert.equal(hero.mana,before);
   assert(!hero.itemCooldowns.A28Y);
  }
  const xp=hero.xp,gold=hero.gold,baseline=ally.gold,lastHits=hero.lastHits,at=use(match,hero,0,n);
  assert(n.hp>0);
  assert(summonItems.visuals(match).some(value=>value.model===data.itemCatalog.I06D.active.projectile.model));
  replay(match,6);
  assert(n.hp>0);
  replay(match,2);
  assert.equal(n.hp,0);
  assert.equal(ally.gold-baseline,easy?2:1);
  assert.equal(hero.gold-gold-(ally.gold-baseline),190);
  assert.equal(hero.xp-xp,297);
  assert.equal(hero.lastHits,lastHits);
  assert(!match.neutrals.state.units.find(value=>value.id===n.id).alive);
  assert.equal(match.events.filter(value=>value.kind==="midasGold"&&value.target===n.id&&value.text==="+190"&&value.recipient===hero.id&&value.amount===190).length,1);
  assert(summonItems.visuals(match).some(value=>value.model===data.itemCatalog.I06D.active.art.model));
  assert.equal(hero.itemCooldowns.A28Y,(at-match.started)*50+100000);
  report.cases.push("A28Y-flight-SQI-level-five-190-gold-297-XP-one-no-reward-kill-and-camp-detach");
 }
 {
  const {match,hero,target,ally}=fixture();
  equip(match,hero,0,"I06D");
  const n=neutral(match,hero,"ncen"),gold=hero.gold,baseline=ally.gold;
  use(match,hero,0,n);
  match.damage(target,n,n.hp,"pure");
  replay(match,10);
  assert.equal(hero.gold-gold,ally.gold-baseline);
  assert(!match.events.some(value=>value.kind==="midasGold"));
  report.cases.push("N4O-other-killer-before-impact-no-duplicate-bounty");
 }
 {
  const {match,hero,target,ally}=fixture();
  equip(match,hero,0,"I08T");
  const first=neutral(match,hero,"ncnk"),second=neutral(match,hero,"ndtw",400);
  first.mana=1;
  const hp=first.maxHp;
  use(match,hero,0,first);
  assert.equal(first.kind,"summoned");
  assert.equal(first.maxHp,hp+50000);
  assert.equal(first.mana,first.maxMana);
  assert.equal(first.ownerActor,hero.actor);
  assert.equal(first.playerColor,hero.playerColor);
  assert.equal(first.skillState.nativeIntegers[4323],1);
  assert(["Aeth","ACrk","A2YD"].every(code=>hasUnitAbility(match,first,code)));
  assert(!submit(match,ally.actor,"unitMove",{unit:first.id,x:-400,y:832}));
  send(match,hero.actor,"unitAttack",{unit:first.id,target:target.id});
  assert.equal(first.order.target,target.id);
  replay(match,3);
  hero.itemCooldowns.ACch=0;
  use(match,hero,0,second);
  assert.equal(first.hp,0);
  assert.equal(second.ownerActor,hero.actor);
  match.damage(target,hero,hero.hp,"pure");
  replay(match,2);
  assert(second.hp>0);
  report.cases.push("A2V4-single-controlled-neutral-bonus-life-mana-4323-replacement-and-owner-death");
 }
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture();
  const id=["I09T","I09X","I09Y"][rank-1],definition=data.itemCatalog[id].active;
  equip(match,hero,0,id);
  equip(match,hero,1,"I06D");
  equip(match,hero,2,"I08T");
  const at=use(match,hero,0),archer=owned(match,hero,definition.archer)[0],warrior=owned(match,hero,definition.warrior)[0];
  assert(archer&&warrior&&archer.id!==warrior.id);
  for(const unit of [archer,warrior]){
   match.clearOrder(unit);
   unit.idleAggro=false;
   assert.equal(unit.x,hero.x+50*fixed);
   assert.equal(unit.y,hero.y);
   assert.equal(unit.expires,at+800);
   assert.equal(unit.maxHp,20000*(1+rank));
   assert.equal(unit.ownerActor,hero.actor);
   assert(unit.controllable);
   assert.equal(unit.skillState.nativeIntegers[784],Buffer.from(match.blueprint(hero).id).readUInt32BE(0));
   assert.equal(match.damage(target,unit,1000,"magic"),800);
  }
  assert.equal(detectedTo(match,hero.team,target),rank===3);
  const sight=summonItems.visuals(match).filter(entry=>entry.target===warrior.id&&entry.attachment==="overhead"&&entry.model===data.summonedUnits.n006.trueSightEffect.model);
  assert.equal(sight.length,rank===3?1:0);
  send(match,hero.actor,"useTarget",{arg:1,target:warrior.id});
  assert(!hero.itemCooldowns.A28Y);
  const mana=target.mana;
  command(match,hero,archer,definition.burn.ability,target);
  assert.equal(speedModifiers(hero,match.frame).attack,300*rank);
  assert.equal(speedModifiers(warrior,match.frame).move,300*rank);
  replay(match,14);
  assert.equal(target.mana,mana);
  replay(match,1);
  assert.equal(mana-target.mana,(75+rank*50)*100);
  assert(summonItems.visuals(match).some(value=>value.kind==="lightning"&&value.type==="MBUR"));
  target.mana=target.maxMana;
  Object.assign(target,{x:warrior.x+90*fixed,y:warrior.y});
  warrior.nextAttack=match.frame;
  send(match,hero.actor,"unitAttack",{unit:warrior.id,target:target.id});
  const deadline=warrior.windup.at;
  replay(match,deadline-match.frame);
  assert.equal(target.maxMana-target.mana,rank*2500);
  assert(match.events.some(value=>value.kind==="necronomiconFeedback"&&value.bonusHundredths===rank*1500));
  const before=target.hp;
  match.damage(target,warrior,warrior.hp,"pure");
  assert(!summonItems.visuals(match).some(entry=>entry.target===warrior.id&&entry.model===data.summonedUnits.n006.trueSightEffect.model));
  assert.equal(before-target.hp,[550,675,800][rank-1]*75);
  match.damage(target,archer,archer.hp,"pure");
  replay(match,1);
  assert.equal(speedModifiers(hero,match.frame).attack,0);
  report.cases.push("Necronomicon-"+rank+"-pair-40s-20percent-resistance-true-sight-aura-R-MBUR-Feedback-and-Last-Will");
 }
 {
  const {match,hero,target,ally}=fixture();
  Object.assign(target,worldPoint(-540,832));
  Object.assign(ally,worldPoint(-1120,832));
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  equip(match,hero,0,"I09Y");
  use(match,hero,0);
  const [archer]=owned(match,hero,"n00K"),[warrior]=owned(match,hero,"n006");
  assert.equal(archer.x,warrior.x);
  assert.equal(archer.y,warrior.y);
  replay(match,15);
  assert.equal(warrior.target,target.id);
  assert(Math.hypot(archer.x-warrior.x,archer.y-warrior.y)>90*fixed);
  report.cases.push("Y7O-auto-attack-pursuit-separates-same-point-pair");
 }
 {
  const {match,hero}=fixture();
  equip(match,hero,0,"I09T");
  equip(match,hero,1,"I09Y");
  use(match,hero,0);
  const first=owned(match,hero);
  hero.itemCooldowns.A0HB=0;
  use(match,hero,1);
  assert(first.every(unit=>unit.hp===0));
  const next=owned(match,hero);
  assert.equal(next.length,2);
  for(const unit of next)unit.idleAggro=false;
  match.advance(798);
  replay(match,1);
  assert(next.every(unit=>unit.hp>0));
  replay(match,1);
  assert(next.every(unit=>unit.hp===0));
  assert(!match.events.some(value=>value.kind==="necronomiconLastWill"));
  report.cases.push("Y4O-old-pair-replaced-by-same-caster-type-40s-no-revenge-on-expiry");
 }
 for(const reverse of [false,true]){
  const {match,hero,ally}=fixture(reverse);
  equip(match,hero,0,"I05J");
  use(match,hero,0);
  const unit=owned(match,hero).find(value=>summonItems.isCourier(value));
  assert(unit&&unit.controllable&&unit.magicImmune);
  assert(!(data.itemCatalog.I05J.active.pendingMechanics??[]).some(note=>note.includes("require match integration")));
  assert(data.itemCatalog.I05J.active.unitPools[hero.team===0?"sentinel":"scourge"].includes(unit.key));
  assert.equal(unit.hp,7500);
  assert.equal(match.stats(unit).max,0);
  assert.equal(match.stats(unit).speed,350);
  assert.equal(unit.inventory.length,6);
  assert.equal(hero.inventory[0],null);
  assert(!submit(match,ally.actor,"unitMove",{unit:unit.id,x:-450,y:780}));
  const invalid={id:match.nextId++,itemId:"I0AW",charges:1,x:unit.x,y:unit.y};
  match.drops.push(invalid);
  assert(!summonItems.pickupAllowed(match,unit,invalid.id));
  pickup(match,hero,unit,"I05F");
  const item=unit.inventory[0];
  assert(item?.id==="I05F");
  send(match,hero.actor,"unitAbilityTarget",{unit:unit.id,arg:8,target:ally.id});
  assert.equal(ally.inventory[0]?.id,"I0PZ");
  assert.equal(ally.inventory[0].originalId,"I05F");
  assert.equal(ally.inventory[0].owner,hero.id);
  assert.equal(ally.inventory[0].charges,item.charges);
  assert.equal(match.data.itemCatalog[ally.inventory[0].id].usable,false);
  assert.equal(unit.inventory[0],null);
  pickup(match,hero,unit,"I045");
  const old=unit.key;
  command(match,hero,unit,"A0OT");
  replay(match,3);
  assert.notEqual(unit.key,old);
  assert.equal(unit.inventory[0].id,"I045");
  pickup(match,hero,unit,"I08A");
  replay(match,3);
  assert.equal(match.blueprint(unit).movementType,"fly");
  assert.equal(match.stats(unit).speed,430);
  assert.equal(match.stats(unit).max,0);
  assert.equal(unit.maxHp,15000);
  assert.equal(unit.inventory.filter(Boolean).length,1);
  assert.equal(unit.inventory[0].id,"I045");
  assert(!unit.inventory.some(value=>value?.id==="I08A"));
  command(match,hero,unit,"A0JZ");
  assert.equal(match.stats(unit).speed,650);
  replay(match,79);
  assert.equal(match.stats(unit).speed,650);
  replay(match,1);
  assert.equal(match.stats(unit).speed,430);
  command(match,hero,unit,"A138");
  assert(unit.inventory.every(value=>!value));
  assert(match.drops.some(value=>value.itemId==="I045"));
  command(match,hero,unit,"A2KS");
  assert.equal(unit.order.type,"move");
  assert.equal(unit.order.x,hero.team===0?-4533:3190);
  command(match,hero,unit,"A1AS");
  assert.equal(unit.order.x,hero.team===0?-6864:6400);
  report.cases.push("courier-team-"+hero.team+"-controlled-pickup-transfer-G-transform-I08A-upgrade-Burst-drop-shop-and-home");
 }
 for(const flying of [false,true]){
  const {match,hero,target}=fixture();
  equip(match,hero,0,flying?"I01D":"I05J");
  const at=use(match,hero,0);
  const unit=owned(match,hero).find(value=>summonItems.isCourier(value));
  assert(unit);
  const [fx,fy]=data.itemCatalog.I05J.active.fountains[hero.team];
  Object.assign(unit,worldPoint(fx+800,fy));
  replay(match,10);
  assert(!unit.invulnerable);
  unit.x--;
  replay(match,10);
  assert(unit.invulnerable);
  Object.assign(unit,worldPoint(-940,832));
  replay(match,10);
  assert(!unit.invulnerable);
  pickup(match,hero,unit,"I045");
  const attacker=match.hero(6),reward=flying?175:150;
  assert.equal(match.damage(attacker,unit,1000,"pure"),flying?1500:1000);
  const before=match.players.map(value=>value.gold);
  match.damage(target,unit,unit.hp,"pure");
  for(const player of match.players)assert.equal(player.gold-before[player.actor],player.team===hero.team?0:reward);
  const wait=flying?3600:2800;
  match.advance(wait-41);
  assert(match.units.has(unit.id));
  replay(match,1);
  assert.equal(unit.hp,0);
  assert.equal(unit.x,-6864*fixed);
  replay(match,39);
  assert.equal(unit.hp,0);
  replay(match,1);
  assert.equal(unit.hp,unit.maxHp);
  assert.equal(unit.inventory[0].id,"I045");
  assert(unit.invulnerable&&unit.controllable&&match.frame>at);
  report.cases.push("COO-C1O-CIO-BRO-"+(flying?"flying":"ground")+"-reward-immunity-respawn-and-inventory");
 }
 assert(report.maxOperationBytes<=20);
 report.passed=true;
}finally{await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
