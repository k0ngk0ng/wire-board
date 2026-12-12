import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/top-panel/",base);
const candidate=process.argv.includes("--candidate");
await mkdir(out,{recursive:true});
const report={passed:false,candidate,ruleVersion,browserObserved:false,operations:0,maxBytes:0,cases:[],samples:{}};
try{
 const {TopPanel}=await import("../web/top-panel.mjs");
 const bytes=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(bytes);
 report.combatSha256=createHash("sha256").update(bytes).digest("hex");
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 if(candidate)data.topPanel=JSON.parse(await readFile(new URL("data.json",out)));
 assert(data.topPanel,"Missing registered top panel");
 if(!candidate){
  const board=data.topPanel.board;
  assert.deepEqual(board.columns,[216,40,40,26,26,26,50],"Stale P7O and NVI column data");
  for(const path of [...data.topPanel.icons.map(row=>row.path),board.border,board.background,board.up,board.down])assert(manifest.assets[path],path);
 }
 const playerTeams=[0,0,0,0,0,1,1,1,1,1];
 const game=new DotaMatch(grid,data,"duel",{playerTeams});
 const read=(name,actor=1,expanded=false)=>{
  const snapshot=TopPanel.view(game,actor,expanded);
  report.samples[name]=snapshot;
  return snapshot;
 };
 function send(actor,type,fields,match=game){
  const packet=encodeOperation({actor,type,...fields,sequence:match.sequences[actor]+1,frame:match.frame+1});
  assert(match.apply(decodeOperation(packet)));
  report.operations++;report.maxBytes=Math.max(report.maxBytes,packet.byteLength);
  match.advance();
 }
 {
  const {hasScoreboard,openingGold,openingSeconds}=await import("../shared/opening.mjs");
  const timed=DotaMatch.open(grid,data,"duel",{selection:"ap",preparationSeconds:0});
  assert(timed.draft?.opening);
  function sample(name,actor=0){
   const value=TopPanel.view(timed,actor,true);
   report.samples[name]=value;
   const clock=openingSeconds(timed);
   assert.deepEqual([value.minutes,value.seconds],[Math.floor(clock/60),clock%60]);
   assert.equal(value.gold,actor<0?null:openingGold(timed,actor));
   assert.equal(value.showBoard,actor>=0&&hasScoreboard(timed));
   if(!value.showBoard)assert.deepEqual([value.title,value.teams],[[],[]]);
   return value;
  }
  assert.equal(sample("AP-initial").gold,4375);
  timed.advance(5);
  const initial=sample("AP-first-clock");
  assert.deepEqual([initial.minutes,initial.seconds],[2,30]);
  timed.advance(295);
  send(0,"pick",{arg:heroes.indexOf("sven")},timed);
  assert.equal(sample("AP-sven").gold,4125);
  assert.equal(sample("AP-other-seat",1).gold,4375);
  sample("AP-observer",-1);
  send(1,"pick",{arg:heroes.indexOf("sniper")},timed);
  assert.equal(timed.phase,"playing");
  const ready=sample("AP-both-picked");
  assert.equal(ready.gold,4125);
  assert.equal(sample("AP-sniper",1).gold,4125);
  assert(ready.minutes>0&&ready.showBoard);
  assert.equal(ready.teams[0].members[0].gold,ready.gold);
  assert.equal(ready.teams[1].members[0].gold,null);
  const restored=new DotaMatch(grid,data,"duel");
  restored.restore(JSON.parse(JSON.stringify(timed.checkpoint())));
  assert.deepEqual(TopPanel.view(restored,0,true),ready);
  report.cases.push("AP-opening-250-manual-selection-balance-and-scoreboard");
  for(const [frame,minutes,remaining]of [[1820,1,0],[1824,1,0],[1825,0,59],[3020,0,0],[3039,0,0],[3040,0,1]]){
   timed.advance(frame-timed.frame);
   const view=sample("AP-clock-"+frame);
   assert.deepEqual([view.minutes,view.seconds],[minutes,remaining]);
  }
  report.cases.push("AP-quarter-second-countdown-and-post-wave-clock");
 }
 {
  const initial=read("initial");
  assert.deepEqual([initial.gold,initial.minutes,initial.seconds,initial.version,initial.showBoard],[4375,0,0,"v6.83d",false]);
  game.advance(40);
  const native=read("original-first-hud");
  assert.deepEqual([native.gold,native.minutes,native.seconds,native.version],[4375,0,14,"v6.83d"]);
  game.advance(270);
  const lobby=read("lobby");
  assert.deepEqual([lobby.minutes,lobby.seconds,lobby.showBoard],[1,30,true]);
  report.cases.push("BW1-U51-half-second-mode-and-IU2-quarter-second-lobby");
 }
 for(const [actor,key]of ["sven","sniper","lich","axe","tiny","zeus","lina","lion","luna","pudge"].entries())send(actor,"pick",{arg:heroes.indexOf(key)});
 assert.equal(game.phase,"playing");
 const hero=game.hero(1),enemy=game.hero(6);
 const start=read("start");
 assert.equal(start.minutes,0);assert.equal(start.seconds,0);
 const shop=game.shops.find(row=>row.stock.includes("I02O"));
 Object.assign(hero,{x:shop.x,y:shop.y,gold:4375});
 send(1,"buy",{target:shop.orderId,arg:game.itemIds.indexOf("I02O")});
 const bought=read("purchase");
 assert.equal(bought.gold,hero.gold);assert(bought.gold<4375);
 assert.notEqual(bought.gold,read("different-seat",0).gold);
 report.cases.push("real-ten-seat-pick-and-encoded-purchase-target-roster");
 for(const [at,minute,second]of [[19,0,0],[20,0,1],[1199,0,59],[1200,1,0],[3300,2,45],[22520,18,46],[119999,99,59],[120000,100,0]]){
  game.frame=game.started+at;
  const view=read("time-"+at);
  assert.deepEqual([view.minutes,view.seconds],[minute,second]);
 }
 report.cases.push("resource-time-separate-unpadded-minutes-and-seconds");
 Object.assign(hero,{gold:4375,kills:6,deaths:7,assists:8,lastHits:123,denies:4});
 hero.skillState.buyback={reliableGold:654};
 enemy.gold=9876;
 hero.cooldowns[3]=game.frame+139;enemy.cooldowns[3]=game.frame+300;
 const local=read("local",1,true);
 assert.equal(local.title.map(part=>part.text).join("")," (6/7/8 - 123/4 - 654 )");
 assert.equal(local.title.find(part=>part.text==="654").color,"#ffdc00");
 assert.equal(local.teams.length,2);assert(local.teams.every(team=>team.members.length===5));
 const mine=local.teams[0].members[1],theirs=local.teams[1].members[1];
 assert.equal(mine.gold,hero.gold);assert.equal(mine.cooldown,6);
 assert.equal(mine.color,"#1ce6b9");
 assert.equal(theirs.color,"#959697");
 assert.equal(theirs.gold,null);assert.equal(theirs.cooldown,null);
 assert(!JSON.stringify(local).includes("9876"));
 const opposite=read("opposite",6,true);
 assert.equal(opposite.teams[0].members[1].gold,null);
 assert.equal(opposite.teams[1].members[1].gold,9876);
 assert.equal(opposite.teams[1].members[1].cooldown,15);
 assert(!read("observer",-1).showBoard);
 report.cases.push("PXO-seat-KDA-creeps-denies-reliable-gold-and-enemy-private-values");
 hero.skillState.buyback.reliableGold=9000;
 assert.equal(read("clamp").title.find(part=>part.color==="#ffdc00").text,"4375");
 Object.assign(game.hero(4),{hp:0,respawn:game.frame+79});
 Object.assign(game.hero(5),{hp:0,respawn:game.frame+241});
 const title=read("respawning").title.map(part=>part.text).join("");
 assert(title.includes("[Enemy: 12 ]")&&title.includes("[Allied: 03 ]")&&title.indexOf("Enemy:")<title.indexOf("Allied:"));
 assert(read("opposing-respawn",6).title.map(part=>part.text).join("").includes("[Enemy: 03 ]"));
 game.frame+=60;
 assert(!read("zero-respawn").title.map(part=>part.text).join("").includes("Allied:"));
 report.cases.push("UD1-reliable-clamp-and-PXO-respawn-team-order");
 const peer=new DotaMatch(grid,data,"duel",{playerTeams});
 peer.restore(JSON.parse(JSON.stringify(game.checkpoint())));
 const checksum=peer.checksum();
 for(const actor of [-1,0,1,4,5,6,9]){
  assert.deepEqual(TopPanel.view(game,actor,true),TopPanel.view(peer,actor,true));
  assert.equal(peer.checksum(),checksum);
 }
 report.cases.push("restored-view-identical-and-side-effect-free");
 report.passed=true;
}finally{
 await writeFile(new URL(candidate?"candidate.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,operations:report.operations,maxBytes:report.maxBytes}));
