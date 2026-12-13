import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {captureSpellBlock,hasUnitAbility}from "../shared/spell-protection.mjs";
import {heroVisuals}from "../shared/hero-kits/registry.mjs";
import {applyStun,applyPause,removePause}from "../shared/status.mjs";
import {applySilence}from "../shared/silence.mjs";
import {applyBlind}from "../shared/blind.mjs";
import {fixed}from "../shared/navigation.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/roshan-combat/",base);
const candidate=process.argv.includes("--candidate");
const report={passed:false,candidate,ruleVersion,nativeRuntimeObserved:false,scope:"Timed AP walk, attacks and targeted spell orders, controlled pit and clock boundaries, JSON replay",cases:[],failures:[],operations:0,maxOperationBytes:0,replayFrames:0};
const sha=raw=>createHash("sha256").update(raw).digest("hex");
await mkdir(out,{recursive:true});
try{
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 if(candidate){
  const extra=await readFile(new URL("data.json",out));
  data.roshan=JSON.parse(extra);
  report.fixtureSha256=sha(extra);
 }
 Object.assign(report,{combatSha256:sha(raw),pathingSha256:sha(grid)});
 const def=data.roshan,before=sha(JSON.stringify(def)),combat=def.combat;
 const [homeX,homeY]=def.spawn.map(value=>value*fixed);
 const boss=match=>[...match.units.values()].find(unit=>unit.kind==="roshan"&&unit.hp>0);
 const state=unit=>unit.skillState?.roshanCombat;
 const active=(match,unit,key)=>hasUnitAbility(match,unit,key);
 const visuals=match=>heroVisuals(match).filter(entry=>entry.key.startsWith("roshan:"));
 const slow=unit=>unit.skillState?.slows?.find(entry=>entry.ability==="ACtc");
 function run(name,work){
  try{report.cases.push({name,...work()});}
  catch(error){report.failures.push({name,error:error.message.slice(0,900),at:String(error.stack).split("\n").filter(line=>line.includes("roshan_combat_match")).slice(0,2)});}
 }
 function send(match,actor,type,fields={}){
  const op={type,actor,frame:match.frame+1,sequence:match.sequences[actor]+1,...fields};
  const payload=encodeOperation(op);
  assert(payload.byteLength<=20);
  report.maxOperationBytes=Math.max(report.maxOperationBytes,payload.byteLength);
  report.operations++;
  assert(match.apply(decodeOperation(payload)),type+" acceptance");
  match.advance();
  assert(!match.events.some(event=>event.frame===match.frame&&event.actor===actor&&event.kind==="rejected"),type+" execution");
 }
 function setup(timed=false){
  const teams=timed?[0,0,0,0,0,1,1,1,1,1]:[0,1];
  const match=timed?DotaMatch.open(grid,data,"duel",{selection:"ap",preparationSeconds:0,playerTeams:teams}):new DotaMatch(grid,data,"duel");
  if(timed)match.advance(match.draft.opening.stockAt);
  const keys=["sven","vengefulSpirit","razor","axe","zeus","kunkka","riki","huskar","pudge","trollWarlord"];
  for(let i=0;i<teams.length;i++)send(match,i,"pick",{arg:heroes.indexOf(keys[i])});
  assert.equal(match.phase,"playing");
  assert.equal(match.wave,timed?0:1);
  const unit=boss(match);
  assert(unit&&unit.x===homeX&&unit.y===homeY);
  return {match,hero:match.hero(0),unit};
 }
 function replay(match){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:match.playerTeams});
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  assert.deepEqual(visuals(peer),visuals(match));
  return count=>{
   for(let i=0;i<count;i++){
    match.advance();
    peer.advance();
    assert.equal(peer.checksum(),match.checksum(),"replay frame "+match.frame);
    assert.deepEqual(visuals(peer),visuals(match));
    assert.deepEqual(state(boss(peer)),state(boss(match)));
    report.replayFrames++;
   }
  };
 }
 function waitFor(match,check,budget,advance=()=>match.advance()){
  for(let i=0;i<budget&&!check();i++)advance(1);
  assert(check(),"condition not satisfied by frame "+match.frame);
  return match.frame;
 }
 function place(match,unit,dx,dy=0){
  assert(match.forcePosition(unit,homeX+dx*fixed,homeY+dy*fixed));
  match.clearOrder(unit);
  unit.idleAggro=false;
  match.vision.update(match,true);
 }
 function summon(match,hero,dx,dy=0,id="o00F"){
  const unit=match.spawnSummoned(hero,data.summonedUnits[id],[(homeX/fixed)+dx,(homeY/fixed)+dy]);
  place(match,unit,dx,dy);
  return unit;
 }
 function pit(count=3){
  const situation=setup();
  const {match,hero,unit}=situation;
  place(match,hero,-110);
  const units=[hero];
  if(count>=2)units.push(summon(match,hero,-180,60));
  if(count>=3)units.push(summon(match,hero,-210,-100,"n00U"));
  unit.target=hero.id;
  return {...situation,units};
 }
 function growth(match,atMs){
  const events=match.neutrals.advance(atMs,[...match.units.values()]);
  const relevant=events.filter(event=>event.type.startsWith("roshan-")||event.kind==="roshan"||event.type==="aegis-expire");
  match.neutralEvents(relevant);
  return relevant;
 }
 run("Installed native skills, self-only aura and live damage",()=>{
  const {match,hero,unit}=setup();
  for(const id of ["BNss","A142","B0A9","A14B","ACtc"])assert(active(match,unit,id),id);
  assert(!active(match,hero,"B0A9"));
  assert.equal(unit.skillState.nativeBashPrd.A14B.counter,1);
  assert.equal(unit.skillState.nativeAbilityLevels.A142,1);
  assert.equal(unit.skillState.nativeAbilityLevels.ACtc,1);
  assert.equal(match.stats(unit).armor100,450);
  assert.equal(match.stats(unit).min,65);
  assert.equal(unit.maxHp,750000);
  assert.equal(match.damage(hero,unit,10000,"magic"),2500);
  assert(active(match,unit,"BNss"));
  assert.equal(captureSpellBlock(match,unit,unit,0),false);
  assert(active(match,unit,"BNss"));
 });
 run("AP 5v5 Sven walks to the pit and casts a shielded Storm Bolt",()=>{
  const {match,hero,unit}=setup(true);
  send(match,0,"learn",{arg:0});
  const point={x:3712,y:-2288},origin=[hero.x/fixed,hero.y/fixed];
  send(match,0,"move",point);
  waitFor(match,()=>match.canCast(hero,0,unit)&&Math.hypot(hero.x-unit.x,hero.y-unit.y)<=580*fixed,1250);
  const at=[hero.x/fixed,hero.y/fixed],life=unit.hp;
  send(match,0,"cast",{arg:0,target:unit.id});
  const blocked=waitFor(match,()=>match.events.some(e=>e.kind==="spellBlock"&&e.source===hero.id&&e.target===unit.id&&e.buff==="BNss"),25);
  assert(!active(match,unit,"BNss"));
  assert.equal(captureSpellBlock(match,hero,unit,0),false);
  assert.equal(state(unit).shieldReadyAt,blocked+300);
  assert.equal(visuals(match).find(row=>row.target===unit.id)?.model,combat.shield.effect.model);
  const advance=replay(match);
  const shot=match.effects.find(hit=>hit.source===hero.id&&hit.target===unit.id&&hit.ability==="A190");
  assert(shot?.blocked&&shot.homing);
  const originX=shot.x,originY=shot.y;
  advance(1);
  assert(match.effects.includes(shot)&&(shot.x!==originX||shot.y!==originY));
  waitFor(match,()=>!match.effects.includes(shot),29,advance);
  assert(!match.events.some(e=>e.kind==="impact"&&e.source===hero.id&&e.target===unit.id));
  assert.equal(unit.hp,life);
  assert.equal(unit.stunUntil,0);
  advance(blocked+299-match.frame);
  assert(!active(match,unit,"BNss"));
  assert(!visuals(match).some(row=>row.model===combat.shield.effect.model));
  advance(1);
  assert(active(match,unit,"BNss"));
  assert.equal(unit.skillState.buffs.filter(id=>id==="BNss").length,1);
  return {origin,at,blocked,recovered:match.frame,checksum:match.checksum()};
 });
 run("Vengeful Spirit follows a blocked hammer during the same shield cooldown",()=>{
  const {match,hero,unit}=setup(true),second=match.hero(1);
  send(match,0,"learn",{arg:0});
  send(match,1,"learn",{arg:0});
  place(match,hero,-480);
  place(match,second,-390,42);
  send(match,0,"cast",{arg:0,target:unit.id});
  waitFor(match,()=>match.events.some(e=>e.kind==="spellBlock"&&e.source===hero.id),25);
  send(match,1,"cast",{arg:0,target:unit.id});
  const advance=replay(match);
  waitFor(match,()=>match.events.some(e=>e.kind==="impact"&&e.source===second.id),45,advance);
  const rank=match.rank(second,0);
  assert.equal(unit.hp,unit.maxHp-rank.damage*25);
  assert.equal(unit.stunUntil,match.frame+Math.ceil(rank.stunMs/50));
  assert.equal(match.events.filter(e=>e.kind==="spellBlock"&&e.target===unit.id).length,1);
  return {impact:match.frame,amount:unit.maxHp-unit.hp,stunUntil:unit.stunUntil};
 });
 run("Ordinary attack sequence draws native Bash PRD, applies FORCE and expires BPSE",()=>{
  const {match,hero,unit}=pit(1);
  match.giveExperience(hero,5000);
  send(match,0,"attack",{target:unit.id});
  const timeline=[];
  let success=null,previous=1;
  for(let i=0;i<680&&!success&&hero.hp>0;i++){
   const release=unit.windup?.at===match.frame+1,life=hero.hp;
   match.advance();
   if(!release)continue;
   const counter=unit.skillState.nativeBashPrd.A14B.counter;
   success=match.events.find(e=>e.frame===match.frame&&e.kind==="bashImpact"&&e.source===unit.id&&e.ability==="A14B");
   assert.equal(counter,success?1:previous+1);
   timeline.push([match.frame,counter,life-hero.hp]);
   previous=counter;
  }
  assert(success);
  assert.equal(success.target,hero.id);
  assert.equal(success.amount,3750);
  assert.equal(success.attackTypeIndex,0);
  assert.equal(success.damageTypeId,17);
  assert.equal(success.rawDamageBits,1112014848);
  assert.equal(success.stunBuff,"BPSE");
  assert.equal(hero.stunUntil,match.frame+33);
  assert(active(match,hero,"BPSE"));
  assert.equal(hero.windup,null);
  assert(timeline.at(-1)[2]>success.amount);
  assert.equal(data.statuses[hero.stunBuff].model,combat.bash.buff.model);
  place(match,unit,-480);
  const advance=replay(match);
  advance(32);assert(active(match,hero,"BPSE"));
  advance(1);assert(!active(match,hero,"BPSE"));
  return {timeline,success,expired:match.frame};
 });
 run("Forced successful Bash roll on a blind miss cannot stun or damage",()=>{
  const {match,hero,unit}=pit(1);
  unit.skillState.nativeBashPrd.A14B.counter=33;
  assert(applyBlind(match,unit,5000,"",{source:hero.id,missBasisPoints:10000}));
  const life=hero.hp,hit=match.launchAttack(unit,hero);
  assert.equal(hit.bashRoll.success,true);
  assert.equal(hit.missReason,"blind");
  assert.equal(hero.hp,life);
  assert.equal(hero.stunUntil,0);
  assert(!active(match,hero,"BPSE"));
  assert(!match.events.some(e=>e.kind==="bashImpact"));
 });
 run("Existing longer stun survives Bash and transformed damage suppression",()=>{
  const {match,hero,unit}=pit(1);
  unit.skillState.nativeBashPrd.A14B.counter=33;
  unit.nativeUnitFlags=0x40000000;
  assert(applyStun(match,hero,3000,"BSTN"));
  const hit=match.launchAttack(unit,hero);
  assert.equal(hit.bashRoll.success,true);
  assert.equal(hero.stunUntil,match.frame+60);
  assert.equal(match.events.find(e=>e.kind==="bashImpact").amount,0);
  assert.equal(hero.stunBuff,"BPSE");
  assert(applyStun(match,hero,4000,"BSTN"));
  match.advance();
  assert(!active(match,hero,"BPSE"));
  assert.equal(hero.stunBuff,"BSTN");
 });
 run("Replayed full-rank Slam, entering and escaping during cast, slow duration and cooldown",()=>{
  const {match,hero,unit,units}=pit(),[first,wolf,infernal]=units;
  const outside=summon(match,hero,-350-1/fixed),edge=summon(match,hero,0,-350,"n027"),entering=summon(match,hero,-400,50),escaping=summon(match,hero,-200,120);
  const original=match.stats(wolf);
  match.neutralEvents([{type:"roshan-ability-level",id:unit.id,token:unit.token,slamRank:15,atMs:3360000}]);
  assert.equal(unit.slamRank,15);
  assert.equal(unit.skillState.nativeAbilityLevels.ACtc,15);
  match.advance();
  const start=match.frame;
  assert.equal(unit.animationOverride.sequence,"spell slam");
  assert.equal(unit.animationOverride.until,start+21);
  assert.equal(unit.windup,null);
  place(match,entering,-250,62);
  place(match,escaping,-510,135);
  const advance=replay(match);
  advance(9);
  assert(!slow(first)&&!slow(wolf));
  advance(1);
  const at=match.frame,slam=match.events.find(event=>event.kind==="roshanSlam"&&event.source===unit.id);
  assert.equal(slam.frame,start+10);
  assert.equal(slam.rank,15);
  assert(active(match,unit,"BNss"));
  assert.equal(slam.hits.find(hit=>hit.target===first.id).amount,26250);
  assert.equal(slam.hits.find(hit=>hit.target===wolf.id).amount,7000);
  assert.equal(slam.hits.find(hit=>hit.target===edge.id).amount,35000);
  assert.equal(first.hp,first.maxHp-26250);
  assert.equal(wolf.hp,wolf.maxHp-7000);
  assert.equal(infernal.hp,infernal.maxHp-23450);
  assert.equal(slow(first).until,at+40);
  assert.equal(slow(infernal).until,at+40);
  assert(!slow(edge));
  assert.equal(edge.hp,0);
  assert(!slam.hits.some(hit=>hit.target===outside.id));
  assert(slam.hits.some(hit=>hit.target===entering.id));
  assert(!slam.hits.some(hit=>hit.target===escaping.id));
  assert.equal(slam.hits.length,5);
  assert.equal(visuals(match).find(row=>row.model===combat.slam.effect.model).attachment,"origin");
  assert.equal(visuals(match).find(row=>row.target===first.id).sequence,"birth");
  advance(9);
  assert.equal(visuals(match).find(row=>row.target===first.id).sequence,"stand");
  advance(30);assert(active(match,first,"BCtc"));
  advance(1);assert(!active(match,first,"BCtc")&&!slow(first));
  assert(!active(match,infernal,"BCtc"));
  return {start,at,slam,originalSpeed:original.speed};
 });
 run("Normal Slam slows movement and attacks, release and dispel preserve other effects",()=>{
  const {match,hero,unit,units:[,wolf]}=pit();
  const original=match.stats(wolf),prior=match.stats(hero);
  match.advance(11);
  assert.equal(slow(wolf).until,match.frame+80);
  assert.equal(slow(hero).until,match.frame+40);
  assert.equal(match.stats(wolf).speed,Math.floor(original.speed/2));
  assert(match.stats(wolf).interval>original.interval&&match.stats(hero).interval>prior.interval);
  assert.equal(slow(wolf).moveBasisPoints,5000);
  assert.equal(slow(wolf).attackBasisPoints,5000);
  assert.equal(hero.hp,hero.maxHp-5250);
  assert.equal(wolf.hp,wolf.maxHp-1400);
  const at=match.frame;
  hero.skillState.slows.push({ability:"test",source:unit.id,moveBasisPoints:800,until:match.frame+500});
  hero.skillState.buffs=hero.skillState.buffs.filter(key=>key!=="BCtc");
  const advance=replay(match);
  advance(1);
  assert(!slow(hero));
  assert.equal(hero.skillState.slows.length,1);
  assert(!visuals(match).some(row=>row.target===hero.id));
  advance(78);
  assert(active(match,wolf,"BCtc"));
  advance(1);
  assert(!active(match,wolf,"BCtc")&&!slow(wolf));
  assert.equal(match.stats(wolf).speed,original.speed);
  advance(39);
  assert.equal(state(unit).slamReadyAt,at+120);
  assert(!unit.animationOverride);
  const start=waitFor(match,()=>unit.animationOverride?.sequence==="spell slam",12,advance);
  assert(start>=at+120);
  advance(10);
  assert.equal(match.events.filter(e=>e.kind==="roshanSlam").length,2);
  return {first:at,second:match.frame,slowExpires:at+80};
 });
 run("Slam activation counts eligible units and honors low-life boundary",()=>{
  for(const [count,life,expected]of [[1,399,false],[2,400,false],[2,399,true],[3,7500,true]]){
   const {match,unit}=pit(count);
   unit.hp=life*100;
   match.advance();
   assert.equal(unit.animationOverride?.sequence==="spell slam",expected,"count="+count+" life="+life);
  }
  for(const key of ["dead","invulnerable","hidden","ally","magicImmune","locust","ward","air","far"]){
   const {match,unit,units:[,,extra]}=pit();
   if(key==="dead")extra.hp=0;
   else if(key==="ally")extra.team=unit.team;
   else if(key==="locust")extra.nativeAbilities=["Aloc"];
   else if(key==="air")extra.definition.targetTypes=["air"];
   else if(key==="far")place(match,extra,-360);
   else extra[key]=true;
   match.advance();
   assert(!unit.animationOverride,key);
  }
 });
 run("Slam interrupts on stun, silence, pause, or guard return, leaves no damage or cooldown",()=>{
  for(const kind of ["stun","silence","paused","returning"]){
   const {match,unit,hero}=pit();
   match.advance(5);
   assert.equal(unit.animationOverride.sequence,"spell slam");
   if(kind==="stun")assert(applyStun(match,unit,1500));
   if(kind==="silence")assert(applySilence(match,unit,1500));
   if(kind==="paused")assert(applyPause(match,unit,{token:"pause"}));
   if(kind==="returning"){
    place(match,unit,-650);
    unit.target=hero.id;
   }
   match.advance(7);
   assert.equal(unit.animationOverride,undefined,kind);
   assert(!match.events.some(e=>e.kind==="roshanSlam"),kind);
   assert(!state(unit).slamReadyAt,kind);
   assert(!slow(hero));
   if(kind==="paused")assert(removePause(match,unit,"pause"));
  }
 });
 run("First wave growth and independent elapsed rank checks change actual attack, armor and HP",()=>{
  const {match,hero,unit}=setup(true),origin=(match.draft.opening.waveAt-match.started)*50;
  assert(origin>0);
  assert.equal(match.neutrals.state.nextGrowthMs,origin+300000);
  growth(match,239999);
  assert.equal(unit.slamRank,1);
  growth(match,240000);
  assert.equal(unit.slamRank,2);
  assert.equal(unit.skillState.nativeAbilityLevels.ACtc,2);
  growth(match,origin+299999);
  assert.equal(match.stats(unit).min,65);
  unit.hp-=40000;
  const event=growth(match,origin+300000).find(e=>e.type==="roshan-growth");
  assert(event);
  assert.equal(unit.growthLevel,1);
  assert.equal(unit.hp,770000);
  assert.equal(unit.maxHp,810000);
  assert.equal(match.stats(unit).min,77);
  assert.equal(match.stats(unit).armor100,500);
  assert.equal(unit.skillState.nativeAbilityLevels.A142,2);
  match.neutralEvents([event]);
  assert.equal(unit.hp,770000);
  place(match,hero,-110);
  assert.equal(match.launchAttack(unit,hero).amount,7700);
  growth(match,origin+6000000);
  assert.equal(unit.growthLevel,20);
  assert.equal(unit.maxHp,1950000);
  assert.equal(match.stats(unit).min,305);
  assert.equal(match.stats(unit).max,305);
  assert.equal(match.stats(unit).armor100,1400);
  assert.equal(unit.slamRank,15);
  const life=unit.hp;
  growth(match,origin+6300000);
  assert.equal(unit.hp,life);
  assert.equal(unit.maxHp,1950000);
  return {origin,first:origin+300000,maxHp:unit.maxHp,armor100:match.stats(unit).armor100,attack:match.stats(unit).min};
 });
 run("Growth skips a barely living Roshan and catches up from absolute rank later",()=>{
  const {match,unit}=setup();
  unit.hp=100;
  growth(match,300000);
  assert.equal(unit.maxHp,750000);
  assert.equal(unit.hp,100);
  unit.hp=101;
  growth(match,600000);
  assert.equal(unit.growthLevel,2);
  assert.equal(unit.maxHp,870000);
  assert.equal(unit.hp,120101);
 });
 run("New lifetime resets passive state, waits for first B4O check and rejects stale events",()=>{
  const {match,hero,unit}=pit();
  assert(captureSpellBlock(match,hero,unit,0));
  match.advance(2);
  unit.skillState.nativeBashPrd.A14B.counter=7;
  match.damage(hero,unit,unit.hp,"pure");
  assert.equal(unit.hp,0);
  const at=match.neutrals.state.roshan.respawnAtMs;
  assert(at>=480000);
  growth(match,at);
  const next=boss(match);
  assert(next.id!==unit.id&&next.token!==unit.token);
  assert.equal(next.skillState.nativeBashPrd.A14B.counter,1);
  assert(active(match,next,"BNss"));
  assert(!next.animationOverride&&!state(next).slamReadyAt);
  assert.equal(next.slamRank,1);
  assert.equal(next.growthLevel,Math.floor(at/300000));
  assert.equal(next.hp,next.maxHp);
  match.neutralEvents([{type:"roshan-ability-level",id:next.id,token:unit.token,slamRank:15,atMs:at}]);
  assert.equal(next.slamRank,1);
  growth(match,at+9999);assert.equal(next.slamRank,1);
  growth(match,at+10000);
  assert.equal(next.slamRank,1+Math.floor((at+10000)/240000));
  assert(match.drops.some(drop=>drop.itemId===def.aegis.itemId));
  return {respawnAt:at,newId:next.id,slamRank:next.slamRank};
 });
 assert.equal(sha(JSON.stringify(def)),before);
 assert.equal(report.failures.length,0,JSON.stringify(report.failures));
 assert(report.replayFrames>=380);
 report.passed=true;
}finally{
 await writeFile(new URL(candidate?"candidate.json":"receipt.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,operations:report.operations,maxOperationBytes:report.maxOperationBytes,replayFrames:report.replayFrames}));
