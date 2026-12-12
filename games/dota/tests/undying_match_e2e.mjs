import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";
import {createHash}from "node:crypto";
import {pathToFileURL}from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/undying/",base);
await mkdir(out,{recursive:true});
const isolated=process.env.DOTA_UNDYING_ISOLATED==="1";
const report={passed:false,isolated,scope:"Undying actual compact commands, strength, Soul Rip, tombstones and plague and replay",nativeRuntimeObserved:false,releaseReady:false,cases:[],maxOperationBytes:0,replayedFrames:0};
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const result=next(url,context);
   if(url!==registry)return result;
   const source=Buffer.from(result.source).toString();
   if(/\bundying:\s*undyingKit\b/.test(source))return result;
   assert(source.includes("export const heroKeys="));
   return {...result,source:'import {undyingKit}from "./undying.mjs";\n'+source.replace("export const heroKeys=","kits.undying=undyingKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 assert(heroes.includes("undying"),"Register original H00R before Undying actual Match acceptance");
 const {undyingKit:kit}=await import("../shared/hero-kits/undying.mjs");
 const original=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base));
 const data=JSON.parse(original),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 if(isolated&&!data.heroes.undying){
  const profile=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.undying=profile.hero;
  Object.assign(data.abilities,profile.abilities);
  Object.assign(data.summonedUnits,profile.summonedUnits);
  Object.assign(data.explicitSounds,profile.explicitSounds);
 }
 assert.equal(data.heroes.undying.id,"H00R");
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
  for(const [actor,key]of ["sven","undying","sniper"].entries()){send(match,actor,"pick",{arg:heroes.indexOf(key)});match.advance();}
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
  if([0,2].includes(arg))send(match,hero.actor,"groundCast",{arg,x:Math.round(target.x/256),y:Math.round(target.y/256)});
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
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture([rank,0,0,0]),origin=worldPoint(-800,832),mana=hero.mana;
  changePosition(match,target,-450);
  const beforeHero=match.stats(hero),beforeTarget=match.stats(target);
  const a=creep(match,target,-450-1/256),b=creep(match,target,-450),c=creep(match,target,-450+1/256);
  const shield=creep(match,target),hidden=creep(match,target),immune=creep(match,target);
  shield.nativeAbilities=["A04R"];hidden.hidden=true;immune.magicImmune=true;
  const frame=cast(match,hero,0,origin),raw=[20,60,100,140][rank-1]*100;
  assert.equal(hero.mana,mana-[7000,9000,11000,13000][rank-1]);assert.equal(hero.cooldowns[0],frame+[200,160,120,80][rank-1]);
  assert.equal(match.stats(hero).STR,beforeHero.STR+4);assert.equal(match.stats(target).STR,beforeTarget.STR-4);
  assert.equal(hero.maxHp,1000000+7600);assert.equal(target.maxHp,1000000-7600);
  assert.equal(hero.hp,hero.maxHp);assert.equal(target.hp,target.maxHp-Math.floor(raw*75/100));
  assert.equal(ally.hp,ally.maxHp);
  for(const unit of [a,b,hidden])assert.equal(unit.hp,50000-raw);
  for(const unit of [c,shield,immune])assert.equal(unit.hp,50000);
  assert(match.corpses.some(entry=>entry.model===data.summonedUnits.h07J.model));
  const visuals=kit.visuals(match,hero);
  assert(visuals.some(entry=>entry.model===data.abilities.A15S.effect.model));
  assert(visuals.some(entry=>entry.model===data.abilities.A15S.caster.model));
  replay(match,4);
 }
 {
  const {match,hero,target}=fixture([4,0,0,0]),base=match.stats(target).STR;
  target.skillState.nativeAttributes={STR:6-base,INT:0,AGI:0};
  const original=match.stats(hero).STR,start=cast(match,hero,0,target);
  assert.equal(match.stats(target).STR,2);
  replay(match,80);const second=cast(match,hero,0,target);
  assert.equal(match.stats(target).STR,1);assert.equal(match.stats(hero).STR,original+5);
  replay(match,start+799-match.frame);assert.equal(match.stats(target).STR,1);
  replay(match,1);assert.equal(match.stats(target).STR,5);assert.equal(match.stats(hero).STR,original+1);
  replay(match,second+800-match.frame);assert.equal(match.stats(target).STR,6);assert.equal(match.stats(hero).STR,original);
 }
 for(const dead of ["hero","target"]){
  const {match,hero,target}=fixture([4,0,0,0]),before=match.stats(hero).STR,other=match.stats(target).STR;
  cast(match,hero,0,target);
  const victim=dead==="hero"?hero:target,killer=victim===hero?target:hero;
  match.damage(killer,victim,victim.hp,"pure");assert.equal(victim.hp,0);
  assert.equal(match.stats(hero).STR,before+(dead==="hero"?0:4));assert.equal(match.stats(target).STR,other-(dead==="target"?0:4));
  replay(match,2);assert.equal(victim.hp,0);
 }
 report.cases.push("VO4 inclusive 350, enemy gates and native V14 strength transfers, stacked floor, expiry, caster and target deaths");
 for(let rank=1;rank<=4;rank++){
  for(const hostile of [true,false]){
   const {match,hero,target,ally}=fixture([0,rank,0,0]),to=hostile?target:ally,other=hostile?ally:target;
   changePosition(match,other,-3000);to.hp=500000;
   const contributors=Array.from({length:19},(_,i)=>creep(match,i%2?ally:target,-990+i*10));
   contributors[0].hp=1500;
   const mana=hero.mana,frame=cast(match,hero,1,to),count=9+rank*2,hp=(14+4*rank)*100;
   assert.equal(hero.mana,mana-[5000,7500,10000,12500][rank-1]);assert.equal(hero.cooldowns[1],frame+[480,360,240,120][rank-1]);
   assert.equal(to.hp,500000+count*(hostile?-Math.floor(hp*75/100):hp));
   assert.equal(contributors[0].hp,100);
   assert.equal(contributors.filter(unit=>unit.hp<unit.maxHp).length,count);
   const lines=kit.visuals(match,hero).filter(entry=>entry.kind==="lightning");
   assert.equal(lines.length,count);assert(lines.every(line=>line.target===to.id&&line.type==="SPLK"&&line.until===frame+12));
   replay(match,11);assert.equal(kit.visuals(match,hero).length,count);replay(match,1);assert.equal(kit.visuals(match,hero).length,0);
  }
 }
 {
  const {match,hero,target,ally}=fixture([0,1,0,0]);
  const zombie=match.spawnSummoned(hero,data.summonedUnits.n0F5,[-900,832]);zombie.idleAggro=false;zombie.magicImmune=true;
  const hidden=creep(match,target),immune=creep(match,target),marker=creep(match,target);
  hidden.hidden=true;immune.magicImmune=true;marker.nativeAbilities=["A04R"];
  const inside=creep(match,ally,-960+1325-1/256),edge=creep(match,ally,-960+1325),outside=creep(match,ally,-960+1325+1/256);
  changePosition(match,target,4000);changePosition(match,ally,-3500);
  hero.hp=500000;cast(match,hero,1,hero);
  assert.equal(hero.hp,500000+3*1800);assert.equal(zombie.hp,zombie.maxHp);
  for(const unit of [inside,edge])assert.equal(unit.hp,48200);
  for(const unit of [outside,hidden,immune,marker])assert.equal(unit.hp,50000);
 }
 {
  const {match,hero,target}=fixture([0,1,0,0]);
  const friendly=match.spawnSummoned(hero,data.summonedUnits.n0FJ,[-830,832]),enemy=match.spawnSummoned(target,data.summonedUnits.n0FI,[-700,832]);
  friendly.hp=1000;friendly.magicImmune=true;
  assert(!match.canCast(hero,1,enemy));assert(match.canCast(hero,1,friendly));
  cast(match,hero,1,friendly);assert(friendly.hp>1000);
 }
 report.cases.push("V34 limits and V54 V64 per-donor settlement, SPLK lifetime, D81 visible caster radius and own tomb");
 const tombIds=["n0FJ","n0FI","n0F6","n0FH"];
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,ally}=fixture([0,0,rank,0]);
  const mark=worldPoint(-900,832),mana=hero.mana;
  const edge=creep(match,target,-900+425+200*rank),outside=creep(match,target,-900+425+200*rank+1/256);
  const ignored=creep(match,target),hidden=creep(match,target);ignored.nativeAbilities=["A04R"];hidden.hidden=true;
  const immune=creep(match,target);immune.magicImmune=true;
  match.vision.update(match,true);
  const frame=cast(match,hero,2,mark),tomb=owned(match,hero,tombIds[rank-1])[0],zombies=owned(match,hero,"n0F5");
  assert.equal(hero.mana,mana-[12000,13000,14000,15000][rank-1]);assert.equal(hero.cooldowns[2],frame+1200);
  assert.equal(tomb.hp,rank*20000);assert.equal(tomb.expires,frame+(10+5*rank)*20);assert(tomb.magicImmune);
  assert.equal(tomb.animationOverride.sequence,"Stand Work");assert.equal(tomb.ownerActor,1);assert(!tomb.controllable);
  assert.equal(owned(match,hero,"e01V").length,1);
  const workers=owned(match,hero,"h07H");assert.equal(workers.length,3);
  assert(workers.every(unit=>unit.animationOverride.sequence==="Stand Work Gold"));
  assert.equal(match.events.find(entry=>entry.kind==="skillSound")?.key,"undyingTombstone");
  assert.deepEqual(zombies.map(z=>z.order.target).sort((a,b)=>a-b),[target.id,edge.id,immune.id].sort((a,b)=>a-b));
  const zombie=zombies.find(unit=>unit.order.target===target.id);
  for(const actor of [0,1])assert(!match.command({actor,type:"unitMove",unit:zombie.id,x:-700,y:830}));
  assert.equal(zombie.playerColor,hero.playerColor);assert(!zombie.controllable);
  const before=target.hp;
  replay(match,6);assert(target.hp<before);assert.equal(match.stats(target).speed,Math.floor(data.heroes.sniper.moveSpeed*93/100));
  assert(target.skillState.buffs.includes("B0AM"));
  assert(kit.visuals(match,hero).some(entry=>entry.target===target.id&&entry.model===data.abilities.A15V.strike.art.model));
  replay(match,53);assert.equal(owned(match,hero,"n0F5").length,3);
  replay(match,1);assert.equal(owned(match,hero,"n0F5").length,6);
  replay(match,6);assert.equal(match.stats(target).speed,Math.floor(data.heroes.sniper.moveSpeed*86/100));
  match.damage(ally,immune,immune.hp,"pure");assert.equal(owned(match,hero,"n0F5").length,4);
  const survivor=owned(match,hero,"n0F5").find(unit=>unit.order?.target===edge.id);survivor.hp=100;
  match.damage(target,tomb,tomb.hp,"pure");
  assert.equal(owned(match,hero,"h07H").length,0);assert.equal(owned(match,hero,"n0F5").length,1);assert.equal(survivor.hp,100);
  assert(match.reveals.some(entry=>entry.team===target.team&&entry.radius===600&&entry.until===match.frame+8));
  replay(match,49);assert(target.skillState.buffs.includes("B0AM"));
  replay(match,1);assert(!target.skillState.buffs.includes("B0AM"));
  assert.equal(match.stats(target).speed,data.heroes.sniper.moveSpeed);
  assert.equal(outside.hp,outside.maxHp);
 }
 for(const check of ["absolute","relative","hidden"]){
  const {match,hero,target}=fixture([0,0,2,0]);
  match.advance();
  const start=cast(match,hero,2,worldPoint(-930,832)),zombie=owned(match,hero,"n0F5")[0];
  zombie.nextAttack=start+999;zombie.windup=null;
  if(check==="hidden"){
   target.hidden=true;replay(match,30);assert(zombie.hp>0);
   target.hidden=false;replay(match,10);
   target.hidden=true;replay(match,39);assert(zombie.hp>0);
   replay(match,1);assert.equal(zombie.hp,0);continue;
  }
  target.maxHp=check==="absolute"?60000:100000;
  const threshold=check==="absolute"?20000:25000;
  replay(match,9);target.hp=threshold;replay(match,1);
  assert.equal(target.hp,threshold);assert(!zombie.skillState?.buffs?.includes("B0AN"));
  replay(match,9);target.hp=threshold-1;replay(match,1);
  assert(zombie.skillState.buffs.includes("B0AN"));assert.equal(match.stats(zombie).speed,522);
  assert.equal(match.stats(zombie).interval,22);
  assert.equal(kit.visuals(match,hero).filter(entry=>entry.target===zombie.id&&entry.buff==="B0AN").length,2);
 }
 {
  const {match,hero,target}=fixture([0,0,1,0]);target.hidden=true;
  const tree=match.destructibles.livingTrees().find(unit=>Math.abs(unit.x/256)<6000&&Math.abs(unit.y/256)<6000);
  assert(tree);Object.assign(hero,{x:tree.x,y:tree.y});match.unitBodies.invalidate();match.vision.update(match,true);
  const at=cast(match,hero,2,tree),tomb=owned(match,hero,"n0FJ")[0];assert(!match.destructibles.alive(tree.id));
  replay(match,299);assert.equal(match.frame,at+299);assert(tomb.hp>0);
  replay(match,1);assert.equal(tomb.hp,0);assert.equal(owned(match,hero,"h07H").length,0);
 }
 report.cases.push("VW4 original four forms, spawn timing and C81, VA4 strict thresholds, VF4 cleanup, tree square and timed death");
 function equip(match,hero){hero.inventory[0]=match.itemRules.newEntry("I0L5",0);match.syncInventory(hero);}
 for(const rank of [1,2,3])for(const upgraded of [false,true]){
  const {match,hero,target,ally}=fixture([0,0,0,rank]),mana=hero.mana;
  if(upgraded)equip(match,hero);
  changePosition(match,target,-760);
  const frame=cast(match,hero,3),definition=data.abilities.A15J;
  assert.equal(hero.mana,mana-10000);assert.equal(hero.cooldowns[3],frame+1500);
  assert.equal(match.blueprint(hero).id,"H07I");assert.equal(match.blueprint(hero).model,definition.form.model);
  assert(hero.skillState.buffs.includes("B0AH"));
  assert.deepEqual(target.skillState.slows.map(entry=>entry.moveBasisPoints).sort((a,b)=>a-b),[500,500,1000]);
  assert(kit.visuals(match,hero).some(entry=>entry.model===definition.auras[0].buff.model&&entry.target===target.id));
  assert(!hero.skillState.undying.golem.bookHidden);replay(match,1);assert(hero.skillState.undying.golem.bookHidden);
  const base=(upgraded?2500:1500)+rank*500;
  const damage=amount=>{const before=target.hp;match.damage(ally,target,amount,"pure");return before-target.hp;};
  assert.equal(damage(400),400);
  assert.equal(damage(401),401+Math.floor(401*base/10000));
  assert.equal(damage(10000),10000+base);
  changePosition(match,target,-760+1/256);
  assert.equal(damage(10000),10000+Math.floor(base-1500*(50*256+1)/(625*256)));
  changePosition(match,target,-960+775-1/256);
  assert.equal(damage(10000),10000+base-1500);
  changePosition(match,target,-960+775);assert.equal(damage(10000),10000);
  changePosition(match,target,-960+775+1/256);assert.equal(damage(10000),10000);
  const other=creep(match,target,-960+750+1/256);
  replay(match,1);const before=other.hp;match.damage(ally,other,10000,"pure");assert.equal(before-other.hp,10000);
  assert(!target.skillState.buffs.includes("B0AI"));
  if(rank===1&&!upgraded){
   replay(match,frame+599-match.frame);assert.equal(match.blueprint(hero).id,"H07I");
   replay(match,1);assert.equal(match.blueprint(hero).id,"H00R");assert(!hero.skillState.buffs.includes("B0AH"));
  }
 }
 for(const kind of ["hero","unit","illusion","dead","expired"]){
  const {match,hero,target,ally}=fixture([0,0,0,2]);
  const victim=kind==="hero"?target:creep(match,target,-660);
  if(kind==="illusion")victim.illusion=true;
  const at=cast(match,hero,3);
  if(kind==="expired")replay(match,at+598-match.frame);
  hero.hp=300000;
  match.damage(ally,victim,victim.hp,"pure");
  if(kind==="illusion"){assert.equal(owned(match,target,"h07Y").length,0);continue;}
  const flight=owned(match,target,"h07Y")[0];assert(flight);assert.equal(hero.hp,300000);
  if(kind==="dead")match.damage(target,hero,hero.hp,"pure");
  if(kind==="hero")equip(match,hero);
  const x=flight.x;replay(match,1);
  if(kind==="dead"){assert.equal(flight.hp,0);assert.equal(hero.hp,0);continue;}
  assert.equal(x-flight.x,18*256);
  replay(match,8);assert(flight.hp>0);
  replay(match,1);assert.equal(flight.hp,0);
  const heal=match.events.findLast(entry=>entry.kind==="undyingHeal");
  assert.equal(heal?.amount,kind==="hero"?100000:20000);
  if(kind==="expired")assert.equal(match.blueprint(hero).id,"H00R");
 }
 report.cases.push("AEme and A17A, VM4 strict limits, Scepter, 30 ms IJ1 corpse flight, post-form arrival, death and illusion exclusions");
 {
  const {match,hero,target,ally}=fixture([0,0,0,1]);
  const recipe=data.recipes.find(entry=>entry.result==="I0AY");
  for(const [index,id]of recipe.effectiveComponents.entries())hero.inventory[index]=match.itemRules.newEntry(id,0);
  assert(match.itemRules.combinations(hero.inventory,0).ok);
  assert.equal(hero.inventory[0].id,recipe.result);match.syncInventory(hero);
  changePosition(match,target,-800);
  cast(match,hero,3);const hp=target.hp;
  match.damage(ally,target,10000,"pure");assert.equal(hp-target.hp,13000);
  match.damage(ally,target,target.hp,"pure");hero.hp=500000;
  hero.inventory[0]=null;match.syncInventory(hero);replay(match,6);
  assert.equal(match.events.findLast(entry=>entry.kind==="undyingHeal")?.amount,60000);
 }
 report.cases.push("F9O ED1 Scepter conversion from native recipe I0AY and losing Scepter before VL4");
 for(const slot of [0,1,2,3]){
  const levels=[0,0,0,0];levels[slot]=1;
  const {match,hero}=fixture(levels);const op=computerOrder(match,hero.actor);
  assert.equal(op.actor,1);assert.equal(op.arg,slot);assert.equal(op.type,[0,2].includes(slot)?"groundCast":"cast");
  send(match,hero.actor,op.type,op);replay(match,12);
  assert(match.events.some(entry=>entry.kind==="cast"&&entry.source===hero.id&&entry.skill===slot));
  const checksum=match.checksum();kit.visuals(match,hero);assert.equal(match.checksum(),checksum);
 }
 report.cases.push("Actual AI seat, original order modes, restoration and pure visual queries");
 if(process.env.DOTA_UNDYING_DUEL==="1"){
  const match=new DotaMatch(grid,data,"duel"),counts={},commands=[],snapshots=[];
  let peer=null,last=0,until=0;
  function step(op){
   const bytes=encodeOperation({...op,sequence:match.sequences[op.actor]+1,frame:match.frame+1});
   report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
   commands.push(Buffer.from(bytes));assert(match.apply(decodeOperation(bytes)));
   if(peer)assert(peer.apply(decodeOperation(bytes)));
  }
  for(const [actor,key]of ["undying","sven"].entries()){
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
    if(!event.kind.startsWith("undying"))continue;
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
  assert(counts.undyingDecay>0&&counts.undyingRip>0&&counts.undyingTombstone>0&&counts.undyingGolem>0);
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
