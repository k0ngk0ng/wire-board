import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/slark/",base);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated"),key="slark",actor=2,playerTeams=[0,1,0,1,1];
const report={passed:false,isolatedRegistration:isolated,nativeRuntimeObserved:false,playerTeams,actor,replayFrames:0,maxOperationBytes:0,commands:0,cases:[],failures:[]};
function run(name,fn){
 try{fn();report.cases.push(name);}
 catch(error){report.failures.push({name,stack:error.stack});}
}
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const result=next(url,context);
   if(url!==registry)return result;
   const source=Buffer.from(result.source).toString();
   if(/\bslark\s*:\s*slarkKit\b/.test(source))return result;
   assert(source.includes("export const heroKeys="));
   return {...result,source:'import {slarkKit}from "./slark.mjs";\n'+source.replace("export const heroKeys=","kits.slark=slarkKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {heroKit,heroVisuals}=await import("../shared/hero-kits/registry.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {changeNativeAttributes,nativeAttributeAdjustments}=await import("../shared/native-attributes.mjs");
 const {applyStun,applyRoot}=await import("../shared/status.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 Object.assign(report,{ruleVersion,combatSha256:createHash("sha256").update(raw).digest("hex"),heroCount:Object.keys(data.heroes).length});
 if(isolated){
  const candidate=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes[key]=candidate.hero;
  Object.assign(data.abilities,candidate.abilities);
 }
 assert(heroes.includes(key)&&data.heroes[key]?.id==="H071","H071 missing from the real roster or combat archive");
 assert.equal(heroKit(key),(await import("../shared/hero-kits/slark.mjs")).slarkKit);
 function send(match,type,fields={}){
  const seat=fields.actor??actor;
  const bytes=encodeOperation({actor:seat,type,...fields,frame:match.frame+1,sequence:match.sequences[seat]+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(match.apply(decodeOperation(bytes)));
  report.commands++;
  match.advance();
 }
 function replay(match,frames){
  assert(Number.isSafeInteger(frames)&&frames>=0);
  const peer=new DotaMatch(grid,data,"duel");peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(match.checksum(),peer.checksum());
  for(let n=0;n<frames;n++){
   match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());
   report.replayFrames++;
  }
 }
 function cast(match,hero,slot,xy){
  const prior=match.eventId;
  send(match,xy?"groundCast":"cast",xy?{arg:slot,x:xy[0],y:xy[1]}:{arg:slot,target:0});
  for(let i=0;i<30;i++){
   const event=match.events.find(value=>value.n>prior&&value.kind==="cast"&&value.source===hero.id&&value.skill===slot);
   if(event){hero.idleAggro=false;hero.target=0;return event;}
   match.advance();
  }
  assert.fail("cast did not reach effect: "+slot);
 }
 function place(unit,x,y=832){
  Object.assign(unit,worldPoint(x,y),{order:{type:"hold"},nextAttack:100000,route:[],cursor:0,target:0,idleAggro:false});
 }
 function refresh(match){match.unitBodies.invalidate();match.vision.update(match,true);}
 function fixture(ranks,other="lina"){
  const match=new DotaMatch(grid,data,"duel",{playerTeams});
  for(const [seat,name]of ["sven","sniper",key,other,"zeus"].entries())send(match,"pick",{actor:seat,arg:heroes.indexOf(name)});
  const hero=match.hero(actor),target=match.hero(1),ally=match.hero(0),far=match.hero(3),side=match.hero(4);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  for(const [unit,x,y]of [[hero,-960,832],[target,-840,832],[far,-520,1320],[side,-650,460],[ally,-1300,832]]){
   place(unit,x,y);Object.assign(unit,{level:16,points:15,facing:0});
   match.updateVitals(unit);unit.hp=unit.maxHp;unit.mana=unit.maxMana;
  }
  refresh(match);
  for(const [slot,count]of ranks.entries())for(let i=0;i<count;i++)send(match,"learn",{arg:slot});
  assert.deepEqual(hero.skills,ranks);
  match.advance(21-match.frame+match.started);
  return {match,hero,ally,target,far,side};
 }
 function until(match,frame){replay(match,frame-match.frame);}
 function ownEvents(match,hero,kind){return match.events.filter(entry=>entry.kind===kind&&entry.source===hero.id);}
 function state(hero){return hero.skillState.slark;}
 function moveEnemiesAway(match,hero){
  for(const enemy of match.players.filter(unit=>unit.team!==hero.team))place(enemy,3100+enemy.id*100,3900);
  refresh(match);
 }
 function startAttack(match,hero,target){
  hero.nextAttack=0;
  send(match,"attack",{target:target.id});
  assert.equal(hero.windup?.type,"attack");
  return hero.windup.at;
 }
 function stop(match,hero){
  send(match,"stop");hero.idleAggro=false;hero.target=0;hero.nextAttack=100000;
 }
 function native(unit){return nativeAttributeAdjustments(unit);}
 run("seat two, all fifteen ranks, original attack, command gates and nonmutating AI planning",()=>{
  const {match,hero,target}=fixture([4,4,4,3]);
  assert.equal(hero.points,0);assert.equal(hero.properName,"Slark");
  assert.equal(match.stats(hero).range,128);assert.equal(match.stats(hero).projectile,0);
  assert(!match.canCast(hero,2));
  assert(!match.command({actor,type:"groundCast",arg:1,x:50,y:10}));
  const before=match.checksum(),candidate=heroKit(key).aiOrder(match,hero,target);
  assert.equal(before,match.checksum());assert.equal(candidate.type,"cast");
  const op=computerOrder(match,actor);
  assert.equal(op.actor,actor);assert.equal(op.type,"cast");
  send(match,op.type,op);replay(match,3);
  assert(ownEvents(match,hero,"cast").length===1);
 });
 run("four Dark Pact ranks, current position, exact pulse count, integer first division and low-life clamp",()=>{
  for(let rank=1;rank<=4;rank++){
   const {match,hero,target,far,side,ally}=fixture([rank,0,0,0]),mana=hero.mana;
   const castEvent=cast(match,hero,0);
   assert.equal(hero.cooldowns[0]-castEvent.frame,[180,160,140,120][rank-1]);
   assert.equal(mana-hero.mana,[5500,5000,4500,4000][rank-1]);
   place(hero,-1280);place(target,-930);place(far,-930);far.x++;
   place(side,-1250,970);side.abilities=["A04R"];target.invisible=true;refresh(match);
   until(match,castEvent.frame+29);
   assert.equal(target.hp,target.maxHp);assert.equal(hero.hp,hero.maxHp);
   replay(match,1);
   const first=ownEvents(match,hero,"slarkPactPulse")[0];
   assert.equal(first.index,1);assert.equal(first.frame,castEvent.frame+30);
   assert.deepEqual(first.targets,[target.id]);
   assert.equal(hero.maxHp-hero.hp,Math.floor([370,750,1120,1500][rank-1]*75/100));
   assert.equal(target.maxHp-target.hp,Math.floor([700,1500,2200,3000][rank-1]*75/100));
   assert(heroVisuals(match).some(value=>value.model?.endsWith("superdarkflash.mdx")&&value.x===hero.x));
   assert.equal(ally.hp,ally.maxHp);assert.equal(side.hp,side.maxHp);assert.equal(far.hp,far.maxHp);
   hero.hp=100;
   until(match,castEvent.frame+48);
   assert(hero.hp>0);
   const pulses=ownEvents(match,hero,"slarkPactPulse");
   assert.equal(pulses.length,10);
   for(const [i,pulse]of pulses.entries()){
    assert.equal(pulse.frame,first.frame+i*2);assert.equal(pulse.cleanse,i!==0);
    assert.equal(pulse.rawHundredths,[700,1500,2200,3000][rank-1]);
   }
   replay(match,4);assert.equal(ownEvents(match,hero,"slarkPactPulse").length,10);
  }
 });
 run("EO1/DU1 start on the second tick, preserve unrelated effects and use current rank",()=>{
  const {match,hero,target}=fixture([1,0,0,0]);
  const event=cast(match,hero,0);
  target.magicImmune=true;
  until(match,event.frame+29);
  applyStun(match,hero,4000,"BPSE");applyRoot(match,hero,4000,"B017");
  hero.skillState.buffs.push("B08M","BNdo","B0C9");
  hero.skillState.slows=[{source:target.id,buff:"B08M",until:match.frame+100,moveBasisPoints:3000}];
  replay(match,1);
  assert(hero.stunUntil>match.frame&&hero.skillState.roots.length===1);
  send(match,"learn",{arg:0});
  replay(match,1);
  assert.equal(hero.stunUntil,0);assert.equal(hero.stunBuffUntil,0);
  assert.equal(hero.skillState.roots.length,0);assert.equal(hero.skillState.slows.length,0);
  assert(!hasUnitAbility(match,hero,"B08M"));
  assert(hasUnitAbility(match,hero,"BNdo")&&hasUnitAbility(match,hero,"B0C9"));
  assert.equal(ownEvents(match,hero,"slarkPactPulse").at(-1).rawHundredths,1500);
  assert.equal(target.hp,target.maxHp);
  match.damage(target,hero,hero.maxHp*2,"pure");replay(match,20);
  assert.equal(ownEvents(match,hero,"slarkPactPulse").length,2);
 });
 run("Pounce reaches its first lawful hero before a later target and applies a moving PONC link",()=>{
  for(let rank=1;rank<=4;rank++){
   const {match,hero,target,far,side}=fixture([0,rank,0,0]),mana=hero.mana;
   target.magicImmune=true;place(far,-660);place(side,-730);side.abilities=["A04R"];
   refresh(match);
   const event=cast(match,hero,1);
   assert.equal(hero.cooldowns[1]-event.frame,[400,320,240,160][rank-1]);assert.equal(mana-hero.mana,7500);
   assert(hero.pathingDisabled&&hasUnitAbility(match,hero,"A1J6"));
   replay(match,1);
   assert.equal(hero.x,-932*256);assert.equal(hero.skillState.nativeFlyHeightFixed,14*256);
   assert.equal(hero.animationOverride.sequence,"attack - 1");
   assert.equal(hero.skillState.nativeTimeScaleMilli,1500);
   until(match,event.frame+5);
   const hit=ownEvents(match,hero,"slarkPounceHit").at(-1);
   assert.equal(hit.atUs,event.frame*50000+210000);
   assert.equal(hit.target,far.id);assert.equal(hit.amount,rank*3750);
   assert.equal(hero.x,-764*256);
   assert.equal(hero.skillState.nativeFlyHeightFixed,0);assert(!hero.pathingDisabled&&!hasUnitAbility(match,hero,"A1J6"));
   assert.equal(hero.order?.type,"attack");assert.equal(hero.order.target,far.id);
   assert.equal(far.skillState.nativeIntegers[4408],1);
   const link=heroVisuals(match).find(value=>value.kind==="lightning"&&value.type==="PONC");
   assert(link&&link.texture.endsWith("pounce3.blp")&&link.x===hero.x&&link.tx===far.x);
   assert.equal(target.hp,target.maxHp);assert.equal(side.hp,side.maxHp);
   if(rank===1){
    until(match,event.frame+74);assert.equal(state(hero).leashes.length,1);
    replay(match,1);assert.equal(state(hero).leashes.length,0);
    until(match,hit.frame+99);assert.equal(far.skillState.nativeIntegers[4408],1);
    replay(match,1);assert.equal(far.skillState.nativeIntegers[4408],2);
   }
  }
 });
 run("D21 inclusive 120 tangent, strict 100 escape, 325 leash correction and RKI cancellation",()=>{
  for(const reason of ["distance","immunity","death"]){
   const {match,hero,target}=fixture([0,1,0,0]);
   place(target,-812);refresh(match);
   cast(match,hero,1);replay(match,1);
   assert.equal(state(hero).leashes.length,1);
   assert.equal(hero.x,-932*256);
   stop(match,hero);
   for(let n=0;n<3;n++){target.x+=100*256;replay(match,1);assert.equal(state(hero).leashes.length,1);}
   assert.equal(target.x-hero.x,325*256);
   replay(match,1);
   if(reason==="distance")target.x+=100*256+1;
   if(reason==="immunity")target.magicImmune=true;
   if(reason==="death")match.damage(hero,target,target.maxHp*2,"pure");
   replay(match,1);assert.equal(state(hero).leashes.length,0);
  }
 });
 run("Pounce miss travels 24 source steps, clears original trees, clips at the original bounds",()=>{
  for(const edge of [false,true]){
   const {match,hero}=fixture([0,1,0,0]);moveEnemiesAway(match,hero);
   const tree=match.destructibles.livingTrees().find(entry=>Math.abs(entry.x)<2200*256&&Math.abs(entry.y)<2200*256);
   assert(tree);
   hero.x=edge?7420*256:tree.x-672*256;hero.y=tree.y;refresh(match);
   const event=cast(match,hero,1);
   until(match,event.frame+15);
   const finish=ownEvents(match,hero,"slarkPounceEnd").at(-1);
   assert.equal(finish.target,0);
   if(edge){assert.equal(hero.x,7476*256);assert.equal(finish.evaluations,2);}
   else{
    assert.equal(finish.evaluations,24);assert.equal(finish.atUs,event.frame*50000+720000);
    assert.equal(hero.x,tree.x);assert(!match.destructibles.alive(tree.id));
   }
   assert.equal(state(hero).leashes.length,0);
  }
 });
 run("four Essence Shift clocks, delayed actual damage and reversible base attributes",()=>{
  for(let rank=1;rank<=4;rank++){
   const {match,hero,target}=fixture([0,0,rank,0]);
   const stats=match.stats(hero),enemy=match.stats(target),at=startAttack(match,hero,target);
   assert.equal(state(hero).guardUntil-match.frame,9-rank);
   assert.equal(hero.skillState.nativeIntegers[4274],1);
   until(match,at);
   assert.equal(match.stats(hero).AGI,stats.AGI);
   assert.equal(state(hero).pending.length,1);
   const hp=target.hp,mana=target.mana;
   stop(match,hero);
   const entry=state(hero).transfers[0];
   assert.equal(entry.until,at+1+[300,600,1200,2400][rank-1]);
   assert.equal(match.stats(hero).AGI,stats.AGI+3);
   assert.deepEqual(native(target),{STR:-1,AGI:-1,INT:-1});
   assert.equal(target.maxHp,enemy.hp-1900);assert.equal(target.maxMana,enemy.mana-1300);
   assert.equal(target.hp,hp-1900);assert.equal(target.mana,mana-1300);
   const expiration=entry.until;
   match.advance(expiration-match.frame-4);
   until(match,expiration-1);
   assert.equal(match.stats(hero).AGI,stats.AGI+3);replay(match,1);
   assert.equal(match.stats(hero).AGI,stats.AGI);
   assert.deepEqual(native(target),{STR:0,AGI:0,INT:0});
   assert.equal(target.maxHp,enemy.hp);assert.equal(target.maxMana,enemy.mana);
  }
 });
 run("same-source damage watch, overlapping returns and a base attribute at one",()=>{
  const {match,hero,target,ally}=fixture([0,0,2,0]);
  const base=match.stats(target),delta=1-base.INT;
  changeNativeAttributes(target,{INT:delta});match.updateVitals(target);
  target.attributeRank=2;match.updateVitals(target);
  const before=match.stats(target).INT;
  startAttack(match,hero,target);
  match.damage(ally,target,200,"pure");assert.equal(state(hero).pending.length,0);
  match.damage(hero,target,100,"pure");assert.equal(state(hero).pending.length,1);
  stop(match,hero);
  assert.equal(match.stats(target).INT,before);
  assert.deepEqual(native(hero),{STR:0,AGI:2,INT:0});
  replay(match,8);
  const hit=startAttack(match,hero,target);until(match,hit);stop(match,hero);
  assert.equal(state(hero).transfers.length,2);
  assert.equal(native(hero).AGI,4);
  match.damage(hero,target,target.maxHp*2,"pure");
  assert.equal(native(hero).AGI,4);
  assert.deepEqual(native(target),{STR:0,AGI:0,INT:delta});assert.equal(target.hp,0);
  match.damage(ally,hero,hero.maxHp*2,"pure");assert.equal(native(hero).AGI,0);assert.equal(hero.hp,0);
  replay(match,6);
 });
 run("canceled swing, watch timeout, lethal hits and independent attacker death",()=>{
  for(const reason of ["cancel","lethal","deadBefore","deadAfter"]){
   const {match,hero,target}=fixture([0,0,1,0]);
   const at=startAttack(match,hero,target);
   if(reason==="cancel"){
    stop(match,hero);replay(match,21);match.damage(hero,target,100,"pure");replay(match,1);
   }else if(reason==="lethal"){
    target.hp=1;until(match,at+1);
   }else{
    until(match,at);
    if(reason==="deadAfter")replay(match,1);
    match.damage(target,hero,hero.maxHp*2,"pure");replay(match,1);
   }
   assert.equal(native(hero).AGI,0);
   assert.equal(native(target).STR,reason==="deadAfter"?-1:0);
   if(reason==="deadAfter"){replay(match,300);assert.equal(native(target).STR,0);}
  }
 });
 run("Shadow Dance passive five-poll transitions, speed, regeneration, ownership and spatial loop",()=>{
  for(let rank=1;rank<=3;rank++){
   const {match,hero,target}=fixture([0,0,0,rank]),base=match.stats(hero);
   assert.equal(state(hero).passive.rank,0);
   moveEnemiesAway(match,hero);
   assert(!match.visibleTo(target.team,hero));
   const activation=state(hero).passive.next+8;
   until(match,activation-1);assert.equal(match.stats(hero).speed,base.speed);
   replay(match,1);
   assert.equal(state(hero).passive.rank,rank);
   assert.equal(match.stats(hero).speed,Math.round(305*(125+rank*5)/100));
   assert.equal(match.stats(hero).hpRegen-base.hpRegen,Math.round(hero.maxHp*(1+rank*2)/100));
   assert(hasUnitAbility(match,hero,"B0C9")&&hasUnitAbility(match,hero,"B0AL"));
   const audio=heroKit(key).audioLoops(match,hero);
   assert.equal(audio.length,1);assert.equal(audio[0].source,hero.id);assert(!audio[0].global);
   assert.equal(audio[0].key,"slarkShadowRegen");
   place(target,-820);refresh(match);
   replay(match,9);assert.equal(state(hero).passive.rank,rank);
   replay(match,1);assert.equal(state(hero).passive.rank,0);
   assert.equal(match.stats(hero).speed,base.speed);
   assert.deepEqual(heroKit(key).audioLoops(match,hero),[]);
  }
 });
 run("damage event samples, Doom suppression and two-second neutral block",()=>{
  const {match,hero,target}=fixture([0,0,0,1]);
  moveEnemiesAway(match,hero);
  for(let i=0;i<4;i++)match.damage(target,hero,100,"pure");
  assert.equal(state(hero).passive.rank,0);
  match.damage(target,hero,100,"pure");assert.equal(state(hero).passive.rank,1);
  send(match,"learn",{arg:3});replay(match,10);assert.equal(state(hero).passive.rank,2);
  hero.skillState.buffs.push("BNdo");replay(match,10);assert.equal(state(hero).passive.rank,0);
  hero.skillState.buffs=hero.skillState.buffs.filter(id=>id!=="BNdo");
  replay(match,10);assert.equal(state(hero).passive.rank,2);
  const neutral=[...match.units.values()].find(unit=>unit.kind==="roshan"||unit.kind==="neutral");
  assert(neutral);
  match.damage(neutral,hero,100,"pure");
  assert.equal(state(hero).passive.rank,0);
  assert.equal(state(hero).passive.blockedUntil,match.frame+40);
  replay(match,39);assert.equal(state(hero).passive.rank,0);
  replay(match,10);assert.equal(state(hero).passive.rank,2);
 });
 run("active Shadow Dance cannot be tracked by true sight or a prior sniper cast, and does not break on attacks",()=>{
  const {match,hero,target}=fixture([1,0,0,3]),mana=hero.mana;
  target.trueSightRadius=900;
  const event=cast(match,hero,3);
  assert.equal(hero.cooldowns[3]-event.frame,1200);assert.equal(mana-hero.mana,12000);
  assert.equal(match.blueprint(hero).id,"H0ER");
  assert.equal(hero.skillState.nativeIntegers[4421],1);
  assert(hasUnitAbility(match,hero,"A1HW")&&hasUnitAbility(match,hero,"A1HX"));
  assert.equal(hero.disjointGeneration,1);
  replay(match,1);
  assert(match.isInvisible(hero));assert(!match.visibleTo(1,hero));assert(match.visibleTo(0,hero));
  assert(!match.detectedTo(1,hero));
  target.order={type:"cast",arg:3,target:hero.id};target.action="spell";
  assert(!match.visibleTo(1,hero));target.order={type:"hold"};target.action="stand";
  const at=startAttack(match,hero,target);until(match,at);
  assert(target.hp<target.maxHp);assert(match.isInvisible(hero));
  cast(match,hero,0);assert(match.isInvisible(hero));
  send(match,"move",{x:-1130,y:832});replay(match,5);
  const smoke=heroVisuals(match).find(row=>row.model?.endsWith("smokescreenblack5.mdx"));
  assert(smoke&&Math.abs(smoke.x-hero.x)<25*256);
  assert.equal(state(hero).passive.rank,3);
  until(match,event.frame+79);assert(match.isInvisible(hero));
  replay(match,1);assert(!hasUnitAbility(match,hero,"A1HW")&&!hasUnitAbility(match,hero,"A1HX"));
  replay(match,1);assert.equal(match.blueprint(hero).id,"H071");assert.equal(hero.skillState.nativeIntegers[4421],2);
  assert(!match.isInvisible(hero));assert(match.visibleTo(1,hero));
  assert(heroVisuals(match).some(row=>row.model?.endsWith("smokescreenblack5.mdx")&&row.sequence==="death"));
 });
 run("Y35 stops attacks on Slark and death clears both invisibility sources and movement",()=>{
  const {match,hero,target}=fixture([0,1,0,1]);
  cast(match,hero,3);
  target.nextAttack=0;target.order={type:"attack",target:hero.id};
  assert(match.attack(target,hero,match.stats(target)));
  assert(!target.windup&&target.order?.type!=="attack");
  cast(match,hero,1);
  match.damage(target,hero,hero.maxHp*2,"pure");
  assert(!hero.pathingDisabled&&!hasUnitAbility(match,hero,"A1J6"));
  assert(!match.isInvisible(hero)&&!state(hero).dance);
  assert.equal(match.blueprint(hero).id,"H071");
  replay(match,8);
 });
 run("Y35 cancellation before Refraction observer is safe, consumes the attack start and yields no shot",()=>{
  const {match,hero,far}=fixture([0,0,0,1],"templarAssassin");
  place(far,-860);refresh(match);
  send(match,"learn",{actor:far.actor,arg:0});
  send(match,"cast",{actor:far.actor,arg:0});
  replay(match,6);
  assert.equal(far.skillState.templarAssassin.refraction.attacks,3);
  cast(match,hero,3);
  far.nextAttack=0;far.order={type:"attack",target:hero.id};
  assert(match.attack(far,hero,match.stats(far)));
  assert(!far.windup&&far.order?.type!=="attack");
  assert.equal(far.skillState.templarAssassin.refraction.attacks,2);
  replay(match,10);
  assert(!match.effects.some(value=>value.source===far.id&&value.target===hero.id));
 });
 run("attack, cast, smoke motion, Apiv timer and final form cleanup without a detector",()=>{
  const {match,hero,target}=fixture([1,0,0,3]);
  const event=cast(match,hero,3);
  replay(match,1);
  assert(!match.visibleTo(1,hero));
  const at=startAttack(match,hero,target);until(match,at);
  assert(target.hp<target.maxHp&&match.isInvisible(hero));
  cast(match,hero,0);assert(match.isInvisible(hero));
  send(match,"move",{x:-1100,y:832});replay(match,6);
  const smoke=heroVisuals(match).find(row=>row.model?.endsWith("smokescreenblack5.mdx"));
  assert(smoke&&Math.abs(smoke.x-hero.x)<25*256);
  until(match,event.frame+79);assert(match.isInvisible(hero));
  replay(match,1);assert(!hasUnitAbility(match,hero,"A1HW")&&!hasUnitAbility(match,hero,"A1HX"));
  replay(match,1);
  assert.equal(match.blueprint(hero).id,"H071");assert.equal(hero.skillState.nativeIntegers[4421],2);
  assert(heroVisuals(match).some(row=>row.model?.endsWith("smokescreenblack5.mdx")&&row.sequence==="death"));
 });
 run("Pounce keeps its fixed direction while Dark Pact and Shadow Dance start in flight",()=>{
  const {match,hero}=fixture([1,1,0,1]);
  moveEnemiesAway(match,hero);
  const jump=cast(match,hero,1);
  assert(match.canCast(hero,0)&&match.canCast(hero,3));
  const pact=cast(match,hero,0);
  const dance=cast(match,hero,3);
  assert(state(hero).pounce&&state(hero).dance&&state(hero).pact);
  until(match,jump.frame+15);
  assert.equal(hero.x,(-960+672)*256);assert(!hero.pathingDisabled);
  assert.equal(hero.cooldowns[1],jump.frame+400);
  assert.equal(hero.cooldowns[0],pact.frame+180);
  assert.equal(hero.cooldowns[3],dance.frame+1200);
  until(match,pact.frame+30);
  assert.equal(ownEvents(match,hero,"slarkPactPulse")[0].frame,pact.frame+30);
 });
 report.passed=!report.failures.length&&report.maxOperationBytes<=20;
}finally{
 await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
assert(report.passed);
