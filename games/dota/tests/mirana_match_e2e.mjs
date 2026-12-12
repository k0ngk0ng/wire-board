import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {registerHooks}from "node:module";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/mirana/",base);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated"),key="mirana",actor=2,playerTeams=[0,1,0,1,1];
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
   if(/\bmirana\s*:\s*miranaKit\b/.test(source))return result;
   assert(source.includes("export const heroKeys="));
   return {...result,source:'import {miranaKit}from "./mirana.mjs";\n'+source.replace("export const heroKeys=","kits.mirana=miranaKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {heroKit,heroVisuals}=await import("../shared/hero-kits/registry.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {speedModifiers}=await import("../shared/skill-modifiers.mjs");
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
 assert(heroes.includes(key)&&data.heroes[key]?.id==="N01V","N01V missing from the real roster or combat archive");
 assert.equal(heroKit(key),(await import("../shared/hero-kits/mirana.mjs")).miranaKit);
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
   if(event)return event;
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
  for(const [unit,x,y]of [[hero,-960,832],[target,-820,832],[far,-520,1320],[side,-650,460],[ally,-1300,832]]){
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
 function state(hero){return hero.skillState.mirana;}
 function preflight(){
  const {match,hero,target}=fixture([4,4,4,3]);
  assert.equal(hero.points,0);assert(data.heroes[key].properNames.includes(hero.properName));
  assert.equal(match.stats(hero).range,600);
  assert(!match.command({type:"cast",actor,arg:1,target:target.id}));
  assert(!match.command({type:"groundCast",actor,arg:0,x:0,y:0}));
  const op=computerOrder(match,actor);
  assert.equal(op.actor,actor);assert(["cast","groundCast"].includes(op.type));
  send(match,op.type,op);replay(match,12);
  assert(ownEvents(match,hero,"cast").length===1);
 }
 run("seat two skills, official level orders, target modes and AI operation",preflight);
 run("four Starfall levels, delayed effects, stable selection and one alive target outside the second radius",()=>{
  for(let rank=1;rank<=4;rank++){
   const {match,hero,target,far,side}=fixture([rank,0,0,0]),mana=hero.mana;
   place(far,-310);place(side,-310);side.x++;refresh(match);
   assert(match.visibleTo(hero.team,far)&&match.visibleTo(hero.team,side));
   const event=cast(match,hero,0),visuals=heroVisuals(match);
   assert.equal(mana-hero.mana,[10000,12000,14000,16000][rank-1]);
   assert.equal(hero.cooldowns[0]-event.frame,240);
   assert(visuals.some(e=>e.target===hero.id&&e.model.endsWith("starfallcaster.mdx")));
   assert.deepEqual(visuals.filter(e=>e.model.endsWith("starfalltarget.mdx")).map(e=>e.target).sort((a,b)=>a-b),[target.id,far.id]);
   place(target,-120,1200);refresh(match);
   until(match,event.frame+9);assert.equal(target.hp,target.maxHp);
   replay(match,1);
   const first=ownEvents(match,hero,"miranaStarfallHit");
   assert.equal(first.length,2);assert(first.every(entry=>entry.wave===1&&entry.rawHundredths===7500*rank));
   assert(first.every(entry=>entry.amount===Math.floor(7500*rank*75/100)));
   assert.equal(side.hp,side.maxHp);
   until(match,event.frame+20);
   assert.equal(ownEvents(match,hero,"miranaSecondStar").at(-1).target,target.id);
   until(match,event.frame+30);
   const second=ownEvents(match,hero,"miranaStarfallHit").at(-1);
   assert.equal(second.target,target.id);assert.equal(second.wave,2);assert.equal(second.rawHundredths,5625*rank);
   assert.equal(second.amount,Math.floor(5625*rank*75/100));
  }
 });
 run("C81 vision and markers, XL3 dead or empty target reassignment and current callback rank",()=>{
  for(const empty of [false,true]){
   const {match,hero,target,far,side}=fixture([1,0,0,0]);
   target.invisible=empty;far.invisible=true;side.abilities=["A04R"];
   place(far,-830);place(side,-790);refresh(match);
   const event=cast(match,hero,0);
   send(match,"learn",{arg:0});
   until(match,event.frame+10);
   const first=ownEvents(match,hero,"miranaStarfallHit");
   assert.equal(first.length,empty?0:1);
   if(!empty){
    assert.equal(first[0].rawHundredths,15000);
    match.damage(hero,target,target.maxHp,"pure");
   }
   far.invisible=false;refresh(match);
   until(match,event.frame+20);
   assert.equal(ownEvents(match,hero,"miranaSecondStar").at(-1).target,far.id);
   send(match,"learn",{arg:0});
   until(match,event.frame+30);
   const second=ownEvents(match,hero,"miranaStarfallHit").at(-1);
   assert.equal(second.target,far.id);assert.equal(second.rawHundredths,16875);
   assert.equal(side.hp,side.maxHp);
  }
 });
 run("Starfall zero targets, immune admission, fixed random cohort and independent peer checkpoint",()=>{
  for(const count of [0,2]){
   const {match,hero,target,far,side}=fixture([3,0,0,0]);
   if(!count){place(target,1300);place(far,1600);place(side,1900);}
   else{place(far,-780);side.magicImmune=true;}
   refresh(match);
   const event=cast(match,hero,0);
   until(match,event.frame+30);
   const hits=ownEvents(match,hero,"miranaStarfallHit");
   if(!count)assert.deepEqual(hits,[]);
   else{
    assert.equal(side.hp,side.maxHp);
    const second=hits.filter(hit=>hit.wave===2);
    assert.equal(second.length,1);assert([target.id,far.id].includes(second[0].target));
   }
  }
 });
 run("Elune's Arrow pre-step damage tiers, 35 ms deadlines, true path after clicked point and full A0L7 span",()=>{
  for(const [distance,level,rank]of [[170,0,1],[290,0,2],[291,1,3],[470,2,4],[1820,11,4],[2180,11,1]]){
   const {match,hero,target}=fixture([0,rank,0,0]),mana=hero.mana;
   place(target,-960+distance);refresh(match);
   const event=cast(match,hero,1,[-920,832]),shot=state(hero).arrows[0];
   assert.equal(hero.cooldowns[1]-event.frame,340);
   assert.equal(mana-hero.mana,10000);
   assert.equal(shot.nextUs,event.frame*50000+35000);
   assert(heroVisuals(match).some(entry=>entry.model.endsWith("ballistamissile.mdx")&&entry.height===65));
   assert(match.reveals.some(row=>row.ability==="A0L8"&&row.source===hero.id&&row.radius===650&&row.fly));
   const n=Math.ceil((distance-140)/30),hitFrame=event.frame+Math.ceil(n*35000/50000);
   until(match,hitFrame-1);
   assert.equal(target.hp,target.maxHp);
   replay(match,1);
   const hit=ownEvents(match,hero,"miranaArrowHit").at(-1);
   assert.equal(hit.frame,hitFrame);assert.equal(hit.atUs,event.frame*50000+n*35000);
   assert.equal(hit.target,target.id);assert.equal(hit.tier,level);assert.equal(hit.nativeRank,Math.max(1,level));
   assert.equal(hit.rawHundredths,(90*rank-40+(level-1)*14)*100);
   assert.equal(hit.amount,Math.floor(hit.rawHundredths*75/100));
   assert.equal(hit.stunMs,level===11?5000:Math.max(0,level-1)*500+10);
   assert.equal(hit.ownerActor,target.actor);
   assert.equal(target.stunUntil,hitFrame+Math.ceil(hit.stunMs/50));assert.equal(target.stunBuff,"BPSE");
   assert.equal(state(hero).heroHits,1);assert.equal(state(hero).shots,1);
   assert(!match.reveals.some(row=>row.ability==="A0L8"&&row.source===hero.id));
   assert(heroVisuals(match).some(entry=>entry.model.endsWith("ballistamissile.mdx")&&entry.sequence==="death"));
   until(match,target.stunUntil);
  }
 });
 run("YK3 exact life condition, invisible contacts, excluded markers, evolving spell rank and interruption",()=>{
  const {match,hero,target,far,side}=fixture([0,1,0,0]);
  target.abilities=["A1RB"];far.abilities=["A04R"];
  place(target,-790);place(far,-760);place(side,-190);
  side.invisible=true;refresh(match);
  const event=cast(match,hero,1,[1040,832]);
  send(match,"learn",{arg:1});
  until(match,event.frame+14);
  side.windup={type:"cast",arg:0,at:match.frame+50};side.teleport={at:match.frame+50};
  until(match,event.frame+15);
  const hit=ownEvents(match,hero,"miranaArrowHit").at(-1);
  assert.equal(hit.target,side.id);assert.equal(hit.tier,4);assert.equal(hit.rawHundredths,18200);
  assert(!side.windup&&!side.teleport);
  assert.equal(target.hp,target.maxHp);assert.equal(far.hp,far.maxHp);
  for(const hp of [100,101]){
   const other=fixture([0,1,0,0]);
   other.target.hp=hp;other.target.magicImmune=true;
   const stamp=cast(other.match,other.hero,1,[-300,832]);
   until(other.match,stamp.frame+1);
   const contacts=ownEvents(other.match,other.hero,"miranaArrowHit");
   assert.equal(contacts.length,hp===100?0:1);
   if(hp>100){assert.equal(contacts[0].amount,0);assert.equal(contacts[0].stunMs,0);}
  }
 });
 run("projectile expiry at the strict 40 boundary, 99 probes and map clipping",()=>{
  for(const clipped of [false,true]){
   const {match,hero,target}=fixture([0,1,0,0]);
   place(target,-1500);if(clipped)place(hero,7322);refresh(match);
   const event=cast(match,hero,1,[clipped?7480:-850,832]);
   const evaluations=clipped?5:99,limit=Math.ceil(evaluations*35000/50000);
   until(match,event.frame+limit);
   const end=ownEvents(match,hero,"miranaArrowEnd").at(-1);
   assert.equal(end.evaluations,evaluations);assert.equal(end.x,(clipped?7472:2010)*256);
   assert.equal(end.target,0);assert.equal(state(hero).heroHits,0);
   assert(!match.reveals.some(entry=>entry.ability==="A0L8"));
   replay(match,68);assert.equal(state(hero).arrows.length,0);
  }
 });
 run("four Leap levels, initial owner aura, active mid-air snapshot and exact last extra step",()=>{
  for(let rank=1;rank<=4;rank++){
   const {match,hero,target,ally}=fixture([0,0,rank,0]),start=hero.x,mana=hero.mana;
   place(ally,-1760);refresh(match);
   const event=cast(match,hero,2),jump=state(hero).leap;
   assert.equal(mana-hero.mana,[4000,3500,3000,2000][rank-1]);
   assert.equal(hero.cooldowns[2]-event.frame,[600,520,440,360][rank-1]);
   assert(jump&&hero.pathingDisabled);assert.equal(hero.animationOverride.sequence,"walk");
   assert.equal(jump.nextUs,event.frame*50000+25000);
   for(const unit of [hero,ally]){
    assert.deepEqual(speedModifiers(unit,match.frame),{move:rank*400,attack:rank*800});
    assert(hasUnitAbility(match,unit,"B077"));
    assert(heroVisuals(match).some(value=>value.target===unit.id&&value.model.endsWith("generalauratarget.mdx")));
   }
   assert.deepEqual(speedModifiers(target,match.frame),{move:0,attack:0});
   replay(match,1);
   assert.equal(hero.x,start+80*256);assert(hero.skillState.nativeFlyHeightFixed>0);
   const steps=Math.ceil((500+100*rank)/40)+1;
   until(match,event.frame+Math.ceil(steps/2));
   assert.equal(hero.x,start+steps*40*256);assert.equal(hero.skillState.nativeFlyHeightFixed,0);
   assert(!hero.pathingDisabled&&!state(hero).leap&&!hero.animationOverride);
   const landed=ownEvents(match,hero,"miranaLanded").at(-1);
   assert.equal(landed.atUs,event.frame*50000+steps*25000);
   until(match,event.frame+199);assert.equal(speedModifiers(ally,match.frame).attack,rank*800);
   replay(match,1);assert.deepEqual(speedModifiers(ally,match.frame),{move:0,attack:0});
   assert(!hasUnitAbility(match,ally,"B077"));
  }
 });
 run("Leap initial radius, edge clipping, point-order replay and immediate stop",()=>{
  const edge=fixture([0,0,1,0]);place(edge.hero,7402);place(edge.ally,6602);edge.ally.x--;refresh(edge.match);
  cast(edge.match,edge.hero,2);
  assert(!state(edge.hero).leap);assert(hasUnitAbility(edge.match,edge.hero,"B077"));
  assert(!hasUnitAbility(edge.match,edge.ally,"B077"));
  for(const mode of ["far","near","mid","stop"]){
   const {match,hero}=fixture([0,0,2,0]);
   send(match,"move",{x:mode==="near"?-760:360,y:832});
   hero.facing=0;
   const event=cast(match,hero,2);
   if(mode==="mid")send(match,"move",{x:128,y:640});
   if(mode==="stop")send(match,"stop");
   until(match,event.frame+10);
   if(mode==="far"||mode==="mid"){
    assert.equal(hero.order?.type,"move");assert.equal(hero.order.x,mode==="mid"?128:360);
   }else assert.notEqual(hero.order?.type,"move");
  }
 });
 run("Moonlight Shadow allied hero capture, 15 s lock, attacks, spell re-fade and true sight",()=>{
  for(let rank=1;rank<=3;rank++){
   const {match,hero,ally,target}=fixture([1,0,0,rank]),mana=hero.mana;
   place(ally,5000,3900);refresh(match);
   const event=cast(match,hero,3),fade=[50,40,30][rank-1];
   assert.equal(mana-hero.mana,7500);assert.equal(hero.cooldowns[3]-event.frame,[2800,2400,2000][rank-1]);
   assert(heroVisuals(match).some(value=>value.target===ally.id&&value.attachment==="chest"&&value.model.endsWith("invisibilitytarget.mdx")));
   assert(hasUnitAbility(match,hero,"A0KT")&&hasUnitAbility(match,ally,"A0KT"));
   assert(!hasUnitAbility(match,target,"A0KT"));
   until(match,event.frame+fade-1);assert(!match.isInvisible(hero)&&!match.isInvisible(ally));
   replay(match,1);assert(match.isInvisible(hero)&&match.isInvisible(ally));
   assert(!match.visibleTo(target.team,hero));
   hero.skillState.trueSightReveals=[{team:target.team,until:match.frame+2}];
   assert(match.visibleTo(target.team,hero));
   hero.nextAttack=0;send(match,"attack",{target:target.id});
   const attack=match.frame;
   assert(!match.isInvisible(hero)&&match.isInvisible(ally));
   send(match,"stop");hero.idleAggro=false;hero.target=0;hero.nextAttack=100000;
   until(match,attack+fade-1);assert(!match.isInvisible(hero));
   replay(match,1);assert(match.isInvisible(hero));
   send(match,"cast",{arg:0});assert(!match.isInvisible(hero));
   replay(match,fade);assert(match.isInvisible(hero));
   until(match,event.frame+299);assert(match.isInvisible(hero)&&match.isInvisible(ally));
   replay(match,1);assert(!match.isInvisible(hero)&&!match.isInvisible(ally));
   assert(!hasUnitAbility(match,hero,"A0KT")&&!hasUnitAbility(match,ally,"A0KT"));
  }
 });
 run("origin-centered shadow excludes outskirts and creeps while preserving independent invisibility",()=>{
  for(const outside of [false,true]){
   const {match,hero,ally}=fixture([0,0,0,3]);
   place(ally,outside?7400:6900,7000);ally.isIllusion=true;
   const creep=[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team===hero.team);
   place(creep,-780);creep.hp=creep.maxHp;creep.nextPath=100000;
   refresh(match);
   const event=cast(match,hero,3);
   assert.equal(hasUnitAbility(match,ally,"A0KT"),!outside);
   assert(!hasUnitAbility(match,creep,"A0KT"));
   hero.skillState.invisibility.push({source:ally.id,ability:"other",enabled:true,until:event.frame+500});
   match.damage(hero,ally,ally.hp+100,"pure");
   until(match,event.frame+300);
   assert(match.isInvisible(hero)&&!match.isInvisible(ally));
   assert.equal(hero.skillState.invisibility.length,1);
  }
 });
 run("AI choice preserves state and a flying arrow outlives its original caster",()=>{
  const {match,hero,target}=fixture([0,1,0,0]);
  const initial=match.checksum(),candidate=heroKit(key).aiOrder(match,hero,target);
  assert.equal(candidate.type,"groundCast");assert.equal(initial,match.checksum());
  place(target,-190);refresh(match);
  const event=cast(match,hero,1,[300,832]);
  match.damage(target,hero,hero.maxHp,"pure");
  until(match,event.frame+15);
  assert.equal(ownEvents(match,hero,"miranaArrowHit").at(-1)?.target,target.id);
 });
 run("arrow tangency at 140 fixed-point units, non-hero contact and no hero accuracy credit",()=>{
  for(const offset of [0,1]){
   const {match,hero,target}=fixture([0,2,0,0]);
   place(target,-1500);
   const creep=[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team!==hero.team);
   place(creep,-660,972);creep.y+=offset;creep.hp=creep.maxHp;creep.nextPath=100000;
   refresh(match);
   const event=cast(match,hero,1,[-500,832]);
   until(match,event.frame+7);
   const hits=ownEvents(match,hero,"miranaArrowHit");
   assert.equal(hits.length,offset===0?1:0);
   if(offset===0){assert.equal(hits[0].target,creep.id);assert.equal(hits[0].tier,1);assert.equal(hits[0].amount,14000);}
   assert.equal(state(hero).heroHits,0);
  }
 });
 run("Y33 carriers use BTLF on the correct owner and early removal clears only that aura",()=>{
  const {match,hero,ally}=fixture([0,0,2,0]);
  const event=cast(match,hero,2);
  const rows=[...match.units.values()].filter(unit=>unit.key==="e01R"&&unit.hp>0);
  assert.equal(rows.length,2);
  for(const unit of rows){
   assert.equal(unit.skillState.nativeTimedLife.buff,"BTLF");
   assert.equal(unit.skillState.nativeAbilityLevels.A0LO,2);
   assert.equal(unit.expires,event.frame+200);
   assert.deepEqual([unit.x,unit.y],[0,0]);
  }
  const proxy=rows.find(unit=>unit.ownerActor===ally.actor);
  assert(proxy&&proxy.ownerHeroId===ally.id);
  match.killNoReward(hero,proxy,"aura-removal-test");
  replay(match,1);
  assert(!hasUnitAbility(match,ally,"B077"));assert(hasUnitAbility(match,hero,"B077"));
 });
 report.passed=!report.failures.length&&report.maxOperationBytes<=20;
}finally{
 await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
assert(report.passed);
