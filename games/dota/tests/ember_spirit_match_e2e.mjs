import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";
import {parseArgs} from "node:util";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/ember-spirit/",base);
await mkdir(out,{recursive:true});
const {values}=parseArgs({options:{isolated:{type:"boolean"},registered:{type:"boolean"},combat:{type:"string"},assets:{type:"string"},sha256:{type:"string"}}});
const isolated=Boolean(values.isolated);
assert(!(isolated&&values.registered));
const report={passed:false,nativeRuntimeObserved:false,isolatedRegistration:isolated,cases:[],replayFrames:0,maxOperationBytes:0};
try{
 if(isolated){
  const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
  registerHooks({load(url,context,next){
   const loaded=next(url,context);
   if(url!==registry)return loaded;
   const source=String(loaded.source);
   if(/\bemberSpirit\s*:\s*emberSpiritKit\b/.test(source))return loaded;
   assert(source.includes("export const heroKeys="));
   return {...loaded,source:'import {emberSpiritKit}from "./ember-spirit.mjs";\n'+source.replace("export const heroKeys=","kits.emberSpirit=emberSpiritKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroKeys:heroes,heroVisuals,heroKit}=await import("../shared/hero-kits/registry.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {abilityAvailable,spellSource}=await import("../shared/ability-commands.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {fixed}=await import("../shared/navigation.mjs");
 const {isRooted,isAttackDisabled}=await import("../shared/status.mjs");
 const {applyDisarm}=await import("../shared/disarm.mjs");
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
  data.heroes.emberSpirit=candidate.hero;
  Object.assign(data.abilities,candidate.abilities);
  Object.assign(data.summonedUnits,candidate.summonedUnits);
 }else{
  assert.deepEqual(Object.keys(data.heroes),heroes);
  assert(heroes.includes("emberSpirit"),"Ember Spirit not registered");
  for(const path of data.heroKits.emberSpirit.resources){
   const entry=manifest.assets[path];
   assert(entry,path);
   assert.equal(createHash("sha256").update(await readFile(new URL(entry.file,dir))).digest("hex"),entry.sha256,path);
  }
 }
 assert.equal(data.heroes.emberSpirit.id,"N0M0");
 assert.deepEqual(data.heroes.emberSpirit.abilities,["A2H3","A2H0","A2HS","A2JK"]);
 assert(heroes.includes("emberSpirit"));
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
  for(const [actor,key] of ["emberSpirit","sniper"].entries())send(match,"pick",{actor,arg:heroes.indexOf(key)});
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
 function cast(match,slot,offset=200){
  const previous=match.eventId;
  if([1,3,5].includes(slot))send(match,"groundCast",{arg:slot,x:-960+offset,y:832});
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
 const proxies=(match,key)=>[...match.units.values()].filter(v=>v.kind==="summoned"&&v.key===key&&v.hp>0);
 const events=(match,kind)=>match.events.filter(v=>v.kind===kind);
 const kit=heroKit("emberSpirit");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,creep}=setup([rank,0,0,0],425);
  Object.assign(creep,worldPoint(-730,832));
  const mana=hero.mana,at=cast(match,0).frame;
  assert.equal(hero.cooldowns[0],at+[280,240,200,160][rank-1]);
  assert.equal(mana-hero.mana,11000);
  assert.equal(proxies(match,"h0E0").length,2);
  replay(match,1);
  assert(isRooted(match,creep)&&isRooted(match,target)&&!isAttackDisabled(match,target));
  assert.equal(proxies(match,"h0E0").length,0);
  assert(heroVisuals(match).some(v=>v.model===data.abilities.A2H3.buff.model&&v.target===target.id));
  const before=target.x;
  send(match,"move",{actor:1,x:300,y:832});
  replay(match,4);
  assert.equal(target.x,before);
  const periods=[1,2,2,3][rank-1];
  replay(match,periods*20-5);
  assert(!isRooted(match,target)&&!isRooted(match,creep));
  const hits=events(match,"searingChainsTick");
  assert.equal(hits.length,periods*2);
  assert(hits.filter(hit=>hit.target===target.id).every(hit=>hit.amount===[80,60,120,100][rank-1]*75));
  assert(hits.filter(hit=>hit.target===creep.id).every(hit=>hit.amount===[80,60,120,100][rank-1]*100));
 }
 for(const flag of ["magicImmune","invisible","ancient","outside"]){
  const {match,target}=setup([1,0,0,0],flag==="outside"?426:300);
  if(flag!=="outside")target[flag]=true;
  cast(match,0);replay(match,2);
  assert(!isRooted(match,target)&&!events(match,"searingChainsTick").length);
 }
 report.cases.push("all Searing Chains ranks, two visible victims, native projectile, ensnare, first and periodic damage");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,creep}=setup([0,rank,0,0],200);
  Object.assign(creep,worldPoint(-555,832));
  const start=[hero.x,hero.y],mana=hero.mana,life=target.hp;
  const at=cast(match,1).frame;
  assert.equal(hero.cooldowns[1],at+[600,440,280,120][rank-1]);
  assert.equal(mana-hero.mana,5000);
  assert(hero.pathingDisabled&&hero.invulnerable);
  assert.equal(match.blueprint(hero).id,"N0MH");
  assert.equal(proxies(match,"h0E7").length,1);
  assert(match.reveals.some(reveal=>reveal.radius===600&&reveal.team===hero.team));
  assert.equal(events(match,"sleightStrike").length,1);
  assert(target.hp<life);
  replay(match,4);
  const [first,second]=events(match,"sleightStrike");
  assert.equal(first.target,target.id);assert.equal(second.target,creep.id);
  assert.equal(first.amount,first.baseAmount+2000*rank);
  assert.equal(second.amount,Math.floor(second.baseAmount/2));
  assert.equal(second.frame-first.frame,4);
  assert(heroVisuals(match).some(art=>art.model===data.abilities.A2H0.effect.model));
  replay(match,4);
  assert.deepEqual([hero.x,hero.y],start);
  assert(!hero.pathingDisabled&&!hero.invulnerable);
  assert.equal(match.blueprint(hero).id,"N0M0");
  assert(!proxies(match,"h0E7").length);
  assert(!match.reveals.some(reveal=>reveal.ability==="A2H0"));
  assert.equal(hero.skillState.nativeIntegers[4318],2);
 }
 {
  const {match,hero,target}=setup([1,1,0,0],475);
  cast(match,1);
  assert(hero.invulnerable);
  cast(match,0);
  replay(match,4);
  assert(!hero.invulnerable);
  assert(isRooted(match,target));
 }
 {
  const {match,hero}=setup([0,1,0,0],476);
  cast(match,1);
  assert(!hero.invulnerable&&!hero.pathingDisabled);
  assert(!events(match,"sleightStrike").length);
 }
 report.cases.push("Sleight of Fist actual attacks, 200ms sequencing, extra hero and halved creep damage, plus-25 radius and mid-skill Chains");
 {
  const {match,hero,target}=setup([0,1,0,0]);
  assert(applyDisarm(match,hero,1200,"",{source:target.id,ability:"disarm"}));
  const hp=target.hp;
  cast(match,1);
  assert(hero.invulnerable&&proxies(match,"h0E7").length===1);
  replay(match,4);
  assert.equal(target.hp,hp);
  assert(!events(match,"sleightStrike").length&&!hero.invulnerable&&!hero.windup);
 }
 report.cases.push("PN5 attack orders honor disarm while preserving the movement and return");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=setup([0,0,rank,0],425);
  const mana=hero.mana,at=cast(match,2).frame;
  assert.equal(hero.cooldowns[2],at+700);
  assert.equal(mana-hero.mana,(70+rank*10)*100);
  const capacity=[5000,20000,35000,50000][rank-1];
  assert.equal(hero.skillState.emberSpirit.guard.remaining,capacity);
  assert(heroVisuals(match).some(art=>art.model===data.abilities.A2HS.effect.model));
  replay(match,4);
  assert.equal(events(match,"flameGuardTick")[0].amount,[450,600,750,900][rank-1]);
  assert.equal(match.damage(target,hero,1200,"pure"),1200);
  assert.equal(hero.skillState.emberSpirit.guard.remaining,capacity);
  const hp=hero.hp;
  assert.equal(match.damage(target,hero,4000,"magic"),0);
  assert.equal(hero.hp,hp);
  assert.equal(hero.skillState.emberSpirit.guard.remaining,capacity-3000);
  assert.equal(match.damage(target,hero,capacity*2,"magic"),capacity/2+3000);
  replay(match,5);
  assert(!hero.skillState.emberSpirit.guard&&!hasUnitAbility(match,hero,"B0FP"));
  assert.equal(events(match,"flameGuardTick").length,1);
 }
 for(const reason of ["duration","purge","death"]){
  const {match,hero,target}=setup([0,0,1,0],426);
  cast(match,2);
  if(reason==="duration")match.advance(159);
  else if(reason==="death")match.damage(target,hero,hero.maxHp,"pure");
  else hero.skillState.buffs=[];
  replay(match,4);
  assert(!hero.skillState.emberSpirit.guard);
  assert(!events(match,"flameGuardTick").length);
 }
 report.cases.push("all Aams capacities, magic absorption after resistance, four 200ms pulse amounts, depletion and dispel");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=setup([0,0,0,rank],320);
  const state=hero.skillState.emberSpirit;
  assert(abilityAvailable(match,hero,5));
  assert.equal(match.rank(hero,5).rank,rank);
  assert.equal(state.charges,3);
  const icon=()=>kit.abilityPresentation(match,hero,3).icon;
  assert(icon().endsWith("btnfireremnant_3-3.blp"));
  const start=hero.mana;
  for(const [n,offset] of [560,80,310].entries()){
   const native=spellSource(match,hero,3).ability.id;
   assert.equal(native,["A2JR","A2JP","A2JQ"][n]);
   cast(match,3,offset);
   assert.equal(state.charges,2-n);
   assert(icon().endsWith("btnfireremnant_"+(2-n)+"-3.blp"));
   assert.equal(hero.cooldowns[3],match.frame);
  }
  assert.equal(hero.mana,start);
  assert.equal(proxies(match,"h0E8").length,3);
  assert(!match.canCast(hero,3));
  assert.equal(hero.skillState.nativeIntegers[746],3);
  assert.equal(hero.skillState.nativeIntegers[747],0);
  replay(match,16);
  const points=proxies(match,"h0E8");
  assert.deepEqual(points.map(unit=>unit.x),[560,80,310].map(x=>(x-960)*fixed));
  assert.equal(heroVisuals(match).filter(entry=>entry.skill===3).length,9);
  const at=cast(match,5,305).frame;
  assert.equal(start-hero.mana,15000);
  assert(hero.invulnerable&&hero.pathingDisabled&&hasUnitAbility(match,hero,"A04R"));
  assert.equal(hero.skillState.nativeIntegers[4319],1);
  replay(match,29);
  const blasts=events(match,"fireRemnantExplosion");
  assert.deepEqual(blasts.map(v=>v.unit),[points[0].id,points[1].id,points[2].id]);
  assert(blasts.every(v=>v.frame-at<=26&&v.victims===1&&v.amount===(50+50*rank)*75));
  assert.equal(hero.x,(310-960)*fixed);
  assert.equal(hero.y,832*fixed);
  assert.equal(hero.skillState.nativeIntegers[4319],2);
  assert(!hero.invulnerable&&!hero.pathingDisabled&&!hasUnitAbility(match,hero,"A04R"));
  assert.equal(proxies(match,"h0E8").length,0);
  assert.equal(hero.skillState.nativeIntegers[746],0);
  assert(heroVisuals(match).some(art=>art.model===data.abilities.A2JL.explosion.model));
  assert(target.hp<target.maxHp);
 }
 report.cases.push("four charge icons, three ultimate ranks, auxiliary command 5 and farthest-first dash with nearest final destination");
 {
  const {match,hero}=setup([0,0,0,1]);
  const state=hero.skillState.emberSpirit;
  const learned=match.events.find(v=>v.kind==="learn"&&v.skill===3);
  cast(match,3,1500);
  const [unit]=proxies(match,"h0E8");
  assert.equal(unit.expires,match.frame+900);
  replay(match,1);
  assert.equal(unit.x-hero.x,31*fixed);
  const second=cast(match,3,600);
  match.advance(learned.frame+599-match.frame);
  assert.equal(state.charges,1);
  replay(match,1);
  assert.equal(state.charges,2);
  match.advance(unit.expires-match.frame-1);
  assert.equal(proxies(match,"h0E8").length,2);
  replay(match,1);
  assert.equal(proxies(match,"h0E8").length,1);
  replay(match,second.frame+900-match.frame);
  assert.equal(proxies(match,"h0E8").length,0);
  assert.equal(hero.skillState.nativeIntegers[746],0);
  match.advance(learned.frame+1299-match.frame);
  assert.equal(state.charges,2);
  replay(match,1);
  assert.equal(state.charges,3);
  const mana=hero.mana;
  cast(match,5,200);
  assert.equal(hero.mana,mana-15000);
  replay(match,1);
  assert.equal(hero.mana,mana);
 }
 report.cases.push("first 30 then 35 learned-second polls, 2.5 times move speed, timed life and zero-delay failed activation refund");
 {
  const {match,hero}=setup([0,1,0,1]);
  cast(match,3,400);match.advance(12);
  cast(match,1,250);
  cast(match,5,400);
  replay(match,15);
  assert.equal(hero.x,-560*fixed);
  assert(!hero.invulnerable&&!hero.pathingDisabled);
  assert.equal(match.blueprint(hero).id,"N0M0");
 }
 for(const slot of [0,1,2,3]){
  const ranks=[0,0,0,0];ranks[slot]=1;
  const {match,hero,target}=setup(ranks);
  hero.points=0;hero.gold=0;
  const order=computerOrder(match,0);
  assert.equal(order.type,[1,3].includes(slot)?"groundCast":"cast");
  assert.equal(order.arg,slot);
  send(match,order.type,order);replay(match,2);
  assert(match.events.some(value=>value.kind==="cast"&&value.skill===slot));
  target.invisible=true;
  assert(!["cast","groundCast"].includes(computerOrder(match,0)?.type));
  const before=match.checksum();heroVisuals(match);kit.abilityPresentation(match,hero,3);
  assert.equal(match.checksum(),before);
 }
 report.cases.push("dash interrupts Sleight return, four AI commands use visible targets, pure presentation and binary operations");
 report.passed=true;
}catch(error){report.failure=error.stack;throw error;}
finally{await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
