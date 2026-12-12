import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";
import {createHash}from "node:crypto";
import {pathToFileURL}from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/broodmother/",base);
await mkdir(out,{recursive:true});
const isolated=process.env.DOTA_BROODMOTHER_ISOLATED==="1";
const report={passed:false,isolated,scope:"Broodmother actual compact commands, parasites, webs, bite, hunger and replay",nativeRuntimeObserved:false,releaseReady:false,cases:[],maxOperationBytes:0,replayedFrames:0};
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const result=next(url,context);
   if(url!==registry)return result;
   const source=Buffer.from(result.source).toString();
   if(/\bbroodmother:\s*broodmotherKit\b/.test(source))return result;
   assert(source.includes("export const heroKeys="));
   return {...result,source:'import {broodmotherKit}from "./broodmother.mjs";\n'+source.replace("export const heroKeys=","kits.broodmother=broodmotherKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {blindMissBasisPoints}=await import("../shared/blind.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 assert(heroes.includes("broodmother"),"Register original U006 before Broodmother actual Match acceptance");
 const {broodmotherKit:kit}=await import("../shared/hero-kits/broodmother.mjs");
 const original=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base));
 const data=JSON.parse(original),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 if(isolated&&!data.heroes.broodmother){
  const profile=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.broodmother=profile.hero;
  Object.assign(data.abilities,profile.abilities);
  Object.assign(data.summonedUnits,profile.summonedUnits);
  Object.assign(data.explicitSounds,profile.explicitSounds);
 }
 assert.equal(data.heroes.broodmother.id,"U006");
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
  for(const [actor,key]of ["sven","broodmother","sniper"].entries()){send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();}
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
  if(arg===1)send(match,hero.actor,"groundCast",{arg,x:Math.round(target.x/256),y:Math.round(target.y/256)});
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
 const spawn=data.abilities.A0BH,web=data.abilities.A2ZS,bite=data.abilities.A0BK,hunger=data.abilities.A0WQ;
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture([rank,0,0,0]),mana=hero.mana;
  assert(!match.canCast(hero,0,ally));assert(!match.canCast(hero,0,hero));
  for(const field of ["hidden","magicImmune","invulnerable","mechanical","ward"]){
   target[field]=true;assert(!match.canCast(hero,0,target),field);delete target[field];
  }
  target.hp=rank*5625;const start=match.frame,at=cast(match,hero,0,target);
  assert.equal(at-start,5);assert.equal(hero.mana,mana-12000);assert.equal(hero.cooldowns[0],at+200);
  const shot=match.effects.find(hit=>hit.skill===0);
  assert.equal(shot.speed,1200);assert.equal(shot.projectile.model,spawn.projectile.model);
  replay(match,4);assert(!target.skillState.buffs?.includes("B0E7"));assert.equal(target.hp,rank*5625);
  replay(match,1);assert(target.skillState.buffs.includes("B0E7"));
  assert(kit.visuals(match,hero).some(entry=>entry.model===spawn.buff.model&&entry.target===target.id));
  replay(match,1);assert.equal(target.hp,0);
  const children=owned(match,hero,"n019");assert.equal(children.length,rank);
  for(const unit of children){
   assert.equal(unit.ownerHeroId,hero.id);assert.equal(unit.playerColor,hero.playerColor);
   assert(unit.controllable&&unit.hp===45000);assert.equal(unit.expires,unit.bornAt+1200);assert(unit.skillState.buffs.includes("BFig"));
   assert.equal(match.ownedAbility(1,unit.id)?.abilityId,"A002");assert(!match.ownedAbility(0,unit.id));
   assert(!match.command({actor:0,type:"unitMove",unit:unit.id,x:-500,y:832}));
  }
  const unit=children[0],x=unit.x;
  send(match,1,"unitMove",{unit:unit.id,x:-400,y:832});
  replay(match,4);assert.notEqual(unit.x,x);
  if(rank===1){
   replay(match,unit.expires-match.frame-1);assert(unit.hp>0);
   replay(match,1);assert.equal(unit.hp,0);
  }
 }
 report.cases.push("ANpa original missile, all four ranks, B0E7 one poll after arrival, unit seats, movement and exact BFig lifetime");
 for(const failure of ["blocked","disjoint","immune","death","timeout"]){
  const {match,hero,target}=fixture([1,0,0,0]);
  if(failure==="blocked")target.skillState.buffs=["B0BI"];
  const at=cast(match,hero,0,target);
  if(failure==="disjoint")match.disjoint(target);
  if(failure==="immune")target.magicImmune=true;
  if(failure==="death")match.damage(hero,target,target.hp,"pure");
  if(failure==="timeout")changePosition(match,target,3000);
  replay(match,85);assert.equal(owned(match,hero,"n019").length,0);
  assert(!match.events.some(event=>event.frame>at&&event.kind==="broodmotherDamage"),failure);
 }
 for(const edge of [39,40]){
  const {match,hero,target,ally}=fixture([1,0,0,0]);hero.points=1;
  cast(match,hero,0,target);send(match,1,"learn",{arg:0});replay(match,6);
  const hit=match.events.find(entry=>entry.kind==="broodmotherDamage");
  assert.equal(hit.raw,15000);assert.equal(hit.amount,11250);
  replay(match,edge-1);match.damage(ally,target,target.hp,"pure");
  assert.equal(owned(match,hero,"n019").length,edge===39?1:0);
 }
 {
  const {match,hero,target}=fixture([1,0,0,0]);
  send(match,1,"autocastOn",{arg:0});replay(match,1);assert(kit.autocastState(match,hero,0).enabled);
  send(match,1,"autocastOff",{arg:0});replay(match,1);assert(!kit.autocastState(match,hero,0).enabled);
  assert.equal(hero.mana,hero.maxMana);match.clearOrder(hero);
  send(match,1,"autocastOn",{arg:0});replay(match,12);
  assert(match.events.some(event=>event.kind==="broodmotherDamage"&&event.target===target.id));
 }
 report.cases.push("GX4 300-poll timeout, live rank damage and captured native count, block and disjoint, expiry and autocast");
 {
  const {match,hero,target,ally}=fixture([1,0,0,0]);target.hp=100;
  cast(match,hero,0,target);replay(match,6);
  const spider=owned(match,hero,"n019")[0];
  assert(!match.command({actor:0,type:"unitAbilityOrder",unit:spider.id,arg:0}));
  send(match,1,"unitAbilityOrder",{unit:spider.id,arg:0});replay(match,1);
  assert(!spider.skillState.broodmotherSpider.autocast);
  const foe=creep(match,target,-600,832);
  send(match,1,"unitAttack",{unit:spider.id,target:foe.id});replay(match,12);
  assert(!foe.skillState.buffs.includes("BNpa"));assert(foe.skillState.buffs.includes("Bpoi"));
  assert.equal(match.stats(foe).speed,Math.floor(85*match.blueprint(foe).moveSpeed/100));
  assert(match.events.some(event=>event.kind==="broodmotherPoison"&&event.amount===800));
  send(match,1,"unitAbilityOrder",{unit:spider.id,arg:0});replay(match,31);
  assert(foe.skillState.buffs.includes("BNpa"));
  match.damage(ally,foe,foe.hp,"pure");
  const children=owned(match,hero,"n01E");assert.equal(children.length,1);
  const unit=children[0];
  assert.equal(unit.hp,17500);assert.equal(unit.expires-unit.bornAt,1200);assert(!match.ownedAbility(1,unit.id));
  send(match,1,"unitStop",{unit:spider.id});replay(match,1);
  const another=creep(match,target,-590,832);another.hp=10;
  assert(match.launchAttack(unit,another));assert.equal(another.hp,0);
  assert.equal(owned(match,hero,"n01E").length,1);
 }
 report.cases.push("Owned Spiderling A002 toggle, A0BJ damage and slow, delayed Spiderite hatch and non-recursive children");
 {
  const {match,hero}=fixture();hero.points=4;
  send(match,1,"learn",{arg:1});replay(match,1);
  const at=match.frame,spin=hero.skillState.broodmother.web;
  assert.equal(spin.charges,1);assert.equal(hero.skillState.nativeIntegers[830],1);assert.equal(match.rank(hero,1).nativeAbility,"A2ZX");
  const castAt=cast(match,hero,1,hero);
  assert.equal(hero.mana,hero.maxMana-5000);assert.equal(hero.cooldowns[1],castAt);assert.equal(spin.charges,0);
  assert.equal(match.rank(hero,1).nativeAbility,"A2ZU");assert(kit.abilityPresentation(match,hero,1).icon.endsWith("btncancel.blp"));
  const mana=hero.mana;
  cast(match,hero,1,hero);assert.equal(hero.mana,mana);assert.equal(owned(match,hero,"o003").length,1);
  const error=match.events.find(event=>event.kind==="interfaceError");assert.equal(error.text,"No more charges");assert.equal(error.audienceActor,1);
  assert(match.events.some(event=>event.kind==="skillSound"&&event.key===web.noCharges.sound&&event.audienceActor===1));
  const first=owned(match,hero,"o003")[0];assert(!first.controllable&&!match.canAttack(first,match.hero(2)));
  replay(match,at+799-match.frame);assert.equal(spin.charges,0);
  replay(match,1);assert.equal(spin.charges,1);
  cast(match,hero,1,hero);replay(match,at+1600-match.frame);cast(match,hero,1,hero);
  assert.equal(first.hp,0);assert.equal(owned(match,hero,"o003").length,2);
  for(let i=2;i<=4;i++){send(match,1,"learn",{arg:1});replay(match,1);assert(owned(match,hero,"o003").every(unit=>unit.skillState.nativeAbilityLevels.A0BF===i));}
  replay(match,at+4800-match.frame);
  for(let charges=4;charges>0;charges--){
   assert.equal(spin.charges,charges);assert.equal(match.rank(hero,1).nativeAbility,web.charges[charges]);
   assert.equal(match.rank(hero,1).mana,50);cast(match,hero,1,hero);
  }
  assert.equal(hero.skillState.nativeIntegers[279],6);assert.equal(spin.charges,0);
 }
 report.cases.push("GJI charge variants, timer phase, PZI, G34 rank updates and oldest-first replacement");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture([0,rank,0,0]);
  replay(match,120);
  const speed=match.stats(hero).speed,regen=match.stats(hero).hpRegen,allySpeed=match.stats(ally).speed;
  cast(match,hero,1,hero);replay(match,4);
  const center=owned(match,hero,"o003")[0],bonus=[20,25,30,35][rank-1];
  assert.equal(match.stats(hero).hpRegen,regen+rank*200);
  assert.equal(match.stats(hero).speed,Math.round(speed*(100+bonus*2)/100));
  assert.equal(match.stats(ally).speed,allySpeed);assert(hero.pathingDisabled);
  assert(hero.nativeAbilities.includes("A021")&&hero.nativeAbilities.includes("Aeth"));
  assert(!match.isInvisible(hero));
  replay(match,40);assert(match.isInvisible(hero));assert(!match.visibleTo(1,hero));
  target.trueSightRadius=350;assert(match.visibleTo(1,hero));
  match.damage(target,hero,200,"pure");replay(match,4);assert(hero.pathingDisabled);
  match.damage(target,hero,201,"pure");const at=match.frame;replay(match,4);assert(!hero.pathingDisabled);
  assert.equal(match.stats(hero).speed,Math.round(speed*(100+bonus)/100));assert(match.isInvisible(hero));
  replay(match,at+119-match.frame);assert(!hero.pathingDisabled);
  replay(match,4);assert(hero.pathingDisabled);
  for(const dx of [-1,0,1]){
   changePosition(match,hero,(center.x+900*256+dx)/256);
   replay(match,4);assert.equal(hero.pathingDisabled,dx<=0);
  }
  assert(!match.isInvisible(hero));assert.equal(match.stats(hero).speed,speed);
  assert.equal(match.stats(hero).hpRegen,regen);
 }
 {
  const {match,hero,target}=fixture([1,2,0,0]);replay(match,120);target.hp=10;
  cast(match,hero,1,hero);replay(match,44);assert(match.isInvisible(hero));
  cast(match,hero,0,target);assert(!match.isInvisible(hero));replay(match,10);
  const spider=owned(match,hero,"n019")[0];assert(spider.pathingDisabled&&spider.nativeAbilities.includes("A29C"));
  replay(match,40);assert(match.isInvisible(spider));
  const normal=creep(match,target);normal.ownerActor=-1;
  match.damage(normal,hero,1000,"pure");replay(match,4);assert(hero.pathingDisabled);
  hero.nativeAbilities.push("A0RN");match.damage(target,hero,1000,"pure");replay(match,4);assert(hero.pathingDisabled);
  hero.nativeAbilities=hero.nativeAbilities.filter(id=>id!=="A0RN");
  const roshan=match.spawnSummoned(target,data.roshan.unit,[-750,832]);roshan.ownerActor=-1;roshan.idleAggro=false;
  match.damage(roshan,hero,1000,"pure");replay(match,4);assert(!hero.pathingDisabled);
 }
 report.cases.push("G64 rank speed, life regen, fixed256 900 radius, hero and spider Apiv fade, true sight, damage source and 6 s timeout");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0]);changePosition(match,target,-850);
  const speed=match.stats(target).speed;
  const hit=match.launchAttack(hero,target);assert(!hit.miss);
  assert.equal(blindMissBasisPoints(match,target),2000+1000*rank);
  assert.equal(match.stats(target).speed,Math.floor(speed*(10-rank)/10));
  assert(kit.visuals(match,hero).some(entry=>entry.model===bite.buff.model&&entry.target===target.id));
  replay(match,39);assert(blindMissBasisPoints(match,target)>0);
  replay(match,1);assert.equal(blindMissBasisPoints(match,target),0);assert.equal(match.stats(target).speed,speed);
  const unit=creep(match,target);match.launchAttack(hero,unit);
  assert.equal(unit.skillState.blinds[0].until,match.frame+80);replay(match,8);match.launchAttack(hero,unit);
  assert.equal(unit.skillState.blinds.length,1);assert.equal(unit.skillState.blinds[0].until,match.frame+80);
  unit.skillState.buffs=[];replay(match,1);assert.equal(blindMissBasisPoints(match,unit),0);assert.equal(match.stats(unit).speed,match.blueprint(unit).moveSpeed);
  target.magicImmune=true;match.launchAttack(hero,target);assert.equal(blindMissBasisPoints(match,target),0);
 }
 report.cases.push("A0BK actual ordinary attack triggers all ANdh ranks, blind, slow, purge, immunity, refresh and hero/nonhero timing");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture([0,0,0,rank]);changePosition(match,target,-850);
  const min=match.stats(hero).min,mana=hero.mana;hero.hp=500000;
  const at=cast(match,hero,3);
  assert.equal(hero.mana,mana-10000);assert.equal(hero.cooldowns[3],at+900);
  assert.equal(match.stats(hero).min,min+40+20*rank);
  assert(hero.nativeAbilities.includes("A0WR"));assert(hero.skillState.buffs.includes("B01E"));
  assert(kit.visuals(match,hero).some(entry=>entry.model===hunger.effect.model));
  const hp=target.hp,before=hero.hp;
  match.launchAttack(hero,target);assert.equal(hero.hp-before,Math.floor((hp-target.hp)*(40+rank*20)/100));
  replay(match,279);assert.equal(match.stats(hero).min,min+40+20*rank);
  replay(match,1);assert.equal(match.stats(hero).min,min);assert(!hero.nativeAbilities.includes("A0WR"));
 }
 for(const reason of ["purge","death","interrupt"]){
  const {match,hero,target}=fixture([0,0,0,1]);const before=match.stats(hero).min;
  if(reason==="interrupt"){
   send(match,1,"cast",{arg:3});replay(match,1);send(match,1,"hold");replay(match,6);
   assert.equal(hero.mana,hero.maxMana);assert.equal(hero.cooldowns[3],0);
  }else{
   cast(match,hero,3);
   if(reason==="purge"){
    kit.onSpellEffect(match,target,{ability:"AIpg",target:target.id});assert(match.stats(hero).min>before);
    kit.onSpellEffect(match,target,{ability:"AIpg",target:hero.id});
   }else match.damage(target,hero,hero.hp,"pure");
  }
  assert.equal(match.stats(hero).min,before);
 }
 report.cases.push("A0WR damage, post-armor lifesteal, 14 s expiration, matched E31 purge, death and cancelled windup");
 for(const slot of [0,1,3]){
  const skills=[0,0,0,0];skills[slot]=1;
  const {match,hero}=fixture(skills);replay(match,1);
  const op=computerOrder(match,hero.actor);
  assert.equal(op?.arg,slot);assert.equal(op.actor,1);assert.equal(op.type,slot===1?"groundCast":"cast");
  send(match,hero.actor,op.type,op);replay(match,10);
  assert(match.events.some(event=>event.kind==="cast"&&event.source===hero.id&&event.skill===slot));
  const before=match.checksum();kit.visuals(match,hero);assert.equal(match.checksum(),before);
 }
 report.cases.push("AI legal casts, owning seat, compact orders and pure visuals");
 if(process.env.DOTA_BROODMOTHER_DUEL==="1"){
  const match=new DotaMatch(grid,data,"duel"),counts={},commands=[],snapshots=[];
  let peer=null,last=0,until=0;
  function step(op){
   const bytes=encodeOperation({...op,sequence:match.sequences[op.actor]+1,frame:match.frame+1});
   report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
   commands.push(Buffer.from(bytes));assert(match.apply(decodeOperation(bytes)));
   if(peer)assert(peer.apply(decodeOperation(bytes)));
  }
  for(const [actor,key]of ["broodmother","sven"].entries()){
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
    if(!event.kind.startsWith("broodmother"))continue;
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
  assert(counts.broodmotherDamage>0&&counts.broodmotherWeb>0&&counts.broodmotherBite>0&&counts.broodmotherHunger>0);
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
