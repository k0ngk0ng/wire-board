import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";
import {parseArgs} from "node:util";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/batrider/",base);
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
   if(/\bbatrider\s*:\s*batriderKit\b/.test(source))return loaded;
   assert(source.includes("export const heroKeys="));
   return {...loaded,source:'import {batriderKit}from "./batrider.mjs";\n'+source.replace("export const heroKeys=","kits.batrider=batriderKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroKeys:heroes,heroVisuals,heroKit}=await import("../shared/hero-kits/registry.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {isDisarmed}=await import("../shared/disarm.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {fixed}=await import("../shared/navigation.mjs");
 const {isPaused,defaultFlyHeight}=await import("../shared/status.mjs");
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
  data.heroes.batrider=candidate.hero;
  Object.assign(data.abilities,candidate.abilities);
  Object.assign(data.summonedUnits,candidate.summonedUnits);
 }else{
  assert.deepEqual(Object.keys(data.heroes),heroes);
  assert(heroes.includes("batrider"),"Batrider not registered");
  for(const path of data.heroKits.batrider.resources){
   const entry=manifest.assets[path];
   assert(entry,path);
   assert.equal(createHash("sha256").update(await readFile(new URL(entry.file,dir))).digest("hex"),entry.sha256,path);
  }
 }
 assert.equal(data.heroes.batrider.id,"O016");
 assert.deepEqual(data.heroes.batrider.abilities,["A1EL","A19V","A19Z","A19O"]);
 assert(heroes.includes("batrider"));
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
  for(const [actor,key] of ["batrider","sniper"].entries())send(match,"pick",{actor,arg:heroes.indexOf(key)});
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
  if(slot===0||slot===1)send(match,"groundCast",{arg:slot,x:-960+offset,y:832});
  else if(slot===3)send(match,"cast",{arg:3,target:match.hero(1).id});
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
 const latest=(match,kind)=>match.events.findLast(v=>v.kind===kind);
 const summons=(match,key)=>[...match.units.values()].filter(unit=>unit.kind==="summoned"&&unit.key===key&&unit.hp>0);
 const count=target=>target.skillState?.nativeIntegers?.[281]??0;
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,creep}=setup([rank,0,0,0],275);
  Object.assign(creep,worldPoint(-630,832));
  const mana=hero.mana,speed=match.stats(target).speed;
  const event=cast(match,0);
  assert.equal(mana-hero.mana,2000);
  assert.equal(hero.cooldowns[0],event.frame+60);
  assert.equal(count(target),1);
  assert.equal(count(creep),1);
  assert.equal(target.skillState.turnRateBasisPoints,3000);
  assert.equal(match.stats(target).speed,Math.floor(speed*(99-rank*2)/100));
  const text=latest(match,"napalmStack");
  assert.equal(text.text,"1!");
  assert.equal(text.audienceTeam,0);
  assert.equal(text.target,target.id);
  assert.equal(heroVisuals(match).filter(v=>v.kind==="ground"&&v.skill===0).length,9);
  assert(match.reveals.some(v=>v.radius===500&&v.until===event.frame+40&&v.team===0&&v.trueSightRadius===0));
  const hp=target.hp,life=creep.hp;
  match.damage(hero,target,1200,"pure");
  match.damage(creep,target,1201,"pure");
  assert.equal(hp-target.hp,2401);
  match.damage(hero,target,1201,"pure");
  assert.equal(hp-target.hp,3602+(rank+1)*375);
  match.damage(hero,creep,1201,"pure");
  assert.equal(life-creep.hp,1201+(rank+1)*250);
  assert.equal(match.events.filter(v=>v.kind==="napalmBurn").length,2);
  assert(heroVisuals(match).some(v=>v.skill===0&&v.attachment==="chest"&&v.sequence==="death"));
  replay(match,8);
  match.advance(151);
  assert.equal(count(target),1);
  replay(match,1);
  assert.equal(count(target),0);
  assert(!hasUnitAbility(match,target,"B0BS"));
  assert.equal(match.stats(target).speed,speed);
  assert(!target.skillState.turnRateBasisPoints);
 }
 report.cases.push("all four Sticky Napalm ranks, original model grid, visibility, turn rate, threshold, owner and half creep damage");
 for(const [gap,flag] of [[399,""],[400,""],[401,""],[330,"magicImmune"],[330,"ancient"],[330,"proxy"],[330,"invisible"]]){
  const {match,target}=setup([1,0,0,0],200+gap);
  if(flag==="proxy")target.skillState.buffs=["A04R"];
  else if(flag)target[flag]=true;
  cast(match,0);
  assert.equal(count(target),Number((!flag||flag==="invisible")&&gap<=400));
 }
 {
  const {match,hero,target}=setup([4,0,0,0]);
  for(let n=1;n<=11;n++){
   if(n>1)match.advance(hero.cooldowns[0]-match.frame);
   cast(match,0);
   const stack=Math.min(n,10);
   assert.equal(count(target),stack);
   const levels=data.abilities.A1EL.levels[3].stacks;
   assert.deepEqual(levels.filter(level=>hasUnitAbility(match,target,level.id)),[levels[stack-1]]);
   assert.equal(target.skillState.slows.filter(v=>v.ability==="A1EL").length,1);
   assert.equal(target.skillState.slows.find(v=>v.ability==="A1EL").moveBasisPoints,stack*900);
  }
  replay(match,1);
  match.advance(158);
  assert.equal(count(target),10);
  replay(match,1);
  assert.equal(count(target),0);
  assert.equal(target.skillState.slows.filter(v=>v.ability==="A1EL").length,0);
 }
 {
  const {match,hero,target}=setup([1,0,0,0]);
  cast(match,0);
  send(match,"attack",{target:target.id});
  waitFor(match,()=>match.effects.some(v=>v.source===hero.id&&v.target===target.id));
  replay(match,8);
  assert.equal(latest(match,"napalmBurn").amount,750);
  match.killNoReward(null,target,"test");
  assert.equal(count(target),0);
  assert(!hasUnitAbility(match,target,"B0BS"));
 }
 report.cases.push("EY4 exact 400 radius, exclusions, stack cap and refresh, real weapon projectile and death cleanup");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,creep}=setup([0,rank,0,0],200);
  Object.assign(creep,worldPoint(-280,832));
  const mana=hero.mana,hp=target.hp,life=creep.hp;
  const event=cast(match,1,600);
  assert.equal(mana-hero.mana,14000);
  assert.equal(hero.cooldowns[1],event.frame+280);
  const [missile]=summons(match,"h0ED");
  assert(missile&&match.blueprint(missile).model===data.summonedUnits.h0ED.model);
  replay(match,1);
  assert.equal(missile.x,hero.x+36*fixed);
  assert.equal(match.sight(missile),300);
  replay(match,11);
  assert.equal(target.hp,hp);
  assert.equal(creep.hp,life);
  assert.equal(missile.x,hero.x+540*fixed);
  replay(match,1);
  assert.equal(summons(match,"h0ED").length,0);
  assert.equal(hp-target.hp,rank*75*75);
  assert.equal(life-creep.hp,rank*7500);
  assert(target.stunUntil<=match.frame);
  const blast=latest(match,"flamebreakImpact");
  assert.equal(blast.x,-360*fixed);
  assert.equal(blast.steps,16);
  replay(match,7);
  assert.equal(creep.x,40*fixed);
  assert.equal(hero.skillState.batrider.pushes.length,0);
 }
 report.cases.push("Flamebreak crosses an enemy without early detonation, 40ms travel and ten 30ms knockback steps at every rank");
 for(const [gap,flag] of [[400,""],[401,""],[225,"magicImmune"],[225,"ancient"]]){
  const {match,creep}=setup([0,1,0,0]);
  Object.assign(creep,worldPoint(-660+gap,832));
  if(flag)creep[flag]=true;
  const before=creep.hp,x=creep.x;
  cast(match,1,300);
  match.advance(15);
  assert.equal(creep.hp<before,!flag&&gap===400);
  assert.equal(creep.x-x,(!flag&&gap===400?10:0)*fixed);
 }
 {
  const {match,target}=setup([1,1,0,0]);
  cast(match,0);cast(match,1);
  replay(match,5);
  assert.equal(latest(match,"napalmBurn").target,target.id);
  assert.equal(latest(match,"napalmBurn").amount,750);
  assert(!target.stunUntil);
 }
 report.cases.push("endpoint filters, minimum push, no extra stun, and normal Sticky Napalm on the explosion");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=setup([1,0,rank,0],225);
  assert.equal(match.blueprint(hero).movementType,"hover");
  assert.equal(defaultFlyHeight(match,hero),170);
  cast(match,0);
  const mana=hero.mana,hp=target.hp,event=cast(match,2);
  assert.equal(mana-hero.mana,10000);
  assert.equal(hero.cooldowns[2],event.frame+800);
  assert.equal(match.blueprint(hero).id,"O017");
  assert.equal(match.blueprint(hero).movementType,"fly");
  assert.equal(defaultFlyHeight(match,hero),220);
  assert(hasUnitAbility(match,hero,"B0BG"));
  assert.equal(heroVisuals(match).filter(row=>row.skill===2).length,1);
  assert(match.transport(hero,-835*fixed,832*fixed,{pathing:false}));
  replay(match,1);
  assert.equal(heroVisuals(match).filter(row=>row.skill===2).length,1);
  assert(match.transport(hero,-834*fixed,832*fixed,{pathing:false}));
  replay(match,8);
  assert.equal(heroVisuals(match).filter(row=>row.skill===2).length,2);
  assert.equal(target.hp,hp);
  replay(match,1);
  assert.equal(latest(match,"fireflyPulse").victims,1);
  assert.equal(latest(match,"fireflyPulse").amount,rank*750);
  assert.equal(latest(match,"napalmBurn").amount,375);
  assert.equal(hp-target.hp,rank*750+375);
  assert.equal(summons(match,"e00E").length,1);
  assert(!hasUnitAbility(match,target,"B0BD"));
  match.advance(349);
  assert.equal(match.blueprint(hero).id,"O017");
  replay(match,1);
  assert.equal(match.blueprint(hero).id,"O016");
  assert.equal(defaultFlyHeight(match,hero),170);
  assert(!hasUnitAbility(match,hero,"B0BG"));
  assert.equal(latest(match,"fireflyPulse").step,360);
  replay(match,1);
  assert.equal(heroVisuals(match).filter(row=>row.skill===2).length,0);
 }
 report.cases.push("AEme form, exact flame spacing, one pulse across overlapping fires, half Napalm, 36th tick and teardown");
 {
  const {match,hero,target}=setup([0,0,1,0],225);
  const event=cast(match,2);
  match.killNoReward(null,hero,"test");
  assert.equal(match.blueprint(hero).id,"O016");
  replay(match,10);
  assert.equal(latest(match,"fireflyPulse").frame,event.frame+10);
  assert.equal(latest(match,"fireflyPulse").victims,1);
  assert(target.hp<target.maxHp);
 }
 {
  const {match,hero}=setup([0,0,1,0]);
  const def=data.abilities.A19Z.form;
  const tree=match.destructibles.livingTrees().find(v=>match.nav.walkableFor(hero,v.x/fixed,v.y/fixed,def)&&!match.nav.walkable(v.x/fixed,v.y/fixed));
  assert(tree);
  cast(match,2);
  assert(match.transport(hero,tree.x,tree.y));
  assert.equal(hero.x,tree.x);assert.equal(hero.y,tree.y);
  replay(match,1);
  assert(!match.destructibles.alive(tree.id));
  const at=hero.skillState.batrider.heightAt;
  hero.skillState.nativeFlyHeightFixed=0;
  match.advance(at-match.frame);
  assert.equal(hero.skillState.nativeFlyHeightFixed,220*fixed);
 }
 report.cases.push("FI4 timer survives caster death, original flight mask, UPI tree destruction and FO4 height correction");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=setup([0,0,0,rank],80);
  const mana=hero.mana,event=cast(match,3);
  assert.equal(mana-hero.mana,22500);
  assert.equal(hero.cooldowns[3],event.frame+[1800,1500,1200][rank-1]);
  assert(isPaused(match,target)&&isDisarmed(match,hero));
  assert(hasUnitAbility(match,target,"B0BE")&&hasUnitAbility(match,hero,"Abun"));
  assert(target.pathingDisabled);
  const [proxy]=summons(match,"u00Y");
  assert(proxy);
  assert(heroVisuals(match).some(row=>row.type==="LEAS"));
  assert(heroVisuals(match).some(row=>row.attachment==="chest"&&row.target===target.id));
  assert.equal(heroKit("batrider").audioLoops(match,hero).length,1);
  const old=target.x;
  assert(match.transport(hero,old-300*fixed,target.y,{pathing:false}));
  replay(match,1);
  assert.equal(target.x,old);
  assert(match.transport(hero,hero.x-400*fixed,target.y,{pathing:false}));
  replay(match,1);
  assert.equal(target.x,hero.x+300*fixed);
  assert.equal(proxy.x,hero.x);
  assert(isPaused(match,target));
  const duration=[60,70,80][rank-1];
  replay(match,duration-3);
  assert(isPaused(match,target));
  replay(match,1);
  assert(!isPaused(match,target));
  assert(isDisarmed(match,hero));
  replay(match,1);
  assert(!target.pathingDisabled&&!isDisarmed(match,hero));
  assert(!hasUnitAbility(match,target,"B0BE")&&!hasUnitAbility(match,hero,"Abun"));
  assert.equal(summons(match,"u00Y").length,0);
  assert.equal(heroKit("batrider").audioLoops(match,hero).length,0);
  assert(match.events.some(row=>row.kind==="skillSoundStop"&&row.key==="batriderLasso"));
 }
 report.cases.push("three A19N leash durations, LEAS and audio, BT1 attack block, 300 tether, strict 400 break and one late F64 cleanup poll");
 for(const reason of ["caster","target","jump","walk"]){
  const {match,hero,target}=setup([0,0,0,1],80);
  cast(match,3);
  if(reason==="caster"||reason==="target")match.killNoReward(null,reason==="caster"?hero:target,"test");
  else if(reason==="jump"){
   const old=target.x;
   assert(match.transport(hero,hero.x-401*fixed,target.y,{pathing:false}));
   replay(match,1);
   assert.equal(target.x,old);
  }else{
   const old=target.x;
   send(match,"move",{x:-1450,y:832});
   replay(match,35);
   assert(target.x<old);
   assert(isPaused(match,target));
   match.advance(26);
  }
  assert(!isPaused(match,target)&&!isDisarmed(match,hero)&&!target.pathingDisabled);
  assert(!heroVisuals(match).some(v=>v.kind==="lightning"));
 }
 {
  const {match,hero,target}=setup([0,0,0,1],80);
  assert(!match.canCast(hero,3,hero));
  for(const flag of ["invulnerable","invisible","mechanical"]){
   target[flag]=true;assert(!match.canCast(hero,3,target));target[flag]=false;
  }
  target.skillState.buffs=[data.spellProtection.spellBlock.indicators[0]];
  cast(match,3);
  assert(latest(match,"spellBlock")&&!isPaused(match,target)&&!isDisarmed(match,hero));
 }
 report.cases.push("lasso walk, movement over 400, both death events, native admission and NNI");
 for(let slot=0;slot<4;slot++){
  const ranks=[0,0,0,0];ranks[slot]=1;
  const {match,hero,target}=setup(ranks,80);
  hero.points=0;hero.gold=0;
  const order=computerOrder(match,hero.actor);
  assert.equal(order.type,slot<2?"groundCast":"cast");
  assert.equal(order.arg,slot);
  send(match,order.type,order);
  replay(match,6);
  assert(match.events.some(row=>row.kind==="cast"&&row.skill===slot));
  hero.cooldowns[slot]=0;target.invisible=true;
  assert(!["cast","groundCast"].includes(computerOrder(match,0)?.type));
  const before=match.checksum();
  heroVisuals(match);
  heroKit("batrider").audioLoops(match,hero);
  assert.equal(match.checksum(),before);
 }
 report.cases.push("all four AI commands pass human validation, presentation does not mutate the match");
 report.passed=true;
}catch(error){report.failure=error.stack;throw error;}
finally{await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
