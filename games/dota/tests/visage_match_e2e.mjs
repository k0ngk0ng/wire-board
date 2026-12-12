import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";
import {createHash}from "node:crypto";
import {pathToFileURL}from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/visage/",base);
await mkdir(out,{recursive:true});
const isolated=process.env.DOTA_VISAGE_ISOLATED==="1";
const report={passed:false,isolated,scope:"Visage actual compact commands, chill, charges, cloak and controlled familiars",nativeRuntimeObserved:false,releaseReady:false,cases:[],maxOperationBytes:0,replayedFrames:0};
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const result=next(url,context);
   if(url!==registry)return result;
   const source=Buffer.from(result.source).toString();
   if(/\bvisage:\s*visageKit\b/.test(source))return result;
   assert(source.includes("export const heroKeys="));
   return {...result,source:'import {visageKit}from "./visage.mjs";\n'+source.replace("export const heroKeys=","kits.visage=visageKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 assert(heroes.includes("visage"),"Register original UC60 before Visage actual Match acceptance");
 const {visageKit:kit}=await import("../shared/hero-kits/visage.mjs");
 const original=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base));
 const data=JSON.parse(original),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 if(isolated&&!data.heroes.visage){
  const profile=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.visage=profile.hero;
  Object.assign(data.abilities,profile.abilities);
  Object.assign(data.summonedUnits,profile.summonedUnits);
  Object.assign(data.explicitSounds,profile.explicitSounds);
 }
 assert.equal(data.heroes.visage.id,"UC60");
 Object.assign(report,{ruleVersion,roster:Object.keys(data.heroes).length,baseCombatSha256:createHash("sha256").update(original).digest("hex")});
 function send(match,actor,type,fields={}){
  const input=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,input.byteLength);
  assert(match.apply(decodeOperation(input)),type);
 }
 function replay(match,count){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:match.playerTeams});
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));assert.equal(match.checksum(),peer.checksum());
  for(let i=0;i<count;i++){match.advance();peer.advance();report.replayedFrames++;assert.equal(match.checksum(),peer.checksum(),"frame "+match.frame);}
 }
 function fixture(skills=[0,0,0,0],seed=1){
  const match=new DotaMatch(grid,data,"duel",{playerTeams:[0,0,1]});
  for(const [actor,key]of ["sven","visage","sniper"].entries()){send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();}
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(1),target=match.hero(2),ally=match.hero(0);
  for(const [unit,x]of [[hero,-960],[target,-660],[ally,-1480]]){
   Object.assign(unit,worldPoint(x,832),{level:16,points:0,idleAggro:false,order:{type:"hold"},gold:0});
   match.updateVitals(unit);unit.hp=unit.maxHp=1000000;unit.mana=unit.maxMana=1000000;
  }
  hero.skills=[...skills];match.seed=seed;match.unitBodies.invalidate();match.vision.update(match,true);
  return {match,hero,target,ally};
 }
 function cast(match,hero,arg,target=null){
  const previous=match.eventId;
  send(match,hero.actor,"cast",{arg,target:target?.id??0});
  for(let i=0;i<32;i++){
   match.advance();
   const event=match.events.find(entry=>entry.n>previous&&entry.kind==="cast"&&entry.source===hero.id&&entry.skill===arg);
   if(event){hero.idleAggro=false;return event.frame;}
  }
  assert.fail("cast "+arg);
 }
 function owned(match,hero,id){return [...match.units.values()].filter(unit=>unit.ownerActor===hero.actor&&unit.key===id&&unit.hp>0);}
 function creep(match,owner,x=-900,y=832){
  const unit=match.spawnSummoned(owner,data.creeps.sentinel.melee,[x,y]);
  Object.assign(unit,{idleAggro:false,hp:50000,maxHp:50000});
  return unit;
 }
 function changePosition(match,unit,x,y=832){
  Object.assign(unit,worldPoint(x,y));match.unitBodies.invalidate();match.vision.update(match,true);
 }
 for(const slot of [0,1,2,3]){
  const {match,hero}=fixture();hero.points=4;
  for(const [index,level]of (slot===3?[6,11,16]:[1,3,5,7]).entries()){
   hero.level=level-1;assert(!match.command({actor:1,type:"learn",arg:slot}));
   hero.level=level;send(match,1,"learn",{arg:slot});replay(match,1);assert.equal(hero.skills[slot],index+1);
  }
 }
 report.cases.push("15 actual learned ranks with adjacent levels");
 const {isPaused}=await import("../shared/status.mjs");
 const {verifyVisageMotion}=await import("./visage_battlefield.mjs");
 const chill=data.abilities.A08X,soul=data.abilities.A1NA,cloak=data.abilities.A0VX,summon=data.abilities.A1NE;
 const chargeCount=hero=>hero.skillState.nativeIntegers?.[450]??0;
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture([rank,0,0,0]),before=match.stats(hero),enemy=match.stats(target),mana=hero.mana;
  assert(!match.canCast(hero,0,ally));target.magicImmune=true;assert(!match.canCast(hero,0,target));target.magicImmune=false;
  const at=cast(match,hero,0,target),duration=(rank+2)*20;
  assert.equal(hero.mana,mana-10000);assert.equal(hero.cooldowns[0],at+(18-rank*2)*20);
  assert.equal(match.stats(hero).speed,Math.round(before.speed*132/100));assert.equal(match.stats(target).speed,Math.floor(enemy.speed*68/100));
  assert(match.stats(hero).interval<before.interval);assert(match.stats(target).interval>enemy.interval);
  assert.equal(owned(match,hero,"e00E")[0].skillState.nativeAbilityLevels.A09C,rank);
  assert.equal(kit.visuals(match,hero).filter(entry=>entry.model===chill.debuffArt.model).length,2);
  replay(match,duration-1);assert(hero.skillState.buffs.includes("Bcrs"));assert(target.skillState.buffs.includes("Bcri"));
  replay(match,1);assert.equal(match.stats(hero).speed,before.speed);assert.equal(match.stats(target).speed,enemy.speed);
 }
 {
  const {match,hero,target}=fixture([1,0,0,0]);target.skillState.buffs=["B0BI"];
  cast(match,hero,0,target);assert(!target.skillState.buffs.includes("Bcri"));assert(hero.skillState.buffs.includes("Bcrs"));
  hero.skillState.buffs=[];replay(match,1);assert.equal(match.stats(hero).speed,285);
 }
 report.cases.push("HE5 original speeds, separate owner and enemy effects, block and purge, duration boundaries");
 for(const rank of [1,2,3,4]){
  const {match,hero,target,ally}=fixture([0,rank,0,0]);replay(match,1);
  const mana=hero.mana;
  match.damage(ally,target,11000,"pure");assert.equal(chargeCount(hero),0);
  match.damage(ally,target,201,"pure");assert.equal(chargeCount(hero),1);
  assert.equal(kit.abilityPresentation(match,hero,5).icon,soul.indicators[1].icon);
  match.damage(ally,target,100000,"pure");assert.equal(chargeCount(hero),rank+2);
  assert.equal(kit.visuals(match,hero).filter(entry=>entry.attachment==="chest").length,rank+2);
  assert.equal(kit.visuals(match,hero).filter(entry=>entry.model===soul.hands.art[0].model).length,2);
  const at=cast(match,hero,1,target),hp=target.hp;
  assert.equal(hero.mana,mana-[17000,16000,15000,14000][rank-1]);assert.equal(hero.cooldowns[1],at+80);
  assert.equal(chargeCount(hero),0);assert.equal(hero.skillState.nativeIntegers[2484],1);
  assert.equal(owned(match,hero,"h0BE").length,1);
  match.disjoint(target);replay(match,1);assert.equal(owned(match,hero,"h0BE")[0].x,hero.x+30*256);
  replay(match,4);assert.equal(target.hp,hp);
  replay(match,1);assert.equal(target.hp,hp-(20+65*(rank+2))*75);
  assert.equal(chargeCount(hero),0);
  match.damage(ally,target,11001,"pure");assert.equal(chargeCount(hero),1);
  assert.equal(kit.abilityPresentation(match,hero,5).icon,soul.indicators[0].icon);
  replay(match,at+80-match.frame);assert.equal(hero.skillState.nativeIntegers[2484],2);
  assert.equal(kit.abilityPresentation(match,hero,5).icon,soul.indicators[1].icon);
 }
 for(const edge of [-1,0,1]){
  const {match,hero,target,ally}=fixture([0,3,0,0]);
  replay(match,1);changePosition(match,target,(hero.x+1400*256+edge)/256);
  match.damage(ally,target,11001,"pure");assert.equal(chargeCount(hero),edge<0?1:0);
 }
 {
  const {match,hero,target,ally}=fixture([0,4,0,0]);replay(match,1);
  const other=creep(match,target);other.ownerActor=-1;
  for(const [unit,to,amount]of [[other,target,15000],[target,target,14500],[ally,target,300000],[ally,target,200],[ally,other,12000]])match.damage(unit,to,amount,"pure");
  assert.equal(hero.skillState.visage.soul.amount,0);
  match.damage(target,ally,11001,"pure");assert.equal(chargeCount(hero),1);
  replay(match,60);match.damage(ally,target,11001,"pure");assert.equal(chargeCount(hero),2);
  replay(match,59);assert.equal(chargeCount(hero),2);replay(match,1);assert.equal(chargeCount(hero),1);
  replay(match,60);assert.equal(chargeCount(hero),0);
  const roshan=match.spawnSummoned(target,data.roshan.unit,[-800,832]);roshan.idleAggro=false;roshan.ownerActor=-1;
  match.damage(roshan,ally,11001,"pure");assert.equal(chargeCount(hero),1);
  match.damage(target,hero,hero.hp,"pure");assert.equal(chargeCount(hero),0);
 }
 for(const gate of ["ally","dead","immune"]){
  const {match,hero,target}=fixture([0,1,0,0]);target.hp=500000;cast(match,hero,1,target);
  if(gate==="ally")target.team=hero.team;
  if(gate==="dead")match.damage(hero,target,target.hp,"pure");
  if(gate==="immune")target.magicImmune=true;
  replay(match,6);assert.equal(target.hp,gate==="ally"?502000:gate==="immune"?500000:0);
 }
 report.cases.push("ZB5 and Z35 hero and damage filters, six-second decay, Z25 source indicators, IJ1 timing, gate and W5I");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,0,0]),base=match.stats(hero).armor100;
  assert.equal(match.damage(target,hero,10000,"magic"),9000);
  hero.points=rank;
  for(let i=0;i<rank;i++){send(match,1,"learn",{arg:2});replay(match,1);}
  const values=cloak.levels[rank-1].layers;
  assert.equal(hero.skillState.nativeIntegers[425],4);
  const start=match.frame;match.damage(target,hero,200,"pure");assert.equal(hero.skillState.nativeIntegers[425],4);
  for(let i=3;i>=0;i--){
   assert.equal(match.stats(hero).armor100,base+values[i].armor*100);
   assert.equal(match.damage(target,hero,10000,"magic"),Math.floor(9000*values[i].damageTakenBasisPoints/10000));
   assert.equal(hero.skillState.nativeIntegers[425],i);replay(match,1);
  }
  assert.equal(match.stats(hero).armor100,base);match.damage(target,hero,201,"pure");
  replay(match,start+119-match.frame);assert.equal(hero.skillState.nativeIntegers[425],0);
  for(let i=1;i<=4;i++){replay(match,1);assert.equal(hero.skillState.nativeIntegers[425],i);}
  replay(match,1);assert.equal(hero.skillState.nativeIntegers[425],4);
 }
 {
  const {match,hero,target}=fixture();hero.points=2;
  send(match,1,"learn",{arg:2});replay(match,1);match.damage(target,hero,201,"pure");
  send(match,1,"learn",{arg:2});replay(match,1);
  const current=hero.skillState.visage.cloak;
  assert.equal(current.layers,3);assert.equal(current.shown,4);
  match.damage(target,hero,201,"pure");assert.equal(current.layers,2);assert.equal(current.shown,2);
 }
 report.cases.push("A2TR and all sixteen HH5 books, HX5 strict 2, independently timed layer restoration and HY5 rank change");
 for(const rank of [1,2,3])for(const scepter of [false,true]){
  const {match,hero,target}=fixture([0,0,0,rank]),mana=hero.mana;
  changePosition(match,target,180);
  if(scepter){hero.inventory[0]=match.itemRules.newEntry("I0AY",0);match.syncInventory(hero);}
  const at=cast(match,hero,3),values=summon.levels[rank-1],count=scepter?3:2;
  assert.equal(hero.mana,mana-15000);assert.equal(hero.cooldowns[3],at+[3600,3200,2800][rank-1]);
  const event=match.events.find(entry=>entry.kind==="visageSummon");assert.equal(event.units.length,count);
  const selection=match.events.filter(entry=>entry.kind==="selectUnit"&&entry.additive&&entry.audienceActor===1);
  assert.deepEqual(selection.map(entry=>entry.target),event.units);
  const units=event.units.map(id=>match.units.get(id));
  for(const [index,unit]of units.entries()){
   assert.equal(unit.ownerActor,1);assert.equal(unit.ownerHeroId,hero.id);assert.equal(unit.playerColor,hero.playerColor);
   assert.equal(unit.key,values.fliers[index]);assert(unit.controllable&&unit.magicImmune);
   assert.deepEqual([unit.x-hero.x,unit.y-hero.y],summon.offsets[index].map(value=>value*256));
   assert.equal(unit.hp,(150+rank*150)*100);assert.equal(match.stats(unit).min,10+values.perCharge*7);
   assert.equal(match.ownedAbility(1,unit.id).abilityId,values.commands[index]);
   assert.equal(match.ownedAbility(0,unit.id),null);assert(!match.command({actor:0,type:"unitAbilityOrder",arg:0,unit:unit.id}));
   unit.idleAggro=false;
  }
  const active=units.at(-1);active.hp=10000;
  changePosition(match,target,active.x/256+125,active.y/256);
  send(match,1,"unitAttack",{unit:active.id,target:target.id});replay(match,1);
  assert.equal(match.stats(active).min,10+values.perCharge*6);
  send(match,1,"unitStop",{unit:active.id});replay(match,1);active.idleAggro=false;
  assert.equal(match.stats(active).min,10+values.perCharge*6);
  send(match,1,"unitAbilityOrder",{unit:active.id,arg:0});replay(match,1);
  const issued=match.frame;
  assert.equal(active.animationOverride.sequence,"Morph");assert.equal(match.ownedAbility(1,active.id)?.until,issued+520);
  assert.equal(match.ownedAbility(1,units[0].id).until,0);
  assert(!match.command({actor:1,type:"unitAbilityOrder",unit:active.id,arg:0}));
  if(rank===1&&!scepter)report.motion=await verifyVisageMotion(match,active);
  assert(!match.command({actor:1,type:"unitMove",unit:active.id,x:-500,y:840}));
  replay(match,13);assert.equal(active.key,values.fliers[count-1]);replay(match,1);
  assert.equal(active.key,values.stones[count-1]);assert(active.invulnerable&&isPaused(match,active));
  if(rank===1&&!scepter)report.stoneMotion=await verifyVisageMotion(match,active);
  assert(match.blueprint(active).animationProperties.includes("alternate"));
  assert.equal(match.damage(target,active,1000,"pure"),0);assert.equal(match.stats(active).speed,0);
  const hp=active.hp;replay(match,at+20-match.frame);
  assert.equal(active.hp,hp+values.healHundredths);assert.equal(active.skillState.familiar.charges,7);
  replay(match,issued+33-match.frame);assert(target.stunUntil<=match.frame);
  replay(match,1);const stomp=match.events.find(event=>event.kind==="visageStomp"&&event.unit===active.id);
  assert.equal(stomp?.frame,issued+34);assert.equal(target.stunUntil,stomp.frame+[20,25,30][rank-1]);
  assert(kit.visuals(match,hero).some(entry=>entry.model===summon.stompArt.model));
  replay(match,issued+173-match.frame);assert(active.invulnerable);
  if(rank===1&&!scepter)report.riseMotion=await verifyVisageMotion(match,active);
  replay(match,1);assert.equal(active.key,values.fliers[count-1]);assert(!active.invulnerable&&!isPaused(match,active));
  assert.equal(active.hp,active.maxHp);assert.equal(match.stats(active).min,10+7*values.perCharge);
  assert.equal(match.ownedAbility(1,active.id).until,issued+520);
  assert(!match.command({actor:1,type:"unitAbilityOrder",unit:active.id,arg:0}));
  if(scepter&&rank===3){
   replay(match,issued+519-match.frame);assert(!match.command({actor:1,type:"unitAbilityOrder",unit:active.id,arg:0}));
   replay(match,1);assert.equal(match.ownedAbility(1,active.id).until,match.frame);
   assert(match.command({actor:1,type:"unitAbilityOrder",unit:active.id,arg:0}));
   match.damage(target,hero,hero.hp,"pure");assert(active.hp>0);
  }
 }
 {
  const {match,hero,target}=fixture([0,0,0,1]);
  changePosition(match,target,180);
  const at=cast(match,hero,3),unit=owned(match,hero,"u014")[0];
  for(const key of ["u014","u01D"])for(const body of owned(match,hero,key))body.idleAggro=false;
  changePosition(match,target,-760,907);send(match,1,"unitAttack",{unit:unit.id,target:target.id});replay(match,1);
  send(match,1,"unitStop",{unit:unit.id});replay(match,1);unit.idleAggro=false;
  changePosition(match,target,180);
  replay(match,at+299-match.frame);assert.equal(unit.skillState.familiar.charges,6);
  replay(match,1);assert.equal(unit.skillState.familiar.charges,7);
  hero.cooldowns[3]=0;cast(match,hero,3);assert.equal(unit.hp,0);assert.equal(owned(match,hero,"u014").length,1);
 }
 report.cases.push("HP5 additive owner selection, 2/3 flyers, depletion on cancelled launch, independent HT5, all stone ranks, return and cooldown");
 for(const slot of [0,1,3]){
  const levels=[0,0,0,0];levels[slot]=1;
  const {match,hero}=fixture(levels);replay(match,1);
  const op=computerOrder(match,hero.actor);
  assert.equal(op?.actor,1);assert.equal(op?.type,"cast");assert.equal(op.arg,slot);
  send(match,hero.actor,op.type,op);replay(match,9);
  assert(match.events.some(event=>event.kind==="cast"&&event.source===hero.id&&event.skill===slot));
  const checksum=match.checksum();kit.visuals(match,hero);kit.abilityPresentation(match,hero,5);assert.equal(match.checksum(),checksum);
 }
 report.cases.push("All AI casts, compact commands and pure presentations");
 if(process.env.DOTA_VISAGE_DUEL==="1"){
  const match=new DotaMatch(grid,data,"duel"),counts={},commands=[],snapshots=[];
  let peer=null,last=0,until=0;
  function step(op){
   const bytes=encodeOperation({...op,sequence:match.sequences[op.actor]+1,frame:match.frame+1});
   report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
   commands.push(Buffer.from(bytes));assert(match.apply(decodeOperation(bytes)));
   if(peer)assert(peer.apply(decodeOperation(bytes)));
  }
  for(const [actor,key]of ["visage","sven"].entries()){
   step({actor,type:"pick",arg:heroes.indexOf(key)});match.advance();
  }
  while(match.phase!=="ended"&&match.frame<108000){
   if(match.frame%10===0)for(const actor of [0,1]){
    const op=computerOrder(match,actor);
    if(op)step(op);
   }
   match.advance();
   if(peer){
    peer.advance();report.replayedFrames++;assert.equal(peer.checksum(),match.checksum());
    if(match.frame>=until)peer=null;
   }
   for(const event of match.events)if(event.n>last){
    last=event.n;
    if(!event.kind.startsWith("visage"))continue;
    counts[event.kind]=(counts[event.kind]??0)+1;
    if(!peer&&!snapshots.some(entry=>entry.kind===event.kind)&&snapshots.length<5){
     peer=new DotaMatch(grid,data,"duel");peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
     assert.equal(peer.checksum(),match.checksum());until=match.frame+120;
     snapshots.push({frame:match.frame,kind:event.kind,checksum:match.checksum()});
    }
   }
  }
  report.duel={accelerated:true,frames:match.frame,waves:match.wave,skills:match.hero(0).skills,counts,winner:match.winner,operations:commands.length,checksum:match.checksum(),snapshots};
  await writeFile(new URL(isolated?"isolated-operations.bin":"operations.bin",out),Buffer.concat(commands));
  assert.equal(match.phase,"ended");assert(match.structures.some(unit=>unit.role==="ancient"&&unit.hp===0&&unit.team!==match.winner));
  assert(counts.visageChill>0&&counts.visageAssumption>0&&counts.visageCloak>0&&counts.visageSummon>0);
  assert(match.hero(0).skills.every(rank=>rank>0));
  peer=null;step({actor:0,type:"restart"});match.advance();
  assert.equal(match.phase,"picking");assert.equal(match.scriptUnitReferences.length,0);
  assert(match.structures.every(unit=>unit.hp===unit.maxHp));report.duel.restarted=true;
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{
 await writeFile(new URL(isolated?"isolated-match.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
