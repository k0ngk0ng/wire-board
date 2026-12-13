import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {fixed}from "../shared/navigation.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {openingGold}from "../shared/opening.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL(process.env.DOTA_HERO_EXPECT==="1"?"validation/nearby-rewards/hero-expect/hero/":"validation/faction-rewards/hero/",base);
await mkdir(out,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const teams=[0,1,0,1,0,1],roster=["sven","sniper","lina","lion","lich","axe"];
const report={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),commands:0,largest:0,restores:0,cases:[],failures:[]};

function test(name,run){
 try{report.cases.push({name,...run()});}
 catch(error){report.failures.push({name,error:error.stack});}
}

function send(match,actor,type,arg=0){
 const packet=encodeOperation({actor,type,arg,frame:match.frame+1,sequence:match.sequences[actor]+1});
 report.commands++;
 report.largest=Math.max(report.largest,packet.byteLength);
 assert(match.apply(decodeOperation(packet)));
}

function fixture(easy=false,keys=roster){
 const match=new DotaMatch(grid,data,"duel",{playerTeams:teams,easy});
 for(const [actor,key]of keys.entries())send(match,actor,"pick",heroes.indexOf(key));
 match.advance();
 assert.equal(match.phase,"playing");
 for(const unit of match.units.values()){
  if(unit.kind==="hero")unit.gold=12000;
  if(unit.kind==="creep"||unit.kind==="hero"||unit.kind==="structure"){
   match.clearOrder(unit);
   Object.assign(unit,{order:{type:"hold"},idleAggro:false,nextAttack:100000});
  }
 }
 return match;
}

function restore(match){
 const copy=new DotaMatch(grid,data,"duel");
 copy.restore(JSON.parse(JSON.stringify(match.checkpoint())));
 assert.equal(match.checksum(),copy.checksum());
 assert.deepEqual(match.factionGold,copy.factionGold);
 assert.deepEqual(match.factionKills,copy.factionKills);
 assert.equal(match.firstBloodClaimed,copy.firstBloodClaimed);
 assert.deepEqual(match.recentHeroDamage,copy.recentHeroDamage);
 report.restores++;
 return copy;
}

function army(match,team,tower=false){
 const unit=[...match.units.values()].find(value=>value.team===team&&(tower?value.role==="tower":value.kind==="creep"));
 assert(unit);
 return unit;
}

function gather(match,actors){
 for(const [index,actor]of actors.entries())Object.assign(match.hero(actor),worldPoint(-860+100*index,832));
 match.unitBodies.invalidate();
}

function hit(match,source,target,amount,nearby=[]){
 const victim=match.hero(target);
 const previous=match.eventId;
 if(amount===undefined){
  const eligible=match.players.filter(hero=>hero&&hero.team!==victim.team&&hero.hp>0&&(hero.x-victim.x)**2+(hero.y-victim.y)**2<=(1325*fixed)**2);
  assert.deepEqual(eligible.map(hero=>hero.actor),nearby,"enemy heroes within 1325");
 }
 match.damage(typeof source==="number"?match.hero(source):source,victim,amount??victim.hp+1000,"pure");
 if(amount===undefined){
  assert.equal(victim.hp,0);
  if(!nearby.length)assert(!match.events.some(e=>e.n>previous&&e.kind==="bountyGold"&&e.reason==="nearby"));
 }
}

function reliable(hero){return hero.skillState.buyback?.reliableGold??0;}

function earned(match,actor,gold){
 const hero=match.hero(actor);
 assert.equal(hero.gold-12000,gold,"seat "+actor+" gold");
 assert.equal(reliable(hero),gold,"seat "+actor+" reliable");
}

function checkNearby(event,hero,gold){
 assert.deepEqual([event.reason,event.gold,event.text,event.recipient,event.target,event.textTarget],["nearby",gold,"+"+gold,hero.id,hero.id,hero.id]);
 assert.deepEqual([event.audienceActor,event.observers,event.origin,event.x*fixed,event.y*fixed],[hero.actor,false,"recipient-captured",hero.x,hero.y]);
 assert.equal(event.effect.attachment,"overhead");
 assert.equal(event.effect.model,data.combatFeedback.bounty.effect.model);
}

for(const easy of [false,true])for(const pet of [false,true])test("player kill easy="+easy+" pet="+pet,()=>{
 const match=fixture(easy);
 gather(match,[0,1]);
 const killer=pet?match.spawnSummoned(match.hero(0),data.creeps.sentinel.melee,[-960,832],{controllable:true}):match.hero(0);
 hit(match,2,1,300);hit(match,4,1,0);hit(match,killer,1,undefined,[0]);
 const nearby=40+7;
 earned(match,0,359+nearby);earned(match,2,0);earned(match,4,0);
 assert.deepEqual([0,2,4].map(actor=>match.hero(actor).xp),[100+20,0,0]);
 assert.equal(match.hero(0).kills,1);
 assert.equal(match.hero(0).skillState.streak,1);
 assert.equal(match.firstBloodClaimed,true);
 assert.deepEqual(match.factionGold,[0,0]);
 assert.deepEqual(match.factionKills,[1,0]);
 assert.deepEqual(match.events.filter(e=>e.kind==="assist").map(e=>e.source),[3,5]);
 const awards=match.events.filter(e=>e.kind==="bountyGold");
 assert.deepEqual(awards.map(e=>[e.reason,e.gold,e.target]),[["nearby",nearby,1],["heroKill",209,2],["firstBlood",150,1]]);
 checkNearby(awards[0],match.hero(0),nearby);
 assert(awards.every(e=>e.effect.model===data.combatFeedback.bounty.effect.model));
 assert(awards.every(e=>e.audienceActor===0&&e.observers===false&&e.recipient===1));
 const copy=restore(match);
 for(const game of [match,copy]){
  hit(game,0,3);earned(game,0,568+nearby);
  assert.equal(game.hero(0).xp,220);
  assert.equal(game.hero(0).level,2);
  assert.equal(game.hero(0).kills,2);
  assert.equal(game.hero(0).skillState.streak,2);
 }
 assert.equal(match.checksum(),copy.checksum());
 return {total:match.hero(0).gold-12000,nearby,xp:copy.hero(0).xp,checksum:copy.checksum()};
});

for(const team of [0,1])for(const count of [0,1,2,3])test("army team="+team+" helpers="+count,()=>{
 const match=fixture(team===1);
 const seats=[team,team+2,team+4],victim=1-team;
 gather(match,[seats[2],victim]);
 for(const actor of seats.slice(0,count)){
  hit(match,actor,victim,0);
  hit(match,actor,victim,100);
 }
 const copy=restore(match);
 for(const game of [match,copy]){
  const attacker=army(game,team,team===1);
  hit(game,attacker,victim,undefined,[seats[2]]);
  const awards=game.events.filter(e=>e.kind==="bountyGold");
  checkNearby(awards[0],game.hero(seats[2]),40+7);
  const expected=count===1?[["heroKill",209,seats[0]],["firstBlood",150,seats[0]]]:[
   ...seats.slice(0,count||3).map(actor=>["armyShare",Math.floor(209/(count||3)),actor]),
   ...seats.slice(0,count).map(actor=>["firstBlood",Math.floor(150/count),actor])
  ];
  assert.deepEqual(awards.slice(1).map(e=>[e.reason,e.gold,e.audienceActor]),expected);
  assert.equal(game.factionGold[team],count===1?0:209);
  assert.equal(game.factionKills[team],1);
  assert.equal(game.firstBloodClaimed,count>0);
  assert.equal(game.events.filter(e=>e.kind==="skillSound"&&e.key==="firstBlood").length,Number(count>0));
  for(const [i,actor]of seats.entries()){
   const hero=game.hero(actor);
   const gold=!count?69:i<count?Math.floor(209/count)+Math.floor(150/count):0;
   earned(game,actor,gold+(i===2?47:0));
   assert.equal(hero.xp,i===2?120:0);
   assert.equal(hero.kills,Number(i===0&&count===1));
   assert.equal(hero.assists,Number(count>1&&i<count));
   assert.equal(game.recentHeroDamage.filter(record=>record[1]===actor).length,i>=count?0:count===1?2:1);
  }
  assert.deepEqual(game.events.filter(e=>e.kind==="assist").map(e=>e.source),count>1?seats.slice(0,count).map(actor=>actor+1):[]);
  assert.equal(game.recentHeroDamage.length,2*count+1);
 }
 assert.equal(match.checksum(),copy.checksum());
 const resumed=restore(match);
 assert(!resumed.events.length);
 return {gold:match.factionGold,nearbyActor:seats[2],awards:match.events.filter(e=>e.kind==="bountyGold").map(e=>[e.reason,e.gold,e.audienceActor]),checksum:match.checksum()};
});

for(const age of [299,300,301])test("expiry frame "+age,()=>{
 const match=fixture();
 hit(match,2,1,0);
 match.advance(age);
 const before=match.hero(2).gold;
 hit(match,army(match,0),1);
 assert.equal(match.hero(2).kills,Number(age<300));
 assert.equal(match.hero(2).gold-before,age<300?359:69);
 return {age};
});

for(const intervening of [199,200])test("global history "+intervening,()=>{
 const match=fixture();
 hit(match,2,1,0);
 for(let i=0;i<intervening;i++)hit(match,army(match,1),0,0);
 hit(match,army(match,0),1);
 assert.equal(match.recentHeroDamage.length,201);
 assert.equal(match.hero(2).kills,Number(intervening===199));
 assert.equal(match.factionGold[0],intervening===199?0:209);
});

test("assist consumes only newest record and survives buyback",()=>{
 const match=fixture();
 hit(match,2,1,1);hit(match,2,1,1);hit(match,4,1,1);hit(match,0,1);
 assert.equal(match.hero(2).assists,1);
 assert.equal(match.hero(4).assists,1);
 assert.equal(match.recentHeroDamage[0][1],2);
 assert.equal(match.recentHeroDamage[1][1],-1);
 const copy=restore(match);
 for(const game of [match,copy]){
  send(game,1,"buyback");game.advance();assert(game.hero(1).hp>0);
  hit(game,0,1);
  assert.equal(game.hero(2).assists,2);
  assert.equal(game.hero(4).assists,1);
 }
 assert.equal(match.checksum(),copy.checksum());
});

for(const repeat of [false,true])test("army first blood reads remaining history, one repeated hit="+repeat,()=>{
 const match=fixture();
 if(repeat)hit(match,2,1,1);
 hit(match,2,1,100);hit(match,4,1,100);
 hit(match,2,2);
 const dead=match.hero(2),before=dead.gold;
 const copy=restore(match);
 for(const game of [match,copy]){
  hit(game,army(game,0),1);
  assert.equal(game.hero(2).gold-before,repeat?254:104);
  assert.equal(game.hero(2).assists,1);
  earned(game,4,104);
  assert.equal(game.factionGold[0],209);
  assert.equal(game.firstBloodClaimed,repeat);
  assert.equal(game.events.filter(e=>e.kind==="skillSound"&&e.key==="firstBlood").length,Number(repeat));
  const events=game.events.filter(event=>event.kind==="bountyGold");
  assert.deepEqual(events.map(e=>e.reason),repeat?["armyShare","armyShare","firstBlood"]:["armyShare","armyShare"]);
  assert(events.filter(e=>e.recipient===dead.id).every(e=>e.effect&&!e.effect.model));
  assert.equal(game.recentHeroDamage.filter(record=>record[1]===2&&record[2]===1).length,Number(repeat));
  hit(game,0,3);
  earned(game,0,repeat?209:359);
  assert.equal(game.firstBloodClaimed,true);
 }
 assert.equal(match.checksum(),copy.checksum());
});

for(const [streak,total]of [[2,290],[3,350],[4,410],[9,710],[10,770],[11,770]])test("level ten victim streak "+streak,()=>{
 const match=fixture();
 const victim=match.hero(1);
 victim.level=10;victim.skillState.streak=streak;
 match.updateVitals(victim);
 hit(match,0,3);
 const copy=restore(match);
 const before=copy.hero(0).gold;
 hit(copy,0,1);
 assert.equal(copy.hero(0).gold-before,total);
 assert.equal(copy.hero(0).xp,100+800);
 assert.equal(copy.hero(1).skillState.streak,0);
 return {total};
});

for(const cause of ["enemy-army","ally","self","neutral"])test("streak after "+cause,()=>{
 const original=fixture(),results=[];
 for(const match of cause==="enemy-army"?[original,restore(original)]:[original]){
  const shared=match!==original,nearby=shared?[1,3,5]:[];
  if(shared)gather(match,[0,1,2,3,4,5]);
  for(const target of [0,2,4])hit(match,1,target,undefined,nearby);
  const victim=match.hero(1);
  assert.equal(victim.skillState.streak,3);
  assert.equal(victim.skillState.bestStreak,3);
  assert.equal(victim.level,shared?1:2);
  assert.deepEqual([1,3,5].map(actor=>match.hero(actor).xp),shared?[129,129,129]:[300,0,0]);
  for(const actor of [1,3,5])earned(match,actor,(actor===1?3*209+150:0)+(shared?3*25:0));
  const awards=match.events.filter(e=>e.reason==="nearby"&&e.kind==="bountyGold");
  assert.equal(awards.length,shared?9:0);
  for(const event of awards)checkNearby(event,match.hero(event.audienceActor),25);
  const source=cause==="ally"?3:cause==="self"?1:cause==="neutral"?[...match.units.values()].find(unit=>unit.kind==="roshan"):army(match,0);
  assert.notEqual(source,undefined);
  hit(match,source,1);
  assert.equal(victim.skillState.streak,cause==="enemy-army"?0:3);
  assert.equal(victim.skillState.bestStreak,3);
  assert.equal(match.factionKills[0],Number(cause==="enemy-army"));
  assert.equal(match.factionGold[0],cause==="enemy-army"?(shared?269:278):0);
  assert.equal(match.hero(3).denies,Number(cause==="ally"));
  results.push({shared,level:victim.level,xp:victim.xp,armyGold:match.factionGold[0]});
 }
 return {results};
});

for(const delay of [359,360])test("multi-kill window "+delay,()=>{
 const match=fixture();
 hit(match,0,1);
 match.advance(delay);
 const copy=restore(match);
 hit(copy,0,3);
 assert.equal(copy.hero(0).skillState.streak,2);
 assert.equal(copy.hero(0).skillState.multiKill,delay===359?2:1);
});

for(const kind of ["aegis","skeletonKing"])test("intercepted death "+kind,()=>{
 const match=fixture(false,kind==="aegis"?roster:roster.map((key,actor)=>actor===1?kind:key));
 const hero=match.hero(1);
 if(kind==="aegis"){
  hero.inventory[0]=match.itemRules.newEntry(data.roshan.aegis.itemId,0);
  match.syncInventory(hero);
 }else{
  hero.level=6;match.updateVitals(hero);hero.mana=hero.maxMana;
  send(match,1,"learn",3);match.advance();
  assert.equal(hero.skills[3],1);
 }
 gather(match,[0,1]);
 hit(match,2,1,100);hit(match,0,1,undefined,[0]);
 assert.equal(hero.deaths,0);
 assert.equal(match.firstBloodClaimed,false);
 assert(!match.events.some(e=>e.kind==="skillSound"&&e.key==="firstBlood"));
 assert.deepEqual(match.factionKills,[0,0]);
 assert.equal(match.hero(0).kills,0);
 assert.equal(match.hero(2).assists,0);
 earned(match,0,0);
 assert.equal(match.hero(0).xp,0);
 assert(!match.events.some(event=>event.kind==="bountyGold"));
});

test("unpicked recipients can reconnect and then buy a hero",()=>{
 const match=DotaMatch.open(grid,data,"duel",{playerTeams:teams,selection:"ap"});
 match.advance(300);
 for(const actor of [0,1])send(match,actor,"pick",heroes.indexOf(roster[actor]));
 match.advance();
 const before=openingGold(match,2);
 hit(match,army(match,0,true),1);
 assert.equal(openingGold(match,2)-before,69);
 assert.equal(match.firstBloodClaimed,false);
 assert(!match.events.some(e=>e.kind==="skillSound"&&e.key==="firstBlood"));
 const copy=restore(match);
 for(const game of [match,copy]){
  send(game,2,"pick",heroes.indexOf(roster[2]));game.advance();
  assert.equal(game.hero(2).gold,before+69-data.rules.setupModes.gold.price);
  assert.equal(reliable(game.hero(2)),69);
 }
 assert.equal(match.checksum(),copy.checksum());
 match.reset();
 assert.equal(match.firstBloodClaimed,false);
 assert(!match.events.some(e=>e.kind==="skillSound"&&e.key==="firstBlood"));
 assert.deepEqual(match.factionGold,[0,0]);
 assert.deepEqual(match.factionKills,[0,0]);
 assert.deepEqual(match.recentHeroDamage,[]);
});

report.passed=report.cases.length===35&&report.failures.length===0&&report.largest<=20;
await writeFile(new URL("match.json",out),JSON.stringify(report,null,2));
console.log(JSON.stringify({...report,cases:report.cases.length,failures:report.failures.slice(0,3)}));
assert(report.passed);
