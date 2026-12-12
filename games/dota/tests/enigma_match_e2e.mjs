import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";
import {createHash}from "node:crypto";
import {pathToFileURL}from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/enigma/",base);
await mkdir(out,{recursive:true});
const isolated=process.env.DOTA_ENIGMA_ISOLATED==="1";
const report={passed:false,isolated,scope:"Enigma actual compact commands, Malefice, Eidolon, Pulse and Black Hole channels",nativeRuntimeObserved:false,releaseReady:false,cases:[],maxOperationBytes:0,replayedFrames:0};
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const result=next(url,context);
   if(url!==registry)return result;
   const source=Buffer.from(result.source).toString();
   if(/\benigma:\s*enigmaKit\b/.test(source))return result;
   assert(source.includes("export const heroKeys="));
   return {...result,source:'import {enigmaKit}from "./enigma.mjs";\n'+source.replace("export const heroKeys=","kits.enigma=enigmaKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 assert(heroes.includes("enigma"),"Register original Uktl before Enigma actual Match acceptance");
 const {enigmaKit:kit}=await import("../shared/hero-kits/enigma.mjs");
 const original=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base));
 const data=JSON.parse(original),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 if(isolated&&!data.heroes.enigma){
  const profile=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.enigma=profile.hero;
  Object.assign(data.abilities,profile.abilities);
  Object.assign(data.summonedUnits,profile.summonedUnits);
  Object.assign(data.explicitSounds,profile.explicitSounds);
 }
 assert.equal(data.heroes.enigma.id,"Uktl");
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
  for(const [actor,key]of ["sven","enigma","sniper"].entries()){send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();}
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
  if([2,3].includes(arg))send(match,hero.actor,"groundCast",{arg,x:Math.round(target.x/256),y:Math.round(target.y/256)});
  else send(match,hero.actor,"cast",{arg,target:target?.id??0});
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
 const {isPaused,applyPause,removePause,applyStun}=await import("../shared/status.mjs");
 const mal=data.abilities.A0I7,conversion=data.abilities.A180,pulse=data.abilities.A0B1,hole=data.abilities.A1BX;
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture([rank,0,0,0]),hp=target.hp,mana=hero.mana;
  assert(!match.canCast(hero,0,ally));target.magicImmune=true;assert(!match.canCast(hero,0,target));target.magicImmune=false;
  const start=cast(match,hero,0,target),duration=rank*5,damage=(10+15*rank)*75;
  assert.equal(target.hp,hp-damage);assert.equal(target.stunUntil,start+duration);
  assert.equal(hero.cooldowns[0],start+300);assert.equal(hero.mana,mana-[11000,13000,15000,16000][rank-1]);
  const proxy=owned(match,target,"e00E")[0];
  assert(proxy?.hidden&&proxy.invulnerable);assert.equal(proxy.skillState.nativeAbilityLevels.A0X6,rank);
  if(rank===1){hero.points=1;send(match,1,"learn",{arg:0});}
  if(rank===2)match.damage(target,hero,hero.hp,"pure");
  if(rank===3)target.magicImmune=true;
  replay(match,39);assert.equal(target.stunUntil,start+duration);replay(match,1);
  if(rank!==3)assert.equal(target.stunUntil,start+40+duration);
  else{assert(target.stunUntil<=match.frame);target.magicImmune=false;}
  replay(match,40);assert.equal(target.stunUntil,start+80+duration);
  const hits=match.events.filter(event=>event.kind==="enigmaMalefice");
  assert.deepEqual(hits.map(event=>event.frame-start),[0,40,80]);
  assert.deepEqual(hits.map(event=>event.amount),[damage,rank===3?0:damage,damage]);
  replay(match,41);assert.equal(match.events.filter(event=>event.kind==="enigmaMalefice").length,3);
 }
 {
  const {match,hero,target}=fixture([1,0,0,0]);target.skillState.buffs=["B0BI"];
  cast(match,hero,0,target);replay(match,85);assert(!match.events.some(event=>event.kind==="enigmaMalefice"));
 }
 report.cases.push("GI3 capture, FQ3 immediate and timed packets, invulnerable proxy ownership, spell block, immunity and caster death");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture([0,rank,0,0]),to=creep(match,rank%2?target:ally,-680),mana=hero.mana;
  assert(!match.canCast(hero,1,ally));assert(!match.canCast(hero,1,target));
  const at=cast(match,hero,1,to),type=conversion.levels[rank-1].unitId;
  assert.equal(hero.mana,mana-17000);assert.equal(hero.cooldowns[1],at+700);assert.equal(to.hp,0);
  const copies=owned(match,hero,type);assert.equal(copies.length,3);
  for(const unit of copies){
   assert.equal(unit.expires,at+700);assert.equal(unit.hp,[18000,20000,22000,24000][rank-1]);
   assert(unit.controllable&&unit.skillState.buffs.includes("B0AR"));
   assert.equal(unit.playerColor,hero.playerColor);assert.equal(match.damage(target,unit,1000,"magic"),500);
   unit.idleAggro=false;match.clearOrder(unit);unit.nextAttack=at;
  }
  const unit=copies[0];assert(!match.command({actor:0,type:"unitMove",unit:unit.id,x:-820,y:832}));
  if(rank===1){
   send(match,1,"unitAttack",{unit:unit.id,target:target.id});replay(match,12);
   assert.equal(unit.skillState.eidolon.hits,1);
   match.clearOrder(unit);unit.idleAggro=false;
   for(let i=0;i<5;i++)assert(match.launchAttack(unit,target));
   assert(match.effects.some(effect=>effect.source===unit.id&&effect.projectile.model===data.summonedUnits.hwat.projectile));
   replay(match,5);
   assert.equal(owned(match,hero,type).length,4);assert.equal(unit.hp,unit.maxHp);
   const child=owned(match,hero,type).at(-1);assert(child.controllable&&child.skillState.eidolon.generation===2);
   for(let i=0;i<7;i++)assert(match.launchAttack(child,target));
   replay(match,5);assert.equal(owned(match,hero,type).length,4);
  }else if(rank===2){
   replay(match,699);assert(unit.hp>0);replay(match,1);assert.equal(unit.hp,0);
  }else{
   const x=unit.x;send(match,1,"unitMove",{unit:unit.id,x:-300,y:832});replay(match,6);assert.notEqual(unit.x,x);
  }
 }
 {
  const {match,hero,target}=fixture([0,1,0,0]),to=creep(match,target),mana=hero.mana;
  to.level=5;
  send(match,1,"cast",{arg:1,target:to.id});replay(match,8);
  assert.equal(hero.mana,mana);assert.equal(hero.cooldowns[1],0);assert(to.hp>0);
  assert(match.events.some(event=>event.kind==="interfaceError"&&event.audienceActor===1&&event.text===conversion.error.text));
  to.level=4;cast(match,hero,1,to);assert.equal(to.hp,0);
 }
 report.cases.push("G23 level gate, GO3 allegiance and LIFE, natively timed Eidolons, seat ownership, projectiles and split generation");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture([0,0,rank,0]),center=worldPoint(-900,832),mana=hero.mana;
  const inside=creep(match,target,-275-1/256),edge=creep(match,target,-275),outside=creep(match,target,-275+1/256),immune=creep(match,target),marker=creep(match,target);
  immune.magicImmune=true;marker.nativeAbilities=["A04R"];
  const start=cast(match,hero,2,center);assert.equal(hero.mana,mana-[9500,11000,12500,14000][rank-1]);assert.equal(hero.cooldowns[2],start+700);
  const carrier=owned(match,hero,"e00E")[0];assert.equal(carrier.expires,start+220);assert.equal(carrier.skillState.nativeAbilityLevels.A0B2,rank);
  assert(kit.visuals(match,hero).some(entry=>entry.model===pulse.effect.model));
  assert.equal(kit.audioLoops(match,hero)[0]?.key,pulse.sound);
  replay(match,19);assert.equal(target.hp,target.maxHp);replay(match,1);
  const bp=[300,375,450,525][rank-1];
  assert.equal(target.hp,target.maxHp-bp*100);
  for(const unit of [inside,edge,immune])assert.equal(unit.maxHp-unit.hp,5*bp);
  for(const unit of [outside,marker,ally])assert.equal(unit.hp,unit.maxHp);
  if(rank===1){hero.points=1;send(match,1,"learn",{arg:2});}
  if(rank===2)match.damage(target,hero,hero.hp,"pure");
  replay(match,20);assert.equal(match.events.findLast(event=>event.kind==="enigmaPulse").basisPoints,rank===1?375:bp);
  replay(match,180);assert.equal(match.frame,start+220);assert.equal(carrier.hp,0);
  assert.equal(match.events.filter(event=>event.kind==="enigmaPulse").length,11);assert.deepEqual(kit.audioLoops(match,hero),[]);
  replay(match,20);assert.equal(match.events.filter(event=>event.kind==="enigmaPulse").length,11);
 }
 report.cases.push("FR3 11 scripted ticks, 625 inclusive neighborhood, caster death, live A0B1 level, immunity, original AUdd and loop closure");
 for(const rank of [1,2,3])for(const scepter of [false,true]){
  const {match,hero,target,ally}=fixture([0,0,2,rank]),center=worldPoint(-780,832),mana=hero.mana;
  if(scepter){hero.inventory[0]=match.itemRules.newEntry("I0AY",0);match.syncInventory(hero);}
  const far=creep(match,target,-490),edge=creep(match,target,-355),outside=creep(match,target,-355+1/256);
  const immune=creep(match,target,-640);immune.magicImmune=true;
  const marker=creep(match,target,-645);marker.nativeAbilities=["A04R"];
  const at=cast(match,hero,3,center);
  assert.equal(hero.skillState.channel?.ability,scepter?"A2TX":"A1BX");
  assert.equal(hero.skillState.channel.until,at+80);assert.equal(hero.cooldowns[3],at+[4000,3800,3600][rank-1]);assert.equal(hero.mana,mana-[27500,35000,42500][rank-1]);
  const core=owned(match,hero,"u004")[0],shadows=owned(match,hero,"h06R");
  assert.equal(core.skillState.nativeAbilityLevels.A0C0,rank);assert.equal(shadows.length,4);
  assert.equal(owned(match,hero,"e00E")[0].skillState.nativeAbilityLevels.A0X3,1);
  replay(match,1);assert.equal(target.x,-662*256);assert.equal(edge.x,-357*256);assert.equal(outside.x,-355*256+1);
  assert(isPaused(match,target)&&isPaused(match,immune));assert(!isPaused(match,ally)&&!isPaused(match,marker));
  assert(!match.command({actor:2,type:"move",x:-700,y:840}));
  assert(kit.visuals(match,hero).some(entry=>entry.target===target.id&&entry.model===hole.targetArt.model));
  replay(match,18);assert.equal(target.hp,target.maxHp);
  replay(match,1);
  const event=match.events.findLast(entry=>entry.kind==="enigmaTidal");
  assert.deepEqual(event.hits.find(entry=>entry.target===target.id),{target:target.id,damage:rank*3750,bonus:scepter?37500:0});
  assert.equal(event.hits.find(entry=>entry.target===far.id)?.damage,rank*2500);
  assert.equal(event.hits.find(entry=>entry.target===immune.id)?.damage,0);
  assert.equal(marker.hp,marker.maxHp);
  replay(match,59);assert(hero.skillState.channel&&isPaused(match,target));
  replay(match,1);assert(!hero.skillState.channel&&!isPaused(match,target));assert.equal(core.hp,0);
  assert.deepEqual(match.events.filter(entry=>entry.kind==="enigmaTidal").map(entry=>entry.frame-at),[20,40,60,80]);
  for(const unit of shadows)assert.equal(unit.expires,at+100);
  replay(match,19);assert(shadows.every(unit=>unit.hp>0));replay(match,1);assert(shadows.every(unit=>unit.hp===0));
 }
 for(const reason of ["stop","stun","death"]){
  const {match,hero,target}=fixture([0,0,0,1]);
  cast(match,hero,3,worldPoint(-780,832));replay(match,6);assert(isPaused(match,target));
  applyPause(match,target,{token:"independent"});
  if(reason==="stop")send(match,1,"stop");
  if(reason==="stun")applyStun(match,hero,500);
  if(reason==="death")match.damage(target,hero,hero.hp,"pure");
  replay(match,1);assert(!hero.skillState.channel&&isPaused(match,target));
  removePause(match,target,"independent");assert(!isPaused(match,target));
  assert.equal(owned(match,hero,"u004").length,0);
  replay(match,30);assert(!match.events.some(event=>event.kind==="enigmaTidal"));
 }
 {
  const {match,hero}=fixture([0,0,0,1]);
  changePosition(match,hero,-7050,-3000);
  const mana=hero.mana;
  send(match,1,"groundCast",{arg:3,x:-7008,y:-3000});replay(match,10);
  assert.equal(hero.mana,mana);assert.equal(hero.cooldowns[3],0);
  assert(match.events.some(event=>event.kind==="interfaceError"&&event.text===hole.error.text));
  cast(match,hero,3,worldPoint(-7007,-3000));assert(hero.skillState.channel);
 }
 report.cases.push("GF3 G93 heroes and immune targets, fixed pull, Atdg and Scepter phases, six rect gate, independent pauses and all cancellation paths");
 for(const slot of [0,1,2,3]){
  const skills=[0,0,0,0];skills[slot]=1;
  const {match,hero,target}=fixture(skills);changePosition(match,target,-750);if(slot===1)creep(match,target,-690);
  const op=computerOrder(match,hero.actor);assert.equal(op?.actor,1);assert.equal(op.arg,slot);assert.equal(op.type,slot>=2?"groundCast":"cast");
  send(match,hero.actor,op.type,op);replay(match,10);assert(match.events.some(event=>event.kind==="cast"&&event.source===hero.id&&event.skill===slot));
  const before=match.checksum();kit.visuals(match,hero);kit.audioLoops(match,hero);assert.equal(match.checksum(),before);
 }
 report.cases.push("All four original AI order kinds, owner seat and pure render queries");
 if(process.env.DOTA_ENIGMA_DUEL==="1"){
  const match=new DotaMatch(grid,data,"duel"),counts={},commands=[],snapshots=[];
  let peer=null,last=0,until=0;
  function step(op){
   const bytes=encodeOperation({...op,sequence:match.sequences[op.actor]+1,frame:match.frame+1});
   report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
   commands.push(Buffer.from(bytes));assert(match.apply(decodeOperation(bytes)));
   if(peer)assert(peer.apply(decodeOperation(bytes)));
  }
  for(const [actor,key]of ["enigma","sven"].entries()){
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
    if(!event.kind.startsWith("enigma"))continue;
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
  assert(counts.enigmaMalefice>0&&counts.enigmaConversion>0&&counts.enigmaPulse>0&&counts.enigmaHole>0);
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
