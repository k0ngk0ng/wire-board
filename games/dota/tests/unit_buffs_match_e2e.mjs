import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {fixed}from "../shared/navigation.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/unit-panel/buffs/",base);
const sha=raw=>createHash("sha256").update(raw).digest("hex");
const candidate=process.argv.includes("--candidate");
const report={passed:false,candidate,ruleVersion,nativeRuntimeObserved:false,browserRun:false,
 scope:"Actual roster picks, compact casts and item orders with controlled positions, levels, drops, inventory and status boundaries",
 cases:[],failures:[],operations:0,maxOperationBytes:0,replayFrames:0};
await mkdir(out,{recursive:true});
try{
 const {visibleBuffs,buffTitleColor}=await import("../web/unit-buffs.mjs");
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 if(candidate)data.unitBuffs=JSON.parse(await readFile(new URL("data.json",out)));
 const bank=data.unitBuffs.rows,before=sha(JSON.stringify(data.unitBuffs));
 Object.assign(report,{combatSha256:sha(raw),pathingSha256:sha(grid),rows:Object.keys(bank).length});
 const list=(match,unit,actor=unit.actor??0)=>visibleBuffs(match,unit,actor);
 const ids=(match,unit,actor)=>list(match,unit,actor).map(row=>row.id);
 const has=(match,unit,id,actor)=>ids(match,unit,actor).includes(id);
 function run(name,work){
  try{report.cases.push({name,...work()});}
  catch(error){report.failures.push({name,error:error.message.slice(0,400),at:String(error.stack).split("\n").filter(line=>line.includes("unit_buffs_match")).slice(0,2)});}
 }
 function send(match,actor,type,fields={}){
  const bytes=encodeOperation({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields});
  report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);
  assert(bytes.byteLength<=20);
  report.operations++;
  assert(match.apply(decodeOperation(bytes)),type+" acceptance");
  match.advance();
  assert(!match.events.some(event=>event.frame===match.frame&&event.actor===actor&&event.kind==="rejected"),type+" execution "+actor);
 }
 function place(match,unit,x,y=832){
  assert(match.forcePosition(unit,x*fixed,y*fixed));
  match.clearOrder(unit);
  unit.idleAggro=false;
  match.vision.update(match,true);
 }
 function picks(keys,teams){
  const match=new DotaMatch(grid,data,"duel",{playerTeams:teams});
  for(let i=0;i<keys.length;i++)send(match,i,"pick",{arg:heroes.indexOf(keys[i])});
  assert.equal(match.phase,"playing");
  return match;
 }
 function setup(keys=["sven","axe","abaddon"]){
  const match=picks(keys,[1,0,1]);
  for(const [i,hero]of match.players.entries()){
   place(match,hero,[-1120,-800,-1008][i]);
   match.giveExperience(hero,12000);
   hero.hp=hero.maxHp;
   hero.mana=hero.maxMana;
  }
  return {match,hero:match.hero(0),enemy:match.hero(1),ally:match.hero(2)};
 }
 function equip(match,owner,id,slot=0){
  owner.inventory[slot]=match.itemRules.newEntry(id,(match.frame-match.started)*50);
  match.syncInventory(owner);
  match.updateVitals(owner);
 }
 function pickup(match,hero,id){
  const drop={id:match.nextId++,itemId:id,charges:1,x:hero.x+40*fixed,y:hero.y};
  match.drops.push(drop);
  send(match,hero.actor,"pickup",{target:drop.id});
  assert(!match.drops.includes(drop));
 }
 function waitFor(match,check,budget=30){
  for(let i=0;i<budget&&!check();i++)match.advance();
  assert(check(),"condition absent at "+match.frame);
 }
 function replay(match,actor=0){
  const peer=new DotaMatch(grid,data,"duel",{playerTeams:match.playerTeams});
  peer.restore(JSON.parse(JSON.stringify(match.checkpoint())));
  function check(){
   assert.equal(peer.checksum(),match.checksum());
   for(const [i,unit]of match.players.entries())assert.deepEqual(list(peer,peer.hero(i),actor),list(match,unit,actor));
  }
  check();
  return count=>{
   for(let i=0;i<count;i++){
    match.advance();
    peer.advance();
    check();
    report.replayFrames++;
   }
  };
 }
 run("All 112 hero picks, no passive ability inventory shown by default",()=>{
  const picked=[],defaults={};
  for(let start=0;start<heroes.length;start+=10){
   const keys=heroes.slice(start,start+10),match=picks(keys,keys.map((_,i)=>i%2));
   const checksum=match.checksum();
   for(const hero of match.players){
    const shown=list(match,hero);
    assert.equal(shown.length,0,hero.key+" "+JSON.stringify(shown));
    defaults[hero.key]=shown;
    picked.push(hero.key);
   }
   assert.equal(match.checksum(),checksum);
  }
  assert.equal(new Set(picked).size,112);
  return {picks:picked.length,defaults};
 });
 run("Sven Warcry, attack aura and targeted Storm Bolt fly, hit and end on exact frames",()=>{
  const {match,hero,ally,enemy}=setup();
  for(const arg of [0,2,3])send(match,0,"learn",{arg});
  send(match,0,"cast",{arg:2});
  waitFor(match,()=>hero.warcryUntil>match.frame);
  assert.deepEqual(ids(match,hero),["B0BV"]);
  assert.deepEqual(ids(match,ally,0),["B0BV"]);
  assert(!has(match,enemy,"B0BV",0));
  send(match,0,"cast",{arg:3});
  waitFor(match,()=>hero.strengthUntil>match.frame);
  assert.deepEqual(new Set(ids(match,hero)),new Set(["B0BV","B009"]));
  const strength=list(match,hero).find(row=>row.id==="B009");
  assert.equal(strength.name,"God's Strength");
  assert(strength.icon.endsWith("btnsvengs.blp"));
  assert.equal(buffTitleColor(strength.id),"#00ff00");
  assert.equal(buffTitleColor(list(match,ally,0)[0].id),"#ff0000");
  send(match,0,"cast",{arg:0,target:enemy.id});
  waitFor(match,()=>match.effects.some(row=>row.target===enemy.id&&row.skill===0));
  assert(!has(match,enemy,"BPSE",0));
  waitFor(match,()=>enemy.stunUntil>match.frame);
  const frame=match.frame,until=enemy.stunUntil,row=list(match,enemy,0).find(value=>value.id==="BPSE");
  assert.deepEqual(row,{id:"BPSE",icon:data.statuses.BPSE.icon,name:"Stunned",description:"This unit will not move."});
  assert.equal(buffTitleColor(row.id),"#ff0000");
  assert.equal(until-frame,40);
  const advance=replay(match);
  advance(39);
  assert(has(match,enemy,"BPSE",0));
  advance(1);
  assert(!has(match,enemy,"BPSE",0));
  advance(hero.warcryUntil-match.frame-1);
  assert(has(match,hero,"B0BV"));
  advance(1);
  assert.deepEqual(ids(match,hero),["B009"]);
  match.advance(hero.strengthUntil-match.frame-1);
  assert(has(match,hero,"B009"));
  match.advance();
  assert.deepEqual(ids(match,hero),[]);
  return {frame,until,strength};
 });
 run("Original title colors only for verified classes, same art with separate Empower aliases",()=>{
  const {match,ally}=setup(["magnus","axe","lina"]);
  send(match,0,"learn",{arg:1});
  send(match,0,"cast",{arg:1,target:ally.id});
  waitFor(match,()=>has(match,ally,"B00U"));
  const rows=list(match,ally).filter(row=>row.id==="B00U"||row.id==="B0HF");
  assert.equal(rows.length,2);
  assert.equal(rows[0].name,rows[1].name);
  assert.equal(rows[0].icon,rows[1].icon);
  assert.notEqual(rows[0].description,rows[1].description);
  assert.equal(buffTitleColor("BSTN"),"#ff0000");
  assert.equal(buffTitleColor("B0HD"),"#ff0000");
  assert.equal(buffTitleColor("B00U"),null);
  assert.equal(buffTitleColor("A1WH"),null);
  assert.equal(buffTitleColor("toString"),null);
  replay(match)(4);
  return {rows};
 });
 run("Actor is a seat, allied invisibility is visible, enemies require sight and detection",()=>{
  const {match,hero,ally,enemy}=setup();
  pickup(match,hero,"I006");
  pickup(match,hero,"I00J");
  assert.deepEqual(new Set(ids(match,hero,ally.actor)),new Set(["B01Q","B01R"]));
  assert.deepEqual(ids(match,hero,-1),ids(match,hero,0));
  assert.deepEqual(ids(match,hero,enemy.actor),[]);
  enemy.trueSightRadius=700;
  assert(has(match,hero,"B01Q",enemy.actor));
  place(match,enemy,5400,5200);
  assert.deepEqual(ids(match,hero,enemy.actor),[]);
  hero.hidden=true;
  assert.deepEqual(ids(match,hero,0),[]);
  hero.hidden=false;
  send(match,0,"learn",{arg:2});
  send(match,0,"cast",{arg:2});
  waitFor(match,()=>!has(match,hero,"B01Q"));
  assert(has(match,hero,"B01R"));
  assert.equal(list(match,hero).find(row=>row.id==="B01R").description,"");
  const until=hero.skillState.runeItems.buffs.haste.until;
  match.advance(until-match.frame-1);
  assert(has(match,hero,"B01R"));
  replay(match)(1);
  assert(!has(match,hero,"B01R"));
  return {until};
 });
 run("Double damage and regeneration rune leases, interrupt without losing independent buff",()=>{
  const {match,hero,enemy}=setup();
  pickup(match,hero,"I00K");
  hero.hp-=20000;
  hero.mana-=14000;
  pickup(match,hero,"I008");
  assert(has(match,hero,"B01P")&&has(match,hero,"B01S"));
  replay(match)(2);
  match.damage(enemy,hero,300,"pure");
  assert(!has(match,hero,"B01S")&&has(match,hero,"B01P"));
  match.damage(enemy,hero,hero.hp,"pure");
  assert.deepEqual(list(match,hero),[]);
 });
 run("Global Silence icon resolves the original TGA label to BLP and expires on time",()=>{
  const {match,hero,enemy}=setup(["silencer","sven","lina"]);
  send(match,0,"learn",{arg:3});
  send(match,0,"cast",{arg:3});
  waitFor(match,()=>enemy.skillState?.silences?.length);
  const row=list(match,enemy).find(value=>value.id==="B07U");
  assert(row&&row.name==="Silence"&&row.icon.endsWith("btnsilencersilence.blp"));
  assert(!has(match,hero,"B07U"));
  const until=enemy.skillState.silences[0].until;
  const advance=replay(match,1);
  advance(until-match.frame-1);
  assert(has(match,enemy,"B07U"));
  advance(1);
  assert(!has(match,enemy,"B07U"));
  return {row,until};
 });
 run("Orchid silence is dispelled by Aphotic Shield, no fabricated shadow marker",()=>{
  const {match,hero,enemy,ally}=setup();
  send(match,2,"learn",{arg:1});
  equip(match,enemy,"I012");
  send(match,1,"useTarget",{arg:0,target:hero.id});
  waitFor(match,()=>has(match,hero,"B031"));
  send(match,2,"cast",{arg:1,target:hero.id});
  waitFor(match,()=>hero.skillState.abaddonShield?.source===ally.id);
  assert(!has(match,hero,"B031")&&!has(match,hero,"B05S"));
  replay(match)(3);
 });
 run("Linken shield is consumed at projectile release and visible again on recharge",()=>{
  const {match,hero,enemy}=setup();
  equip(match,enemy,"I09Z");
  assert(has(match,enemy,"B0BI"));
  send(match,0,"learn",{arg:0});
  send(match,0,"cast",{arg:0,target:enemy.id});
  waitFor(match,()=>match.events.some(event=>event.kind==="linkenAbsorbed"));
  assert(!has(match,enemy,"B0BI"));
  waitFor(match,()=>enemy.skillState.protectionItems.link.mode==="cooldown");
  const until=enemy.skillState.protectionItems.link.until;
  match.advance(until-match.frame-1);
  assert(!has(match,enemy,"B0BI"));
  replay(match)(1);
  assert(has(match,enemy,"B0BI"));
  assert.equal(enemy.stunUntil,0);
  return {until};
 });
 run("Pipe barrier breaks, BKB Avatar lasts until its own expiry",()=>{
  const {match,hero,enemy,ally}=setup();
  equip(match,hero,"I0K6");
  equip(match,hero,"I0FZ",1);
  send(match,0,"use",{arg:0});
  assert(has(match,hero,"B0BT")&&has(match,ally,"B0BT"));
  match.damage(enemy,ally,60000,"magic");
  assert(!has(match,ally,"B0BT")&&has(match,hero,"B0BT"));
  send(match,0,"use",{arg:1});
  assert(has(match,hero,"B041"));
  const until=hero.skillState.protectionItems.avatar.until;
  match.advance(until-match.frame-1);
  assert(has(match,hero,"B041"));
  replay(match)(1);
  assert(!has(match,hero,"B041"));
 });
 run("Regeneration items respect original HP, mana and combined profiles",()=>{
  for(const [item,id]of [["I05D","BIrm"],["I05F","B02Z"],["I0AP","B04A"]]){
   const {match,hero,enemy}=setup();
   equip(match,hero,item);
   hero.hp-=15000;
   hero.mana-=9000;
   send(match,0,"use",{arg:0});
   assert(has(match,hero,id),item);
   match.damage(enemy,hero,400,"pure");
   assert(!has(match,hero,id),item);
  }
 });
 run("Ungrouped native state and timed aura ownership, leave range and caster death",()=>{
  const {match,hero,ally}=setup(["luna","axe","sven"]);
  send(match,0,"learn",{arg:2});
  waitFor(match,()=>has(match,ally,"B01W"));
  assert(has(match,hero,"B01W"));
  place(match,ally,5400,5200);
  match.advance(2);
  assert(!has(match,ally,"B01W"));
  match.damage(match.hero(1),hero,hero.hp,"pure");
  assert.deepEqual(ids(match,hero),[]);
  const boss=[...match.units.values()].find(unit=>unit.kind==="roshan");
  place(match,ally,4050,-2288);
  assert.deepEqual(ids(match,boss,ally.actor),["B0A9"]);
 });
 run("Sniper ground slow and Ember Flame Guard use actual aliases",()=>{
  const {match,hero,enemy,ally}=setup(["sniper","axe","emberSpirit"]);
  send(match,0,"learn",{arg:0});
  send(match,2,"learn",{arg:2});
  send(match,2,"cast",{arg:2});
  waitFor(match,()=>has(match,ally,"B0FP"));
  send(match,0,"groundCast",{arg:0,x:enemy.x/fixed,y:enemy.y/fixed});
  waitFor(match,()=>enemy.skillState?.shrapnelHit,55);
  assert(has(match,enemy,"B0BB",0));
  assert(!has(match,hero,"B0BB"));
  match.damage(enemy,ally,42000,"magic");
  match.advance();
  assert(!has(match,ally,"B0FP"));
 });
 run("Hellfire slow survives the end of the separate stun",()=>{
  const {match,enemy}=setup(["skeletonKing","axe","lina"]);
  send(match,0,"learn",{arg:0});
  send(match,0,"cast",{arg:0,target:enemy.id});
  waitFor(match,()=>enemy.stunUntil>match.frame);
  assert(has(match,enemy,"B0DN")&&has(match,enemy,"BPSE"));
  const advance=replay(match);
  advance(enemy.stunUntil-match.frame);
  assert(!has(match,enemy,"BPSE")&&has(match,enemy,"B0DN"));
  advance(40);
  assert(!has(match,enemy,"B0DN"));
 });
 run("Frost Nova and Wave of Terror use timed stat modifiers",()=>{
  for(const [key,slot,id]of [["lich",0,"Bfro"],["vengefulSpirit",1,"B02W"]]){
   const {match,enemy}=setup([key,"axe","lina"]);
   send(match,0,"learn",{arg:slot});
   const point={x:enemy.x/fixed,y:enemy.y/fixed};
   if(slot===0)send(match,0,"cast",{arg:slot,target:enemy.id});
   else send(match,0,"groundCast",{arg:slot,...point});
   const modifier=()=>[...enemy.skillState.slows??[],...enemy.skillState.armorBonuses??[]].find(row=>row.buff===id);
   waitFor(match,modifier);
   assert(has(match,enemy,id),id);
   match.advance(24);
   match.advance(modifier().until-match.frame);
   assert(!has(match,enemy,id));
  }
 });
 run("Frost Armor checks native buff time independently of its longer scripted armor",()=>{
  const {match,hero,ally}=setup(["lich","axe","lina"]);
  send(match,0,"learn",{arg:1});
  send(match,0,"cast",{arg:1,target:ally.id});
  waitFor(match,()=>hero.skillState.lich?.shields?.length);
  const row=hero.skillState.lich.shields[0];
  assert(row.nativeUntil<row.until&&has(match,ally,"BUfa"));
  replay(match)(row.nativeUntil-match.frame);
  assert(!has(match,ally,"BUfa"));
  assert(ally.skillState.armorBonuses.some(entry=>entry.ability==="A08R"&&entry.until>match.frame));
 });
 run("Wind Walk icon is granted before the fade, Track applies a separate ally speed buff",()=>{
  const {match,hero,ally,enemy}=setup(["bountyHunter","axe","lina"]);
  send(match,0,"learn",{arg:2});
  send(match,0,"learn",{arg:3});
  send(match,0,"cast",{arg:3,target:enemy.id});
  waitFor(match,()=>has(match,enemy,"B00L"));
  waitFor(match,()=>ally.skillState.speedBonuses?.some(row=>row.buff==="B062"));
  assert(has(match,ally,"B062"));
  send(match,0,"cast",{arg:2});
  waitFor(match,()=>hero.skillState.bountyHunter?.wind);
  assert(!match.isInvisible(hero)&&has(match,hero,"B068"));
  waitFor(match,()=>match.isInvisible(hero));
  assert(has(match,hero,"B068"));
  assert.deepEqual(list(match,hero,enemy.actor),[]);
 });
 run("Marker filtering, exact clock limits, duplicate aliases, eight slots, stale object and no state mutation",()=>{
  const {match,hero}=setup();
  const profile=hero.skillState;
  const invisible=["BTLF","A1WH","ANss","BNss","B0BZ","B0DP","B054","B05S","A1F4"];
  profile.buffs=[...invisible];
  hero.nativeAbilities=["B0BI","A1WH","B07U"];
  profile.nativeAbilityLevels={B01S:1};
  assert.deepEqual(ids(match,hero),[]);
  profile.buffs.push("B07U");
  profile.silences=[{source:2,buff:"B07U",until:match.frame}];
  assert.deepEqual(ids(match,hero),[]);
  profile.silences[0].until++;
  assert.deepEqual(ids(match,hero),["B07U"]);
  profile.buffs.pop();
  assert.deepEqual(ids(match,hero),[]);
  profile.silences=[];
  const codes=["B0BT","B0BU","B041","B01R","B01S","B07U","B014","B0EV","B0BI","B031","B0A9"];
  profile.buffs.push(...codes,"B041");
  hero.nativeBuffs={B014:1,B01R:1,B01Q:0};
  const before=match.checksum(),rows=list(match,hero);
  assert.equal(rows.length,8);
  assert.equal(new Set(rows.map(row=>row.id)).size,8);
  assert.equal(rows.filter(row=>row.name==="Khadgar's Pipe of Insight").length,2);
  assert.equal(rows.filter(row=>row.id==="B041").length,1);
  assert(rows.every(row=>Object.keys(row).sort().join(",")==="description,icon,id,name"));
  assert.deepEqual(rows,list(match,hero));
  assert.equal(before,match.checksum());
  const moved=rows[0].id;
  profile.buffs=profile.buffs.filter(code=>code!==moved);
  assert(!has(match,hero,moved));
  assert.equal(list(match,hero).length,8);
  const copy=JSON.parse(JSON.stringify(match.checkpoint()));
  match.restore(copy);
  assert.deepEqual(list(match,hero),[]);
  assert.equal(list(match,match.hero(0)).length,8);
  return {ids:rows.map(row=>row.id)};
 });
 run("Visibility metadata only, no stale entries after resets or transition across frames",()=>{
  const {match,hero}=setup();
  hero.skillState.buffs=["B01P"];
  hero.skillState.nativeRoar={untilUs:match.frame*50000,buff:"B01P"};
  assert.deepEqual(ids(match,hero),[]);
  hero.skillState.nativeRoar.untilUs++;
  assert.deepEqual(ids(match,hero),["B01P"]);
  hero.skillState.buffs=[];
  assert.deepEqual(ids(match,hero),[]);
  hero.skillState.buffs=["B0BV"];
  hero.warcryUntil=match.frame+1;
  assert.deepEqual(ids(match,hero),["B0BV"]);
  hero.warcryUntil=match.frame;
  assert.deepEqual(ids(match,hero),[]);
  match.reset(match.frame);
  assert.deepEqual(list(match,hero),[]);
 });
 if(!candidate){
  for(const [icon]of Object.values(bank))assert(manifest.assets[icon]&&data.resources.includes(icon),icon);
 }
 assert.equal(sha(JSON.stringify(data.unitBuffs)),before);
 assert.equal(report.failures.length,0,JSON.stringify(report.failures));
 assert(report.replayFrames>=200);
 report.passed=true;
}finally{
 await writeFile(new URL(candidate?"candidate.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,ruleVersion,cases:report.cases.length,rows:report.rows,replayed:report.replayFrames,operations:report.operations,maxOperationBytes:report.maxOperationBytes}));
