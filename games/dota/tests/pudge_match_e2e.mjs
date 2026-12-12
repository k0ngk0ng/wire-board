import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {spellTarget}from "../shared/ability-commands.mjs";
import {computerOrder}from "../shared/opponent.mjs";
import {slowModifiers}from "../shared/skill-modifiers.mjs";
import {applySilence}from "../shared/silence.mjs";
import {worldPoint,ticks}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/pudge/",base),isolated=process.argv.includes("--isolated");await mkdir(out,{recursive:true});
const report={passed:false,scope:"Pudge original-map pick/learn, Hook mixed aiming and force-position, Rot immediate orders, Heap deaths, Dismember channel and checkpoint replay",isolatedRegistration:isolated,ruleVersion,nativeRuntimeObserved:false,cases:[],ranks:[],maxOperationBytes:0,replayFrames:0};
try{
 assert(heroes.includes("pudge"),"Root must register Pudge before actual Match acceptance");
 const bytes=await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base)),data=JSON.parse(bytes),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 report.combatSha256=createHash("sha256").update(bytes).digest("hex");
 report.pathingSha256=createHash("sha256").update(grid).digest("hex");
 report.roster=Object.keys(data.heroes).length;
 assert.equal(data.heroes.pudge?.id,"U00F");
 assert.deepEqual(data.heroes.pudge.abilities,["A06I","A06K","A06D","A0FL"]);
 assert.deepEqual(data.heroes.pudge.auxiliaryAbilities.map(value=>value.command),[5,6]);
 for(const key of ["u00H","e00E","e02A","h0BB"])assert.equal(data.summonedUnits[key].id,key);
 for(const key of ["pudgeFreshMeat","pudgeSelfDeathPE","pudgeSelfDeathUE"])assert(data.sounds[key]?.length);
 function send(match,actor,type,fields={}){const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));}
 function fixture(skills=[1,1,1,1],actor=0){const teams=actor===2?[0,1,0,1]:[0,1],picks=actor===2?[[0,"sven"],[1,"sniper"],[2,"pudge"],[3,"lina"]]:[[0,"pudge"],[1,"sniper"]],match=new DotaMatch(grid,data,"duel",{playerTeams:teams});for(const [seat,key]of picks){send(match,seat,"pick",{arg:heroes.indexOf(key)});match.advance();}assert.equal(typeof match.forcePosition,"function","Source Hook needs force coordinates without order/channel/disjoint mutation");assert.equal(typeof match.retainScriptUnit,"function","Source Hook must retain a dying target's real unit/handle and corpse projection");assert.equal(typeof match.releaseScriptUnit,"function");for(const value of match.units.values())if(value.kind!=="hero")value.hp=0;for(const value of match.players)if(value){match.clearOrder(value);Object.assign(value,{idleAggro:false,order:{type:"hold"},nextAttack:match.frame+10000});}const hero=match.hero(actor),target=match.hero(1),origin=[-960,832];Object.assign(hero,worldPoint(...origin),{level:25,points:25,skills:[0,0,0,0]});Object.assign(target,worldPoint(origin[0]+100,origin[1]),{level:25,skills:[0,0,0,0],hp:1000000,maxHp:1000000});for(let slot=0;slot<4;slot++)for(let n=0;n<skills[slot];n++){send(match,actor,"learn",{arg:slot});match.advance();}match.updateVitals(hero);hero.hp=hero.maxHp;hero.mana=hero.maxMana=1000000;target.hp=target.maxHp=1000000;match.unitBodies.invalidate();match.vision.update(match,true);return {match,hero,target,origin};}
 function cast(match,hero,slot,target=0,point){const before=match.eventId;send(match,hero.actor,point?"groundCast":"cast",{arg:slot,target,...(point?{x:point[0],y:point[1]}:{})});for(let n=0;n<100;n++){match.advance();const event=match.events.find(value=>value.n>before&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);if(event)return event.frame;}assert.fail("Accepted original Pudge spell did not reach effect");}
 function replay(match,count){const other=new DotaMatch(grid,data,"duel",{playerTeams:match.playerTeams});other.restore(JSON.parse(JSON.stringify(match.checkpoint())));assert.equal(match.checksum(),other.checksum());for(let n=0;n<count;n++){match.advance();other.advance();assert.equal(match.checksum(),other.checksum());report.replayFrames++;}return other;}
 {
  const {match,hero,target}=fixture([1,0,0,0]),mana=hero.mana;
  assert.equal(spellTarget(match,hero,0),"unit-or-point");
  for(const change of [{hidden:true},{ancient:true},{hp:0},{nativeAbilities:["Aloc"]}]){
   const backup=Object.getOwnPropertyDescriptors(target);
   Object.assign(target,change);assert(!match.canCast(hero,0,target));send(match,0,"cast",{arg:0,target:target.id});match.advance();
   assert.equal(hero.mana,mana);assert.equal(hero.cooldowns[0],0);assert(!hero.skillState?.channel);
   for(const key of Object.keys(change))if(backup[key])Object.defineProperty(target,key,backup[key]);else delete target[key];
  }
  const hp=target.hp,at=cast(match,hero,0,target.id);
  assert.equal(hero.skillState.channel.ability,"A06I");assert.equal(hero.skillState.channel.target,target.id);
  assert.equal(hero.skillState.channel.until,at+8);assert.equal(mana-hero.mana,11000);
  replay(match,7);assert(hero.skillState.channel);assert.equal(hp-target.hp,9000);
  replay(match,1);assert(!hero.skillState.channel);
  report.cases.push("mixed-target-command-and-four-invalid-direct-targets-cooldown-mana-rejection-and400ms-follow-through");
 }
 {
  const {match,hero,target,origin}=fixture([2,0,0,0]);
  Object.assign(target,worldPoint(origin[0]+850,origin[1]));
  const hp=target.hp;cast(match,hero,0,0,[origin[0]+950,origin[1]]);
  send(match,0,"stop");match.advance();assert(!hero.skillState.channel);assert.equal(hero.skillState.pudge.hooks.length,1);
  replay(match,27);
  const hits=match.events.filter(event=>event.kind==="pudgeHookHit"&&event.target===target.id);
  assert.equal(hits.length,1);assert.equal(hits[0].amount,18000);assert(target.hp<hp);assert.equal(target.x,(origin[0]+50)*256);
  assert.equal(hero.skillState.pudge.hooks.length,0);
  report.cases.push("cancelling-the-native-follow-through-after-effect-does-not-cancel-the-detached-hook-timer");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,origin}=fixture([rank,0,0,0]),mana=hero.mana,hp=target.hp,at=cast(match,hero,0,0,[origin[0]+1000,origin[1]]);assert.equal(mana-hero.mana,[11000,12000,13000,14000][rank-1]);assert.equal(hero.cooldowns[0],at+ticks([14000,13000,12000,11000][rank-1]));replay(match,4);assert.equal(hp-target.hp,rank*9000);assert.equal(target.x,(origin[0]+50)*256);assert(![...match.units.values()].some(value=>value.key==="u00H"));report.ranks.push({hookRank:rank,frame:at});
 }
 report.cases.push("four-real-hook-ranks-cost-cooldown-source-first-circle-pure-damage50center-return-real-chain-removal-and-replay");
 {
  const {match,hero,target,origin}=fixture([1,0,0,0],2),ally=match.hero(0);Object.assign(target,worldPoint(7000,7000));Object.assign(ally,worldPoint(origin[0]+50,origin[1]));send(match,0,"hold");match.advance();const hp=ally.hp;cast(match,hero,0,0,[origin[0]+1000,origin[1]]);replay(match,3);assert.equal(ally.hp,hp);assert.equal(ally.order.type,"hold");assert.equal(ally.x,(origin[0]+50)*256);report.cases.push("real-four-seat-owner2-hook-can-capture-own-team-without-damage-or-clearing-order");
 }
 {
  const {match,hero,target,origin}=fixture([4,0,0,0]);Object.assign(target,worldPoint(7000,7000));const creep=[...match.units.values()].find(value=>value.kind==="creep"&&value.team===target.team);assert(creep);Object.assign(creep,worldPoint(origin[0]+1200,origin[1]),{hp:1,maxHp:1000000,idleAggro:false,order:{type:"hold"},nextPath:Number.MAX_SAFE_INTEGER});delete creep.diedAt;delete creep.removeAt;creep.deathNotified=false;cast(match,hero,0,0,[origin[0]+1300,origin[1]]);for(let n=0;n<24&&creep.hp>0;n++)match.advance();assert.equal(creep.hp,0);assert.equal(creep.kind,"creep");creep.removeAt=match.frame;replay(match,1);assert(match.units.has(creep.id));replay(match,40);assert(creep.hp===0);assert.equal(creep.x,(origin[0]+50)*256);assert.equal(hero.skillState.pudge.hooks.length,0);report.cases.push("real-native-creep-fault-injected-cleanup-deadline-keeps-script-reference-through-final-return-corpse-position");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,origin}=fixture([0,rank,0,0]);Object.assign(target,worldPoint(origin[0]+200,origin[1]));const hp=hero.hp,enemy=target.hp,speed=match.stats(target).speed;send(match,hero.actor,"abilityOrder",{arg:5});match.advance(5);assert.deepEqual(slowModifiers(target,match.frame).movement,[2000]);assert.equal(match.stats(target).speed,Math.floor(speed*8/10));assert(hero.hp<hp);assert(target.hp<enemy);assert(hero.skillState.pudge.rot.active);send(match,hero.actor,"abilityOrder",{arg:6});match.advance();assert.equal(match.stats(target).speed,speed);const stopped=target.hp,stopFrame=match.frame,regen=match.stats(target).hpRegen;
  replay(match,12);
  const seconds=Math.floor((match.frame-match.started)/20)-Math.floor((stopFrame-match.started)/20);
  assert.equal(target.hp,Math.min(target.maxHp,stopped+regen*seconds));assert(!match.events.some(value=>value.kind==="pudgeRotDamage"&&value.frame>=stopFrame));report.ranks.push({rotRank:rank});
 }
 report.cases.push("four-real-native-rot-immediate-on-off-commands-self-damage-enemy-damage-slow-and-replay");
 {
  const {match,hero,target,origin}=fixture([0,0,0,0]);Object.assign(target,worldPoint(origin[0]+400,origin[1]));match.damage(hero,target,target.hp,"pure");assert.equal(hero.skillState.nativeIntegers[672],1);send(match,hero.actor,"learn",{arg:2});match.advance();replay(match,10);assert.equal(hero.skillState.nativeIntegers[673],1);assert.equal(hero.skillState.nativeAttributes.STR,1);report.cases.push("real-death-before-first-heap-learn-records-and-half-second-permanent-integer-strength-replays");
 }
 for(const scepter of [false,true])for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture([0,1,0,rank]);if(scepter){hero.inventory[0]=match.itemRules.newEntry(data.abilities.A0FL.scepter.itemIds[0],0);match.syncInventory(hero);match.updateVitals(hero);}const mana=hero.mana,at=cast(match,hero,3,target.id);assert.equal(mana-hero.mana,[10000,13000,17000][rank-1]);assert.equal(hero.cooldowns[3],at+600);assert(target.skillState.pauses.length);send(match,hero.actor,"abilityOrder",{arg:5});match.advance();assert(hero.skillState.channel);send(match,hero.actor,"abilityOrder",{arg:6});match.advance();assert(hero.skillState.channel);replay(match,60);assert(!hero.skillState.channel);assert.equal(target.skillState.pauses.length,0);
  const pulses=match.events.filter(event=>event.kind===(scepter?"pudgeDismemberScepterDamage":"pudgeDismemberDamage"));
  assert.equal(pulses.length,3);assert(pulses.every(event=>event.raw===(25+50*rank+(scepter?match.stats(hero).STR:0))*100&&event.amount>0));
  report.ranks.push({dismemberRank:rank,scepter,frame:at,pulses:pulses.length});
 }
 report.cases.push("six-real-normal-scepter-dismembers-ranks-pause-channel-native-rot-toggles-preserve-bite-and-checkpoint-cleans-control");
 {
  const {match,hero,target}=fixture([0,0,0,1]);cast(match,hero,3,target.id);send(match,hero.actor,"stop");replay(match,2);assert(!hero.skillState.channel);assert.equal(target.skillState.pauses.length,0);report.cases.push("actual-stop-cancels-native-channel-and-target-pause-once");
 }
 {
  const {match,hero,target}=fixture([0,1,0,1]);hero.points=0;
  cast(match,hero,3,target.id);const on=computerOrder(match,hero.actor);
  assert.equal(on.type,"abilityOrder");assert.equal(on.arg,5);send(match,hero.actor,on.type,{arg:on.arg});match.advance();
  assert(hero.skillState.channel);assert(hero.skillState.pudge.rot.active);
  match.damage(hero,target,target.hp+1,"pure");const off=computerOrder(match,hero.actor);
  assert.equal(off.type,"abilityOrder");assert.equal(off.arg,6);send(match,hero.actor,off.type,{arg:off.arg});match.advance();
  assert(!hero.skillState.pudge.rot.active);assert(!hero.skillState.channel);replay(match,3);
  report.cases.push("real-ai-bite-rot-enable-without-interruption-then-off-after-target-death");
 }
 {
  const {match,hero,target}=fixture([0,1,0,0]);
  hero.points=target.points=0;hero.gold=target.gold=0;
  send(match,hero.actor,"abilityOrder",{arg:5});match.advance();assert(hero.skillState.pudge.rot.active);
  const threshold=hero.maxHp/5;assert(Number.isSafeInteger(threshold));
  for(const health of [threshold+1,threshold]){
   hero.hp=health;
   assert.notEqual(computerOrder(match,hero.actor)?.type,"abilityOrder");
  }
  hero.hp=threshold-1;
  const off=computerOrder(match,hero.actor);
  assert.equal(off.type,"abilityOrder");assert.equal(off.arg,6);
  send(match,hero.actor,off.type,{arg:off.arg});match.advance();assert(!hero.skillState.pudge.rot.active);
  assert.equal(computerOrder(match,hero.actor).type,"move");
  send(match,hero.actor,"abilityOrder",{arg:5});match.advance();assert(hero.skillState.pudge.rot.active);
  applySilence(match,hero,1000);
  assert.equal(computerOrder(match,hero.actor).type,"move");
  target.hp=1;assert.equal(computerOrder(match,target.actor).type,"move");
  report.cases.push("low-life-ai-turns-rot-off-before-retreat-and-keeps-ordinary-retreat-under-silence");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0]),strength=match.stats(hero).STR;
  match.damage(hero,target,target.hp+1,"pure");replay(match,10);
  assert.equal(match.stats(hero).STR-strength,Math.floor((rank+1)/2));const after=match.stats(hero).STR;replay(match,10);
  assert.equal(match.stats(hero).STR,after);report.ranks.push({heapRank:rank});
 }
 report.cases.push("flesh-heap-four-ranks-derived-strength-and-no-double-grants");
 {
  const {match,hero}=fixture([0,1,0,0]);hero.hp=1;send(match,0,"abilityOrder",{arg:5});match.advance(5);
  assert.equal(hero.hp,0);assert.equal(hero.deaths,1);assert(!hero.skillState.pudge.rot.active);
  const corpse=[...match.units.values()].find(value=>value.key==="h0BB");assert(corpse);
  assert.equal(corpse.skillState.nativeTimeScaleMilli,750);replay(match,3);assert(hero.hidden);
  report.cases.push("rot-denial-creates-native-explosion-and-hides-the-corpse");
 }
 assert(report.maxOperationBytes<=20);report.passed=true;
}finally{await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
