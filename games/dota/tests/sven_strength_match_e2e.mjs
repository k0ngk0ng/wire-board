import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {fixed}from "../shared/navigation.mjs";
import {visibleBuffs,buffTitleColor}from "../web/unit-buffs.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/sven-strength/match/",base);
await mkdir(out,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const results={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),operations:0,maxBytes:0,restores:0,replayedFrames:0,cases:[],failures:[],nativeRuntimeObserved:false};
const red=data.abilities.A1WH.transform,blue=data.heroes.sven;
const teams=[1,0,1,1];
const match=()=>new DotaMatch(grid,data,"duel",{playerTeams:teams});
const ids=(m,h)=>visibleBuffs(m,h,0).map(row=>row.id).filter(id=>["B009","B0HE","B0HO","B0DP"].includes(id));
const art=m=>m.events.filter(e=>e.kind==="skillEffect"&&e.model==="war3mapimported\\battlecrycaster.mdx");
const points=m=>[...m.units.values()].filter(u=>u.kind==="creep"&&u.team===1);
const damage=(m,u)=>{const stats=m.stats(u);return [stats.min,stats.max];};
const raised=(pair,rate)=>pair.map(value=>value+(rate?Math.max(1,Math.round((pair[0]+pair[1])*rate/20000)):0));
function test(name,fn){
 try{results.cases.push({name,...fn()});}
 catch(error){results.failures.push({name,error:error.stack.slice(0,900)});}
}
function send(m,actor,type,fields={}){
 const bytes=encodeOperation({actor,type,sequence:m.sequences[actor]+1,frame:m.frame+1,...fields});
 assert(m.apply(decodeOperation(bytes)));
 results.operations++;
 results.maxBytes=Math.max(results.maxBytes,bytes.byteLength);
 m.advance();
 return !m.events.some(row=>row.kind==="rejected"&&row.frame===m.frame&&row.actor===actor);
}
function place(m,unit,dx,dy=0){
 Object.assign(unit,worldPoint(-960,832));
 unit.x+=dx;unit.y+=dy;
 unit.idleAggro=false;
 unit.nextAttack=100000;
 unit.order={type:"hold"};
 unit.route=[];
 m.unitBodies.invalidate();
 m.vision.update(m,true);
}
function equip(m,hero,id,slot=0){
 hero.inventory[slot]=id?m.itemRules.newEntry(id,0):null;
 m.syncInventory(hero);
 m.updateVitals(hero);
}
function fixture(rank,scepter=false){
 const m=match();
 for(const [actor,key]of ["sven","lich","sniper","axe"].entries())assert(send(m,actor,"pick",{arg:heroes.indexOf(key)}));
 const h=m.hero(0);
 for(const [i,u]of m.players.entries()){
  m.giveExperience(u,15200);
  place(m,u,[0,120,652,400][i]*fixed);
  u.hp=u.maxHp;u.mana=u.maxMana;
 }
 for(let i=0;i<rank;i++)assert(send(m,0,"learn",{arg:3}));
 if(scepter)equip(m,h,"I0R7",5);
 return {m,h,a:m.hero(2),b:m.hero(3),enemy:m.hero(1)};
}
function cast(m,h){
 const before=m.frame,mana=h.mana;
 assert(send(m,0,"cast",{arg:3}));
 assert.equal(h.windup.at,before+7);
 m.advance(5);
 assert.equal(h.mana,mana);
 assert.equal(h.cooldowns[3],0);
 m.advance();
 assert.equal(m.events.filter(e=>e.kind==="cast"&&e.skill===3&&e.source===h.id).at(-1)?.frame,m.frame);
 assert.equal(h.cooldowns[3],m.frame+1600);
 assert.equal(mana-h.mana,[0,10000,15000,20000][h.skills[3]]);
 return m.frame;
}
function replay(m,frames){
 const copy=match();
 copy.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.equal(copy.events.length,0);
 assert.equal(copy.checksum(),m.checksum());
 results.restores++;
 let id=m.eventId;
 for(let n=0;n<frames;n++){
  m.advance();copy.advance();
  assert.deepEqual(copy.events.filter(row=>row.n>id),m.events.filter(row=>row.n>id));
  id=m.eventId;
  assert.equal(copy.checksum(),m.checksum());
  for(const u of m.players){
   const other=copy.hero(u.actor);
   assert.equal(copy.blueprint(other).id,m.blueprint(u).id);
   assert.deepEqual(damage(copy,other),damage(m,u));
   assert.deepEqual(ids(copy,other),ids(m,u));
  }
  results.replayedFrames++;
 }
 assert.deepEqual(JSON.parse(JSON.stringify(copy.checkpoint())),JSON.parse(JSON.stringify(m.checkpoint())));
}
for(const rank of [1,2,3])for(const scepter of [false,true])test("God's Strength "+rank+(scepter?" with scepter":" without scepter"),()=>{
 const {m,h,a,b,enemy}=fixture(rank,scepter);
 const own=damage(m,h),ally=damage(m,a),melee=damage(m,b),other=damage(m,enemy);
 const f=cast(m,h);
 const plain=()=>{
  assert.deepEqual(damage(m,h),own);
  assert.deepEqual(damage(m,a),ally);
  assert.deepEqual(ids(m,h),[]);
  assert.deepEqual(ids(m,a),[]);
 };
 plain();
 replay(m,5);
 assert.equal(m.blueprint(h).model,blue.model);
 assert.equal(m.blueprint(h).id,"H001");
 replay(m,1);
 assert.equal(m.blueprint(h).id,"H0CQ");
 assert.equal(m.blueprint(h).model,red.model);
 assert.equal(m.blueprint(h).portrait,red.portrait);
 assert.equal(art(m).length,0);
 plain();
 replay(m,1);
 assert.equal(art(m).length,1);
 const visual=art(m)[0];
 assert.deepEqual([visual.phase,visual.source,visual.target,visual.frame,visual.attachment,visual.sequence],["godsStrength",h.id,h.id,f+7,"overhead","Birth"]);
 assert(!m.events.some(e=>e.kind==="skillSound"&&e.key==="model:ABTR"));
 assert.deepEqual(ids(m,h),[scepter?"B0HO":"B009"]);
 assert.deepEqual(ids(m,a),[]);
 const selfRate=(rank+1)*5000,allyRate=scepter?(rank+1)*2500:0;
 assert.deepEqual(damage(m,h),raised(own,selfRate));
 replay(m,9);
 assert.deepEqual(ids(m,a),[]);
 assert.deepEqual(damage(m,a),ally);
 replay(m,1);
 assert.deepEqual(ids(m,a),scepter?["B0HE"]:[]);
 assert.deepEqual(damage(m,a),raised(ally,allyRate));
 assert.deepEqual(damage(m,b),raised(melee,allyRate));
 assert.deepEqual(damage(m,enemy),other);
 const active=damage(m,h);
 assert.equal(h.strengthUntil,f+500);
 assert(!m.canCast(h,3));
 if(rank===3&&scepter)replay(m,482);else m.advance(482);
 assert.equal(m.frame,f+499);
 assert.deepEqual(damage(m,h),active);
 assert.deepEqual(damage(m,a),raised(ally,allyRate));
 replay(m,1);
 assert.equal(m.frame,f+500);
 assert.deepEqual(damage(m,h),own);
 assert.deepEqual(ids(m,h),[]);
 assert.equal(m.blueprint(h).model,blue.model);
 assert.equal(h.cooldowns[3],f+1600);
 if(scepter){
  assert.deepEqual(damage(m,a),raised(ally,allyRate));
  m.advance(66);
  assert.deepEqual(ids(m,a),["B0HE"]);
  replay(m,1);
 }
 plain();
 assert(!a.skillState.attackPercentBonuses?.some(entry=>entry.commandAura));
 return {f,activated:f+7,expired:f+500,allyExpired:scepter?m.frame:null,own,active,allyRate};
});
test("SS3 checks slot six on first timer and captures skill level",()=>{
 const {m,h,a}=fixture(1);
 const ally=damage(m,a);
 cast(m,h);
 assert(send(m,0,"learn",{arg:3}));
 assert.equal(h.skills[3],2);
 m.advance(5);
 equip(m,h,"I0R7",5);
 replay(m,1);
 assert.deepEqual(ids(m,h),["B0HO"]);
 assert.deepEqual(damage(m,a),ally);
 equip(m,h,null,5);
 replay(m,10);
 assert.deepEqual(damage(m,a),raised(ally,5000));
 return {casterRank:h.skills[3],donated:damage(m,a)};
});
test("real pickup maps to Sven and dropping before activation selects normal bonus",()=>{
 const {m,h,a}=fixture(2);
 const drop={id:m.nextId++,itemId:"I0AY",x:h.x+fixed*16,y:h.y,charges:0};
 m.drops.push(drop);
 assert(send(m,0,"pickup",{target:drop.id}));
 assert.equal(h.inventory[0].id,"I0R7");
 const ally=damage(m,a);
 cast(m,h);
 m.advance(6);
 equip(m,h,null);
 m.advance();
 assert.deepEqual(ids(m,h),["B009"]);
 equip(m,h,"I0R7");
 replay(m,12);
 assert.deepEqual(ids(m,h),["B009"]);
 assert.deepEqual(damage(m,a),ally);
});
test("strict fixed point radius includes only the recipient collision",()=>{
 for(const [dx,dy,yes]of [[924*fixed+1,0,false],[924*fixed,0,false],[924*fixed-1,0,true],[554*fixed,739*fixed,true],[554*fixed,740*fixed,false],[-924*fixed+1,0,true]]){
  const {m,h,a}=fixture(1,true);
  const attack=damage(m,a);
  cast(m,h);m.advance(16);
  place(m,a,dx,dy);replay(m,1);
  assert.deepEqual(damage(m,a),yes?raised(attack,5000):attack);
  assert.deepEqual(ids(m,a),yes?["B0HE"]:[]);
 }
 for(const delta of [-1,0,1]){
  const {m,h}=fixture(1,true);
  const units=points(m);
  const bow=units.find(u=>u.role==="ranged"),sword=units.find(u=>u.role==="melee");
  const tiny=m.spawnSummoned(h,{...data.summonedUnits.n00H,collision:0},[-1200,832]);
  cast(m,h);m.advance(16);
  place(m,bow,908*fixed+delta);
  place(m,sword,-916*fixed-delta);
  place(m,tiny,0,901*fixed+delta);
  replay(m,1);
  for(const u of [bow,sword,tiny])assert.deepEqual(ids(m,u),delta<0?["B0HE"]:[]);
 }
});
test("10-frame entry, 40-frame pulse, 80-frame lifetime and moving caster",()=>{
 const {m,h,a}=fixture(1,true);
 const attack=damage(m,a);
 const f=cast(m,h);
 place(m,a,-924*fixed+1);
 m.advance(17);
 assert.deepEqual(damage(m,a),raised(attack,5000));
 place(m,h,1);
 m.advance(79);
 assert.equal(m.frame,f+96);
 assert.deepEqual(damage(m,a),raised(attack,5000));
 replay(m,1);
 assert.deepEqual(damage(m,a),attack);
 place(m,h,0);
 m.advance(9);
 assert.deepEqual(damage(m,a),attack);
 replay(m,1);
 assert.deepEqual(damage(m,a),raised(attack,5000));
 assert.equal(m.frame,f+107);
 m.advance(20);
 place(m,h,1);
 replay(m,79);
 assert.deepEqual(ids(m,a),["B0HE"]);
 replay(m,1);
 assert.deepEqual(ids(m,a),[]);
});
test("leaving and re-entering between scans does not refresh, a sampled return does",()=>{
 for(const elapsed of [9,10]){
  const {m,h,a}=fixture(1,true);
  const f=cast(m,h);
  m.advance(17);
  const expiry=()=>a.skillState.attackPercentBonuses.find(entry=>entry.buff==="B0HE").until;
  assert.equal(expiry(),f+97);
  place(m,a,1000*fixed);
  m.advance(elapsed);
  place(m,a,500*fixed);
  replay(m,20-elapsed);
  assert.equal(expiry(),f+(elapsed===9?97:117));
  replay(m,10);
  assert.equal(expiry(),f+127);
 }
});
test("melee and ranged lane units, summoned, invulnerable and immune, hidden, locust, enemy or building",()=>{
 const {m,h,a,b}=fixture(3,true);
 const soldiers=points(m);
 const melee=soldiers.find(u=>u.role==="melee"),ranged=soldiers.find(u=>u.role==="ranged");
 const tower=[...m.units.values()].find(u=>u.kind==="structure"&&u.team===1&&u.role==="tower");
 const spawn=(x,fields)=>{const u=m.spawnSummoned(h,data.summonedUnits.n00H,[x,832],{});Object.assign(u,fields);return u;};
 const air=spawn(-1440,{definition:{...data.summonedUnits.u00G,nativeAbilityIds:[]}}),mechanical=spawn(-1420,{mechanical:true});
 const good=[melee,ranged,spawn(-1440,{}),a,b,air,mechanical];
 const hidden=spawn(-1390,{hidden:true}),locust=spawn(-1470,{nativeAbilities:["Aloc"]});
 locust.definition={...locust.definition,nativeAbilityIds:["Aloc"]};
 const ward=spawn(-1390,{ward:true}),harmless=spawn(-1430,{definition:{...data.summonedUnits.n00H,attackMin:0,attackMax:0,range:0}});
 const excluded=[hidden,locust,tower,m.hero(1),ward,harmless];
 a.invulnerable=true;b.magicImmune=true;
 for(const [i,u]of [...good,...excluded].entries())place(m,u,100*fixed,i*60*fixed);
 const base=[...good,...excluded].map(u=>damage(m,u));
 cast(m,h);m.advance(17);
 for(const [i,u]of [...good,...excluded].entries()){
  const eligible=i<good.length;
  assert.deepEqual(damage(m,u),eligible?raised(base[i],10000):base[i],u.kind+" "+u.key);
  assert.equal(ids(m,u).includes("B0HE"),eligible,u.kind+" "+u.key);
 }
 return {good:good.map(u=>u.key),excluded:excluded.map(u=>u.key)};
});
test("base damage excludes flat equipment and stacks with independent modifiers",()=>{
 const {m,h,a}=fixture(3,true);
 const plain=damage(m,h),ally=damage(m,a);
 equip(m,h,"I04M",1);
 const flat=damage(m,h)[0]-plain[0];
 assert(flat>0);
 a.skillState.attackPercentBonuses=[{stackGroup:"B0HE",ability:"other",damageBasisPoints:2000,until:700},{stackGroup:"venge",ability:"other",damageBasisPoints:1500,until:700}];
 cast(m,h);m.advance(17);
 assert.deepEqual(damage(m,h),raised(plain,20000).map(value=>value+flat));
 const other=ally.map(value=>Math.floor(value*11500/10000));
 assert.deepEqual(damage(m,a),other.map((value,i)=>value+raised(ally,10000)[i]-ally[i]));
 m.advance(550);
 assert.deepEqual(damage(m,a),other);
});
test("stronger aura is not renewed by weaker pulses and dead recipients lose their aura",()=>{
 const {m,h,a,enemy}=fixture(1,true);
 const original=damage(m,a);
 const f=cast(m,h);
 a.skillState.attackPercentBonuses=[{stackGroup:"B0HE",buff:"B0HE",ability:"A2Z6",commandAura:true,source:777,damageBasisPoints:10000,until:f+48}];
 m.advance(47);
 assert.deepEqual(damage(m,a),raised(original,10000));
 replay(m,1);
 assert.deepEqual(damage(m,a),original);
 m.advance(39);
 assert.deepEqual(damage(m,a),raised(original,5000));
 m.damage(enemy,a,a.hp+500000,"pure");
 assert.deepEqual(damage(m,a),original);
 a.respawn=m.frame;
 replay(m,22);
 assert(a.hp>0);
 assert.deepEqual(damage(m,a),original);
});
test("invisible and burrowed sources retain personal damage while allies expire",()=>{
 for(const flag of ["invisible","burrowed"]){
  const {m,h,a}=fixture(2,true);
  const own=damage(m,h),other=damage(m,a);
  const f=cast(m,h);
  a.invisible=true;
  replay(m,17);
  assert.deepEqual(damage(m,a),raised(other,7500));
  h[flag]=true;
  m.advance(79);
  assert.deepEqual(damage(m,a),raised(other,7500));
  replay(m,1);
  assert.equal(m.frame,f+97);
  assert.deepEqual(damage(m,a),other);
  assert.deepEqual(damage(m,h),raised(own,15000));
  h[flag]=false;
  m.advance(29);
  assert.deepEqual(damage(m,a),other);
  replay(m,1);
  assert.deepEqual(damage(m,a),raised(other,7500));
 }
});
test("armlet toggling recomputes only the primary attribute part of base damage",()=>{
 const {m,h}=fixture(2);
 const plain=damage(m,h);
 equip(m,h,"I00Q",2);
 const off=damage(m,h);
 cast(m,h);m.advance(7);
 const strengthened=raised(plain,15000);
 assert.deepEqual(damage(m,h),strengthened.map((value,i)=>value+off[i]-plain[i]));
 assert(send(m,0,"use",{arg:2}));
 replay(m,14);
 assert.equal(h.inventory[2].id,"I00M");
 const on=raised(plain.map(value=>value+25),15000);
 assert.deepEqual(damage(m,h),on.map((value,i)=>value+off[i]-plain[i]+31));
 assert(send(m,0,"use",{arg:2}));
 replay(m,1);
 assert.deepEqual(damage(m,h),strengthened.map((value,i)=>value+off[i]-plain[i]));
});
test("attack release uses the currently applied aura",()=>{
 const {m,h,a,enemy}=fixture(3,true);
 const original=damage(m,a);
 cast(m,h);m.advance(17);
 a.nextAttack=0;
 assert(send(m,a.actor,"attack",{target:enemy.id}));
 for(let k=0;k<22&&!m.effects.some(hit=>hit.kind==="attack"&&hit.source===a.id);k++)m.advance();
 const shot=m.effects.find(hit=>hit.kind==="attack"&&hit.source===a.id);
 assert(shot);
 const [low,high]=raised(original,10000);
 assert(shot.amount>=low*100&&shot.amount<=high*100);
 return {base:original,amount:shot.amount};
});
for(const age of [0,5,6,7,16,17,24])test("death cancels aura at "+age,()=>{
 const {m,h,a,enemy}=fixture(2,true);
 const ally=damage(m,a);
 cast(m,h);
 if(age)m.advance(age);
 m.damage(enemy,h,h.hp+500000,"pure");
 const corpse=m.corpses.find(entry=>entry.source===h.id);
 assert.equal(corpse.model,age>=6?red.model:blue.model);
 const boosted=age>=17?raised(ally,7500):ally;
 assert.deepEqual(damage(m,a),boosted);
 assert.deepEqual(ids(m,a),age>=17?["B0HE"]:[]);
 h.respawn=m.frame;
 replay(m,22);
 assert(h.hp>0);
 assert.equal(m.blueprint(h).id,"H001");
 assert.equal(art(m).length,age>=7?1:0);
 m.advance(96-age-22);
 assert.deepEqual(damage(m,a),boosted);
 replay(m,1);
 assert.deepEqual(damage(m,a),ally);
});
test("interruption and insufficient mana leave no deferred event",()=>{
 const {m,h}=fixture(0);
 assert(!m.canCast(h,3));
 assert(send(m,0,"learn",{arg:3}));
 const mana=h.mana;
 assert(send(m,0,"cast",{arg:3}));
 assert(send(m,0,"stop"));
 m.advance(16);
 assert.equal(h.mana,mana);
 assert.equal(h.cooldowns[3],0);
 h.mana=9999;
 assert(!m.canCast(h,3));
 assert.equal(art(m).length,0);
 assert.equal(m.blueprint(h).model,blue.model);
});
test("source-derived status aliases and positive titles",()=>{
 for(const buff of ["B009","B0HE","B0HO"]){
  assert.equal(buffTitleColor(buff),"#00ff00");
  const [icon,name,description]=data.unitBuffs.rows[buff];
  assert(icon.endsWith("btnsvengs.blp"));
  assert.deepEqual([name,description],["God's Strength","This unit's damage is increased."]);
 }
 assert(!data.unitBuffs.rows.B0DP);
});

results.passed=!results.failures.length&&results.maxBytes<=20;
await writeFile(new URL("result.json",out),JSON.stringify(results,null,2)+"\n");
console.log(JSON.stringify({...results,cases:results.cases.length,failures:results.failures.map(r=>r.name)}));
assert(results.passed);
