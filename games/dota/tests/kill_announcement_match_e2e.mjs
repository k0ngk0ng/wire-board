import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {audienceAllows}from "../web/audience.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/tp-62/announcer/",base);
await mkdir(out,{recursive:true});
const read=file=>readFile(new URL("assets/"+file,base));
const data=JSON.parse(await read("combat.json")),manifest=JSON.parse(await read("manifest.json"));
const grid=new Uint8Array(await read(manifest.assets["dota-pathing.bin"].file));
const report={passed:false,ruleVersion,events:[],cases:[],frames:0,restores:0};
const multi=["doubleKill","tripleKill","ultraKill","rampage"];
const streak=["killingSpree","dominating","megaKill","unstoppable","wickedSick","monsterKill","godLike","holyShit"];
const all=["firstBlood",...multi,...streak,"ownage"];
function fixture(){
 const m=new DotaMatch(grid,data,"duel",{playerTeams:[1,0,0,1,0,0,0]});
 for(const [actor,key]of ["sven","sniper","axe","lina","lion","lich","ursa"].entries()){
  const op=decodeOperation(encodeOperation({actor,type:"pick",arg:heroes.indexOf(key),frame:1,sequence:1}));
  assert(m.apply(op));
 }
 m.advance();
 for(const u of m.units.values()){
  m.clearOrder(u);
  Object.assign(u,{idleAggro:false,nextAttack:999999,order:{type:"hold"}});
 }
 return m;
}
function restore(m){
 const copy=new DotaMatch(grid,data,"duel");
 copy.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.equal(copy.checksum(),m.checksum());
 assert.deepEqual(copy.events,[]);
 report.restores++;
 return copy;
}
function kill(m,actor,victim){
 const hero=m.hero(victim);
 assert(hero.hp>0);
 m.damage(m.hero(actor),hero,hero.hp*10,"pure");
 assert.equal(hero.hp,0);
}
function announcements(m,after=0){
 return m.events.filter(e=>e.n>after&&e.kind==="skillSound"&&all.includes(e.key));
}
function expect(events,keys,frame){
 assert.deepEqual(events.map(e=>e.key),keys);
 for(const e of events){
  assert.equal(e.global,true);
  assert.equal(e.frame,frame);
  assert.equal(audienceAllows(e,0,1),true);
  assert.equal(audienceAllows(e,1,0),e.key!=="ownage");
  assert.equal(audienceAllows(e,-1,-1,true),e.key!=="ownage");
  report.events.push(e);
 }
}
function delayed(m,keys){
 const before=m.eventId,copy=restore(m);
 for(let i=0;i<30;i++){
  m.advance();
  copy.advance();
  report.frames++;
  assert.equal(copy.checksum(),m.checksum());
  if(i<29)assert.deepEqual(announcements(m,before),[]);
 }
 assert.deepEqual(announcements(copy,before),announcements(m,before));
 expect(announcements(m,before),keys,m.frame);
 const recovered=restore(m);
 recovered.advance(2);
 assert.deepEqual(announcements(recovered),[]);
}
try{
 const m=fixture();
 for(let n=1;n<=11;n++){
  const before=m.eventId;
  kill(m,0,1);
  const awards=m.events.filter(e=>e.n>before&&e.reason==="firstBlood");
  assert.deepEqual(awards.map(e=>[e.gold,e.audienceActor]),n===1?[[150,0]]:[]);
  expect(announcements(m,before),n===1?["firstBlood"]:n<3?[]:[streak[Math.min(7,n-3)]],m.frame);
  if(n===2){
   const copy=restore(m),hash=copy.checksum();
   copy.killAnnouncements.pending[0].at++;
   assert.notEqual(copy.checksum(),hash);
   copy.killAnnouncements.pending[0].at--;
   copy.killAnnouncements.teamKills[1]++;
   assert.notEqual(copy.checksum(),hash);
  }
  delayed(m,[...n>=5?["ownage"]:[],...n>=2?[multi[Math.min(3,n-2)]]:[]]);
  const deadline=m.hero(1).respawn+10;
  while(!m.hero(1).hp&&m.frame<deadline)m.advance();
  assert(m.hero(1).hp>0);
 }
 assert.equal(m.hero(0).kills,11);
 kill(m,1,0);
 assert.equal(m.hero(0).skillState.streak,0);
 assert.deepEqual(m.killAnnouncements.teamKills,[1,0]);
 report.cases.push("first-through-eleven-repeated-kills-with-real-respawns-and-termination");
 const burst=fixture();
 for(const actor of [1,2,4,5,6])kill(burst,0,actor);
 expect(announcements(burst),["firstBlood",...streak.slice(0,3)],burst.frame);
 delayed(burst,["doubleKill","tripleKill","ultraKill","ownage","rampage"]);
 report.cases.push("simultaneous-overlapping-queues-and-audience");
 for(const wait of [359,360,361]){
  const match=fixture();
  kill(match,0,1);
  match.advance(wait);
  kill(match,0,2);
  delayed(match,wait<360?["doubleKill"]:[]);
 }
 report.cases.push("18000ms-boundary");
 const denials=fixture();
 kill(denials,3,0);
 kill(denials,2,2);
 assert.equal(denials.firstBloodClaimed,false);
 assert.deepEqual(announcements(denials),[]);
 kill(denials,3,1);
 expect(announcements(denials),["firstBlood"],denials.frame);
 kill(denials,3,6);
 denials.reset();
 assert.deepEqual(denials.killAnnouncements,{pending:[],teamKills:[0,0]});
 report.cases.push("denies-suicide-then-kill-and-new-game-reset");
 report.passed=true;
}finally{
 await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({...report,events:report.events.length}));
