import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {decodeOperation,encodeOperation}from "../shared/movement.mjs";
import {fixed}from "../shared/navigation.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/nearby-rewards/match/",base);
await mkdir(out,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
const assets=JSON.parse(await readFile(new URL("assets/manifest.json",base))).assets;
const grid=new Uint8Array(await readFile(new URL("assets/"+assets["dota-pathing.bin"].file,base)));
const report={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),ops:0,maxBytes:0,replays:0,cases:[],failed:[]};
const roster=["sven","sniper","lina","lion","lich","axe","luna","zeus","ursa","windrunner"];
function test(name,task){
 try{report.cases.push({name,...task()});}
 catch(error){report.failed.push({name,error:error.stack});}
}
function fixture(count=4,easy=false,key="sven"){
 const match=new DotaMatch(grid,data,"duel",{playerTeams:Array.from({length:count},(_,i)=>i%2),easy});
 for(let actor=0;actor<count;actor++){
  const bytes=encodeOperation({type:"pick",actor,frame:1,sequence:1,arg:heroes.indexOf(actor===0?key:roster[actor])});
  assert(match.apply(decodeOperation(bytes)));
  report.ops++;
  report.maxBytes=Math.max(report.maxBytes,bytes.byteLength);
 }
 match.advance();
 assert.equal(match.phase,"playing");
 for(const unit of match.units.values()){
  Object.assign(unit,{idleAggro:false,nextAttack:100000,order:{type:"hold"}});
  if(unit.kind==="hero")Object.assign(unit,worldPoint(3500+unit.actor*100,3200),{gold:1000});
 }
 place(match.hero(1),0);
 return match;
}
function place(unit,x,y=0){Object.assign(unit,worldPoint(-640+x,960+y));}
function grant(m,u,xp){
 m.giveExperience(u,xp,"script");
 assert.equal(u.xp,xp);
}
function kill(m,unit,source=m.hero(0)){
 unit.invulnerable=false;
 m.damage(source,unit,unit.hp+500000,"pure");
 assert.equal(unit.hp,0);
 assert(unit.deathNotified);
}
const sideGold=(m,hero)=>m.events.filter(e=>e.kind==="bountyGold"&&e.reason==="nearby"&&e.recipient===hero.id);
const melee=(m,team=1)=>[...m.units.values()].find(u=>u.kind==="creep"&&u.team===team&&u.role==="melee");
function rewind(m,run){
 const peer=new DotaMatch(grid,data,"duel");
 peer.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.equal(m.checksum(),peer.checksum());
 const before=m.eventId;
 run(m);run(peer);
 assert.equal(m.checksum(),peer.checksum());
 assert.deepEqual(m.events.filter(e=>e.n>before),peer.events);
 const after=new DotaMatch(grid,data,"duel");
 after.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert(!after.events.length);
 assert.equal(after.checksum(),m.checksum());
 report.replays+=2;
}
for(const easy of [false,true]){
 for(const participants of [1,2,3,4,5])test("level 4 shared nearby gold xp "+participants+" easy="+easy,()=>{
  const m=fixture(10,easy);
  grant(m,m.hero(1),900);
  grant(m,m.hero(8),900);
  const near=m.players.filter(h=>h.team===0).slice(0,participants);
  const gold=[0,68,54,40,26,26][participants];
  const perHero=Math.floor(220/participants)+[0,80,60,40,28,20][participants];
  for(const [i,u]of near.entries())place(u,100+i*110);
  const before=m.players.map(h=>h.xp);
  rewind(m,t=>kill(t,t.hero(1)));
  for(const h of m.players){
   assert.equal(h.xp-before[h.actor],near.includes(h)?perHero:0);
   const rewards=sideGold(m,h);
   assert.equal(rewards.length,Number(near.includes(h)));
   if(!near.includes(h))continue;
   assert.equal(rewards[0].gold,gold);
   assert.equal(rewards[0].target,h.id);
   assert.equal(rewards[0].audienceActor,h.actor);
   assert.equal(rewards[0].effect.attachment,"overhead");
   assert.equal(h.gold,1000+gold+(h.actor===0?386:0));
   assert.equal(h.skillState.buyback.reliableGold,h.gold-1000);
   assert.equal(h.assists,0);
  }
  return {gold,perHero};
 });
}
for(const [x,expected,other]of [[1300*fixed-1,170,170],[1300*fixed,170,170],[1300*fixed+1,390,170],[1325*fixed-1,390,170],[1325*fixed,390,170],[1325*fixed+1,220,300]])test("fixed distance "+x,()=>{
 const m=fixture(),owner=m.hero(0),victim=m.hero(1),helper=m.hero(2);
 grant(m,owner,900);grant(m,victim,900);
 place(owner,0);owner.x+=x;place(helper,795,1060);
 rewind(m,t=>kill(t,t.hero(1)));
 assert.equal(owner.xp-900,expected);
 assert.equal(helper.xp,other);
 assert.equal(sideGold(m,helper)[0].gold,other===300?68:54);
 assert.equal(sideGold(m,owner).length,Number(x<=1325*fixed));
 return {expected,other};
});

test("all RUI levels via owner at distance with local summon",()=>{
 const m=fixture(2);
 const stock=m.checkpoint();
 const amounts=[100,120,160,220,300,400,500,600,700,800,900,1000,1100,1200,1300,1400,1500,1600,1700,1800,1900,2000,2100,2200,2300];
 for(const [index,xp]of amounts.entries()){
  m.restore(stock);
  const victim=m.hero(1),hero=m.hero(0);
  victim.level=index+1;
  const source=m.spawnSummoned(hero,data.summonedUnits.n00H,[-500,960],{durationMs:120000});
  kill(m,victim,source);
  assert.equal(hero.xp,xp);
  assert.deepEqual(sideGold(m,hero),[]);
 }
 return {amounts};
});

test("nearby ownership and cash snapshot before first blood, streak and gold loss",()=>{
 const m=fixture(),killer=m.hero(0),victim=m.hero(1),ally=m.hero(2);
 grant(m,victim,6000);
 grant(m,killer,1999);
 place(killer,500);place(ally,700);
 victim.inventory[0]=m.itemRules.newEntry("I02O",0);
 victim.inventory[1]=m.itemRules.newEntry("I05G",0);
 victim.inventory[1].charges=1;
 victim.gold=2402;
 victim.skillState.streak=6;
 m.syncInventory(victim);
 const gold=30+6*11+Math.floor(3002*.05),experience=15*11+690+Math.floor(900/2);
 rewind(m,t=>kill(t,t.hero(1)));
 assert.equal(killer.xp-1999,experience);
 assert.equal(ally.xp,experience);
 assert.equal(ally.gold,1000+gold);
 assert.equal(killer.gold,1000+gold+200+9*11+240+150);
 assert.deepEqual(m.events.filter(e=>e.kind==="bountyGold").map(e=>e.reason),["nearby","nearby","heroKill","firstBlood"]);
 return {experience,gold};
});

test("small lead, clamp and rounding thresholds use pre-award values",()=>{
 const m=fixture(2);
 const saved=m.checkpoint();
 const rows=[];
 for(const [own,enemy,correction]of [[999,999,0],[999,1000,0],[999,1001,0],[999,1100,5],[999,1500,37],[999,1999,99],[999,2000,100],[999,2001,100],[999,2020,101],[999,2059,102]]){
  m.restore(saved);
  const a=m.hero(0),b=m.hero(1);
  a.gold=own;b.gold=enemy;place(a,700);
  kill(m,b);
  const award=sideGold(m,a)[0].gold;
  assert.equal(award,47+correction);
  assert.equal(a.xp,120);
  rows.push([own,enemy,award]);
 }
 return {rows};
});

test("ordinary neutral, Roshan and lanes share without relying on killer",()=>{
 const m=fixture();
 m.advance(720);
 const saved=m.checkpoint(),witness=[];
 for(const kind of ["neutral","roshan","creep","structure"]){
  m.restore(saved);
  const victim=[...m.units.values()].find(u=>u.hp>0&&u.kind===kind&&(kind==="creep"?u.team===1&&u.role==="ranged":kind==="structure"?u.team===1&&u.role==="tower":true));
  assert(victim);
  const hero=m.hero(0),ally=m.hero(2);
  place(victim,0);place(ally,100);
  if(kind==="neutral"||kind==="roshan")place(m.hero(3),-100);place(m.hero(1),3000);
  const before=m.players.map(h=>h.xp);
  const def=m.blueprint(victim),id=def.type??def.id;
  const share=Math.floor(data.experience.unitByType[id]/(kind==="neutral"||kind==="roshan"?2:1));
  kill(m,victim);
  assert.equal(hero.xp,before[0]);
  assert.equal(ally.xp-before[2],share);
  assert.equal(m.hero(3).xp-before[3],kind==="neutral"||kind==="roshan"?share:0);
  assert.equal(m.hero(1).xp-before[1],0);
  assert(!sideGold(m,ally).length);
  witness.push({id,share});
 }
 return {witness};
});

test("timed, static and non-summoned deaths with actual profiles",()=>{
 const m=fixture();
 const hero=m.hero(0);
 place(hero,-300);
 const rows=[];
 const bear=data.abilities[data.heroes.loneDruid.abilities[0]].bears[0];
 for(const [definition,expected]of [[data.summonedUnits.n00H,100],[data.summonedUnits.o004,7],[data.summonedUnits.o00T,10],[bear,300],[data.summonedUnits.n0F5,0]]){
  const victim=m.spawnSummoned(m.hero(1),definition,[-560,960],definition===bear?{}:{durationMs:20000});
  const xp=hero.xp;
  kill(m,victim);
  assert.equal(hero.xp-xp,expected,definition.id);
  rows.push([definition.id,expected]);
 }
 return {rows};
});

test("suspended double, max-level hero, illusion, blocked ability and death",()=>{
 const m=fixture(10),hero=m.hero(0),dead=m.hero(4);
 for(const h of m.players.filter(h=>h.team===0))place(h,340);
 grant(m,m.hero(2),32400);
 dead.hp=0;
 m.hero(6).nativeAbilities=["A04R"];
 m.hero(8).illusion=true;
 const unit=m.spawnSummoned(hero,data.summonedUnits.N0MM,[-650,960],{});
 unit.xp=0;unit.level=1;unit.hero=true;
 unit.skillState={arcWardenDouble:{xpSuspended:true}};
 kill(m,m.hero(1));
 assert.equal(unit.xp,0);
 assert.equal(m.hero(2).xp,32400);
 assert.equal(dead.xp,0);
 assert.equal(m.hero(6).xp,25);
 assert.equal(m.hero(8).xp,0);
 assert.equal(hero.xp,40);
 assert.equal(sideGold(m,hero)[0].gold,36);
 assert(!sideGold(m,m.hero(6)).length);
 return {share:25,bonus:15};
});

test("physical marker stores one share and forwards once",()=>{
 const m=fixture(4,true),owner=m.hero(0),ally=m.hero(2);
 place(owner,200);place(ally,150);
 owner.inventory[0]=m.itemRules.newEntry("I0BK",0);
 m.syncInventory(owner);
 kill(m,owner,m.hero(1));
 assert(owner.skillState.reactionItems.ghost);
 const victim=melee(m);
 place(victim,0);
 kill(m,victim,ally);
 assert.equal(ally.xp,31);
 assert.equal(owner.xp,0);
 const state=m.checkpoint();
 m.restore(state);
 const hero=m.hero(0);
 hero.hp=hero.maxHp;hero.deathNotified=false;
 m.advance(5);
 assert.equal(hero.xp,31);
 assert(!hero.skillState.reactionItems.ghost);
 m.advance(5);
 assert.equal(hero.xp,31);
 return {xp:hero.xp};
});

test("dead Techies gains one IDO share and stays dead across level",()=>{
 const m=fixture(2,false,"techies"),owner=m.hero(0);
 const source=m.spawnSummoned(owner,data.summonedUnits.n00H,[-490,960],{});
 source.skillState??={};
 source.skillState.techiesWard={slot:3,complete:true};
 place(owner,250);
 owner.hp=0;owner.deathNotified=true;owner.respawn=99999;
 m.hero(1).level=4;
 kill(m,m.hero(1),source);
 assert.equal(owner.xp,220);
 assert.equal(owner.level,2);
 assert.equal(owner.hp,0);
 assert(!sideGold(m,owner).length);
 return {xp:owner.xp};
});

test("ARO sharing includes each real Meepo copy and remains single after transfer",()=>{
 const m=fixture(4,true,"meepo"),hero=m.hero(0),ally=m.hero(2);
 hero.level=8;hero.points=1;
 place(hero,400);place(ally,200);
 assert(m.command({type:"learn",actor:0,arg:3}));
 const clones=[...m.units.values()].filter(u=>u.skillState?.meepoClone);
 assert.equal(clones.length,1);
 const victim=melee(m);
 place(victim,0);
 kill(m,victim,ally);
 assert.equal(ally.xp,20);
 assert.equal(hero.xp,20);
 assert.equal(clones[0].xp,20);
 m.advance(5);
 assert.equal(hero.xp,40);
 assert.equal(clones[0].xp,40);
 assert.equal(ally.xp,20);
 return {shared:hero.xp};
});

test("denied army unit, civilian sacrifice and no-reward cleanup cannot grant hostile XP",()=>{
 const m=fixture();
 const ally=m.hero(0),other=m.hero(1);
 place(ally,100);
 const unit=melee(m);
 place(unit,200);
 kill(m,unit,other);
 assert.equal(ally.xp,31);
 const denied=melee(m,0);
 place(denied,200);
 m.killNoReward(ally,denied,"test-expire");
 assert.equal(other.xp,0);
 const enemy=melee(m,1);
 place(enemy,250);
 const neutral=[...m.units.values()].find(u=>u.kind==="roshan");
 assert(neutral);
 kill(m,enemy,neutral);
 assert.equal(ally.xp,31);
 return {xp:ally.xp};
});

report.passed=!report.failed.length&&report.maxBytes<=20;
await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,replays:report.replays,failed:report.failed.map(x=>x.name),ops:report.ops,maximum:report.maxBytes}));
assert(report.passed);
