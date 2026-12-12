import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {registerHooks}from "node:module";
import {parseArgs}from "node:util";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/fortify/",base);
await mkdir(out,{recursive:true});
const {values}=parseArgs({options:{isolated:{type:"boolean"},sha256:{type:"string"}}});
const isolated=Boolean(values.isolated);
const report={passed:false,isolated,nativeRuntimeObserved:false,cases:[],replayFrames:0,commands:0,packets:[]};
const digest=data=>createHash("sha256").update(data).digest("hex");
const load=async path=>JSON.parse(await readFile(new URL(path,base)));
try{
 if(isolated){
  const path=name=>new URL("../shared/"+name+".mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const record=next(url,context);
   if(![path("match"),path("movement"),path("hero-kits/registry")].includes(url))return record;
   let source=String(record.source);
   if(source.includes("fortify"))return record;
   if(url===path("movement"))source=source.replace("const CODES = {","const CODES = {fortify:119,");
   if(url===path("match")){
    source='import {fortify,fortifyDeath,updateFortify}from "./fortify.mjs";\n'+source
     .replace("const commands = new Set([",'const commands = new Set(["fortify",')
     .replace("executeCommand(op) {",'executeCommand(op) {if(op.type==="fortify")return fortify(this,op.actor);')
     .replace("this.frame++;","this.frame++;updateFortify(this);")
     .replace("markUnitDeath(unit,appearance){","markUnitDeath(unit,appearance){fortifyDeath(this,unit);");
   }
   if(url===path("hero-kits/registry"))source='import {fortifyVisuals}from "../fortify.mjs";\n'+source.replace("return [...match.players.flatMap(hero=>hero?heroKit(hero.key)?.visuals","return [...fortifyVisuals(match),...match.players.flatMap(hero=>hero?heroKit(hero.key)?.visuals");
   return {...record,source};
  }});
 }
 const {fortifyOffer,fortify,fortifyVisuals}=await import("../shared/fortify.mjs");
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes,armorDamage,worldPoint}=await import("../shared/combat-rules.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {heroVisuals}=await import("../shared/hero-kits/registry.mjs");
 const {applyPause}=await import("../shared/status.mjs");
 const {fixed}=await import("../shared/navigation.mjs");
 const {hasUnitAbility,spellDamageTakenBasisPoints}=await import("../shared/spell-protection.mjs");
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
 const manifest=await load("assets/manifest.json");
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 report.combatSha256=digest(raw);report.ruleVersion=ruleVersion;
 if(values.sha256)assert.equal(report.combatSha256,values.sha256);
 if(isolated){
  data.rules.fortify=await load("validation/fortify/data.json");
  data.rules.buyback??={sellers:await load("validation/fortify/sellers.json")};
 }else{
  assert.deepEqual(heroes,Object.keys(data.heroes));
  assert.deepEqual(data.rules.fortify,await load("validation/fortify/data.json"));
  const source=await load("validation/fortify/source.json");
  assert(source.passed);
  for(const [name,entry] of Object.entries(source.resources)){
   const asset=manifest.assets[name];assert(asset,name);
   assert.equal(digest(await readFile(new URL("assets/"+asset.file,base))),entry.sha256);
  }
 }
 const rules=data.rules.fortify;
 assert.equal(rules.cooldownMs,300000);
 assert.equal(rules.durationMs,5000);
 const seats=[0,1,0,1,0,1,0,1,0,1],roster=["sniper","sven","lina","lich","pugna","lion","weaver","clinkz","bristleback","batrider"];
 const create=(layout=seats.slice(0,4))=>new DotaMatch(grid,data,"duel",{playerTeams:layout});
 function submit(match,actor,type,fields={}){
  const op={actor,type,frame:match.frame+1,sequence:match.sequences[actor]+1,...fields};
  const packet=encodeOperation(op),decoded=decodeOperation(packet);
  if(type==="fortify"){
   assert.equal(packet.byteLength,12);
   assert(!decoded.arg&&!decoded.target&&!decoded.x&&!decoded.y&&!decoded.queue);
   report.packets.push(Buffer.from(packet).toString("hex"));
  }
  assert(match.apply(decoded));
  assert(!match.apply(decoded));
  report.commands++;
 }
 function fixture(layout){
  const match=create(layout);
  for(const actor of match.players.keys())submit(match,actor,"pick",{arg:heroes.indexOf(roster[actor])});
  match.advance();
  assert.equal(match.phase,"playing");
  for(const u of match.units.values()){
   if(u.kind==="creep")u.hp=0;
   u.idleAggro=false;
  }
  return match;
 }
 const view=(match,team)=>fortifyVisuals(match).filter(v=>v.model===rules.teams[team].effect.model);
 const fort=(match,actor)=>{submit(match,actor,"fortify");match.advance();return match.frame;};
 const tower=(match,key)=>match.structures.find(u=>u.key===key);
 function replay(match,count){
  const peer=create(match.playerTeams);
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let i=0;i<count;i++){
   peer.advance();match.advance();assert.equal(peer.checksum(),match.checksum());
   assert.deepEqual(fortifyVisuals(peer),fortifyVisuals(match));
   for(const actor of [0,1])assert.deepEqual(fortifyOffer(peer,actor),fortifyOffer(match,actor));
   report.replayFrames++;
  }
 }
 {
  const match=create();
  for(const actor of [-1,0,1,4,1.5,null,undefined]){
   assert(!fortifyOffer(match,actor).available);
   assert.equal(fortify(match,actor),false);
  }
  assert.throws(()=>encodeOperation({type:"fortify",actor:0,sequence:1,frame:1,queue:true}));
  const packet=encodeOperation({type:"fortify",actor:0,sequence:1,frame:1});
  new DataView(packet).setUint8(0,new DataView(packet).getUint8(0)|128);
  assert.throws(()=>decodeOperation(packet));
  const game=fixture([1,0,1,1,0,0,1,0,1,0]),before=game.checksum();
  for(const [actor,hero] of game.players.entries()){
   const offer=fortifyOffer(game,actor),team=hero.team;
   const native=rules.teams[team];
   assert(offer.visible&&offer.available&&!offer.reason);
   assert.equal(offer.unitId,"ncop");
   assert.equal(offer.abilityId,native.abilityId);
   assert.equal(offer.seller.seat,hero.playerColor);
   assert.equal(offer.seller.team,team);
   assert.deepEqual([offer.x,offer.y],[offer.seller.x,offer.seller.y]);
   assert.equal(offer.icon,native.icon);
   assert.equal(offer.disabledIcon,native.disabledIcon);
   assert.deepEqual(offer.button,[3,0]);assert.equal(offer.hotkey,"F");
   assert.equal(offer.cooldownFrames,6000);assert.equal(offer.remainingFrames,0);
   for(const name of ["name","tip","ubertip"])assert.equal(offer[name],native[name]);
  }
  assert.equal(game.checksum(),before);
  const own=game.hero(0);own.playerColor=1;
  assert(!fortifyOffer(game,0).available&& !fortify(game,0));
  own.playerColor=7;
  game.phase="ended";
  assert(!fortify(game,0)&&!fortifyOffer(game,0).available);
  game.phase="playing";game.data={...game.data,rules:{...game.data.rules,fortify:null}};
  assert(!fortifyOffer(game,0).visible&&!fortify(game,0));
 }
 report.cases.push("Original 10 circle assignments, pure queries, no offering without seat/rules and invalid queue rejection");
 {
  const match=fixture(seats),hero=match.hero(0);
  hero.mana=hero.gold=0;
  hero.stunUntil=match.frame+30;
  applyPause(match,hero,{source:2,token:"fortify-test"});
  hero.order={type:"move",x:-6900,y:-6700};
  hero.skillState.orderQueue=[{actor:0,type:"hold"}];
  submit(match,2,"fortify");submit(match,0,"fortify");submit(match,0,"fortify");match.advance();
  assert.equal(hero.mana,0);assert.equal(hero.gold,0);
  assert.equal(hero.order.type,"move");assert.equal(hero.skillState.orderQueue.length,1);
  assert.equal(match.events.filter(v=>v.kind==="fortify").length,1);
  assert.equal(match.events.find(v=>v.kind==="fortify").actor,0);
  assert.equal(match.events.filter(v=>v.kind==="rejected"&&v.type==="fortify").length,2);
  for(const [actor,team]of seats.entries()){
   const offer=fortifyOffer(match,actor);
   assert.equal(offer.remainingFrames,team?0:6000);
   assert.equal(offer.available,Boolean(team));
   if(!team){assert.equal(offer.reason,"cooldown");assert.equal(offer.cooldownUntil,match.frame+6000);}
  }
  assert.equal(view(match,0).length,34);
  assert.equal(view(match,1).length,0);
  const scourge=match.hero(1);
  match.damage(hero,scourge,scourge.hp,"pure");
  assert.equal(scourge.hp,0);
  assert(fortifyOffer(match,1).available);
  fort(match,1);
  assert.equal(view(match,1).length,34);
  const all=heroVisuals(match).filter(v=>v.key.startsWith("fortify:"));
  assert.equal(all.length,68);
  if(!isolated){
   assert.equal(match.structures.length,68);
   assert(all.every(v=>v.kind==="attachment"&&v.attachment==="origin"));
   for(const unit of match.structures){
    const profile=rules.teams[unit.team];
    const record=profile.buildings.find(item=>item.id===unit.key);
    assert(record);
    assert.equal(record.x*fixed,unit.x);assert.equal(record.y*fixed,unit.y);
    assert.equal(all.filter(v=>v.target===unit.id&&v.model===profile.effect.model).length,1);
    assert(hasUnitAbility(match,unit,"A17R")&&hasUnitAbility(match,unit,"A24F"));
   }
   report.activeBuildings=match.structures.length;
  }
  assert.equal(new Set(all.map(v=>v.key)).size,68);
  for(const row of all){
   assert(row.loop&&row.deathOnRemove&&row.sequence==="stand");
   assert.equal(row.until-row.begin,100);
   if(row.kind==="attachment")assert.equal(row.attachment,"origin");
   else assert(row.kind==="ground"&&Number.isSafeInteger(row.x)&&Number.isSafeInteger(row.y));
  }
  assert.equal(all.filter(v=>v.kind==="attachment").length,match.structures.length);
  replay(match,99);assert.equal(view(match,0).length,0);assert.equal(view(match,1).length,34);
  replay(match,1);assert.equal(fortifyVisuals(match).length,0);
 }
 report.cases.push("12-byte racing team commands, hero-independent cast while stunned or dead and 68 nonduplicated scene effects");
 {
  const match=fixture(),hero=match.hero(0),enemy=match.hero(1);
  const first=tower(match,"I70"),second=tower(match,"IA0"),foe=tower(match,"BU0");
  first.skillState??={};
  first.skillState.armorBonuses=[{ability:"test",armorHundredths:200,until:300}];
  first.skillState.buffs=["test"];
  first.skillState.spellResistances=[{ability:"test",damageTakenBasisPoints:8500,until:300}];
  const before=match.stats(first).armor100;
  assert(!first.invulnerable&&second.invulnerable);
  const at=fort(match,0);
  assert.equal(match.stats(first).armor100,before+999900);
  assert(!first.invulnerable&&second.invulnerable);
  assert(hasUnitAbility(match,first,"A17R")&&hasUnitAbility(match,first,"A24F"));
  assert(!hasUnitAbility(match,hero,"A17R")&&!hasUnitAbility(match,foe,"A17R"));
  assert.equal(spellDamageTakenBasisPoints(match,first),0);
  const damage=match.damage(enemy,first,10000,"physical");
  assert.equal(damage,Math.round(armorDamage(10000,before+999900)/2));assert(damage>0);
  assert.equal(match.damage(enemy,first,10000,"magic"),0);
  assert.equal(match.damage(enemy,first,777,"pure"),777);
  assert.equal(match.damage(enemy,second,777,"pure"),0);
  assert(match.damage(hero,foe,10000,"physical")>damage);
  replay(match,99);
  assert.equal(match.stats(first).armor100,before+999900);
  replay(match,1);
  assert.equal(match.frame,at+100);
  assert.equal(match.stats(first).armor100,before);
  assert(!hasUnitAbility(match,first,"A17R")&&!hasUnitAbility(match,first,"A24F"));
  assert.equal(spellDamageTakenBasisPoints(match,first),8500);
  assert.equal(match.damage(enemy,first,10000,"magic"),8500);
  assert(second.invulnerable);
 }
 report.cases.push("Physical residual, A24F resistance, pure damage, prior invulnerability and exact 100-frame cleanup");
 {
  const match=fixture(),archer=match.hero(0),foe=tower(match,"BU0");
  const candidates=[[500,0],[0,500],[-500,0],[0,-500]].map(([x,y])=>({x:foe.x+fixed*x,y:foe.y+fixed*y}));
  const point=candidates.find(v=>match.vision.height(v.x,v.y)>=match.vision.height(foe.x,foe.y));
  Object.assign(archer,point);
  match.unitBodies.invalidate();match.vision.update(match,true);
  assert(match.visibleTo(archer.team,foe));
  submit(match,0,"attack",{target:foe.id});
  const shot=()=>match.effects.find(row=>row.kind==="attack"&&row.source===archer.id&&row.target===foe.id);
  for(let i=0;i<18&&!shot();i++)match.advance();
  const hit=shot();assert(hit&&!hit.miss&&hit.at>match.frame+1);
  const before=foe.hp,armor=match.stats(foe).armor100;
  fort(match,1);
  assert.equal(foe.hp,before);
  replay(match,hit.at-match.frame);
  assert.equal(before-foe.hp,Math.round(armorDamage(hit.amount,armor+999900)/2));
  assert(match.events.some(event=>event.kind==="attackImpact"&&event.target===foe.id));
 }
 report.cases.push("Real Sniper attack already airborne before the defender activates F uses impact-frame armor");
 {
  const match=fixture(),owner=match.hero(0);
  const summon=(id,xy=[-6500,-6240])=>match.spawnSummoned(owner,data.summonedUnits[id],xy,{durationMs:12000});
  const included=summon("u00S"),tombstones=rules.excludedTypes.slice(1).map(id=>summon(id));
  const effect=summon("u00W"),dummy=summon("h06Z");
  const weak=tower(match,"I70"),live=tower(match,"I80"),far=tower(match,"I90");
  weak.hp=50;live.hp=51;
  Object.assign(far,worldPoint(12001,0));
  const edge=tower(match,"IA0");Object.assign(edge,worldPoint(12000,0));
  const neutral=tower(match,"IB0");neutral.sourcePlayerId=15;
  const dead=tower(match,"IC0");dead.hp=0;
  fort(match,0);
  for(const u of [included,live,edge])assert(hasUnitAbility(match,u,"A17R"),u.key);
  for(const u of [...tombstones,weak,far,neutral,effect,dummy,dead,summon("u00S")])assert(!hasUnitAbility(match,u,"A17R"),u.key);
  assert(view(match,0).some(v=>v.target===included.id));
  match.killNoReward(null,included,"removed");
  assert(!view(match,0).some(v=>v.target===included.id));
  included.hp=included.maxHp;
  assert(!view(match,0).some(v=>v.target===included.id));
  assert(!fortifyOffer(match,0).available);
 }
 report.cases.push("One-time map-center enumeration, strict life, radius, player 15, tombstone, Cog and non-building exclusions");
 for(const team of [0,1]){
  const match=fixture(),native=rules.teams[team],opponent=1-team;
  const ours=match.hero(team),other=match.hero(opponent);
  fort(match,team);fort(match,opponent);
  const held=tower(match,native.resetTowers[1]),baseArmor=match.stats(held).armor100;
  const remove=(unit,killer)=>{unit.invulnerable=false;match.damage(killer,unit,unit.hp,"pure");assert.equal(unit.hp,0);};
  for(const row of match.structures.filter(u=>u.team===team&&(u.role==="tower"&&u.tier>1&&(u.lane==="top"||u.tier===4)||u.role==="barracks"&&u.lane==="bottom"))){
   remove(row,other);assert(!fortifyOffer(match,team).available);
  }
  replay(match,10);
  remove(tower(match,native.resetTowers[0]),other);
  assert(fortifyOffer(match,team).available&&fortifyOffer(match,team+2).available);
  assert(!fortifyOffer(match,opponent).available);
  assert(!view(match,team).some(v=>v.target===tower(match,native.resetTowers[0]).id));
  const refresh=fort(match,team+2);
  assert.equal(match.stats(held).armor100,baseArmor);
  assert.equal(view(match,team).filter(v=>v.target===held.id).length,2);
  const earliest=Math.min(...view(match,team).filter(v=>v.target===held.id).map(v=>v.until));
  replay(match,earliest-match.frame);
  assert.equal(match.stats(held).armor100,baseArmor-999900);
  assert.equal(view(match,team).filter(v=>v.target===held.id).length,1);
  replay(match,refresh+100-match.frame);
  assert(!view(match,team).length);
  remove(held,ours);
  assert(fortifyOffer(match,team).available);
  fort(match,team);
  remove(tower(match,native.resetTowers[2]),other);
  assert(fortifyOffer(match,team).available);
  assert(!fortifyOffer(match,opponent).available);
 }
 report.cases.push("All six first-tier handles reset owner team only, including denial; overlapping JLO effects have distinct durations");
 {
  const match=fixture(),caster=match.hero(0),enemy=match.hero(1);
  fort(match,0);
  match.damage(enemy,caster,caster.hp,"pure");
  assert(!fortifyOffer(match,2).available);
  const first=tower(match,"I70");
  match.damage(enemy,first,first.hp,"pure");
  assert(fortify(match,2));
  const effects=view(match,0);
  assert.equal(effects.length,66);
  assert.equal(new Set(effects.map(v=>v.key)).size,effects.length);
  replay(match,100);
  assert.equal(view(match,0).length,0);
  const base=tower(match,"I60");
  assert(!base.skillState?.fortification&&!base.skillState?.armorBonuses?.length&&!base.skillState?.spellResistances?.length);
 }
 report.cases.push("Dead caster retains team state and a same-frame tower reset produces independent visual identities");
 {
  const match=create();
  for(const actor of match.players.keys())submit(match,actor,"pick",{arg:heroes.indexOf(roster[actor])});
  match.advance();
  const start=fort(match,0);
  replay(match,102);
  match.advance(start+5998-match.frame);
  report.cooldown={elapsed:match.frame-start,phase:match.phase,waves:match.wave,dead:match.structures.filter(u=>u.hp<=0).map(u=>[u.key,u.diedAt])};
  replay(match,1);
  assert.equal(fortifyOffer(match,2).remainingFrames,1);
  assert(!fortify(match,0));
  submit(match,2,"fortify");
  replay(match,1);
  assert.equal(fortifyOffer(match,0).remainingFrames,6000);
  report.cooldown.elapsed=match.frame-start;
  assert.equal(report.cooldown.elapsed,6000);
  assert.equal(view(match,0).length,34);
  match.phase="ended";submit(match,0,"restart");match.advance();
  assert.equal(match.phase,"picking");assert.equal(fortifyVisuals(match).length,0);
  for(const actor of match.players.keys())submit(match,actor,"pick",{arg:heroes.indexOf(roster[actor])});
  match.advance();
  assert(fortifyOffer(match,0).available);
 }
 report.cases.push("Cooldown deadline, checkpoint replay at boundary and round restart");
 report.passed=true;
}catch(error){report.failure=error.stack;throw error;}
finally{await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify({...report,packets:report.packets.length}));
