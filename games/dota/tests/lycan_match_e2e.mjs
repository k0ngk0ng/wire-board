import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";
import {parseArgs} from "node:util";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/lycan/",base);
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
   if(/\blycan\s*:\s*lycanKit\b/.test(source))return loaded;
   assert(source.includes("export const heroKeys="));
   return {...loaded,source:'import {lycanKit}from "./lycan.mjs";\n'+source.replace("export const heroKeys=","kits.lycan=lycanKit;\nexport const heroKeys=")};
  }});
 }
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroKeys:heroes,heroVisuals,heroKit}=await import("../shared/hero-kits/registry.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {isInvisible}=await import("../shared/detection.mjs");
 const {hasUnitAbility}=await import("../shared/spell-protection.mjs");
 const {fixed}=await import("../shared/navigation.mjs");
 const {isPaused}=await import("../shared/status.mjs");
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
  data.heroes.lycan=candidate.hero;
  Object.assign(data.abilities,candidate.abilities);
  Object.assign(data.summonedUnits,candidate.summonedUnits);
 }else{
  assert.deepEqual(Object.keys(data.heroes),heroes);
  assert(heroes.includes("lycan"),"Lycanthrope not registered");
  for(const path of data.heroKits.lycan.resources){
   const entry=manifest.assets[path];
   assert(entry,path);
   assert.equal(createHash("sha256").update(await readFile(new URL(entry.file,dir))).digest("hex"),entry.sha256,path);
  }
 }
 assert.equal(data.heroes.lycan.id,"U008");
 assert.deepEqual(data.heroes.lycan.abilities,["A03D","A0ZF","A03E","A093"]);
 assert(heroes.includes("lycan"));
 const create=()=>new DotaMatch(grid,data,"duel",{playerTeams:[0,1,0,1,0,1,0,1,0,1]});
 function send(match,type,fields={}){
  const actor=fields.actor??0;
  const bytes=encodeOperation({type,actor,...fields,sequence:match.sequences[actor]+1,frame:match.frame+1});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(bytes.byteLength<=20&&match.apply(decodeOperation(bytes)));
  match.advance();
 }
 function setup(ranks,distance=1100){
  const match=create();
  for(const [actor,key] of ["lycan","sniper","sven","luna","zeus","lich","axe","lion","lina","ursa"].entries())send(match,"pick",{actor,arg:heroes.indexOf(key)});
  const hero=match.hero(0),target=match.hero(1),creep=[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team===0);
  for(const unit of match.units.values()){
   if(unit.kind!=="hero"&&unit!==creep)unit.hp=0;
   unit.idleAggro=false;
  }
  for(const unit of match.players){
   Object.assign(unit,{order:{type:"hold"},idleAggro:false,nextAttack:100000,target:0});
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
  send(match,"cast",{arg:slot});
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
 const summons=(match,ability)=>[...match.units.values()].filter(unit=>unit.kind==="summoned"&&unit.hp>0&&unit.ability===ability);
 const wolves=match=>summons(match,"A03D");
 const critical=(match,source)=>match.events.filter(event=>event.kind==="critical"&&event.source===source.id);
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=setup([rank,0,0,0]);
  const mana=hero.mana;
  assert(!match.command({actor:0,type:"groundCast",arg:0,x:-940,y:830}));
  const castAt=cast(match,0).frame;
  assert.equal(mana-hero.mana,14500);
  assert.equal(hero.cooldowns[0],castAt+600);
  assert.equal(wolves(match).length,2);
  const [wolf,other]=wolves(match);
  for(const unit of [wolf,other]){
   assert(unit.controllable&&unit.ownerActor===hero.actor&&unit.ownerHeroId===hero.id);
   assert.equal(unit.key,["o005","o006","o007","o00F"][rank-1]);
   assert.equal(unit.hp,(160+rank*40)*100);
   assert.equal(unit.expires,castAt+1100);
   assert.equal(match.stats(unit).min,[17,27,34,43][rank-1]);
   assert.equal(match.stats(unit).max,[18,30,40,49][rank-1]);
   assert.equal(match.stats(unit).speed,380+rank*20);
   assert(Math.hypot(hero.x-unit.x,hero.y-unit.y)<=200*fixed);
   assert(hasUnitAbility(match,unit,"BOsf"));
  }
  assert(Math.hypot(wolf.x-other.x,wolf.y-other.y)>=16*fixed);
  assert.equal(match.damage(target,wolf,10000,"magic"),2000);
  const life=wolf.hp;
  assert.equal(heroVisuals(match).filter(v=>v.skill===0).length,2);
  for(const actor of [1,2])assert(!match.apply({actor,type:"unitMove",unit:wolf.id,x:-600,y:830,frame:match.frame+1,sequence:match.sequences[actor]+1}));
  const x=wolf.x;
  send(match,"unitMove",{unit:wolf.id,x:-540,y:832});
  replay(match,match.started+20-match.frame);
  assert(wolf.x>x);
  assert.equal(wolf.hp-life,rank===4?1500:25);
  send(match,"unitHold",{unit:wolf.id});
  match.advance(castAt+33-match.frame);
  assert(!isInvisible(match,wolf));
  replay(match,1);
  assert.equal(isInvisible(match,wolf),rank>=3);
  assert.equal(isInvisible(match,other),rank>=3);
  assert(!match.canCast(hero,0));
  if(rank===1){
   match.advance(castAt+1099-match.frame);
   assert.equal(wolves(match).length,2);
   replay(match,1);
   assert.equal(wolves(match).length,0);
   assert(!match.command({actor:0,type:"unitMove",unit:other.id,x:-670,y:810}));
  }else if(rank===2){
   match.advance(castAt+600-match.frame);
   cast(match,0);
   assert.equal(wolves(match).length,2);
   assert(!wolf.hp&&!other.hp);
   assert(wolves(match).every(unit=>unit.id!==wolf.id&&unit.id!==other.id));
  }else{
   target.x=wolf.x+66*fixed;target.y=wolf.y;
   match.unitBodies.invalidate();match.vision.update(match,true);
   assert(!match.visibleTo(1,wolf));
   target.trueSightRadius=200;
   assert(match.visibleTo(1,wolf));
   target.trueSightRadius=0;
   send(match,"unitAttack",{unit:wolf.id,target:target.id});
   assert(!isInvisible(match,wolf));
   replay(match,8);
   assert(target.hp<target.maxHp);
   assert(wolf.skillState.nativeCriticalPrd.A03B);
   send(match,"unitStop",{unit:wolf.id});
   wolf.idleAggro=false;wolf.target=0;
   replay(match,34);
   assert(isInvisible(match,wolf));
  }
 }
 report.cases.push("four AOsf ranks, original stats, movement and attack ownership, AIsr, regeneration, expiry, replacement and Apiv");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target,creep}=setup([1,rank,0,0]);
  const ally=match.hero(2),opponent=match.stats(target).min,lane=match.stats(creep).min;
  const heroBase=match.stats(hero).min,allyBase=match.stats(ally).min;
  const mana=hero.mana,at=cast(match,1).frame;
  assert.equal(mana-hero.mana,(10+rank*5)*100);
  assert.equal(hero.cooldowns[1],at+(55-5*rank)*20);
  const bonus=2+rank*12;
  assert.equal(match.stats(hero).min-heroBase,bonus);
  assert.equal(match.stats(ally).min-allyBase,bonus);
  assert.equal(match.stats(target).min,opponent);
  assert.equal(match.stats(creep).min,lane);
  const proxies=summons(match,"A0ZF");
  assert.deepEqual(proxies.map(v=>v.ownerActor),[0,2,4,6,8]);
  assert(proxies.every(v=>v.key==="e01V"&&!v.controllable&&v.expires===at+200));
  assert(heroVisuals(match).some(v=>v.model===data.abilities.A0ZF.effect.model));
  assert(heroVisuals(match).some(v=>v.model===data.abilities.A0ZF.buff.model&&v.target===ally.id));
  cast(match,0);
  const wolf=wolves(match)[0];
  const pet=match.spawnSummoned(ally,data.summonedUnits.o005,[-2500,-2000],{controllable:true});
  replay(match,1);
  assert.equal(match.stats(wolf).min,17+rank*5);
  assert.equal(match.stats(pet).min,17+rank*5);
  assert(hasUnitAbility(match,pet,"B00O"));
  match.advance(at+199-match.frame);
  assert.equal(match.stats(hero).min-heroBase,bonus);
  replay(match,1);
  assert.equal(match.stats(hero).min,heroBase);
  assert.equal(match.stats(wolf).min,17);
  assert(!hasUnitAbility(match,ally,"B00O"));
  assert.equal(summons(match,"A0ZF").length,0);
 }
 report.cases.push("four Howl ranks, five paired auras, remote ally, new pets, lane and enemy exclusion, ten-second expiry");
 for(let rank=1;rank<=4;rank++){
  const {match,hero}=setup([1,0,0,0]);
  const base=match.stats(hero),ally=match.hero(2),friend=match.stats(ally);
  Object.assign(ally,worldPoint(-1080,832));
  const foreign=match.spawnSummoned(ally,data.summonedUnits.o005,[-1100,832],{controllable:true});
  for(let n=0;n<rank;n++)send(match,"learn",{arg:2});
  assert(!match.canCast(hero,2));
  replay(match,4);
  const [proxy]=summons(match,"A03E");
  assert.equal(summons(match,"A03E").length,1);
  assert.equal(proxy.x,hero.x);
  const aura=data.abilities.A03E.levels[rank-1];
  assert.deepEqual(data.abilities.A03E.levels.filter(row=>hasUnitAbility(match,proxy,row.damageAura)),[aura]);
  const percent=11000+rank*500;
  assert.equal(match.stats(hero).min,Math.floor(base.min*percent/10000));
  assert.equal(match.stats(hero).max,Math.floor(base.max*percent/10000));
  assert.equal(match.stats(ally).min,friend.min);
  assert.equal(match.stats(foreign).min,17);
  cast(match,0);
  const [wolf]=wolves(match);
  assert.equal(match.stats(wolf).min,Math.floor(17*percent/10000));
  assert.equal(match.stats(wolf).interval,Math.ceil(Math.round(1250*10000/percent)/50));
  wolf.idleAggro=false;
  wolf.x=hero.x+900*fixed;wolf.y=hero.y;
  replay(match,1);
  assert(hasUnitAbility(match,wolf,"B096")&&hasUnitAbility(match,wolf,aura.damageBuff));
  wolf.x+=fixed;
  replay(match,1);
  assert.equal(match.stats(wolf).min,17);
  assert.equal(match.stats(wolf).interval,25);
  assert(!hasUnitAbility(match,wolf,"B096")&&!hasUnitAbility(match,wolf,aura.damageBuff));
  const saved=proxy.x;
  match.damage(match.hero(1),hero,hero.maxHp,"pure");
  replay(match,5);
  assert.equal(hero.hp,0);
  assert.equal(proxy.x,saved);
 }
 report.cases.push("T24 one owner-specific AOac rank at a time, 200ms proxy, separate native attack speed and 900 radius");
 for(let rank=1;rank<=3;rank++){
  const {match,hero}=setup([3,0,0,rank]);
  cast(match,0);
  const wolf=wolves(match)[0],mana=hero.mana;
  const elapsed=Math.floor((match.frame-match.started)/20);
  const at=cast(match,3).frame;
  const restored=(Math.floor((match.frame-match.started)/20)-elapsed)*match.stats(hero).manaRegen;
  assert.equal(mana+restored-hero.mana,10000);
  assert.equal(hero.cooldowns[3],at+[2400,1800,1200][rank-1]);
  assert(isPaused(match,hero));
  assert.equal(summons(match,"A093").length,1);
  assert.equal(match.stats(wolf).speed,522);
  replay(match,2);
  assert.equal(heroKit("lycan").presentation(match,hero).opacityByte,175);
  assert.equal(heroVisuals(match).filter(v=>v.skill===3).length,2);
  replay(match,27);
  assert(isPaused(match,hero));
  replay(match,1);
  assert(!isPaused(match,hero));
  assert.equal(match.blueprint(hero).id,"E015");
  assert.equal(hero.radius,8);
  assert.equal(match.blueprint(hero).baseAttackPointMs,260);
  assert.equal(match.blueprint(hero).sight.night,1800);
  assert(hasUnitAbility(match,hero,"A03B"));
  assert.equal(match.stats(hero).speed,650);
  hero.skillState.slows=[{ability:"testSlow",until:match.frame+50,moveBasisPoints:5000}];
  assert.equal(match.stats(hero).speed,650);
  hero.skillState.nativeIntegers??={};
  hero.skillState.nativeIntegers[4401]=1;
  assert.equal(match.stats(hero).speed,522);
  hero.skillState.nativeIntegers[4401]=2;
  assert.equal(match.stats(hero).speed,650);
  const old=hero.x;
  send(match,"move",{x:-500,y:832});
  assert.equal(hero.x-old,650*fixed/20);
  replay(match,3);
  assert.equal(hero.x-old,4*650*fixed/20);
  send(match,"stop");hero.idleAggro=false;
  if(rank===1){
   match.damage(match.hero(1),hero,hero.maxHp,"pure");
   assert.equal(hero.radius,24);
   assert.equal(match.blueprint(hero).id,"U008");
   assert(!hasUnitAbility(match,wolf,"B00V"));
   assert.equal(summons(match,"A093").length,0);
  }else{
   match.advance(at+359-match.frame);
   assert.equal(match.stats(hero).speed,650);
   replay(match,1);
   assert(!hasUnitAbility(match,hero,"B00V"));
   assert.equal(match.stats(wolf).speed,440);
   assert(isPaused(match,hero));
   replay(match,30);
   assert(!isPaused(match,hero));
   assert.equal(match.blueprint(hero).id,"U008");
   assert.equal(match.stats(hero).speed,305);
   assert.equal(hero.radius,24);
   assert.equal(heroVisuals(match).filter(v=>v.skill===3).length,2);
   assert.equal(heroKit("lycan").presentation(match,hero).opacityByte,255);
  }
 }
 report.cases.push("three AEme ranks, T04 effects, A71 color, E015 collision, speed and cap bypass, P1I, death and normal return");
 {
  const {match,hero,target}=setup([2,0,0,1]);
  cast(match,0);
  const [first,second]=wolves(match);
  cast(match,3);
  replay(match,30);
  Object.assign(target,worldPoint(-885,832),{hp:3000000,maxHp:3000000});
  for(const [wolf,y] of [[first,812],[second,852]])Object.assign(wolf,worldPoint(-940,y),{idleAggro:false});
  match.unitBodies.invalidate();match.vision.update(match,true);
  for(const unit of [first,second,hero]){
   const observed=[];
   for(let n=0;n<15;n++){
    const hit=match.launchAttack(unit,target);
    assert(hit&&!hit.miss);
    if(hit.critical){
     assert.equal(hit.critical,17000);
     const event=critical(match,unit).at(-1);
     assert.equal(event.amount,Math.floor(event.baseAmount*17000/10000));
     const tag=match.events.findLast(e=>e.kind==="criticalStrike"&&e.source===unit.id);
     assert.equal(tag?.textTarget,unit.id);
     assert.equal(tag?.text,Math.trunc(event.amount/100)+"!");
     assert.equal(hit.amount,event.amount);
    }
    observed.push(Boolean(hit.critical));
   }
   assert(observed.includes(true)&&observed.includes(false));
   assert(unit.skillState.nativeCriticalPrd.A03B.counter>=1);
  }
  assert.notEqual(first.skillState.nativeCriticalPrd,second.skillState.nativeCriticalPrd);
  replay(match,5);
 }
 report.cases.push("owner attack-roll dispatch, independent A03B critical counters for two wolves and the hero");
 for(const slot of [0,1,3]){
  const ranks=[0,0,0,0];ranks[slot]=1;
  const {match,hero,target}=setup(ranks,200);
  hero.points=0;hero.gold=0;
  const order=computerOrder(match,hero.actor);
  assert.equal(order.type,"cast");assert.equal(order.arg,slot);
  send(match,order.type,order);
  replay(match,7);
  assert(match.events.some(row=>row.kind==="cast"&&row.skill===slot));
  hero.cooldowns[slot]=0;target.invisible=true;
  assert(!["cast","groundCast"].includes(computerOrder(match,0)?.type));
  const before=match.checksum();
  heroVisuals(match);heroKit("lycan").presentation(match,hero);
  assert.equal(match.checksum(),before);
 }
 report.cases.push("all active AI commands pass shared human gates, compact packets and read-only presentation");
 report.passed=true;
}catch(error){report.failure=error.stack;throw error;}
finally{await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
