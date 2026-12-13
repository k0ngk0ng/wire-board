import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {heroVisuals}from "../shared/hero-kits/registry.mjs";
import {fixed}from "../shared/navigation.mjs";
import {ticks}from "../shared/simulation-units.mjs";
import {applyStun}from "../shared/status.mjs";
import {visibleBuffs,buffTitleColor}from "../web/unit-buffs.mjs";
import {audienceAllows}from "../web/audience.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/sniper-63/assassinate/",base);
await mkdir(out,{recursive:true});
const read=key=>readFile(new URL("assets/"+key,base));
const raw=await read("combat.json"),data=JSON.parse(raw),manifest=JSON.parse(await read("manifest.json"));
const grid=new Uint8Array(await read(manifest.assets["dota-pathing.bin"].file));
const report={ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),passed:false,cases:[],failures:[],commands:0,maxBytes:0,restores:0,frames:0};
const aimModel="effects\\snipe target.mdx";
const marker=(match,source)=>heroVisuals(match).filter(v=>v.source===source.id&&v.model===aimModel);
const marked=(match,target)=>visibleBuffs(match,target,target.actor).some(b=>b.id==="B06H");
const shot=(match,hero)=>match.effects.find(e=>e.source===hero.id&&["A04P","A1AU"].includes(e.ability));
function test(name,check){
 try{report.cases.push({name,...check()});}
 catch(error){report.failures.push({name,error:error.stack.slice(0,730)});}
}
function send(m,hero,type,fields={},accepted=true){
 const actor=typeof hero==="number"?hero:hero.actor,frame=m.frame+1;
 const packet=encodeOperation({actor,type,...fields,frame,sequence:m.sequences[actor]+1});
 report.commands++;
 report.maxBytes=Math.max(packet.byteLength,report.maxBytes);
 assert(m.apply(decodeOperation(packet)),type);
 m.advance();
 assert.equal(m.events.some(e=>e.kind==="rejected"&&e.actor===actor&&e.frame===frame),!accepted,type);
}
function restore(m){
 const peer=new DotaMatch(grid,data,"duel");
 peer.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 report.restores++;
 assert.equal(peer.checksum(),m.checksum());
 return peer;
}
function replay(m,n){
 const peer=restore(m),before=m.eventId;
 for(let i=0;i<n;i++){
  m.advance();peer.advance();
  assert.equal(peer.checksum(),m.checksum(),"frame "+m.frame);
  report.frames++;
 }
 assert.deepEqual(peer.events,m.events.filter(e=>e.n>before));
 return peer;
}
function place(m,unit,x,y=832){
 Object.assign(unit,worldPoint(x,y));
 m.unitBodies.invalidate();
 m.vision.update(m,true);
}
function fixture(rank=1){
 const m=new DotaMatch(grid,data,"duel",{playerTeams:[1,0,0,1]});
 for(const [actor,key]of ["sniper","sven","rubick","axe"].entries())send(m,actor,"pick",{arg:heroes.indexOf(key)});
 for(const u of m.units.values())if(u.kind!=="hero")u.hp=0;
 const [h,t,r,a]=m.players;
 for(const [u,x]of [[h,-960],[t,-160],[r,40],[a,-6100]]){
  m.clearOrder(u);
  Object.assign(u,{level:16,points:16,order:{type:"hold"},nextAttack:100000,idleAggro:false});
  m.updateVitals(u);
  u.hp=u.maxHp=2000000;u.mana=u.maxMana=1000000;
  place(m,u,x);
 }
 for(let i=0;i<rank;i++)send(m,h,"learn",{arg:3});
 assert.equal(h.skills[3],rank);
 return {m,h,t,r,a};
}
function aim(m,h,t,slot=3){
 send(m,h,"cast",{arg:slot,target:t.id});
 assert.equal(h.windup?.type,"cast");
 assert.equal(h.windup.target,t.id);
 return h.windup.at;
}
function assertMarker(m,h,t){
 const [art,...others]=marker(m,h);
 assert(art,"missing original overhead");
 assert(!others.length);
 assert.equal(art.target,t.id);
 assert.equal(art.attachment,"overhead");
 assert.equal(art.sequence,"stand");
 assert.equal(art.deathOnRemove,true);
 assert(audienceAllows(art,h.actor,h.team));
 assert(!audienceAllows(art,t.actor,t.team));
 assert(audienceAllows(art,-1,t.team,true));
 assert(marked(m,t));
 assert.equal(buffTitleColor("B06H"),"#00ff00");
}
function cleared(m,h,t){
 assert.equal(marker(m,h).length,0);
 assert(!marked(m,t));
 assert(!t.skillState.directSightReveals?.some(v=>v.source===h.id));
 assert(!t.skillState.trueSightReveals?.some(v=>v.source===h.id));
}
for(const rank of [1,2,3])test("rank-"+rank,()=>{
 const {m,h,t,r}=fixture(rank),cost=[17500,27500,37500][rank-1],startMana=h.mana;
 const at=aim(m,h,t),start=m.frame;
 assert.equal(at-start,[40,39,36][rank-1]);
 assertMarker(m,h,t);
 assert(!marked(m,r));
 replay(m,at-m.frame-1);
 assert.equal(h.mana,startMana);
 assert(!shot(m,h));
 const mana=h.mana;
 replay(m,1);
 assert.equal(mana-h.mana,cost);
 assert.equal(h.cooldowns[3],at+[400,300,200][rank-1]);
 const bullet=shot(m,h);
 assert.equal(bullet.ability,"A04P");
 assert.equal(bullet.speed,2500);
 assert.equal(bullet.homing,true);
 assert.equal(bullet.at,at+7);
 assert(!m.events.some(e=>e.kind==="spellEndCast"&&e.source===h.id));
 const hp=t.hp;
 replay(m,1);
 assert.equal(bullet.at,at+7);
 replay(m,5);
 assert.equal(t.hp,hp);
 assertMarker(m,h,t);
 replay(m,1);
 assert.equal(hp-t.hp,[26625,37875,49125][rank-1]);
 assert.equal(t.stunUntil,m.frame+1);
 assert.equal(t.stunBuff,"BPSE");
 assert.equal(shot(m,h),undefined);
 replay(m,3);
 assertMarker(m,h,t);
 replay(m,1);
 cleared(m,h,t);
 assert.equal(m.events.filter(e=>e.kind==="spellEndCast"&&e.source===h.id).length,1);
 assert.equal(m.events.findLast(e=>e.kind==="spellEndCast").frame,at+ticks(510));
 return {rank,start,at,damage:hp-t.hp,ended:m.frame};
});
for(const reason of ["stop","move","stun","death","target-death"])test("cancel-"+reason,()=>{
 const {m,h,t,r}=fixture(),mana=h.mana;
 aim(m,h,t);
 replay(m,5);
 assert(marked(m,t));
 if(reason==="move"||reason==="stop")send(m,h,reason,{x:-1450,y:832});
 if(reason==="stun")applyStun(m,h,300);
 if(reason==="death")m.damage(r,h,h.hp*2,"pure");
 if(reason==="target-death")m.damage(h,t,t.hp*2,"pure");
 cleared(m,h,t);
 assert(!h.windup&&!h.skillState.spellCast);
 assert.equal(h.mana,mana);
 assert.equal(h.cooldowns[3],0);
 replay(m,50);
 assert(!shot(m,h));
 assert(!m.events.some(e=>e.kind==="cast"&&e.source===h.id));
});
test("channel-vision-moves-with-target-and-releases",()=>{
 const {m,h,t,r}=fixture();
 aim(m,h,t);
 place(m,t,-4896,4960);place(m,r,-4800,4960);
 assert(!m.vision.canSee(t,r,m.sight(t)));
 assert(!m.visibleTo(h.team,r));
 place(m,t,4896,4960);place(m,r,4992,4960);
 assert(m.vision.canSee(t,r,m.sight(t)));
 assert(m.visibleTo(h.team,t));
 assert.equal(m.vision.stateAt(h.team,r.x,r.y),2);
 assert(m.visibleTo(h.team,r));
 assert(!m.visibleTo(t.team,h));
 t.invisible=true;r.invisible=true;
 assert(m.visibleTo(h.team,t));assert(!m.visibleTo(h.team,r));
 assert(m.detectedTo(h.team,t));assert(!m.detectedTo(h.team,r));
 assertMarker(m,h,t);
 replay(m,3);
 send(m,h,"stop");
 cleared(m,h,t);
 assert(!m.visibleTo(h.team,t));
 assert.equal(m.vision.stateAt(h.team,r.x,r.y),1);
 assert(!m.detectedTo(h.team,t));
});
test("source-specific-shared-sight",()=>{
 const {m,h,t}=fixture();
 t.skillState.directSightReveals=[{team:h.team,source:3007,until:m.frame+200}];
 t.skillState.trueSightReveals=[{team:h.team,source:3007,until:m.frame+200}];
 aim(m,h,t);
 place(m,t,-4896,4960);t.invisible=true;
 send(m,h,"stop");
 cleared(m,h,t);
 assert(m.visibleTo(h.team,t));
 assert.deepEqual(t.skillState.trueSightReveals.map(e=>e.source),[3007]);
});
test("four-second-safety-timer",()=>{
 const {m,h,t}=fixture();
 aim(m,h,t);
 h.windup.at=m.frame+95;
 replay(m,79);
 assertMarker(m,h,t);
 replay(m,1);
 cleared(m,h,t);
 assert(h.windup);
 send(m,h,"stop");
 cleared(m,h,t);
});
test("target-class-and-fog",()=>{
 const {m,h,t,a}=fixture();
 for(const field of ["invulnerable","mechanical","ward","hidden","invisible"]){
  t[field]=true;
  send(m,h,"cast",{arg:3,target:t.id},false);
  t[field]=false;
 }
 send(m,h,"cast",{arg:3,target:a.id},false);
 const structure=m.structures.find(u=>u.team!==h.team);
 structure.hp=structure.maxHp;structure.invulnerable=false;
 place(m,structure,-540);
 send(m,h,"cast",{arg:3,target:structure.id},false);
 place(m,t,-4896,4960);
 send(m,h,"cast",{arg:3,target:t.id},false);
 assert(!h.windup&&!h.skillState.spellCast);
 assert(!marker(m,h).length);
});
for(const rank of [1,2,3])test("chase-until-in-range-"+rank,()=>{
 const {m,h,t}=fixture(rank),range=1500+rank*500;
 t.skillState.directSightReveals=[{team:h.team,source:2100,until:m.frame+100}];
 place(m,t,-960+range+100);
 send(m,h,"cast",{arg:3,target:t.id});
 assert.equal(h.windup,null);
 assert(!marked(m,t));
 assert.equal(marker(m,h).length,0);
 place(m,t,h.x/fixed+range,h.y/fixed);
 replay(m,1);
 assertMarker(m,h,t);
});
test("homing-and-cancelled-backswing",()=>{
 const {m,h,t}=fixture(),at=aim(m,h,t),hp=t.hp;
 replay(m,at-m.frame);
 const predicted=shot(m,h).at;
 place(m,t,920);
 send(m,h,"move",{x:-1800,y:832});
 assert(!h.skillState.spellCast);
 cleared(m,h,t);
 replay(m,predicted-m.frame);
 assert(shot(m,h)&&t.hp===hp);
 assert(shot(m,h).x>h.x);
 place(m,t,870,900);
 const point=shot(m,h);
 replay(m,1);
 assert(point.y>832*fixed);
 assert(shot(m,h).at>predicted);
 for(let i=0;i<12&&shot(m,h);i++)replay(m,1);
 assert.equal(t.hp,hp-26625);
 assert.equal(m.events.filter(e=>e.kind==="impact"&&e.target===t.id).length,1);
});
test("target-dies-before-impact",()=>{
 const {m,h,t}=fixture(),at=aim(m,h,t);
 replay(m,at-m.frame);
 m.damage(h,t,t.hp*2,"pure");
 replay(m,12);
 assert(!m.events.some(e=>e.kind==="impact"&&e.target===t.id));
 assert(!shot(m,h));
 cleared(m,h,t);
});
test("enemy-owned-summon-and-neutral",()=>{
 const {m,h,t,r}=fixture();
 const pet=m.spawnSummoned(r,data.creeps.scourge.melee,[-280,832]);
 aim(m,h,pet);
 assert(marked(m,r)&&!marked(m,t));
 send(m,h,"stop");
 assert(!marked(m,r));
 const monster=[...m.units.values()].find(u=>u.kind==="roshan");
 monster.hp=monster.maxHp;monster.nextAttack=100000;
 place(m,monster,-500);
 assert(m.canCast(h,3,monster));
});
for(const upgraded of [false,true])test("stolen-"+upgraded,()=>{
 const {m,h,t,r,a}=fixture(2);
 const owner=upgraded?r:h;
 owner.inventory[0]=m.itemRules.newEntry("I0Q3",0);
 m.syncInventory(owner);
 send(m,r,"learn",{arg:3});
 const at=aim(m,h,t);
 assert.equal(at-m.frame,39);
 replay(m,at-m.frame);
 assert.equal(shot(m,h).ability,"A04P");
 place(m,r,-800);
 send(m,r,"cast",{arg:3,target:h.id});
 for(let i=0;i<60&&!r.skillState.rubick?.stolen;i++)m.advance();
 assert.equal(r.skillState.rubick.stolen?.id,upgraded?"A1AU":"A04P");
 assert.equal(m.rank(r,6).castRange,upgraded?3000:2500);
 place(m,a,-250);
 const release=aim(m,r,a,6);
 assert.equal(release-m.frame,ticks(data.heroes.rubick.castPointMs+(upgraded?10:1650)));
 assertMarker(m,r,a);
 replay(m,release-m.frame);
 assert.equal(shot(m,r).ability,upgraded?"A1AU":"A04P");
 const hp=a.hp;
 replay(m,5);
 assert.equal(hp-a.hp,37875);
 replay(m,ticks(data.heroes.rubick.castBackswingMs)-6);
 assertMarker(m,r,a);
 replay(m,1);
 cleared(m,r,a);
});
test("simultaneous-sniper-and-stolen-aim",()=>{
 const {m,h,t,r}=fixture();
 send(m,r,"learn",{arg:3});
 const at=aim(m,h,t);
 replay(m,at-m.frame);
 place(m,r,-800);
 send(m,r,"cast",{arg:3,target:h.id});
 for(let i=0;i<60&&!r.skillState.rubick?.stolen;i++)m.advance();
 assert.equal(r.skillState.rubick.stolen?.id,"A04P");
 replay(m,h.cooldowns[3]-m.frame);
 const monster=[...m.units.values()].find(u=>u.kind==="roshan");
 monster.hp=monster.maxHp;monster.nextAttack=100000;
 place(m,monster,-500);
 monster.order={type:"hold"};monster.idleAggro=false;monster.originX=monster.x;monster.originY=monster.y;
 aim(m,h,monster);
 aim(m,r,monster,6);
 assert.equal(marker(m,h).length,1);
 assert.equal(marker(m,r).length,1);
 assert(!marked(m,t));
 assert.equal(monster.skillState.directSightReveals.length,2);
 send(m,h,"stop");
 assert.equal(marker(m,h).length,0);
 assert.equal(marker(m,r).length,1);
 assert.deepEqual(monster.skillState.directSightReveals.map(entry=>entry.source),[r.id]);
 replay(m,2);
 send(m,r,"stop");
 assert.deepEqual(monster.skillState.directSightReveals,[]);
 assert.deepEqual(monster.skillState.trueSightReveals,[]);
});
report.passed=!report.failures.length&&report.maxBytes<=20;
await writeFile(new URL(process.argv.includes("--before")?"before.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({...report,cases:report.cases.length,failures:report.failures.map(row=>row.name)}));
assert(report.passed);
