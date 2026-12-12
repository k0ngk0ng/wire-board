import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {registerHooks} from "node:module";
import {pathToFileURL} from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/clockwerk/",base);
const isolated=process.argv.includes("--isolated");
await mkdir(out,{recursive:true});
const report={passed:false,isolated,nativeRuntimeObserved:false,scope:"Real DotaMatch compact operations and JSON checkpoint replay, original English H00T rule sources",cases:[],ranks:[],maxOperationBytes:0,frames:0};
const registry=new URL("../shared/hero-kits/registry.mjs",import.meta.url).href;
if(isolated)registerHooks({load(url,context,next){
 const loaded=next(url,context);
 if(url!==registry)return loaded;
 const source=Buffer.from(loaded.source).toString();
 if(/\bclockwerk:\s*clockwerkKit\b/.test(source))return loaded;
 assert(source.includes("export const heroKeys="));
 return {...loaded,source:'import {clockwerkKit}from "./clockwerk.mjs";\n'+source.replace("export const heroKeys=","kits.clockwerk=clockwerkKit;\nexport const heroKeys=")};
}});
try{
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes,worldPoint}=await import("../shared/combat-rules.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const {heroVisuals}=await import("../shared/hero-kits/registry.mjs");
 const {computerOrder}=await import("../shared/opponent.mjs");
 assert(heroes.includes("clockwerk"),"Clockwerk must be registered for match testing");
 const file=process.argv.slice(2).find(value=>!value.startsWith("--"));
 const combat=await readFile(file?pathToFileURL(file):new URL("assets/combat.json",base));
 const data=JSON.parse(combat);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const sha=raw=>createHash("sha256").update(raw).digest("hex");
 if(isolated){
  const raw=await readFile(new URL("data.json",out)),kit=JSON.parse(raw);
  data.heroes.clockwerk=kit.resolvedHero;Object.assign(data.abilities,kit.abilities);Object.assign(data.summonedUnits,kit.summonedUnits);data.heroKits.clockwerk=kit;report.fixtureSha256=sha(raw);
 }
 Object.assign(report,{ruleVersion,combatSha256:sha(combat),pathingSha256:sha(grid),heroCount:Object.keys(data.heroes).length});
 const blueprint=data.heroes.clockwerk;
 assert.equal(blueprint?.id,"H00T");
 const {isPaused,applyPause,removePause}=await import("../shared/status.mjs");
 const {weaponDamageOptions}=await import("../shared/native-damage.mjs");
 assert.equal(blueprint.model,"units\\creeps\\herotinkerrobot\\herotinkerrobot.mdx");
 assert.deepEqual(blueprint.abilities,["A0Z4","A0Z5","A0Z6","A0Z8"]);
 const [battery,cogs,flare,hook]=blueprint.abilities.map(id=>data.abilities[id]);
 if(!isolated){
  const kit=data.heroKits.clockwerk;
  for(const path of kit.resources)assert(manifest.assets[path],path);
  report.packedResources=kit.resources.length;
 }
 function send(match,type,fields={},actor=0){
  const bytes=encodeOperation({actor,type,frame:match.frame+1,sequence:match.sequences[actor]+1,...fields});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(bytes.byteLength<=20);
  assert(match.apply(decodeOperation(bytes)));
  match.advance();
 }
 function fixture(skills=[0,0,0,0],team=false){
  const playerTeams=team?[0,1,0,1]:[0,1];
  const match=new DotaMatch(grid,data,"duel",{playerTeams});
  for(const [actor,key]of (team?["clockwerk","sniper","lina","sven"]:["clockwerk","sniper"]).entries())send(match,"pick",{arg:heroes.indexOf(key)},actor);
  for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
  const hero=match.hero(0),target=match.hero(1);
  for(const unit of match.players){
   match.clearOrder(unit);
   Object.assign(unit,worldPoint(-960+unit.actor*100,832),{level:25,points:25,skills:[0,0,0,0],idleAggro:false,order:{type:"hold"},nextAttack:100000});
   match.updateVitals(unit);
   unit.hp=unit.maxHp=1000000;unit.mana=unit.maxMana=100000;
  }
  for(const [slot,rank]of skills.entries())for(let n=1;n<=rank;n++){send(match,"learn",{arg:slot});assert.equal(hero.skills[slot],n);}
  match.unitBodies.invalidate();match.vision.update(match,true);
  return {match,hero,target};
 }
 function until(match,ready,limit=70){
  for(let i=0;i<=limit;i++){const value=ready();if(value)return value;match.advance();}
  assert.fail("Expected state transition did not occur by the bounded frame limit");
 }
 function cast(match,slot,target){
  const prior=match.eventId;
  if(slot===2||slot===3)send(match,"groundCast",{arg:slot,x:Math.round(target.x/256),y:Math.round(target.y/256)});
  else send(match,"cast",{arg:slot,target:target?.id??0});
  const event=until(match,()=>match.events.find(e=>e.n>prior&&e.kind==="cast"&&e.skill===slot&&e.source===match.hero(0).id));
  match.hero(0).idleAggro=false;
  return event;
 }
 function replay(match,count){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:match.playerTeams});
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  assert.equal(peer.checksum(),match.checksum());
  for(let n=0;n<count;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());report.frames++;}
 }
 function position(match,unit,x,y){
  assert(match.forcePosition(unit,Math.round(x*256),Math.round(y*256)));
 }
 function locateHero(match,unit){
  assert(match.transport(unit,unit.x,unit.y));
  match.vision.update(match,true);
 }
 function findUnit(match,kind,team){
  return [...match.units.values()].find(unit=>unit.kind===kind&&unit.team===team);
 }
 const events=(match,name)=>match.events.filter(event=>event.kind===name);
 const units=(match,key)=>[...match.units.values()].filter(value=>value.key===key);
 const visuals=(match,model)=>heroVisuals(match).filter(value=>value.model===model);
 const weapon=(match,hero,victim)=>match.damage(hero,victim,10000,"physical",weaponDamageOptions(match.blueprint(hero),"hero",match.data.attackRules.rangedWeaponTypes));
 function openLine(match){
  for(let y=800;y>=-1500;y-=64)for(let x=-1500;x<1200;x+=64){
   if(![0,125,-125].every(a=>[0,125,-125].every(b=>match.nav.walkable(x+a,y+b))))continue;
   if(Array.from({length:31},(_,i)=>240+i*12).every(delta=>match.nav.walkable(x+delta,y)))return {x,y};
  }
  assert.fail("A passable test lane is required");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([rank,0,0,0],true),other=match.hero(3);
  position(match,target,-660,832);position(match,other,-660+1/256,832);
  const mana=hero.mana,event=cast(match,0);
  assert.equal(mana-hero.mana,7500);assert.equal(hero.cooldowns[0]-event.frame,(36-4*rank)*20);
  assert.equal(events(match,"clockBattery").length,1);assert.equal(events(match,"clockBattery")[0].evaluation,0);
  assert(visuals(match,battery.effect.model).length);
  const shot=match.effects.find(shot=>shot.skill===0);
  assert(shot&&shot.target===target.id&&shot.homing&&shot.projectile.model===battery.projectile.model&&shot.speed===1000);
  const proxy=match.units.get(shot.carrier);assert(proxy&&proxy.hidden&&proxy.key==="e00E"&&proxy.ability==="A0Z7");
  replay(match,5);assert.equal(target.hp,target.maxHp);replay(match,1);
  assert.equal(target.hp,target.maxHp-1500*rank);assert.equal(target.stunUntil-match.frame,2);assert.equal(target.stunBuff,"B095");
  assert(visuals(match,battery.bolt.buff.model).some(v=>v.target===target.id));
  replay(match,204);const launches=events(match,"clockBattery");
  assert.equal(launches.length,16);assert(launches.every((e,i)=>e.evaluation===i&&e.target===target.id&&e.sourceAtUs===event.frame*50000+700000*i));
  replay(match,14);assert.equal(events(match,"clockBatteryHit").length,16);assert.equal(other.hp,other.maxHp);
  assert(!hero.skillState.clockwerk.batteries.length);
  report.ranks.push({battery:rank});
 }
 report.cases.push("all Battery Assault ranks, explicit evaluation zero, 15 later pulses, exact vision edge, native proxy, flight, hit and ministun");
 {
  const {match,hero,target}=fixture([1,0,0,0],true),other=match.hero(3);
  target.hidden=true;other.magicImmune=true;
  const event=cast(match,0);assert.equal(events(match,"clockBattery")[0].target,0);
  assert.equal(units(match,"e00E").length,1);assert(visuals(match,battery.effect.model).length);
  target.hidden=false;other.magicImmune=false;target.nativeAbilities=["A04R"];
  send(match,"learn",{arg:0});position(match,hero,100,100);position(match,other,350,100);
  replay(match,event.frame+14-match.frame);
  const shot=match.effects.find(e=>e.skill===0);assert.equal(shot.target,other.id);assert.equal(shot.amount,4000);
  match.disjoint(other);replay(match,6);assert.equal(other.hp,other.maxHp);
  target.nativeAbilities=[];position(match,target,320,100);
  replay(match,8);assert(match.effects.length);
  match.damage(other,hero,hero.hp+1,"pure");replay(match,30);
  assert.equal(events(match,"clockBattery").length,3);assert.equal(events(match,"clockBatteryHit").length,1);
  assert(!hero.skillState.clockwerk.batteries.length);
  report.cases.push("empty pulse, current rank, movement, marker and immunity checks, disjoint and death with outstanding shot");
 }
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0],true),ally=match.hero(2),outside=match.hero(3);
  const {x,y}=openLine(match);
  position(match,hero,x,y);position(match,target,x+235,y+235);position(match,ally,x-190,y);position(match,outside,x+500,y);
  const mana=hero.mana,event=cast(match,1);
  assert.equal(mana-hero.mana,(rank+4)*1000);assert.equal(hero.cooldowns[1]-event.frame,300);
  replay(match,1);assert.equal(units(match,"u00S").length,0);replay(match,1);
  const ring=units(match,"u00S");
  assert.equal(ring.length,8);assert.equal(match.destructibles.temporary.size,8);
  assert.deepEqual(ring.map(value=>[(value.x-hero.x)/256,(value.y-hero.y)/256]),cogs.offsets);
  assert(ring.every(value=>value.hp===(rank===4?300:200)&&value.animationOverride.sequence==="stand"));
  assert.equal(target.x,hero.x);assert.equal(target.y,hero.y);assert.equal(ally.x,(x-190)*256);
  assert(match.nav.walkable(x,y));assert(!match.nav.walkable(x+125,y));
  const east=ring[0],west=ring[4];
  assert(match.canAttack(hero,east,true));assert(match.canAttack(target,east,true));
  for(let i=0;i<(rank===4?3:2);i++)assert.equal(weapon(match,target,east),100);
  assert.equal(east.hp,0);assert.equal(match.destructibles.temporary.size,7);assert(match.nav.walkable(x+125,y));
  assert.equal(target.hp,target.maxHp);assert.equal(target.mana,target.maxMana);
  hero.nextAttack=0;send(match,"attack",{target:west.id});
  until(match,()=>west.hp===0,90);assert.equal(match.destructibles.temporary.size,6);
  send(match,"stop");hero.idleAggro=false;
  replay(match,event.frame+2+(4+rank)*20-match.frame);
  assert.equal(match.destructibles.temporary.size,6);
  replay(match,1);assert.equal(match.destructibles.temporary.size,0);assert.equal(units(match,"u00S").length,0);
  assert.equal(units(match,"u00W").filter(unit=>unit.hp===0).length,8);
  assert(!match.reveals.some(e=>e.ability===cogs.id));
  replay(match,2);assert(match.reveals.some(e=>e.ability===cogs.id&&e.team===target.team&&e.radius===500&&e.until-e.from===4));
  report.ranks.push({cogs:rank});
 }
 report.cases.push("eight solid 4 by 4 masks, hero capture, structure hits at full life, real allied A, opening, expiry and death visuals");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,rank,0,0],true),other=match.hero(3);
  const {x,y}=openLine(match);
  position(match,hero,x,y);position(match,target,x+240,y);position(match,other,x+280,y);
  const event=cast(match,1);replay(match,3);
  const spent=units(match,"u00S")[0];
  assert.equal(spent.skillState.nativeIntegers[156],1);assert.equal(spent.skillState.nativeOpacityByte,175);
  assert.deepEqual(match.blueprint(spent).vertexColor,[25,25,25]);assert.deepEqual(data.summonedUnits.u00S.vertexColor,[255,255,255]);
  assert.equal(target.skillState.nativeIntegers[4260],1);assert.equal(other.skillState.nativeIntegers?.[4260],undefined);
  assert.equal(target.x,(x+252)*256);assert(visuals(match,cogs.effect.model).length>=2);
  replay(match,16);assert.equal(target.x,(x+492)*256);assert.equal(target.hp,target.maxHp);
  replay(match,1);const hit=events(match,"clockShock")[0];assert.equal(hit.sourceAtUs-event.frame*50000,990000);
  assert.equal(hit.amount,(rank+1)*3000);assert.equal(hit.mana,(rank+1)*4000);assert.equal(target.skillState.nativeIntegers[4260],2);
  assert.equal(other.hp,other.maxHp);assert.equal(other.mana,other.maxMana);assert(!hero.skillState.clockwerk.shocks.length);
  assert.equal(events(match,"clockShock").length,1);
 }
 report.cases.push("10 ms one-shot admission, nearest charged cog, dark tint, 21 displacements, direct mana loss and 22nd evaluation");
 for(const cause of ["empty","immune","edge","outside","fixed","precharged","dead"]){
  const {match,hero,target}=fixture([0,1,0,0]);const {x,y}=openLine(match);position(match,hero,x,y);
  position(match,target,x+(cause==="outside"?325+1/256:cause==="edge"?325:240),y);
  if(cause==="empty")target.mana=target.maxMana=0;
  if(cause==="immune")target.magicImmune=true;
  if(cause==="fixed")target.skillState.nativeIntegers={4261:1};
  if(cause==="precharged")target.skillState.nativeIntegers={4260:1};
  cast(match,1);replay(match,2);
  if(cause==="dead")match.killNoReward(null,units(match,"u00S")[0],"fixture");
  replay(match,17);target.mana=1;replay(match,1);
  const hit=events(match,"clockShock")[0];
  assert.equal(Boolean(hit),cause==="edge"||cause==="fixed");
  if(cause==="fixed"){assert.equal(target.x,(x+240)*256);assert.equal(target.mana,0);}
 }
 report.cases.push("outer square inclusive edge, empty mana and immunity, movement guard, dead cog and mana floor");
 for(let rank=1;rank<=4;rank++){
  const {match,hero,target}=fixture([0,0,rank,0],true),other=match.hero(3);
  position(match,target,240,832);position(match,other,240+1/256,832);
  const mana=hero.mana,event=cast(match,2,worldPoint(-325,832));
  assert.equal(mana-hero.mana,5000);assert.equal(hero.cooldowns[2]-event.frame,(22-2*rank)*20);
  const [rocket]=units(match,"h03Y");assert(rocket.invulnerable&&rocket.pathingDisabled);assert.equal(match.stats(rocket).speed,1200);
  replay(match,9);assert.equal(rocket.x,-420*256);assert.equal(target.hp,target.maxHp);
  replay(match,1);assert.equal(rocket.hp,0);assert.equal(rocket.x,-360*256);
  assert.equal(target.maxHp-target.hp,(rank+1)*3000);assert.equal(other.hp,other.maxHp);
  const lights=visuals(match,flare.effect.model);assert.equal(lights.length,5);
  assert.deepEqual(lights.map(v=>[(v.x-rocket.x)/256,(v.y-rocket.y)/256]),flare.offsets);
  const sight=match.reveals.find(v=>v.ability===flare.id);
  assert.equal(sight.x,rocket.x);assert.equal(sight.radius,600);assert.equal(sight.until-sight.from,200);
  report.ranks.push({flare:rank});
 }
 report.cases.push("all four 25 ms Flare ranks, arrival at 35, five original bursts and ten seconds of 600 sight");
 {
  const {match,hero,target}=fixture([0,0,1,0]);
  position(match,target,7450,832);
  const exception=match.spawnSummoned(target,{...data.creeps.scourge.melee,id:flare.excludedTypes[0]},[7410,832]);exception.idleAggro=false;
  cast(match,2,worldPoint(8180,832));send(match,"learn",{arg:2});match.damage(target,hero,hero.hp+1,"pure");
  replay(match,145);
  const impact=events(match,"clockFlare")[0];assert.equal(impact.rank,2);assert(impact.x<=data.globalEntry.rect.boundsFixed256[2]-50*256);
  assert(target.hp<target.maxHp);assert.equal(exception.hp,exception.maxHp);
  replay(match,200);assert(!match.reveals.some(v=>v.ability===flare.id));
  report.cases.push("global Flare bounded target, RYI exception, current rank, dead source, vision removal");
 }
 for(const upgraded of [false,true])for(let rank=1;rank<=3;rank++){
  const {match,hero,target}=fixture([0,0,0,rank],true),ally=match.hero(2),other=match.hero(3);
  if(upgraded){hero.inventory[0]=match.itemRules.newEntry("I0IU",0);match.syncInventory(hero);}
  position(match,target,-335,832);position(match,other,-460,1057);position(match,ally,-1240,832);
  const mana=hero.mana,event=cast(match,3,worldPoint(-160,832));
  assert.equal(mana-hero.mana,15000);assert.equal(hero.cooldowns[3]-event.frame,upgraded?240:(85-15*rank)*20);
  assert.equal(hero.skillState.channel.until-event.frame,8);
  replay(match,1);assert.equal(units(match,"u00V").length,rank+3);
  const latch=until(match,()=>events(match,"clockLatch")[0]);
  assert.equal(latch.target,target.id);assert.equal(latch.step,10);assert.equal(latch.sourceAtUs-event.frame*50000,Math.ceil(5000000/(30+10*rank)));
  assert(isPaused(match,target));assert.equal(units(match,"u00U").length,1);
  replay(match,event.frame+6-match.frame);
  assert.equal(hero.x,-460*256);assert.equal(hero.y,832*256);
  assert(!isPaused(match,target)&&!hero.skillState.clockwerk.hooks.length);
  assert.equal(units(match,"u00U").length+units(match,"u00V").length,0);
  assert.equal(target.maxHp-target.hp,rank*7500);assert.equal(other.maxHp-other.hp,rank*7500);
  const hits=events(match,"clockHookHit");assert.equal(hits.length,2);
  assert.equal(hits.find(v=>v.target===target.id).frame+(rank+1)*10,target.stunUntil);
  assert.equal(units(match,"e00E").filter(unit=>unit.ability==="A0Z9").length,2);
  report.ranks.push({hook:rank,upgraded});
 }
 report.cases.push("three ordinary and three upgraded Hookshots, projected timer, correct links, reel, 200 and 225 collisions and stun duration");
 for(const cause of ["ally","first","miss","immune","paused","upgrade","death"]){
  const {match,hero,target}=fixture([0,0,0,1],true),ally=match.hero(2),other=match.hero(3);
  position(match,target,cause==="first"?-810: -335,832);position(match,ally,cause==="ally"?-710:-1300,832);position(match,other,-1350,832);
  if(cause==="miss")target.nativeAbilities=["A1RB"];
  if(cause==="immune")target.magicImmune=true;
  if(cause==="paused")applyPause(match,target,{token:"other"});
  const event=cast(match,3,worldPoint(40,832));
  if(cause==="upgrade")send(match,"learn",{arg:3});
  if(cause==="death"){replay(match,3);match.damage(hero,target,target.hp+1,"pure");}
  if(cause==="miss"){
   replay(match,10);assert.equal(units(match,"u00U").length,3);assert.equal(units(match,"u00V").length,37);
   replay(match,1);assert.equal(events(match,"clockLatch")[0].step,41);
   assert.equal(hero.x,-960*256);replay(match,10);
  }else replay(match,event.frame+8-match.frame);
  const latch=events(match,"clockLatch")[0];assert(!hero.skillState.clockwerk.hooks.length);
  assert.equal(units(match,"u00V").length,0);assert.equal(units(match,"u00U").length,0);
  if(cause==="first"){assert.equal(latch.step,1);assert.equal(hero.x,-910*256);}
  if(cause==="ally"){assert.equal(latch.target,ally.id);assert.equal(ally.hp,ally.maxHp);assert(!ally.stunUntil);}
  if(cause==="immune"){assert.equal(target.hp,target.maxHp);assert(!target.stunUntil);}
  if(cause==="paused"){assert(isPaused(match,target));removePause(match,target,"other");}
  if(cause==="upgrade")assert.equal(target.maxHp-target.hp,15000);
  assert(!isPaused(match,target));
 }
 report.cases.push("ally latch, exact first radius, A1RB empty retract, magic immunity, live rank, death and independent pause");
 {
  const {match,hero,target}=fixture([1,1,1,1]);
  hero.gold=0;hero.points=0;
  for(const slot of [1,0,2]){
   const action=computerOrder(match,0);assert.equal(action.arg,slot);
   send(match,action.type,action);until(match,()=>events(match,"cast").some(e=>e.skill===slot));
  }
  position(match,target,-260,832);
  match.reveal(hero,target,600,3000,{ability:flare.id});match.vision.update(match,true);
  const hookOrder=computerOrder(match,0);assert.equal(hookOrder.type,"groundCast");assert.equal(hookOrder.arg,3);
  send(match,hookOrder.type,hookOrder);until(match,()=>events(match,"clockLatch")[0]);replay(match,40);
  report.cases.push("player-legal computer operation chain with simultaneous barrier, flight, barrage and hook");
 }
 report.passed=true;
}finally{
 await writeFile(new URL(isolated?"match-isolated.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
