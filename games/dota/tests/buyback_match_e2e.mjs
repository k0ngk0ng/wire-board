import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/buyback/",base);
const isolated=process.argv.includes("--isolated");
const name=isolated?"match-isolated":"match";
const report={passed:false,isolatedData:isolated,nativeRuntimeObserved:false,operations:0,buybacks:0,maxOperationBytes:0,replayFrames:0,checks:[]};
const packets=[];
await mkdir(out,{recursive:true});
try{
 const {buybackOffer,buyback,buybackDeathLoss}=await import("../shared/buyback.mjs");
 const {DotaMatch}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {ticks,worldPoint}=await import("../shared/simulation-units.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const raw=await readFile(new URL("assets/combat.json",base));
 const data=JSON.parse(raw),definition=JSON.parse(await readFile(new URL("data.json",out)));
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 report.combatSha256=createHash("sha256").update(raw).digest("hex");
 if(isolated)data.rules.buyback=definition;
 assert.deepEqual(data.rules.buyback,definition);
 if(!isolated){
  for(const path of [definition.icon,definition.disabledIcon,definition.sellers[0].icon,definition.sellers[0].model,definition.soundPath])assert(manifest.assets[path],path);
  assert.deepEqual(data.sounds[definition.soundKey],[definition.soundPath]);
  assert(data.source.sounds[definition.soundKey].ownerOnly);
 }
 function operation(match,actor,type,fields={}){
  const packet=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
  if(type==="buyback"){
   assert.equal(packet.byteLength,12);
   report.buybacks++;
  }
  packets.push(Buffer.from(packet).toString("base64"));
  report.operations++;
  report.maxOperationBytes=Math.max(report.maxOperationBytes,packet.byteLength);
  return decodeOperation(packet);
 }
 function send(match,actor,type,fields={},accepted=true){
  const old=match.eventId;
  const op=operation(match,actor,type,fields);
  const queued=match.apply(op);
  if(queued)match.advance();
  const events=match.events.filter(e=>e.n>old);
  assert.equal(queued&&!events.some(e=>e.kind==="rejected"&&e.actor===actor),accepted,type+" "+actor+" at "+match.frame);
  return events;
 }
 function fixture(keys=["sven","sniper"],teams=keys.map((_,index)=>index%2)){
  const match=new DotaMatch(grid,data,"duel",{playerTeams:teams});
  for(const [actor,key] of keys.entries())send(match,actor,"pick",{arg:heroes.indexOf(key)});
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const hero of match.players){
   Object.assign(hero,worldPoint(-1000+200*hero.actor,832),{level:10,points:5,gold:5000,idleAggro:false,order:{type:"hold"},nextAttack:999999});
   match.updateVitals(hero);
   hero.hp=hero.maxHp;
   hero.mana=hero.maxMana;
  }
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  return {match,hero:match.players[0],enemy:match.players[1]};
 }
 function replay(match,count){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:match.playerTeams});
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let i=0;i<count;i++){
   match.advance();peer.advance();
   assert.equal(peer.checksum(),match.checksum(),"replay at "+match.frame);
   report.replayFrames++;
  }
 }
 function fatal(match,hero,enemy){
  match.damage(enemy,hero,hero.hp,"pure");
  assert.equal(hero.hp,0);
  assert(hero.deathNotified&&hero.respawn>match.frame);
 }
 {
  const keys=["sven","sniper","lina","zeus","axe","lich","luna","lion","puck","tiny"];
  const {match}=fixture(keys,[1,1,0,0,1,0,1,0,1,0]);
  const before=match.checksum();
  const seats=[7,8,1,2,9,3,10,4,11,5];
  for(const hero of match.players){
   const offer=buybackOffer(match,hero);
   assert(offer.visible&&!offer.available&&offer.reason==="alive");
   assert.deepEqual(offer.seller,definition.sellers.find(s=>s.seat===seats[hero.actor]));
   assert.deepEqual([offer.x,offer.y,offer.seat,offer.team],[offer.seller.x,offer.seller.y,seats[hero.actor],hero.team]);
   assert.equal(offer.seller.team,hero.team);
   assert.deepEqual(offer.button,[0,0]);
   assert.equal(offer.hotkey,"R");
   assert.equal(offer.icon,definition.icon);
   assert.equal(offer.disabledIcon,definition.disabledIcon);
   assert.equal(offer.cooldownFrames,7200);
   assert.equal(offer.remainingFrames,0);
  }
  assert(!buybackOffer(match,null).visible);
  assert(!buybackOffer(match,{...match.hero(0)}).visible);
  assert(!buybackOffer(match,match.structures[0]).visible);
  assert(!buyback(match,{...match.hero(0),hp:0,respawn:999}));
  assert.equal(match.checksum(),before);
  send(match,0,"buyback",{},false);
  assert.throws(()=>encodeOperation({actor:0,type:"buyback",queue:true,sequence:3,frame:match.frame+1}));
  assert(!match.apply({type:"buyback",actor:0,arg:1,sequence:match.sequences[0]+1,frame:match.frame+1}));
  assert(!match.apply({type:"buyback",actor:10,arg:0,sequence:1,frame:match.frame+1}));
  match.phase="ended";
  assert(!buybackOffer(match,match.hero(0)).visible);
  assert(!buyback(match,match.hero(0)));
 }
 report.checks.push("ten seat seller mapping, pure HUD reads, live and non-player rejection, no queued or priced command");
 {
  const {match,hero}=fixture();
  let count=0;
  for(const level of [1,2,5,6,8,10,15,20,25])for(const seconds of [0,29,30,59,60,61,119,120,180,600,1800,6000,18000]){
   hero.level=level;
   match.frame=match.started+seconds*20;
   const offer=buybackOffer(match,hero);
   const index=Math.min(59,Math.floor((1000+15*level*level+150*Math.floor(seconds/60))/500));
   assert.equal(offer.cost,50*(index+1));
   assert.equal(offer.unitId,definition.tiers[index].unitId);
   assert.equal(offer.name,definition.tiers[index].name);
   count++;
  }
  report.prices=count;
 }
 report.checks.push("GV1 integer divisions, level changes, minute boundaries, maximum price and WS index shift");
 for(const actor of [0,1]){
  const {match}=fixture();
  const hero=match.hero(actor),enemy=match.hero(1-actor);
  hero.skills[0]=1;
  hero.cooldowns[0]=match.frame+1000;
  hero.inventory[0]=match.itemRules.newEntry("I04M",0);
  match.syncInventory(hero);
  match.updateVitals(hero);
  hero.mana=1;
  fatal(match,hero,enemy);
  const original=hero.respawn;
  const snapshot=structuredClone([hero.inventory,hero.cooldowns,hero.skills,hero.level,hero.deaths]);
  const cost=buybackOffer(match,hero).cost;
  hero.gold=cost-1;
  assert.equal(buybackOffer(match,hero).reason,"gold");
  send(match,actor,"buyback",{},false);
  assert.equal(hero.gold,cost-1);
  hero.gold=cost;
  assert(buybackOffer(match,hero).available);
  hero.invulnerable=true;
  hero.pathingDisabled=true;
  hero.skillState.nativeFlyHeightFixed=25600;
  hero.skillState.pauses=[{token:"test"}];
  hero.skillState.buffs=["B067","A0AZ","keep"];
  hero.abilities=["A1DK","A0FY","keep"];
  const old=match.eventId,otherGold=enemy.gold;
  const op=operation(match,actor,"buyback");
  assert(match.apply(op)&&!match.apply(op));
  assert(match.apply(operation(match,actor,"buyback")));
  replay(match,1);
  const events=match.events.filter(e=>e.n>old);
  assert.equal(events.filter(e=>e.kind==="buyback").length,1);
  assert.equal(events.filter(e=>e.kind==="rejected").length,1);
  assert.equal(events.filter(e=>e.kind==="respawn"&&e.buyback).length,1);
  const sound=events.filter(e=>e.kind==="skillSound"&&e.key==="buybackRevive");
  assert.equal(sound.length,1);
  assert(sound[0].audienceActor===actor&&sound[0].global);
  const event=events.find(e=>e.kind==="buyback");
  assert.equal(event.cost,cost);
  assert.equal(event.sellerSeat,hero.playerColor);
  assert.equal(event.originalRespawn,original);
  assert.equal(event.delayMs,Math.floor((original-match.frame)/80)*1000);
  assert.equal(hero.gold,0);
  assert.equal(enemy.gold,otherGold);
  assert.equal(hero.hp,hero.maxHp);
  assert.equal(hero.mana,hero.maxMana);
  assert.equal(hero.respawn,0);
  assert(!hero.deathNotified&&hero.diedAt===undefined&&!match.corpses.some(c=>c.source===hero.id));
  assert(!hero.invulnerable&&!hero.pathingDisabled&&!hero.skillState.pauses?.length);
  assert.equal(hero.skillState.nativeFlyHeightFixed,undefined);
  assert.deepEqual(hero.skillState.buffs,["keep"]);
  assert.deepEqual(hero.abilities,["keep"]);
  assert.deepEqual({x:hero.x,y:hero.y},worldPoint(...definition.respawnCenters[hero.team]));
  assert.deepEqual([hero.inventory,hero.cooldowns,hero.skills,hero.level,hero.deaths],snapshot);
  const offer=buybackOffer(match,hero);
  assert.equal(offer.unitId,"h0D4");
  assert.equal(offer.reason,"cooldown");
  assert.equal(offer.cooldownBegin,match.frame);
  assert.equal(offer.cooldownUntil,match.frame+7200);
  assert.equal(offer.remainingFrames,7200);
  assert.equal(offer.ubertip,"Buyback is in cooldown");
  replay(match,10);
  assert.equal(hero.gold,0);
  assert(match.reveals.some(r=>r.buybackSource===hero.id&&r.fly===false&&r.team===hero.team));
 }
 report.checks.push("both factions, exact payment, duplicate sequence and same-frame purchase, retained abilities and inventory, immediate original spawn and death cleanup");
 for(const reason of ["aegis","reincarnation","scythe","expired"]){
  const {match,hero,enemy}=fixture([reason==="reincarnation"?"skeletonKing":"sven",reason==="scythe"?"necrolyte":"sniper"]);
  if(reason==="aegis"){
   hero.inventory[0]=match.itemRules.newEntry(data.roshan.aegis.itemId,0);
   match.syncInventory(hero);
  }
  if(reason==="reincarnation")hero.skills[3]=1;
  if(reason==="scythe")hero.skillState.nativeIntegers={4418:1};
  fatal(match,hero,enemy);
  if(reason==="expired")hero.respawn=0;
  assert.equal(buybackOffer(match,hero).reason,reason);
  const gold=hero.gold;
  send(match,0,"buyback",{},false);
  assert.equal(hero.gold,gold);
  assert.equal(hero.hp,0);
  if(reason==="expired"){
   replay(match,10);
   assert(hero.hp>0&&!hero.skillState.buybackBlockedForDeath);
  }
 }
 {
  const {match,hero,enemy}=fixture();
  fatal(match,hero,enemy);
  hero.respawn=match.frame;
  const event=send(match,0,"buyback").find(e=>e.kind==="buyback");
  assert.equal(event.delayMs,0);
  assert(hero.hp>0);
 }
 report.checks.push("Aegis, Skeleton King, Scythe death terms and missing timer cannot be bypassed, dead before the native poll incurs zero extra time");
 {
  const {match,hero,enemy}=fixture();
  fatal(match,hero,enemy);
  const end=hero.respawn;
  send(match,0,"buyback");
  const paid=hero.gold;
  hero.gold+=17;
  replay(match,1);
  assert.equal(hero.gold,paid);
  hero.gold-=81;
  replay(match,2);
  hero.gold+=34;
  replay(match,2);
  assert.equal(hero.gold,paid-81);
  fatal(match,enemy,hero);
  const bounty=200+enemy.level*9;
  replay(match,4);
  assert.equal(hero.gold,paid-81+bounty);
  assert.equal(buybackDeathLoss(match,hero,999999),hero.gold-bounty);
  const shop=match.shops.find(s=>s.stock.includes("I04M"));
  assert(shop);
  hero.x=shop.x;hero.y=shop.y;
  send(match,0,"buy",{target:shop.orderId,arg:match.itemIds.indexOf("I04M")});
  const purchased=hero.gold;
  replay(match,2);
  send(match,0,"sell",{arg:0});
  const sold=hero.gold;
  assert(sold>purchased);
  replay(match,4);
  assert.equal(hero.gold,sold);
  replay(match,end-match.frame-1);
  hero.gold+=123;
  replay(match,1);
  assert.equal(hero.gold,sold);
  hero.gold+=24;
  replay(match,2);
  assert.equal(hero.gold,sold+24);
 }
 report.checks.push("UB1 strict deadline, ordinary income rollback, spending, hero reward and actual shop pawn retained");
 {
  const {match,hero,enemy}=fixture();
  hero.gold=0;
  fatal(match,enemy,hero);
  const reward=hero.gold;
  assert.equal(buybackDeathLoss(match,hero,500),0);
  hero.level=1;
  fatal(match,hero,enemy);
  assert.equal(hero.gold,reward);
  const price=buybackOffer(match,hero).cost;
  send(match,0,"buyback");
  assert.equal(hero.gold,reward-price);
  assert.equal(buybackDeathLoss(match,hero,500),0);
  assert.equal(hero.skillState.buyback.reliableGold,reward-price);
  hero.gold=2;
  replay(match,10);
  assert.equal(hero.skillState.buyback.reliableGold,2);
 }
 report.checks.push("EL0 reliable bounty survives death, is spent first on buyback and tracks the remaining wallet");
 {
  const {match,hero,enemy}=fixture();
  hero.gold=0;
  fatal(match,enemy,hero);
  hero.level=1;
  fatal(match,hero,enemy);
  hero.gold=buybackOffer(match,hero).cost;
  send(match,0,"buyback");
  assert.equal(hero.skillState.buyback.reliableGold,0);
 }
 report.checks.push("UD1 stock sale immediately caps reliable gold after a previous unsampled purchase");
 {
  const {match,hero,enemy}=fixture(["meepo","sniper"]);
  send(match,0,"learn",{arg:3});
  const clone=[...match.units.values()].find(u=>u.ownerHeroId===hero.id&&u.key==="H00J");
  assert(clone);
  assert(!buybackOffer(match,clone).visible);
  fatal(match,hero,enemy);
  replay(match,3);
  assert.equal(clone.hp,0);
  const event=send(match,0,"buyback").find(e=>e.kind==="buyback");
  assert(event&&hero.hp>0&&clone.hp>0);
  assert(!match.events.some(e=>e.kind==="skillSound"&&e.key==="buybackRevive"));
  assert(match.reveals.some(r=>r.buybackSource===hero.id&&r.radius===1800));
  enemy.hp=enemy.maxHp;
  const base=data.rules.heroRespawn.secondsAtLevel[hero.level-1];
  fatal(match,hero,enemy);
  replay(match,3);
  assert.equal(hero.respawn,hero.diedAt+20*Math.floor((base+event.delayMs/1000)*0.8));
  assert(!match.reveals.some(r=>r.buybackSource===hero.id));
 }
 report.checks.push("Meepo real learned clone revival and one next-death surcharge before the shared 80 percent scale");
 {
  const {match,hero,enemy}=fixture();
  fatal(match,hero,enemy);
  const event=send(match,0,"buyback").find(e=>e.kind==="buyback");
  const deadline=event.cooldownUntil;
  const base=data.rules.heroRespawn.secondsAtLevel[hero.level-1];
  fatal(match,hero,enemy);
  assert.equal(hero.respawn,match.frame+20*base+ticks(event.delayMs));
  send(match,0,"buyback",{},false);
  assert.equal(buybackOffer(match,hero).cooldownUntil,deadline);
  match.advance(hero.respawn-match.frame);
  replay(match,10);
  assert(hero.hp>0);
  while(match.frame<deadline-20){
   match.advance(Math.min(100,deadline-20-match.frame));
   for(const unit of match.units.values())if(unit.kind==="creep"&&unit.hp>0)match.killNoReward(null,unit,"test");
  }
  fatal(match,hero,enemy);
  assert.equal(hero.respawn,match.frame+20*data.rules.heroRespawn.secondsAtLevel[hero.level-1]);
  replay(match,19);
  assert.equal(buybackOffer(match,hero).remainingFrames,1);
  const next=send(match,0,"buyback").find(e=>e.kind==="buyback");
  assert.equal(next.frame,deadline);
  assert.equal(next.cooldownUntil,deadline+7200);
  assert.equal(next.unitId,definition.tiers[Math.floor((100+1.5*hero.level*hero.level+6*15)/50)].unitId);
  assert.equal(hero.hp,hero.maxHp);
  report.cooldownFrames=next.frame-event.frame;
  replay(match,20);
 }
 report.checks.push("natural 360 second cooldown, blocked repurchase, single next-death surcharge, GM1 current tier restoration");
 report.passed=true;
}finally{
 await writeFile(new URL(name+".json",out),JSON.stringify(report,null,2)+"\n");
 await writeFile(new URL(name+"-packets.json",out),JSON.stringify(packets)+"\n");
}
console.log(JSON.stringify(report));
