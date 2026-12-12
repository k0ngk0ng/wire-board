import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";
import {parseArgs} from "node:util";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/earth-spirit/",base);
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
   if(/\bearthSpirit\s*:\s*earthSpiritKit\b/.test(source))return loaded;
   assert(source.includes("export const heroKeys="));
   return {...loaded,source:'import {earthSpiritKit}from "./earth-spirit.mjs";\n'+source.replace("export const heroKeys=","kits.earthSpirit=earthSpiritKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroKeys:heroes,heroVisuals,heroKit}=await import("../shared/hero-kits/registry.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {abilityAvailable,spellSource}=await import("../shared/ability-commands.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {fixed}=await import("../shared/navigation.mjs");
 const {isPaused,applyStun}=await import("../shared/status.mjs");
 const {isSilenced}=await import("../shared/silence.mjs");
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
  data.heroes.earthSpirit=candidate.hero;
  Object.assign(data.abilities,candidate.abilities);
  Object.assign(data.summonedUnits,candidate.summonedUnits);
 }else{
  assert.deepEqual(Object.keys(data.heroes),heroes);
  assert(heroes.includes("earthSpirit"),"Earth Spirit not registered");
  for(const path of data.heroKits.earthSpirit.resources){
   const entry=manifest.assets[path];
   assert(entry,path);
   assert.equal(createHash("sha256").update(await readFile(new URL(entry.file,dir))).digest("hex"),entry.sha256,path);
  }
 }
 assert.equal(data.heroes.earthSpirit.id,"N0MU");
 assert.deepEqual(data.heroes.earthSpirit.abilities,["A2UU","A2TJ","A2QI","A2TI"]);
 assert(heroes.includes("earthSpirit"));
 const create=()=>new DotaMatch(grid,data,"duel",{playerTeams:[0,1,0]});
 function send(match,type,fields={}){
  const actor=fields.actor??0;
  const bytes=encodeOperation({type,actor,...fields,sequence:match.sequences[actor]+1,frame:match.frame+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(bytes.byteLength<=20&&match.apply(decodeOperation(bytes)));
  match.advance();
 }
 function setup(ranks,distance=250){
  const match=create();
  for(const [actor,key] of ["earthSpirit","sniper","sven"].entries())send(match,"pick",{actor,arg:heroes.indexOf(key)});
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
  hero.nextAttack=100000;target.nextAttack=100000;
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
 function cast(match,slot,offset=100){
  const previous=match.eventId;
  if(typeof offset==="object")send(match,"cast",{arg:slot,target:offset.id});
  else if([0,1,2,5].includes(slot))send(match,"groundCast",{arg:slot,x:-960+offset,y:832});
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
 const summons=(match,key)=>[...match.units.values()].filter(unit=>unit.kind==="summoned"&&unit.hp>0&&unit.key===key);
 const rocks=match=>summons(match,"o01X");
 const kit=heroKit("earthSpirit");
 const live=(match,kind)=>match.events.filter(event=>event.kind===kind);
 {
  const {match,hero}=setup([0,0,0,0]);
  assert(abilityAvailable(match,hero,5)&&!abilityAvailable(match,hero,6));
  assert(match.canCast(hero,5));
  const born=match.frame;
  let first;
  for(let i=6;i>=1;i--){
   assert.equal(spellSource(match,hero,5).ability.id,["A31H","A31J","A31G","A2TH","A31L","A31I","A31K"][i]);
   assert(kit.abilityPresentation(match,hero,5).icon.endsWith("_"+i+".blp"));
   const event=cast(match,5,30+100*i);
   assert.equal(hero.skillState.nativeIntegers[800],i-1);
   const stone=rocks(match).at(-1);
   first??=stone;
   assert.equal(stone.expires,event.frame+2400);
   assert.equal(match.sight(stone),0);
   assert(stone.invulnerable&&stone.pathingDisabled&&!stone.controllable);
  }
  assert.equal(rocks(match).length,6);
  assert(!match.canCast(hero,5));
  assert(kit.abilityPresentation(match,hero,5).icon.endsWith("btncancel.blp"));
  waitFor(match,()=>hero.skillState.nativeIntegers[800]===1,610);
  assert(match.frame-born>=599&&match.frame-born<=604);
  cast(match,5,90);
  assert.equal(rocks(match).length,6);
  assert(!first.hp);
  assert.equal(hero.skillState.nativeIntegers[279],6);
  replay(match,4);
 }
 report.cases.push("six innate charges, all icon tiers, timed stones, native 200ms replenishment and oldest-first eviction");
 for(const slot of [0,2]){
  const {match,hero}=setup([1,0,1,0]);
  const mana=hero.mana;
  send(match,"groundCast",{arg:slot,x:-860,y:832});
  replay(match,3);
  assert.equal(hero.mana,mana);
  assert.equal(hero.cooldowns[slot],0);
  assert.equal(live(match,"interfaceError")[0].text,slot===0?"Invalid Target":"No nearby Rock found");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=setup([rank,0,0,0],550);
  cast(match,5,100);
  const [rock]=rocks(match),mana=hero.mana;
  const at=cast(match,0).frame;
  assert.equal(mana-hero.mana,10000);
  assert.equal(hero.cooldowns[0],at+[440,360,280,200][rank-1]);
  assert.equal(rock.skillState.nativeIntegers[4335],1);
  replay(match,1);
  assert.equal(rock.x,hero.x+136*fixed);
  assert(heroVisuals(match).some(v=>v.model===data.abilities.A2UU.effect.model));
  replay(match,9);
  const hit=live(match,"earthSmashHit").find(event=>event.target===target.id);
  assert.equal(hit.amount,9375);
  assert.equal(target.stunUntil,hit.frame+[15,25,35,45][rank-1]);
  replay(match,26);
  assert.equal(rock.skillState.nativeIntegers[4335],2);
  assert.equal(live(match,"earthSmashHit").filter(v=>v.target===target.id).length,1);
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=setup([rank,0,0,0],90);
  const origin=target.x;
  cast(match,0,target);
  assert(target.pathingDisabled);
  replay(match,16);
  assert.equal(target.x-origin,(400+rank*100)*fixed);
  assert(!target.pathingDisabled);
  assert(!target.stunUntil);
  assert.equal(live(match,"earthSmashHit").find(v=>v.target===target.id).amount,9375);
  assert.equal(hero.x,-960*fixed);
 }
 {
  const {match,target}=setup([1,0,0,0],100);
  target.skillState.buffs=[data.spellProtection.spellBlock.indicators[0]];
  cast(match,0,target);replay(match,5);
  assert(!target.pathingDisabled&&live(match,"spellBlock").length===1);
 }
 report.cases.push("empty-point preflight, four rock stuns, enemy displacement, one damage per target and NNI block");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=setup([0,rank,0,0],450);
  const boosted=rank%2===0;
  if(boosted)cast(match,5,145);
  const start=hero.x,mana=hero.mana;
  const at=cast(match,1,900).frame;
  assert.equal(mana-hero.mana,5000);
  assert.equal(hero.cooldowns[1],at+[320,240,160,80][rank-1]);
  assert.equal(match.blueprint(hero).id,"N0MW");
  assert.equal(summons(match,"o01P").length,1);
  replay(match,12);
  assert.equal(hero.x,start);
  replay(match,1);
  assert.equal(hero.x-start,(boosted?64:32)*fixed);
  assert(!rocks(match).length);
  replay(match,8);
  assert.equal(match.blueprint(hero).id,"N0MU");
  assert.equal(summons(match,"o01P").length,0);
  assert.equal(live(match,"earthRollHit").find(v=>v.target===target.id).amount,7500);
  assert.equal(Boolean(hasUnitAbility(match,target,"B0GK")),boosted);
  assert.equal(hero.x,target.x+50*fixed);
 }
 for(const reason of ["stun","standard","extended"]){
  const {match,hero}=setup([0,2,0,0],2100);
  if(reason==="extended")cast(match,5,50);
  const start=hero.x;
  cast(match,1,2000);
  if(reason==="stun")applyStun(match,hero,600);
  replay(match,55);
  assert.equal(match.blueprint(hero).id,"N0MU");
  assert.equal(hero.x-start,(reason==="stun"?0:reason==="extended"?1632:816)*fixed);
 }
 report.cases.push("Rolling Boulder 600ms startup, speed and stone doubling, first hero landing, strict end distance and stun interruption");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=setup([0,0,rank,0],340);
  cast(match,5,780);
  const [rock]=rocks(match),mana=hero.mana;
  const at=cast(match,2,780).frame;
  assert.equal(hero.cooldowns[2],at+260);
  assert.equal(mana-hero.mana,7500);
  assert.equal(rock.skillState.nativeIntegers[4336],1);
  replay(match,1);
  assert.equal(rock.x,hero.x+762*fixed);
  assert(heroVisuals(match).some(v=>v.model===data.abilities.A2QI.effect.model));
  replay(match,14);
  const hit=live(match,"earthGripHit").find(value=>value.target===target.id);
  assert.equal(hit.amount,[3750,9375,15000,20625][rank-1]);
  assert(isSilenced(match,target));
  assert.equal(target.skillState.silences[0].until,hit.frame+[50,60,70,80][rank-1]);
  replay(match,10);
  assert.equal(rock.x,hero.x+100*fixed);
  assert(rock.pathingDisabled);
  assert.equal(rock.skillState.nativeIntegers[4336],2);
  assert.equal(live(match,"earthGripHit").length,1);
 }
 {
  const {match,hero,target}=setup([0,0,1,0],330);
  const ally=match.hero(2);
  Object.assign(ally,worldPoint(-245,832),{order:{type:"hold"},idleAggro:false});
  match.vision.update(match,true);
  assert(!match.canCast(hero,2,target));
  cast(match,2,ally);
  replay(match,22);
  assert.equal(ally.x,hero.x+100*fixed);
  assert(!ally.pathingDisabled);
  assert(isSilenced(match,target));
  assert.equal(target.hp,target.maxHp);
 }
 report.cases.push("Grip timing, caster-relative endpoint, four silence ranks and rock-only damage, allied unit pathing");
 for(let rank=1;rank<=3;rank++){
  const {match,hero,target,creep}=setup([0,0,0,rank],325);
  Object.assign(creep,worldPoint(-634,832));
  const mana=hero.mana;
  const at=cast(match,3).frame;
  assert.equal(mana-hero.mana,10000);
  assert.equal(hero.cooldowns[3],at+1600);
  assert.equal(target.skillState.nativeIntegers[809],1);
  assert(!creep.skillState?.nativeIntegers?.[809]);
  assert(heroVisuals(match).some(v=>v.model===data.abilities.A2TI.marker.model));
  replay(match,9);
  assert.equal(target.hp,target.maxHp);
  replay(match,1);
  assert.equal(live(match,"magnetizeTick")[0].amount,[1875,2812,3750][rank-1]);
  match.advance(110);
  assert.equal(live(match,"magnetizeTick").length,12);
  assert.equal(target.skillState.nativeIntegers[809],1);
  replay(match,2);
  assert.equal(target.skillState.nativeIntegers[809],2);
 }
 {
  const {match,hero,target,creep}=setup([0,0,0,1],180);
  Object.assign(creep,worldPoint(-120,832));
  cast(match,5,510);
  const [rock]=rocks(match);
  const at=cast(match,3).frame;
  assert(!creep.skillState?.nativeIntegers?.[809]);
  replay(match,2);
  assert.equal(rock.skillState.nativeIntegers[4340],1);
  assert.equal(rock.expires,at+162);
  assert.equal(rock.skillState.nativeOpacityByte,100);
  assert.equal(creep.skillState.nativeIntegers[809],1);
  replay(match,10);
  assert.equal(live(match,"magnetizeTick").length,2);
  match.advance(110);
  assert.equal(target.skillState.nativeIntegers[809],1);
  replay(match,2);
  assert.equal(target.skillState.nativeIntegers[809],2);
  assert.equal(creep.skillState.nativeIntegers[809],2);
  assert.equal(live(match,"magnetizeTick").length,24);
  assert.equal(hero.skillState.earthSpirit.magnets.length,0);
 }
 report.cases.push("three Magnetize ranks, 325 and 326 boundary, periodic damage, 425 rock detection and refresh without duplicate timers");
 {
  const {match,hero,target}=setup([1,0,0,0],80);
  assert(!abilityAvailable(match,hero,6));
  hero.inventory[0]=match.itemRules.newEntry("I0RN",0);
  match.syncInventory(hero);
  assert(abilityAvailable(match,hero,6));
  assert(!match.canCast(hero,6,hero));
  const mana=hero.mana,x=target.x;
  const at=cast(match,6,target).frame;
  assert.equal(mana-hero.mana,15000);
  assert.equal(hero.cooldowns[5],at+900);
  assert(target.hidden&&isPaused(match,target)&&target.invulnerable);
  const [stone]=summons(match,"o020");
  assert(stone&&summons(match,"o021").length===1);
  cast(match,0,stone);
  replay(match,34);
  assert(stone.x>x);
  replay(match,at+60-match.frame);
  assert(!target.hidden&&!isPaused(match,target)&&!target.invulnerable);
  assert.equal(target.x,stone.x);
  assert.equal(live(match,"petrifyBurst")[0].amount,22500);
  assert(!summons(match,"o020").length&&!summons(match,"o021").length);
  hero.inventory[0]=null;
  match.syncInventory(hero);
  assert(!abilityAvailable(match,hero,6));
 }
 report.cases.push("I0RN enables Petrify, surrogate rock moves, three-second release restores the actual hero and bursts at destination");
 for(const slot of [0,1,2,3]){
  const ranks=[0,0,0,0];ranks[slot]=1;
  const {match,hero,target}=setup(ranks,100);
  hero.points=0;hero.gold=0;
  if(slot===2)cast(match,5,550);
  const order=computerOrder(match,0);
  assert.equal(order.arg,slot);
  send(match,order.type,order);replay(match,3);
  assert(match.events.some(value=>value.kind==="cast"&&value.skill===slot));
  target.invisible=true;
  assert(!["cast","groundCast"].includes(computerOrder(match,0)?.type));
  const before=match.checksum();heroVisuals(match);kit.abilityPresentation(match,hero,5);
  assert.equal(match.checksum(),before);
 }
 report.cases.push("AI uses validated visible commands, read-only previews and replayable operations");
 report.passed=true;
}catch(error){report.failure=error.stack;throw error;}
finally{await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
