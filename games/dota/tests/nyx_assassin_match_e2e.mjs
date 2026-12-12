import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";
import {parseArgs} from "node:util";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/nyx-assassin/",base);
await mkdir(out,{recursive:true});
const {values}=parseArgs({options:{isolated:{type:"boolean"},slark:{type:"boolean"},registered:{type:"boolean"},combat:{type:"string"},assets:{type:"string"},sha256:{type:"string"}}});
const isolated=Boolean(values.isolated);
assert(!(isolated&&values.registered));
const report={passed:false,nativeRuntimeObserved:false,isolatedRegistration:isolated,cases:[],replayFrames:0,maxOperationBytes:0};
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const loaded=next(url,context);
   if(url!==registry)return loaded;
   let source=String(loaded.source);
   assert(source.includes("export const heroKeys="));
   if(values.slark&&!/\bslark\s*:\s*slarkKit\b/.test(source))source='import {slarkKit}from "./slark.mjs";\n'+source.replace("export const heroKeys=","kits.slark=slarkKit;\nexport const heroKeys=");
   if(!/\bnyxAssassin\s*:\s*nyxAssassinKit\b/.test(source))source='import {nyxAssassinKit}from "./nyx-assassin.mjs";\n'+source.replace("export const heroKeys=","kits.nyxAssassin=nyxAssassinKit;\nexport const heroKeys=");
   return {...loaded,source};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroKeys:heroes,heroVisuals,heroKit}=await import("../shared/hero-kits/registry.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {isInvisible}=await import("../shared/detection.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {fixed}=await import("../shared/navigation.mjs");
 const {isPaused,defaultFlyHeight}=await import("../shared/status.mjs");
 const {armorDamage}=await import("../shared/combat-rules.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 const dir=values.assets?pathToFileURL(values.assets.replace(/\/?$/,"/")):new URL("assets/",base);
 const manifest=JSON.parse(await readFile(new URL("manifest.json",dir)));
 const grid=new Uint8Array(await readFile(new URL(manifest.assets["dota-pathing.bin"].file,dir)));
 const raw=await readFile(values.combat?pathToFileURL(values.combat):new URL("combat.json",dir));
 const data=JSON.parse(raw);
 report.combatSha256=createHash("sha256").update(raw).digest("hex");
 report.ruleVersion=ruleVersion;
 report.heroCount=Object.keys(data.heroes).length;
 if(values.sha256)assert.equal(report.combatSha256,values.sha256);
 if(isolated){
  const candidate=JSON.parse(await readFile(new URL("data.json",out)));
  data.heroes.nyxAssassin=candidate.hero;
  Object.assign(data.abilities,candidate.abilities);
  if(values.slark){
   const partner=JSON.parse(await readFile(new URL("validation/slark/data.json",base)));
   data.heroes.slark=partner.hero;
   Object.assign(data.abilities,partner.abilities);
  }
 }else{
  assert.deepEqual(Object.keys(data.heroes),heroes);
  assert(heroes.includes("nyxAssassin"),"Nerubian Assassin not registered");
  for(const path of data.heroKits.nyxAssassin.resources){
   const entry=manifest.assets[path];
   assert(entry,path);
   assert.equal(createHash("sha256").update(await readFile(new URL(entry.file,dir))).digest("hex"),entry.sha256,path);
  }
 }
 assert.equal(data.heroes.nyxAssassin.id,"U000");
 assert.deepEqual(data.heroes.nyxAssassin.abilities,["A0X7","A1H5","A2KO","A09U"]);
 assert(heroes.includes("nyxAssassin"));
 const create=()=>new DotaMatch(grid,data,"duel");
 function send(match,type,fields={}){
  const actor=fields.actor??0;
  const bytes=encodeOperation({type,actor,...fields,sequence:match.sequences[actor]+1,frame:match.frame+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(bytes.byteLength<=20&&match.apply(decodeOperation(bytes)));
  match.advance();
 }
 function setup(ranks,distance=250){
  const match=create();
  for(const [actor,key] of ["nyxAssassin","sniper"].entries())send(match,"pick",{actor,arg:heroes.indexOf(key)});
  const hero=match.hero(0),target=match.hero(1),creep=[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team===1);
  for(const unit of match.units.values()){
   if(unit.kind!=="hero"&&unit!==creep)unit.hp=0;
   unit.idleAggro=false;
  }
  match.giveExperience(hero,data.rules.heroExperienceThresholds[15]);
  for(const [unit,x] of [[hero,-960],[target,-960+distance],[creep,2200]]){
   Object.assign(unit,worldPoint(x,832),{order:{type:"hold"},idleAggro:false});
   if(unit!==hero)unit.hp=unit.maxHp=200000;
  }
  Object.assign(creep,{route:[],cursor:0,nextPath:match.frame+1300});
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  for(const [arg,rank] of ranks.entries())for(let n=0;n<rank;n++)send(match,"learn",{arg});
  assert.deepEqual(hero.skills,ranks);
  return {match,hero,target,creep};
 }
 function waitFor(match,predicate,limit=75){
  for(let i=0;i<limit&&!predicate();i++)match.advance();
  assert(predicate(),"expected state transition at "+match.frame);
 }
 function cast(match,slot){
  const previous=match.eventId;
  if(slot===0)send(match,"groundCast",{arg:0,x:-260,y:832});
  else if(slot===1)send(match,"cast",{arg:1,target:match.hero(1).id});
  else send(match,"cast",{arg:slot});
  const event=()=>match.events.find(row=>row.n>previous&&row.kind==="cast"&&row.source===1&&row.skill===slot);
  waitFor(match,event);
  const hero=match.hero(0);
  hero.idleAggro=false;
  return event();
 }
 function replay(match,frames){
  const peer=create();
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let i=0;i<frames;i++){
   match.advance();peer.advance();
   assert.equal(match.checksum(),peer.checksum());
   report.replayFrames++;
  }
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,creep}=setup([rank,0,0,0],200);
  Object.assign(creep,worldPoint(-420,832));
  const mana=hero.mana,hp=target.hp;
  assert(!match.command({actor:0,type:"cast",arg:0,target:target.id}));
  target.skillState.buffs=[data.abilities.A0X7.spellBlockBuffs[0]];
  const event=cast(match,0);
  assert.equal(mana-hero.mana,[9500,11500,13500,15500][rank-1]);
  assert.equal(hero.cooldowns[0],event.frame+260);
  assert(!match.canCast(hero,0));
  replay(match,1);
  assert(!isPaused(match,target));
  replay(match,1);
  assert(isPaused(match,target));
  assert.equal(target.skillState.nativeFlyHeightFixed,231*fixed);
  assert.equal(target.hp,hp);
  assert(heroVisuals(match).some(v=>v.model===data.abilities.A0X7.hitEffect.model));
  replay(match,9);
  assert(isPaused(match,target)&&isPaused(match,creep));
  assert.equal(target.hp,hp);
  replay(match,1);
  assert(!isPaused(match,target));
  assert.equal(target.skillState.nativeFlyHeightFixed,defaultFlyHeight(match,target)*fixed);
  const land=match.events.find(v=>v.kind==="impaleLand"&&v.target===target.id);
  assert.equal(land.amount,[80,140,200,260][rank-1]*75);
  assert.equal(land.sourceAtUs,event.frame*50000+62500+520000);
  assert.equal(target.stunUntil,land.frame+[15,25,35,45][rank-1]);
  assert(heroVisuals(match).some(v=>v.model===data.abilities.A0X7.trailEffect.model));
  replay(match,8);
  assert.equal(match.events.filter(v=>v.kind==="impaleLand").length,2);
  assert.equal(match.events.find(v=>v.kind==="impaleLand"&&v.target===creep.id).amount,[80,140,200,260][rank-1]*100);
 }
 report.cases.push("four point-only Impale ranks, real wave timing and pause, elevation, multi-target landing, magic damage, stun and NNI collateral");
 for(const [gap,flag] of [[849,""],[850,""],[851,""],[200,"magicImmune"],[200,"ancient"],[200,"proxy"],[200,"integer"]]){
  const {match,target}=setup([1,0,0,0],gap);
  if(flag==="proxy")target.skillState.buffs=["A04R"];
  else if(flag==="integer")target.skillState.nativeIntegers={4253:1};
  else if(flag)target[flag]=true;
  cast(match,0);
  match.advance(21);
  assert.equal(match.events.some(v=>v.kind==="impaleLand"&&v.target===target.id),!flag&&gap<=850);
 }
 report.cases.push("DS1 sampled endpoint and exact radius boundary, CA1, RKI, A04R and 4253 exclusions");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=setup([0,rank,0,0]);
  assert(match.changeNativeIntelligence(target,3));
  match.updateVitals(target);
  target.mana=target.maxMana=20000;
  const before=target.mana,hp=target.hp,mana=hero.mana;
  const expected=Math.trunc(match.getHeroInt(target,true)*(3+rank/2));
  const event=cast(match,1);
  assert.equal(mana-hero.mana,10000);
  assert.equal(hero.cooldowns[1],event.frame+[560,400,240,80][rank-1]);
  assert.equal(before-target.mana,expected*100);
  assert.equal(hp-target.hp,expected*75);
  const text=match.events.find(v=>v.kind==="nyxManaBurn"&&v.target===target.id);
  assert.equal(text.text,"-"+expected);
  assert.deepEqual(text.floatingText.colorRgba,[82,82,255,255]);
  assert(heroVisuals(match).some(v=>v.model===data.abilities.A1H5.effect.model&&v.attachment==="chest"));
  const beam=()=>heroVisuals(match).find(v=>v.kind==="lightning"&&v.type==="MBUR");
  assert.equal(beam().tx,target.x);
  target.x+=fixed*25;
  replay(match,10);
  assert.equal(beam().tx,target.x);
  replay(match,1);
  assert(!beam());
 }
 for(const mana of [0,99,100,1234]){
  const {match,target}=setup([0,1,0,0]);
  target.mana=mana;
  const hp=target.hp;
  cast(match,1);
  assert.equal(target.mana,mana%100);
  assert.equal(hp-target.hp,Math.trunc(mana/100)*75);
 }
 for(const intelligence of [-3,0]){
  const {match,target}=setup([0,4,0,0]);
  assert(match.setHeroInt(target,intelligence,true));
  assert.equal(match.getHeroInt(target,true),intelligence);
  const hp=target.hp,mana=target.mana;
  cast(match,1);
  assert.equal(target.hp,hp);
  assert.equal(target.mana,mana);
  assert.equal(match.events.find(v=>v.kind==="nyxManaBurn").burnt,0);
  replay(match,1);
 }
 report.cases.push("four INT multipliers, integer mana floors and cap, magic damage, moving MBUR through poll 20, UYI and chest effect");
 {
  const {match,hero,target,creep}=setup([0,1,0,0]);
  assert(!match.canCast(hero,1,hero));
  assert(!match.canCast(hero,1,creep));
  for(const key of ["mechanical","ancient","magicImmune","invisible","invulnerable"]){
   target[key]=true;assert(!match.canCast(hero,1,target),key);target[key]=false;
  }
  hero.mana=9999;assert(!match.canCast(hero,1,target));
  hero.mana=10000;
  const before=target.mana,hp=target.hp;
  target.skillState.buffs=[data.abilities.A0X7.spellBlockBuffs[1]];
  cast(match,1);
  assert.equal(hero.mana,0);
  assert.equal(target.mana,before);
  assert.equal(target.hp,hp);
  assert(match.events.some(v=>v.kind==="spellBlock"&&v.skill===1));
  assert(!heroVisuals(match).some(v=>v.skill===1));
 }
 report.cases.push("Mana Burn costs, organic nonancient enemy hero validation, vision, immunity and NNI");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=setup([0,0,rank,0]);
  const mana=hero.mana,hp=hero.hp,enemy=target.hp;
  const event=cast(match,2);
  assert.equal(mana-hero.mana,4000);
  assert.equal(hero.cooldowns[2],event.frame+[460,400,340,280][rank-1]);
  const mounts=()=>heroVisuals(match).filter(v=>v.skill===2&&v.kind==="attachment");
  assert.equal(mounts().length,4);
  assert(hasUnitAbility(match,hero,"A2KP"));
  const amount=match.damage(target,hero,7200,"magic");
  assert.equal(amount,5400);
  assert.equal(hero.hp,hp-amount);
  assert.equal(target.hp,enemy-amount);
  assert.equal(target.stunUntil,match.frame+[10,24,36,48][rank-1]);
  replay(match,1);
  assert.equal(hero.hp,hp);
  const second=target.hp;
  match.damage(target,hero,8100,"pure");
  assert.equal(hero.hp,hp-8100);
  assert.equal(target.hp,second);
  replay(match,43);
  assert(hasUnitAbility(match,hero,"A2KP"));
  replay(match,1);
  assert(!hasUnitAbility(match,hero,"A2KP"));
  assert(!mounts().length);
 }
 report.cases.push("all Spiked Carapace ranks, QFI refund and real A0X6 stun table, single source, four mounts and exact expiry");
 for(const damage of [199,200,201,299999,300000,300001]){
  const {match,hero,target}=setup([0,0,1,0]);
  hero.maxHp=1000000;hero.hp=500000;
  target.maxHp=target.hp=1000000;
  cast(match,2);
  match.damage(target,hero,damage,"pure");
  const reflected=damage>200&&damage<300000;
  assert.equal(hero.hp,500000-(reflected?0:damage));
  assert.equal(target.hp,1000000-(reflected?damage:0));
 }
 for(const [before,amount,outcome,after] of [[100,300,0,0],[101,300,101,101],[9000,9000,1000,9000],[9000,10000,0,0]]){
  const {match,hero,target}=setup([0,0,1,0]);
  cast(match,2);
  hero.hp=before;hero.maxHp=10000;
  match.damage(target,hero,amount,"pure");
  assert.equal(hero.hp,outcome);
  replay(match,1);
  assert.equal(hero.hp,after);
 }
 report.cases.push("strict RSI boundaries, immediate prepayment and lethal versus nonlethal QGI recovery");
 {
  const {match,hero,target,creep}=setup([0,0,1,0]);
  cast(match,2);
  const hp=hero.hp,enemy=target.hp;
  match.damage(creep,hero,1500,"pure");
  match.damage(hero,hero,300,"pure");
  assert.equal(hero.hp,hp-1800);
  const summon=match.spawnSummoned(target,data.summonedUnits.n00U,[-720,850],{});
  summon.hp=summon.maxHp=50000;
  match.damage(summon,hero,1000,"pure");
  assert.equal(hero.hp,hp-1800);
  assert.equal(summon.hp,49000);
  assert.equal(target.hp,enemy);
  const proxy=match.spawnSummoned(target,data.summonedUnits.u01K,[-740,850],{});
  assert(!hasUnitAbility(match,summon,"A04R")&&hasUnitAbility(match,proxy,"A04R"));
  match.damage(proxy,hero,1100,"pure");
  assert.equal(target.hp,enemy-1100);
  match.damage(target,hero,1200,"pure");
  assert.equal(target.hp,enemy-1100);
  assert.equal(hero.hp,hp-3000);
  hero.cooldowns[2]=0;match.advance(46);cast(match,2);
  const again=target.hp;
  match.damage(target,hero,1000,"pure");
  assert.equal(target.hp,again-1000);
 }
 for(const key of ["dead","magicImmune"]){
  const {match,hero,target}=setup([0,0,1,0]);
  cast(match,2);
  if(key==="dead")match.killNoReward(null,target,"source-death");
  else target.magicImmune=true;
  hero.hp-=3000;
  const hp=hero.hp,enemy=target.hp;
  match.damage(target,hero,1000,"pure");
  assert.equal(hero.hp,hp);
  assert.equal(target.hp,enemy);
  assert(target.stunUntil<=match.frame);
 }
 report.cases.push("T2I player ownership, summoned damage source, A04R owner redirection, independent casts, dead and magic-immune attackers");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=setup([0,0,0,rank],115);
  const mana=hero.mana,stats=match.stats(hero);
  const event=cast(match,3);
  assert.equal(mana-hero.mana,[16000,21000,26000][rank-1]);
  assert.equal(hero.cooldowns[3],event.frame+[1400,1200,1000][rank-1]);
  assert.equal(match.stats(hero).speed,Math.round(stats.speed*(114+2*rank)/100));
  assert(isInvisible(match,hero));
  assert(hasUnitAbility(match,hero,"B00K"));
  assert(match.unitBodies.standable(hero,target.x,target.y));
  assert(!match.visibleTo(1,hero));
  target.trueSightRadius=200;
  assert(match.visibleTo(1,hero));
  assert(match.events.some(row=>row.kind==="skillSound"&&row.key==="nyxAssassinWindWalk"));
  replay(match,1);
  send(match,"attack",{target:target.id});
  assert(!isInvisible(match,hero));
  assert(!match.unitBodies.standable(hero,target.x,target.y));
  assert.equal(match.stats(hero).speed,stats.speed);
  assert.equal(hero.windup.type,"attack");
  const hp=target.hp;
  replay(match,hero.windup.at-match.frame);
  const strike=match.events.find(row=>row.kind==="nyxBackstab"&&row.target===target.id);
  assert.equal(strike.amount,[25000,40000,55000][rank-1]);
  const applied=hp-target.hp;
  const defense=match.stats(target).armor100;
  assert(applied>=armorDamage(stats.min*100+strike.amount,defense));
  assert(applied<=armorDamage(stats.max*100+strike.amount,defense));
  replay(match,stats.interval+1);
  assert.equal(match.events.filter(row=>row.kind==="nyxBackstab").length,1);
 }
 report.cases.push("all three Vendetta ranks, concealment and true sight, phasing, speed, original sound and one physical backstab");
 for(const reason of ["stop","spell","death","expiry","buff"]){
  const {match,hero,target}=setup([0,1,0,1],110);
  const event=cast(match,3);
  if(reason==="stop"){
   send(match,"attack",{target:target.id});
   send(match,"stop");
   send(match,"attack",{target:target.id});
   replay(match,40);
   assert(!match.events.some(row=>row.kind==="nyxBackstab"));
  }else if(reason==="spell"){
   send(match,"cast",{arg:1,target:target.id});
   assert(!isInvisible(match,hero));
   replay(match,9);
   assert(match.events.some(row=>row.kind==="nyxManaBurn"));
  }else if(reason==="death")match.killNoReward(null,hero,"vendetta-death");
  else if(reason==="expiry"){
   match.advance(event.frame+400-match.frame);
   assert(isInvisible(match,hero));
   replay(match,1);
  }else{
   hero.skillState.buffs=hero.skillState.buffs.filter(value=>value!=="B00K");
   replay(match,1);
  }
  assert(!isInvisible(match,hero),reason);
  assert(!hasUnitAbility(match,hero,"B00K"));
  assert(!hero.skillState.unitCollisionPhasingUntil);
 }
 report.cases.push("cancelled attack, spell start, death, exact duration and external buff removal release Vendetta");
 if(values.slark||data.heroes.slark&&heroes.includes("slark")){
  const match=create();
  for(const [actor,key] of ["slark","nyxAssassin"].entries())send(match,"pick",{actor,arg:heroes.indexOf(key)});
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(1),target=match.hero(0);
  for(const [unit,x] of [[hero,-860],[target,-960]]){
   match.giveExperience(unit,data.rules.heroExperienceThresholds[15]);
   Object.assign(unit,worldPoint(x,832),{order:{type:"hold"},idleAggro:false,nextAttack:100000});
   send(match,"learn",{actor:unit.actor,arg:3});
  }
  match.unitBodies.invalidate();
  match.vision.update(match,true);
  send(match,"cast",{actor:1,arg:3});
  waitFor(match,()=>isInvisible(match,hero));
  send(match,"cast",{actor:0,arg:3});
  waitFor(match,()=>target.skillState?.slark?.dance);
  hero.nextAttack=0;
  hero.order={type:"attack",target:target.id};
  const hp=target.hp;
  assert(match.attack(hero,target,match.stats(hero)));
  assert(!hero.windup&&!hero.skillState.nyxAssassin.strike&&!isInvisible(match,hero));
  replay(match,12);
  assert(!match.events.some(v=>v.kind==="nyxBackstab"));
  assert.equal(target.hp,hp);
  report.cases.push("Slark Y35 cancels the windup before Vendetta observes the same attack start");
 }
 for(let slot=0;slot<4;slot++){
  const ranks=[0,0,0,0];ranks[slot]=1;
  const {match,hero,target}=setup(ranks);
  hero.points=0;hero.gold=0;
  const order=computerOrder(match,hero.actor);
  assert.equal(order.type,slot===0?"groundCast":"cast");
  assert.equal(order.arg,slot);
  send(match,order.type,order);
  replay(match,9);
  assert(match.events.some(row=>row.kind==="cast"&&row.skill===slot));
  hero.cooldowns[slot]=0;target.invisible=true;
  assert(!["cast","groundCast"].includes(computerOrder(match,0)?.type));
  const before=match.checksum();
  heroKit("nyxAssassin").visuals(match,hero);
  assert.equal(match.checksum(),before);
 }
 report.cases.push("all four AI spells use validated compact commands and visible targets, read-only presentation");
 report.passed=true;
}catch(error){report.failure=error.stack;throw error;}
finally{await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
