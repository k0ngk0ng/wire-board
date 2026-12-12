import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {openingGold}from "../shared/opening.mjs";
import {TopPanel}from "../web/top-panel.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const output=new URL("validation/faction-rewards/match/",base);
await mkdir(output,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const report={passed:false,ruleVersion,combatSha256:createHash("sha256").update(raw).digest("hex"),cases:[],failed:[],commands:0,maxBytes:0};
const teams=[1,0,1,0],keys=["sniper","sven","lina","lion"];
function game(easy=false){
 return new DotaMatch(grid,data,"duel",{playerTeams:teams,easy});
}

function send(m,actor){
 const bytes=encodeOperation({type:"pick",actor,frame:m.frame+1,sequence:m.sequences[actor]+1,arg:heroes.indexOf(keys[actor])});
 report.commands++;
 report.maxBytes=Math.max(report.maxBytes,bytes.byteLength);
 assert(m.apply(decodeOperation(bytes)));
}

function fixture(easy=false){
 const match=game(easy);
 for(let actor=0;actor<teams.length;actor++)send(match,actor);
 match.advance();
 assert.equal(match.phase,"playing");
 return match;
}

function test(name,fn){
 try{report.cases.push({name,...fn()});}
 catch(error){report.failed.push({name,error:error.stack});}
}

function kill(match,source,unit){
 unit.invulnerable=false;
 unit.hp=100;
 match.damage(source,unit,50000,"pure");
 assert.equal(unit.hp,0);
 assert(unit.deathNotified);
}

const player=(match,side)=>match.players.find(hero=>hero?.team===side);
const army=(match,side)=>[...match.units.values()].find(unit=>unit.kind==="creep"&&unit.team===side&&unit.role==="melee");
const ledger=match=>match.players.map(hero=>[hero.gold,hero.skillState.buyback?.reliableGold??0]);

test("replay real lane combat, two owners and no added commands",()=>{
 const m=fixture();
 assert.deepEqual(m.factionGold,[0,0]);
 assert.deepEqual(m.factionKills,[0,0]);
 assert.equal(m.firstBloodClaimed,false);
 m.advance(1700);
 const saved=m.checkpoint(),second=game();
 second.restore(JSON.parse(JSON.stringify(saved)));
 assert.deepEqual(second.factionGold,m.factionGold);
 const deaths=[];
 for(let i=0;i<1650;i++){
  const start=m.eventId,before=[...m.factionGold];
  m.advance();second.advance();
  if(i%80===0)assert.equal(m.checksum(),second.checksum());
  assert.deepEqual(m.factionGold,second.factionGold);
  for(const event of m.events)if(event.n>start&&event.kind==="death"&&event.creditHero===0)deaths.push([m.frame,event.source,event.target,...before,...m.factionGold]);
 }
 assert(deaths.length>12);
 assert(m.factionGold.every(value=>value>0));
 assert.equal(m.checksum(),second.checksum());
 assert.deepEqual(m.bountyState,second.bountyState);
 const result={deaths:deaths.length,frames:1650,balances:m.factionGold,checksum:m.checksum()};
 const replay=m.checkpoint();
 for(const mutate of [s=>s.factionGold[0]++,s=>s.factionGold[1]++,s=>s.factionKills[0]++,s=>s.firstBloodClaimed=!s.firstBloodClaimed,s=>s.bountyState.value^=1,s=>s.bountyState.offsets^=4]){
  second.restore(replay);
  mutate(second);
  assert.notEqual(m.checksum(),second.checksum());
 }
 m.reset();
 assert.deepEqual(m.factionGold,[0,0]);
 assert.deepEqual(m.factionKills,[0,0]);
 assert.notDeepEqual(m.bountyState,second.bountyState);
 return result;
});

for(const easy of [false,true]){
 for(const method of ["hero","army","deny"])test("all original structures "+method+" easy="+easy,()=>{
  const match=fixture(easy),initial=match.checkpoint();
  let checked=0;
  for(const [idx,def]of match.buildings.entries()){
   if(def.role==="fountain"||def.role==="ancient")continue;
   match.restore(initial);
   const unit=match.structures[idx],side=1-unit.team;
   const source=method==="army"?army(match,side):player(match,method==="deny"?unit.team:side);
   const teammates=match.players.filter(hero=>hero.team===side);
   teammates.at(-1).hp=0;
   teammates[0].skillState.buyback={reliableGold:0,goldLimit:teammates[0].gold,incomeUntil:match.frame+50};
   const before=ledger(match),seed=match.seed;
   kill(match,source,unit);
   const dice=data.factionRewards.bountyByType[def.type];
   const feedback=match.events.filter(row=>row.kind==="bountyGold"&&row.target===unit.id);
   const extra=method==="army"?match.factionGold[side]:method==="deny"?0:feedback[0]?.gold??0;
   assert.equal(match.seed,seed);
   assert.equal(feedback.length,Number(method==="hero"&&def.bountyMax>0));
   if(method!=="deny")assert(extra>=dice.base+dice.count&&extra<=dice.base+dice.sides*dice.count);
   const share=unit.role==="tower"?[0,160,200,240,280][unit.tier]/(method==="deny"?2:1):unit.role==="barracks"?unit.barracksKind==="ranged"?100:175:0;
   for(const hero of match.players){
    const amount=hero.team===side?share:0;
    const own=hero===source?extra:0;
    assert.equal(hero.gold-before[hero.actor][0],amount+own,def.id);
    assert.equal((hero.skillState.buyback?.reliableGold??0)-before[hero.actor][1],amount);
   }
   assert.equal(teammates[0].skillState.buyback.goldLimit,before[teammates[0].actor][0]+share);
   assert.equal(match.factionGold[unit.team],0);
   assert.equal(match.factionGold[side],method==="army"?extra:0);
   const at=match.checksum();
   assert.equal(match.death(source,unit),false);
   assert.equal(match.checksum(),at);
   checked++;
  }
  assert.equal(checked,64);
  return {checked};
 });
}

test("pending reliable team award survives before pick and checkpoint",()=>{
 const m=DotaMatch.open(grid,data,"duel",{playerTeams:teams,selection:"ap",preparationSeconds:30});
 m.advance(300);
 send(m,0);send(m,1);m.advance();
 const before=openingGold(m,3);
 const tower=m.structures.find(unit=>unit.team===1&&unit.tier===3);
 kill(m,m.hero(1),tower);
 assert.equal(openingGold(m,3),before+240);
 const second=game();
 second.restore(m.checkpoint());
 assert.equal(second.checksum(),m.checksum());
 for(const match of [m,second]){
  send(match,3);match.advance();
  assert.equal(match.hero(3).gold,before+240-250);
  assert.equal(match.hero(3).skillState.buyback.reliableGold,240);
 }
 assert.equal(second.checksum(),m.checksum());
 return {before,after:m.hero(3).gold};
});

test("two army factions, no reward illusions, soldier denies and normal last hits",()=>{
 const m=fixture();
 const snapshot=m.checkpoint();
 let cases=0;
 for(const side of [0,1])for(const role of ["melee","ranged"])for(const method of ["tower","creep","player","controlled","denied","illusion","removed"]){
  m.restore(snapshot);
  const unit=[...m.units.values()].find(creep=>creep.kind==="creep"&&creep.team!==side&&creep.role===role);
  const hero=player(m,side);
  const shooter=method==="tower"?m.structures.find(tower=>tower.role==="tower"&&tower.team===side):method==="player"?hero:army(m,method==="denied"?1-side:side);
  if(method==="controlled")Object.assign(shooter,{ownerHeroId:hero.id,ownerActor:hero.actor});
  if(method==="illusion")unit.illusion=true;
  const state=structuredClone(m.bountyState),gold=hero.gold,seed=m.seed;
  if(method==="removed")m.killNoReward(shooter,unit,"fixture");
  else kill(m,shooter,unit);
  const playerHit=method==="player"||method==="controlled";
  const teamHit=method==="tower"||method==="creep";
  assert.equal(m.factionGold[1-side],0);
  assert.equal(m.seed,seed);
  if(teamHit||playerHit){
   const dice=data.factionRewards.bountyByType[m.blueprint(unit).id];
   const gain=playerHit?hero.gold-gold:m.factionGold[side];
   assert(gain>=dice.base+dice.count&&gain<=dice.base+dice.count*dice.sides);
   assert.notDeepEqual(state,m.bountyState);
  }else assert.deepEqual(state,m.bountyState);
  if(!playerHit)assert.equal(hero.gold,gold);
  if(!teamHit)assert.equal(m.factionGold[side],0);
  assert.equal(hero.lastHits,Number(playerHit));
  cases++;
 }
 return {cases};
});

test("army earns hero bounty without personal kill, shared team score",()=>{
 const m=fixture();
 const victim=player(m,1);
 kill(m,army(m,0),victim);
 assert.deepEqual(m.factionGold,[209,0]);
 assert.deepEqual(m.factionKills,[1,0]);
 assert(!m.firstBloodClaimed);
 assert.equal(m.players.reduce((n,p)=>n+p.kills,0),0);
 const panel=TopPanel.view(m,1,true);
 assert.equal(panel.teams[0].kills,1);
 assert.equal(panel.teams[1].deaths,1);
 return {kills:m.factionKills};
});

test("neutral bounty to correct faction separate from Roshan team award",()=>{
 const m=fixture();
 m.advance(750);
 const saved=m.checkpoint();
 for(const kind of ["neutral","roshan"])for(const owner of ["hero","tower"]){
  m.restore(saved);
  const victim=[...m.units.values()].find(u=>u.kind===kind&&u.hp>0);
  const hero=m.hero(1),teammate=m.hero(3),wallet=hero.gold,allyGold=teammate.gold;
  const initialGold=m.factionGold[hero.team];
  const source=owner==="hero"?hero:m.structures.find(unit=>unit.role==="tower"&&unit.team===hero.team);
  const def=m.blueprint(victim);
  const dice=data.factionRewards.bountyByType[def.id];
  const team=kind==="roshan"?data.roshan.teamGold:0;
  kill(m,source,victim);
  const gain=owner==="hero"?hero.gold-wallet-team:m.factionGold[hero.team]-initialGold;
  assert(gain>=dice.base+dice.count&&gain<=dice.base+dice.count*dice.sides);
  assert.equal(teammate.gold-allyGold,team);
  if(owner==="tower")assert.equal(hero.gold-wallet,team);
  else assert.equal(m.factionGold[hero.team],initialGold);
 }
 return {cases:4};
});

assert(report.maxBytes<=20);
report.passed=report.failed.length===0;
await writeFile(new URL("result.json",output),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({...report,failed:report.failed.map(value=>[value.name,value.error.split("\n").slice(0,3)])}));
assert(report.passed);
