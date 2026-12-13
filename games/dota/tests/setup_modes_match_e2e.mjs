import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/setup-modes/",base);
await mkdir(out,{recursive:true});
const isolated=process.argv.includes("--isolated"),layout=[1,0,0,1,1,0,1,0,1,0];
const report={passed:false,isolated,nativeRuntimeObserved:false,cases:[],failures:[],commands:0,maximumBytes:0,restoredFrames:0,samples:[]};
const sha=bytes=>createHash("sha256").update(bytes).digest("hex"),packets=[];
function test(name,run){
 try{run();report.cases.push(name);}
 catch(error){report.failures.push({name,error:error.stack});}
}
try{
 const {setupModes}=await import("../shared/setup-modes.mjs");
 const {DotaMatch,ruleVersion}=await import("../shared/match.mjs");
 const {heroes}=await import("../shared/combat-rules.mjs");
 const {worldPoint}=await import("../shared/simulation-units.mjs");
 const {encodeOperation,decodeOperation}=await import("../shared/movement.mjs");
 const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const original=JSON.parse(await readFile(new URL("data.json",out)));
 if(isolated)data.rules.setupModes=original;
 assert.deepEqual(data.rules.setupModes,original);
 const archive=sha(JSON.stringify(data));
 Object.assign(report,{ruleVersion,combatSha256:sha(raw),layout,sourceSha256:sha(JSON.stringify(original))});
 const create=(selection,easy=false,playerTeams=layout,mode="duel")=>new DotaMatch(grid,data,mode,{selection,easy,playerTeams});
 function send(m,actor,type,arg=0,ok=true){
  const raw=encodeOperation({type,actor,...(type==="attack"?{target:arg}:{arg}),frame:m.frame+1,sequence:m.sequences[actor]+1});
  packets.push(Buffer.from(raw));report.commands++;report.maximumBytes=Math.max(report.maximumBytes,raw.byteLength);
  const before=m.eventId;
  if(!m.apply(decodeOperation(raw))){assert(!ok);return;}
  m.advance();
  assert.equal(!m.events.some(e=>e.n>before&&e.kind==="rejected"&&e.actor===actor),ok);
 }
 function finish(m){
  for(let seat=0;seat<m.players.length;seat++){
   if(m.hero(seat))continue;
   const choices=setupModes.choices(m,seat);assert(choices.length>0);
   send(m,seat,"pick",choices[0]);
  }
  assert.equal(m.phase,"playing");assert.equal(m.wave,1);
  assert.equal(new Set(m.players.map(unit=>unit.key)).size,m.players.length);
 }
 function resume(m,count){
  const snapshot=JSON.stringify(m.checkpoint()),other=create(m.options.selection,m.options.easy,m.playerTeams,m.mode);
  other.restore(JSON.parse(snapshot));assert.deepEqual(other.draft,m.draft);assert.equal(other.checksum(),m.checksum());
  for(let i=0;i<count;i++){
   m.advance();other.advance();assert.equal(other.checksum(),m.checksum());report.restoredFrames++;
  }
  report.samples.push({mode:m.options.selection,easy:m.options.easy,round:m.round,frame:m.frame,checkpoint:sha(snapshot),checksum:m.checksum(),slots:m.draft.slots,heroes:m.players.map(hero=>hero?.key),gold:m.players.map(hero=>hero?.gold)});
 }
 test("AP defaults, ignored seat layout, invalid settings and mid-match mutation",()=>{
  assert.deepEqual(setupModes.normalize({playerTeams:[1,0]}),{selection:"ap",easy:false});
  assert.throws(()=>setupModes.normalize({selection:"unknown"}));
  assert.throws(()=>setupModes.normalize({easy:1}));
  const input={selection:"ap",easy:false,playerTeams:[0,1]};
  const m=new DotaMatch(grid,data,"duel",input);
  input.selection="ar";input.easy=true;
  assert.deepEqual(m.options,{selection:"ap",easy:false});assert.equal(m.phase,"picking");
  assert.equal(setupModes.choices(m,0).length,112);
  assert(!setupModes.allowPick(m,2,1));assert.deepEqual(setupModes.choices(m,-1),[]);
  send(m,0,"pick",heroes.indexOf("doom"));assert.equal(m.hero(0).gold,4125);
  send(m,1,"pick",heroes.indexOf("doom"),false);
  send(m,1,"pick",heroes.indexOf("sven"));assert.equal(m.hero(1).gold,4125);
  const before=m.checksum();
  assert.equal(setupModes.apply(m,{selection:"ar",easy:true}),false);assert.equal(m.checksum(),before);
  assert.throws(()=>encodeOperation({type:"mode",actor:0,frame:m.frame+1,sequence:2}));
  resume(m,24);
 });
 test("normal mode restricts every tavern and pays the J2 selection credit",()=>{
  const m=create("normal");
  for(const [actor,team]of layout.entries()){
   const available=setupModes.choices(m,actor);
   assert.equal(available.length,team?53:59);
   const ids=available.map(index=>data.heroes[heroes[index]].id);
   assert.deepEqual(ids.sort(),(team?original.heroes.slice(59):original.heroes.slice(0,59)).sort());
  }
  send(m,0,"pick",heroes.indexOf("sven"),false);send(m,1,"pick",heroes.indexOf("doom"),false);
  finish(m);assert(m.players.every(hero=>hero.gold===800));resume(m,14);
 });
 test("AP budgets use each faction count including computer seats, independent of order",()=>{
  const m=create("ap",false,[1,0,1,1,0]);
  const same=heroes.indexOf("sven");
  send(m,0,"pick",same);send(m,2,"pick",same,false);finish(m);
  assert.deepEqual(m.players.map(hero=>hero.gold),[1208,1937,1208,1208,1937]);
  resume(m,22);
 });
 test("AR swap draw uses original DC0 order for both factions and restarts deterministically",()=>{
  const m=create("ar"),peer=create("ar");
  assert.equal(m.phase,"playing");assert.equal(m.wave,1);assert.equal(m.checksum(),peer.checksum());
  assert.equal(new Set(m.players.map(hero=>hero.key)).size,10);
  assert(m.players.every(hero=>hero.gold===875));
  const pool=original.heroes.slice();let seed=684;
  for(const team of [0,1])for(const [actor,side]of layout.entries())if(team===side){
   seed=(Math.imul(seed,1664525)+1013904223)>>>0;
   const index=seed%pool.length,id=pool[index];pool[index]=pool.at(-1);pool.pop();
   assert.equal(data.heroes[m.hero(actor).key].id,id);
   assert.deepEqual(m.draft.slots[actor],[heroes.indexOf(m.hero(actor).key)]);
  }
  send(m,0,"pick",0,false);resume(m,22);
  const first=m.draft.slots;m.phase="ended";m.winner=0;send(m,0,"restart");
  assert.equal(m.phase,"playing");assert.equal(m.wave,1);assert.notDeepEqual(first,m.draft.slots);
  assert.equal(m.started,m.frame);resume(m,8);
 });
 test("SD distributes three globally distinct options per seat and restores unspent drafts",()=>{
  const m=create("sd"),prior=m.seed,all=[];
  const taken=new Set(),expected=layout.map(()=>[]);
  let seed=684;
  for(let rank=0;rank<5;rank++)for(const team of [0,1]){
   const actor=layout.flatMap((side,index)=>side===team?[index]:[])[rank];
   for(const pool of original.pools){
    let id;
    do{seed=(Math.imul(seed,1664525)+1013904223)>>>0;id=pool[seed%pool.length];}while(taken.has(id));
    taken.add(id);expected[actor].push(heroes.findIndex(key=>data.heroes[key].id===id));
   }
  }
  assert.deepEqual(m.draft.slots,expected);assert.equal(m.seed,seed);
  for(const [actor,options]of m.draft.slots.entries()){
   const list=setupModes.choices(m,actor);
   assert.deepEqual(list,options);assert.equal(list.length,3);
   assert.deepEqual(list.map(index=>data.heroes[heroes[index]].primary),["AGI","STR","INT"]);
   all.push(...list);list.length=0;assert.equal(setupModes.choices(m,actor).length,3);
  }
  assert.equal(m.seed,prior);assert.equal(new Set(all).size,30);
  send(m,0,"pick",m.draft.slots[1][0],false);
  send(m,0,"pick",m.draft.slots[0][2]);assert.equal(m.hero(0).gold,625);
  assert.deepEqual(setupModes.choices(m,0),[]);resume(m,3);finish(m);
  assert(m.players.every(hero=>hero.gold===625));resume(m,17);
 });
 test("solo AR and constrained solo bots do not override the allocated hero",()=>{
  for(const mode of ["ar","normal","sd","ap"]){
   const m=create(mode,false,[0,1],"solo");
   const allowed=m.draft.slots[1]?.length?m.draft.slots[1].slice():setupModes.choices(m,1);
   if(mode!=="ar")send(m,0,"pick",setupModes.choices(m,0)[0]);
   assert.equal(m.phase,"playing");assert(allowed.includes(heroes.indexOf(m.hero(1).key)));
   resume(m,15);
  }
 });
 test("easy mode applies R004 once per actual tower, keeps other buildings, adjusts income and XP",()=>{
  const regular=create("ap"),easy=create("ap",true);
  let towers=0;
  for(const [index,unit]of easy.structures.entries()){
   const base=regular.structures[index],a=easy.stats(unit),b=regular.stats(base),tower=unit.role==="tower";
   assert.equal(unit.maxHp,base.maxHp-(tower?30000:0));assert.equal(unit.hp,unit.maxHp);
   assert.equal(a.min,b.min-(tower?30:0));assert.equal(a.max,b.max-(tower?30:0));
   if(tower)towers++;
  }
  assert.equal(towers,22);finish(easy);finish(regular);
  for(const m of [regular,easy]){
   const hero=m.hero(1),before=hero.gold;
   assert.equal(before,625);
   m.giveExperience(hero,100);assert.equal(hero.xp,m.options.easy?150:100);
   m.advance(11);assert.equal(hero.gold,before);
   m.advance();assert.equal(hero.gold,before+(m.options.easy?2:1));
   resume(m,15);
  }
  const first=easy.structures.map(unit=>unit.maxHp);easy.phase="ended";easy.winner=0;send(easy,0,"restart");
  assert.deepEqual(easy.structures.map(unit=>unit.maxHp),first);assert.equal(easy.options.easy,true);
 });
 test("same-frame duplicate choices resolve identically on a restored peer",()=>{
  const m=create("ap"),index=heroes.indexOf("sven");
  for(const actor of [0,1]){
   const raw=encodeOperation({actor,type:"pick",arg:index,frame:1,sequence:1});
   packets.push(Buffer.from(raw));report.commands++;
   const queued=m.apply(decodeOperation(raw));if(actor===0)assert(queued);
  }
  resume(m,1);assert.equal(m.hero(0).key,"sven");assert.equal(m.hero(1),null);
  assert(!setupModes.choices(m,1).includes(index));finish(m);resume(m,5);
 });
 test("the scripted ARO last hit bypasses handicap while a dead seat receives normal or doubled income",()=>{
  for(const easy of [false,true]){
   const m=create("ap",easy,[0,1]);
   send(m,0,"pick",heroes.indexOf("sven"));send(m,1,"pick",heroes.indexOf("sniper"));
   const hero=m.hero(0),enemy=m.hero(1);
   const creep=[...m.units.values()].find(unit=>unit.kind==="creep"&&unit.team===1&&unit.role==="melee");
   Object.assign(hero,worldPoint(-960,832),{idleAggro:false,nextAttack:0});
   Object.assign(creep,worldPoint(-850,832),{hp:1,order:{type:"hold"},nextAttack:100000,idleAggro:false});
   m.unitBodies.invalidate();m.vision.update(m,true);
   send(m,0,"attack",creep.id);
   for(let tick=0;tick<30&&creep.hp>0;tick++)m.advance();
   assert.equal(creep.hp,0);assert.equal(hero.lastHits,1);assert.equal(hero.xp,62);
   m.damage(hero,enemy,enemy.hp,"pure");assert.equal(enemy.hp,0);
   const before=enemy.gold;resume(m,12);assert.equal(enemy.gold,before+(easy?2:1));
  }
 });
 assert.equal(sha(JSON.stringify(data)),archive);assert(report.maximumBytes<=20);
 report.passed=!report.failures.length;
}catch(error){report.error=error.stack;}
finally{
 const name=isolated?"match-isolated":"match",bytes=Buffer.concat(packets);report.packetSha256=sha(bytes);
 await writeFile(new URL(name+".bin",out),bytes);await writeFile(new URL(name+".json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,commands:report.commands,restored:report.restoredFrames,error:report.error,failures:report.failures}));
assert(report.passed);
