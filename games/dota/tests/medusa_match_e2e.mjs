import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/medusa/",base);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated"),key="medusa",actor=2,playerTeams=[0,1,0,1,1];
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
   if(/\bmedusa\s*:\s*medusaKit\b/.test(source))return result;
   assert(source.includes("export const heroKeys="));
   return {...result,source:'import {medusaKit}from "./medusa.mjs";\n'+source.replace("export const heroKeys=","kits.medusa=medusaKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes,armorDamage}=await import("../shared/combat-rules.mjs");
 const {heroKit,heroVisuals}=await import("../shared/hero-kits/registry.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 const {hasUnitAbility,isMagicImmune,spellDamageTakenBasisPoints}=await import("../shared/spell-protection.mjs");
 const {slowModifiers}=await import("../shared/skill-modifiers.mjs");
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
 assert(heroes.includes(key)&&data.heroes[key]?.id==="H00V","H00V missing from the real roster or combat archive");
 assert.equal(heroKit(key),(await import("../shared/hero-kits/medusa.mjs")).medusaKit);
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
 function cast(match,hero,slot,target){
  const prior=match.eventId;
  send(match,"cast",{arg:slot,target:target?.id??0});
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
 function fixture(ranks){
  const match=new DotaMatch(grid,data,"duel",{playerTeams});
  for(const [seat,name]of ["sven","sniper",key,"lina","zeus"].entries())send(match,"pick",{actor:seat,arg:heroes.indexOf(name)});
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
 function state(hero){return hero.skillState.medusa;}
 const kit=heroKit(key);
 function creep(match,index,x,y=832){
  const unit=[...match.units.values()].filter(value=>value.kind==="creep"&&value.team===1&&value.role==="melee")[index];
  place(unit,x,y);unit.hp=unit.maxHp;unit.nextPath=100000;return unit;
 }
 function direction(unit,degrees){unit.skillState??={};unit.skillState.nativeFacingMilliDegrees=degrees;}
 function endSnake(match,hero){
  const peer=new DotaMatch(grid,data,"duel");peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(match.checksum(),peer.checksum());
  for(let n=0;n<200;n++){
   const event=ownEvents(match,hero,"medusaSnakeReturn").at(-1);
   if(event)return event;
   match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());report.replayFrames++;
  }
  assert.fail("Snake did not reach Medusa");
 }
 function release(match,hero,target){
  hero.nextAttack=0;send(match,"attack",{target:target.id});
  assert.equal(hero.windup?.type,"attack");
  until(match,hero.windup.at);
  const shots=match.effects.filter(hit=>hit.source===hero.id&&hit.kind==="attack");
  assert.equal(shots.filter(entry=>!entry.secondary).length,1);
  return shots;
 }
 run("original seat, legal spell target kinds and AI action",()=>{
  const {match,hero,target,ally}=fixture([4,4,4,3]);
  assert.equal(hero.points,0);assert.equal(hero.properName,"Medusa");assert.equal(match.stats(hero).range,600);
  assert(!match.canCast(hero,1,ally));target.magicImmune=true;assert(!match.canCast(hero,1,target));
  target.magicImmune=false;target.mechanical=true;assert(!match.canCast(hero,1,target));
  target.mechanical=false;assert(match.canCast(hero,1,target));assert(!match.canCast(hero,1));
  assert(!match.command({actor,type:"groundCast",arg:0,x:-650,y:832}));
  const checksum=match.checksum(),candidate=kit.aiOrder(match,hero,target);
  assert.equal(checksum,match.checksum());assert.equal(candidate.type,"cast");
  const op=computerOrder(match,actor);
  assert.equal(op.type,"cast");assert.equal(op.actor,actor);
  send(match,op.type,op);replay(match,11);assert(ownEvents(match,hero,"cast").length);
 });
 run("all Splitshot forms produce 2 to 5 real weapon missiles and restore ordinary attack",()=>{
  for(let rank=1;rank<=4;rank++){
   const {match,hero,target,far,side}=fixture([rank,0,0,0]);
   place(far,-720);place(side,-520);
   const near=creep(match,0,-350),edge=creep(match,1,-260),outside=creep(match,2,-260);outside.x++;
   refresh(match);
   const base=match.stats(hero),event=cast(match,hero,0);
   assert.equal(match.blueprint(hero).id,"H00V");replay(match,1);
   assert.equal(match.blueprint(hero).id,"H00V");replay(match,1);
   const form=match.blueprint(hero);
   assert.equal(form.id,["H08D","H08C","H084","H08B"][rank-1]);
   assert.equal(hero.cooldowns[0],event.frame);
   assert(kit.abilityPresentation(match,hero,0).icon.endsWith("btncancel.blp"));
   const shots=release(match,hero,target);
   assert.equal(shots.length,rank+1);
   assert(shots.every(hit=>hit.amount>=base.min*80&&hit.amount<=base.max*80));
   assert(shots.every(hit=>hit.projectile?.speed===1200&&hit.projectile.model.endsWith("nagaarrowmissile.mdx")&&hit.projectile.arcBasisPoints===800));
   assert.deepEqual(shots.filter(hit=>hit.secondary).map(hit=>hit.target),[far.id,side.id,near.id,edge.id].slice(0,rank));
   assert(!shots.some(hit=>hit.target===outside.id));
   const last=Math.max(...shots.map(hit=>hit.at));
   cast(match,hero,0);replay(match,2);
   assert.equal(match.blueprint(hero).id,"H00V");
   if(match.frame<last)until(match,last);
   assert(!match.effects.some(hit=>hit.source===hero.id&&hit.at<=last));
   assert.equal(release(match,hero,target).length,1);
  }
 });
 run("split excludes hidden allies, buildings and disabled targets, disjoint cancels just one arrow",()=>{
  const {match,hero,target,far,side,ally}=fixture([4,0,0,0]);
  place(far,-650);place(side,-520);side.invisible=true;
  const hidden=creep(match,0,-340);hidden.invulnerable=true;
  const building=match.structures.find(unit=>unit.team!==hero.team);
  Object.assign(building,worldPoint(-650,1000),{hp:building.maxHp,invulnerable:false,nextAttack:100000});
  refresh(match);
  cast(match,hero,0);replay(match,2);
  const shots=release(match,hero,target);
  assert.equal(shots.length,2);assert(shots.some(hit=>hit.secondary&&hit.target===far.id));
  const hp=far.hp;match.disjoint(far);
  until(match,Math.max(...shots.map(hit=>hit.at)));
  assert.equal(hp,far.hp);assert.equal(ally.hp,ally.maxHp);
  assert(target.hp<target.maxHp);
 });
 run("Mystic Snake follows 30 ms steps, strict post-step 60 capture and increasing amounts",()=>{
  for(let rank=1;rank<=4;rank++){
   const {match,hero,target,far,side}=fixture([0,rank,0,0]);
   const more=[creep(match,0,-300),creep(match,1,-100),creep(match,2,100)];
   place(target,-876);place(far,-676);place(side,-476);
   for(const unit of more)unit.mana=unit.maxMana=20000;
   refresh(match);
   const mana=hero.mana,event=cast(match,hero,1,target);
   assert.equal(mana-hero.mana,[14000,15000,16000,17000][rank-1]);
   assert.equal(hero.cooldowns[1],event.frame+220);
   assert(match.scriptUnitReferences.some(row=>row.unitId===target.id));
   assert(match.reveals.some(row=>row.ability==="A0G2"&&row.radius===300&&row.fly));
   assert(heroVisuals(match).some(row=>row.model.endsWith("mysticsnake_fx_v1.mdx")&&row.height===65));
   replay(match,1);assert.equal(state(hero).snakes[0].x,hero.x+24*256);assert.equal(target.hp,target.maxHp);
   replay(match,1);
   const first=ownEvents(match,hero,"medusaSnakeHit").at(-1);
   assert.equal(first.target,target.id);assert.equal(first.atUs,event.frame*50000+60000);
   const returned=endSnake(match,hero),hits=ownEvents(match,hero,"medusaSnakeHit");
   assert.deepEqual(hits.map(hit=>hit.target),[target,far,side,...more].slice(0,rank+2).map(unit=>unit.id));
   let drain=0;
   for(const [n,entry]of hits.entries()){
    assert.equal(entry.rawHundredths,(40+40*rank)*(100+25*n));
    assert.equal(entry.drain,(5+15*rank)*100+n*(10+10*rank)*25);
    if(n<3)assert.equal(entry.amount,Math.floor(entry.rawHundredths*75/100));
    drain+=entry.drain;
   }
   assert.equal(returned.stolen,drain);assert.equal(returned.returned,Math.min(drain,hero.maxMana-returned.before));
   assert(!match.scriptUnitReferences.some(row=>row.token.startsWith("medusa:snake:")));
   assert(!match.reveals.some(row=>row.ability==="A0G2"));
   assert(heroVisuals(match).some(row=>row.model.endsWith("mysticsnake_fx_v1.mdx")&&row.sequence==="death"));
   replay(match,3);assert.equal(state(hero).snakes.length,0);
  }
 });
 run("nearest allied hops, 500 edge, independent zero-mana count, partial drain and moving caster",()=>{
  const {match,hero,target,far,side}=fixture([0,2,0,0]);
  place(target,-876);target.mana=0;
  place(far,-376);far.mana=far.maxMana=1250;
  place(side,124);side.x++;
  const excluded=creep(match,0,-800);excluded.abilities=["A04R"];
  const invisible=creep(match,1,-780);invisible.abilities=["Apiv"];invisible.invisible=true;
  refresh(match);
  cast(match,hero,1,target);
  hero.mana=0;
  replay(match,2);
  place(hero,-1420);refresh(match);
  const event=endSnake(match,hero),hits=ownEvents(match,hero,"medusaSnakeHit");
  assert.deepEqual(hits.map(row=>row.target),[target.id,far.id]);
  assert.equal(hits[0].drain,0);assert.equal(hits[1].drain,1250);
  assert.equal(hits[1].requestedDrain,3500);
  assert.equal(hits[1].rawHundredths,15000);
  assert.equal(event.stolen,1250);assert.equal(event.x,hero.x);
  assert.equal(excluded.hp,excluded.maxHp);assert.equal(invisible.hp,invisible.maxHp);assert.equal(side.hp,side.maxHp);
 });
 run("blocked primary and unavailable target handles cleanly terminate and release leases",()=>{
  const {match,hero,target}=fixture([0,2,0,0]);
  target.skillState??={};target.skillState.buffs=["BNss"];
  cast(match,hero,1,target);
  assert.equal(state(hero).snakes.length,0);assert.equal(ownEvents(match,hero,"spellBlock").length,1);
  const other=fixture([0,1,0,0]);
  const victim=creep(other.match,0,-480);
  moveAway(other.target);moveAway(other.far);moveAway(other.side);
  refresh(other.match);
  cast(other.match,other.hero,1,victim);
  other.match.damage(other.hero,victim,victim.maxHp*2,"pure");
  assert(other.match.scriptUnitReferences.some(row=>row.unitId===victim.id));
  endSnake(other.match,other.hero);replay(other.match,4);
  assert.equal(other.match.scriptUnitReferences.length,0);
 });
 function moveAway(unit){place(unit,2600+unit.id*100,3700);}
 run("four Mana Shield ratios, spell costs, pre-mitigation damage, low mana and timeout-free toggles",()=>{
  for(let rank=1;rank<=4;rank++){
   const {match,hero,target}=fixture([0,0,rank,0]),mana=hero.mana,hp=hero.hp;
   send(match,"move",{x:-1200,y:832});
   send(match,"cast",{arg:2});
   assert.equal(hero.order?.type,"move");assert.equal(hero.mana,mana);
   assert.equal(hero.cooldowns[2],0);assert(hasUnitAbility(match,hero,"BNms"));
   assert(kit.abilityPresentation(match,hero,2).icon.endsWith("btnneutralmanashieldoff.blp"));
   assert(heroVisuals(match).some(row=>row.model.endsWith("manashieldcaster.mdx")&&row.sequence==="stand first"));
   assert.equal(match.damage(target,hero,10000,"magic"),3000);
   assert.equal(mana-hero.mana,Math.ceil(600000/[160,190,220,250][rank-1]));assert.equal(hp-hero.hp,3000);
   const armor=match.stats(hero).armor100;
   assert.equal(match.damage(target,hero,10000,"physical"),armorDamage(4000,armor));
   replay(match,2);
   hero.mana=125;
   assert.equal(match.damage(target,hero,10000,"pure"),10000-Math.floor(125*[160,190,220,250][rank-1]/100));
   assert.equal(hero.mana,0);assert(!hasUnitAbility(match,hero,"BNms"));
   hero.mana=hero.maxMana;send(match,"cast",{arg:2});replay(match,5);
   assert(hasUnitAbility(match,hero,"BNms"));
   send(match,"cast",{arg:2});assert(!hasUnitAbility(match,hero,"BNms"));
   send(match,"cast",{arg:2});match.damage(target,hero,10000000,"pure");
   assert(!hasUnitAbility(match,hero,"BNms"));
  }
 });
 run("RP4 strict open intervals, facing wrap near zero and 1025-unit scan boundary",()=>{
  const {match,hero,target,far,side}=fixture([0,0,0,1]);
  place(target,-840);direction(target,95000);
  place(far,65);direction(far,95001);
  place(side,65);side.x++;direction(side,130000);
  const wrong=creep(match,0,-740);direction(wrong,180000);
  const wrap=creep(match,1,-1200,830);direction(wrap,310000);
  const hidden=creep(match,2,-690);direction(hidden,130000);hidden.abilities=["A04R"];
  refresh(match);
  const mana=hero.mana,event=cast(match,hero,3);
  assert.equal(mana-hero.mana,20000);assert.equal(hero.cooldowns[3],event.frame+1800);
  assert.equal(state(hero).gaze.evaluations,1);
  assert(!hasUnitAbility(match,target,"A2S3"));assert(!hasUnitAbility(match,side,"A2S3"));
  assert(!hasUnitAbility(match,wrong,"A2S3"));assert(!hasUnitAbility(match,hidden,"A2S3"));
  assert(hasUnitAbility(match,wrap,"A2S3"));assert(hasUnitAbility(match,far,"A2TM"));
  assert.equal(far.skillState.nativeReals[799],20);
  assert.deepEqual(slowModifiers(far,match.frame),{movement:[5000],attack:5000});
  assert.equal(far.skillState.turnRateBasisPoints,5000);
  assert(heroVisuals(match).some(row=>row.model.endsWith("stonegazeslow.mdx")&&row.target===far.id&&row.attachment==="chest"));
  direction(target,95001);replay(match,1);assert.equal(target.skillState.nativeReals[799],40);
 });
 run("turning away pauses cumulative exposure, returning completes one petrification and sustained timer cleanup",()=>{
  const {match,hero,target}=fixture([0,0,0,2]);
  direction(target,160000);
  const event=cast(match,hero,3);
  until(match,event.frame+19);
  const amount=target.skillState.nativeReals[799];
  assert.equal(amount,960);
  direction(target,0);replay(match,20);
  assert.equal(target.skillState.nativeReals[799],amount);
  assert(hasUnitAbility(match,target,"B0BQ")&&!hasUnitAbility(match,target,"A2TL"));
  direction(target,160000);replay(match,20);
  assert(!hasUnitAbility(match,target,"A2TL"));replay(match,1);
  assert.equal(ownEvents(match,hero,"medusaStone").filter(event=>event.target===target.id).length,1);
  assert(hasUnitAbility(match,target,"A2TL"));
  until(match,event.frame+120);
  assert(!state(hero).gaze&&!hasUnitAbility(match,target,"A2TL"));
  assert.equal(target.skillState.nativeReals[799],0);
  assert(!hasUnitAbility(match,target,"A2S3")&&!hasUnitAbility(match,target,"A2TM"));
  assert.equal(target.skillState.turnRateBasisPoints,10000);
  assert.deepEqual(slowModifiers(target,match.frame),{movement:[],attack:0});
 });
 run("three Stone Gaze tiers, original six attachment points, BSTN, full spell resistance and RS4 bonus",()=>{
  for(let rank=1;rank<=3;rank++){
   const {match,hero,target,far,ally}=fixture([0,1,0,rank]);
   direction(target,175000);
   const image=match.spawnSummoned(far,match.blueprint(far),[-540,832],{ability:"illusion"});
   place(image,-540);image.illusion=true;direction(image,200000);refresh(match);
   const event=cast(match,hero,3);
   until(match,event.frame+39);assert(!hasUnitAbility(match,target,"A2S1"));
   replay(match,1);
   const stone=ownEvents(match,hero,"medusaStone").find(entry=>entry.target===target.id);
   assert.equal(stone.atUs,event.frame*50000+1980000);
   assert.equal(target.stunUntil,stone.frame+60);assert.equal(target.stunBuff,"BSTN");assert.equal(image.hp,0);
   assert(match.events.some(event=>event.kind==="death"&&event.target===image.id&&event.noRewards&&event.reason==="stone-gaze"));
   assert(hasUnitAbility(match,target,"A2S1")&&hasUnitAbility(match,target,"A2S5"));
   assert.equal(spellDamageTakenBasisPoints(match,target),0);assert(!isMagicImmune(match,target));
   assert(match.canCast(hero,1,target));
   const art=heroVisuals(match).filter(row=>row.target===target.id&&row.model.endsWith("petrify.mdx"));
   assert.deepEqual(art.map(row=>row.attachment),["hand,right","hand,left","foot,right","foot,left","head","chest"]);
   const before=target.hp;
   assert.equal(match.damage(ally,target,10000,"magic"),0);
   assert.equal(before,target.hp);
   const dealt=match.damage(ally,target,10000,"physical");
   assert.equal(before-target.hp,dealt+Math.round(dealt*(20+rank*10)/100));
   const next=target.hp;
   match.damage(ally,target,5000,"pure");
   assert.equal(next-target.hp,5000+500*(rank+2));
   assert.equal(ownEvents(match,hero,"medusaStoneBonus").length,2);
   until(match,stone.frame+59);assert.equal(spellDamageTakenBasisPoints(match,target),0);
   replay(match,1);assert(!hasUnitAbility(match,target,"A2TL"));
   assert.equal(spellDamageTakenBasisPoints(match,target),10000);
   assert.equal(match.damage(ally,target,10000,"magic"),7500);
   until(match,event.frame+120);assert.equal(state(hero).gaze,null);
  }
 });
 run("Mystic Snake on a stoned target divides out the same RS4 bonus and returns the stolen mana",()=>{
  for(let rank=1;rank<=3;rank++){
   const {match,hero,target,far,side}=fixture([0,2,0,rank]);
   moveAway(far);moveAway(side);direction(target,160000);refresh(match);
   const gaze=cast(match,hero,3);until(match,gaze.frame+40);
   assert(hasUnitAbility(match,target,"A2TL"));
   const start=cast(match,hero,1,target);
   const returned=endSnake(match,hero);
   const hit=ownEvents(match,hero,"medusaSnakeHit").at(-1),bonus=ownEvents(match,hero,"medusaStoneBonus").at(-1);
   assert(hit.frame>start.frame&&hit.stone&&hit.target===target.id&&bonus.target===target.id);
   assert.equal(hit.rank,2);
   assert.equal(hit.amount,Math.round(12000*10/(12+rank)));
   assert(Math.abs(hit.amount+bonus.amount-12000)<=1);
   assert.equal(hit.drain,3500);assert.equal(returned.stolen,3500);
  }
 });
 run("expiry after the gaze ends, lethal event cleanup and preserved independent spell resistance",()=>{
  const {match,hero,target,far}=fixture([0,0,0,1]);
  direction(target,0);direction(far,0);place(far,-650);refresh(match);
  target.skillState.buffs=["testResistance"];
  target.skillState.spellResistances=[{source:far.id,ability:"testResistance",until:match.frame+300,damageTakenBasisPoints:4000}];
  const event=cast(match,hero,3);
  until(match,event.frame+68);
  direction(target,165000);direction(far,165000);
  until(match,event.frame+108);
  assert(hasUnitAbility(match,target,"A2TL")&&hasUnitAbility(match,far,"A2TL"));
  match.damage(hero,far,far.hp*2,"pure");
  assert.equal(far.hp,0);assert(!hasUnitAbility(match,far,"A2TL"));
  until(match,event.frame+120);
  assert(!hasUnitAbility(match,target,"A2S3")&&hasUnitAbility(match,target,"A2TL"));
  assert.equal(spellDamageTakenBasisPoints(match,target),0);
  until(match,event.frame+168);
  assert(!hasUnitAbility(match,target,"A2TL")&&hasUnitAbility(match,target,"testResistance"));
  assert.equal(spellDamageTakenBasisPoints(match,target),4000);
 });
 report.passed=!report.failures.length&&report.maxOperationBytes<=20;
}finally{
 await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
assert(report.passed);
