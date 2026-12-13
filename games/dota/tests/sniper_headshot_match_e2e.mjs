import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint,armorDamage}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {hasUnitAbility}from "../shared/spell-protection.mjs";
import {slowModifiers}from "../shared/skill-modifiers.mjs";
import {visibleBuffs}from "../web/unit-buffs.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/sniper-63/headshot/match/",base);
await mkdir(out,{recursive:true});
const read=path=>readFile(new URL(path,base));
const raw=await read("assets/combat.json"),data=JSON.parse(raw),manifest=JSON.parse(await read("assets/manifest.json"));
const grid=new Uint8Array(await read("assets/"+manifest.assets["dota-pathing.bin"].file));
const report={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),operations:0,maxBytes:0,restored:0,frames:0,cases:[],failures:[]};
function run(name,exercise){
 try{report.cases.push({name,...exercise()});}
 catch(error){report.failures.push({name,error:error.stack.slice(0,760)});}
}
function send(m,type,fields={}){
 const bytes=encodeOperation({type,actor:0,sequence:m.sequences[0]+1,frame:m.frame+1,...fields});
 assert(bytes.byteLength<=20);
 assert(m.apply(decodeOperation(bytes)));
 report.maxBytes=Math.max(report.maxBytes,bytes.byteLength);report.operations++;
 m.advance();
 assert(!m.events.some(e=>e.kind==="rejected"&&e.actor===0&&e.frame===m.frame),type);
}
function fixture(level=1){
 const m=new DotaMatch(grid,data,"duel",{playerTeams:[1,0,1]});
 for(const [actor,key]of ["sniper","sven","axe"].entries())assert(m.pick(actor,heroes.indexOf(key)));
 for(const u of m.units.values())if(u.kind!=="hero")u.hp=0;
 const [hero,target,ally]=m.players;
 for(const [i,u]of m.players.entries()){
  m.giveExperience(u,15200);
  Object.assign(u,{hp:u.maxHp,mana:u.maxMana,idleAggro:false,nextAttack:9999,order:{type:"hold"}},worldPoint(-960+i*192,-640));
 }
 m.unitBodies.invalidate();m.vision.update(m,true);m.advance(40);
 for(let n=0;n<level;n++)send(m,"learn",{arg:1});
 return {m,hero,target,ally};
}
function restore(m,count){
 const peer=new DotaMatch(grid,data,"duel");
 peer.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.equal(peer.checksum(),m.checksum());
 const cursor=m.eventId;
 for(let i=0;i<count;i++){
  m.advance();peer.advance();
  assert.equal(peer.checksum(),m.checksum(),"frame "+m.frame);
 }
 assert.deepEqual(peer.events,m.events.filter(e=>e.n>cursor));
 report.restored++;report.frames+=count;
}
const mask=8388607,threshold=3355444;
function seed(draw){return Math.imul(draw-1013904223,6314181)&mask;}
function start(f,draw=0,victim=f.target){
 f.hero.nextAttack=0;f.m.seed=seed(draw);
 send(f.m,"attack",{target:victim.id});
 assert.equal(f.hero.windup?.target,victim.id);
 return f.m.frame;
}
function rearm(f,draw=0,victim=f.target){
 const {m,hero}=f;
 m.clearOrder(hero);hero.nextAttack=0;m.seed=seed(draw);
 assert(m.attack(hero,victim,m.stats(hero)));assert.equal(hero.windup?.target,victim.id);
 m.clearOrder(hero);hero.nextAttack=9999;
}
function bonus(f,rank=f.hero.skills[1]){return armorDamage((rank*25-10)*100,f.m.stats(f.target).armor100);}
function slow(u){return u.skillState?.slows?.find(e=>e.buff==="B0HD");}
function markers(m,u,enabled){
 for(const id of ["A2YK","A2YL","B0HD","A2YM"])assert.equal(hasUnitAbility(m,u,id),enabled,id);
 assert.equal(Boolean(slow(u)),enabled);
 assert.equal(visibleBuffs(m,u,1).some(e=>e.id==="B0HD"),enabled);
}
function spawn(f,fields={},owner=f.target){
 const u=f.m.spawnSummoned(owner,{...data.creeps.sentinel.melee,hp:4000,...fields},[-680,-640]);
 Object.assign(u,{nextAttack:9999,idleAggro:false,order:{type:"hold"}},worldPoint(-680,-640));
 return u;
}
for(const rank of [1,2,3,4]){
 run("projectile-and-status-"+rank,()=>{
  const f=fixture(rank),{m,hero,target}=f;
  const before=m.stats(target),begin=start(f,threshold-1);
  assert.equal(m.seed&mask,threshold-1);assert.equal(hero.skillState.nativeIntegers[4347],1);
  assert.equal(hero.skillState.headshot.watches[0].until,begin+30);
  const digest=m.checksum();hero.skillState.headshot.watches[0].until--;assert.notEqual(m.checksum(),digest);hero.skillState.headshot.watches[0].until++;
  restore(m,hero.windup.at-m.frame);
  const shot=m.effects.find(e=>e.kind==="attack");
  assert(shot&&!shot.miss);markers(m,target,false);
  const hp=target.hp,random=m.seed;
  restore(m,shot.at-m.frame);
  assert.equal(hp-target.hp,armorDamage(shot.amount,before.armor100)+bonus(f));
  assert.equal(m.seed,random);assert.equal(hero.skillState.headshot.watches.length,0);
  assert.equal(hero.skillState.nativeIntegers[4347],2);
  assert.equal(hero.skillState.headshotUntilMs,m.frame*50+500);
  assert.equal(target.skillState.headshotUntilMs,undefined);
  markers(m,target,true);assert.equal(target.stunUntil,0);
  assert.equal(m.stats(target).speed,100);assert(m.stats(target).interval>before.interval);
  assert.deepEqual(slowModifiers(target,m.frame),{movement:[10000],attack:10000});
  restore(m,10);markers(m,target,true);restore(m,1);markers(m,target,false);
  assert.equal(m.stats(target).speed,before.speed);
  assert.equal(m.stats(target).interval,before.interval);
  return {begin,hit:shot.at,removed:m.frame,bonus:bonus(f)};
 });
}
for(const draw of [0,threshold-1,threshold,threshold+1,mask]){
 run("strict-real-draw-"+draw,()=>{
  const f=fixture(),{m,hero,target}=f;
  const at=start(f,draw);
  assert.equal(m.seed&mask,draw);
  assert.equal(hero.skillState.headshot.watches.length,Number(draw<threshold));
  if(draw>=threshold){
   assert.notEqual(hero.skillState.nativeIntegers?.[4347],1);
   rearm(f);assert.equal(hero.skillState.headshot.watches.length,1);
  }
  const hp=target.hp;m.damage(hero,target,100,"pure");
  assert.equal(hp-target.hp,100+bonus(f));
  return {at,draw};
 });
}
for(const delay of [1,2,3]){
 run("gate-"+delay,()=>{
  const f=fixture(),{m,hero}=f;start(f);send(m,"stop");m.advance(delay-1);
  rearm(f,1);
  assert.equal(m.seed===seed(1),delay<2);
  assert.equal(hero.skillState.headshot.watches.length,delay<2?1:2);
 });
}
for(const delay of [29,30,31]){
 run("interrupted-windup-and-damage-"+delay,()=>{
  const f=fixture(),{m,hero,target,ally}=f;
  const other=spawn(f);
  start(f);send(m,"stop");assert(!hero.windup);hero.nextAttack=9999;
  m.damage(ally,target,100,"pure");m.damage(hero,other,100,"pure");
  m.damage(hero,target,0,"physical");target.magicImmune=true;
  assert.equal(m.damage(hero,target,500,"magic"),0);markers(m,target,false);
  restore(m,delay-1);assert(!m.effects.some(e=>e.kind==="attack"));
  const hp=target.hp;m.damage(hero,target,100,"pure");
  assert.equal(hp-target.hp,100+(delay<30?bonus(f):0));markers(m,target,delay<30);
  m.damage(hero,target,100,"pure");assert.equal(hp-target.hp,200+(delay<30?bonus(f):0));
 });
}
run("shrapnel-consumes-first-and-shot-does-not-repeat",()=>{
 const f=fixture(),{m,hero,target}=f;
 send(m,"learn",{arg:0});send(m,"groundCast",{arg:0,x:-768,y:-640});
 m.advance(6);const first=m.zones[0].first;
 m.advance(first-m.frame-3);start(f);
 send(m,"learn",{arg:1});assert.equal(hero.skills[1],2);
 const hp=target.hp;restore(m,1);assert.equal(m.frame,first);
 assert.equal(hp-target.hp,900+bonus(f));markers(m,target,true);
 assert.deepEqual(slowModifiers(target,m.frame),{movement:[10000,1500],attack:10000});
 restore(m,1);const shot=m.effects.find(e=>e.kind==="attack");
 const before=target.hp;restore(m,shot.at-m.frame);
 assert.equal(before-target.hp,armorDamage(shot.amount,m.stats(target).armor100));
 restore(m,first+11-m.frame);markers(m,target,false);
 assert.deepEqual(slowModifiers(target,m.frame),{movement:[1500],attack:0});
 assert(visibleBuffs(m,target,1).some(e=>e.id==="B0BB"));
});
run("independent-watches-same-and-other-target",()=>{
 const f=fixture(),{m,hero,target}=f,other=spawn(f);
 start(f);send(m,"stop");m.advance();rearm(f);m.advance(2);rearm(f,1,other);
 const hp=target.hp;m.damage(hero,target,100,"pure");
 assert.equal(hp-target.hp,100+bonus(f)*2);assert.equal(hero.skillState.headshot.watches.length,1);
 assert.equal(target.skillState.slows.filter(e=>e.buff==="B0HD").length,1);
 m.damage(hero,other,100,"pure");assert(slow(other));
 assert.equal(hero.skillState.headshot.watches.length,0);
});
run("guarded-targets-and-registration",()=>{
 for(const kind of ["unlearned","illusion","isIllusion","later-illusion","marker","structure","marker-level"]){
  const f=fixture(0),{m,hero,target}=f;
  if(kind==="illusion"||kind==="isIllusion")hero[kind]=true;
  if(kind!=="unlearned")send(m,"learn",{arg:1});
  if(kind==="later-illusion")hero.isIllusion=true;
  if(kind==="marker")target.nativeAbilities=["A04R"];
  if(kind==="marker-level")target.skillState.nativeAbilityLevels={A04R:1};
  if(kind==="structure")target.structure=true;
  start(f);assert.equal(m.seed,seed(0),kind);
  const hp=target.hp;m.damage(hero,target,100,"pure");assert.equal(hp-target.hp,100);
 }
});
run("source-identity",()=>{
 const f=fixture(),{m,hero,ally,target}=f;
 for(const other of [ally,spawn(f,{},hero)]){
  Object.assign(other,worldPoint(-704,-640));other.nextAttack=0;m.seed=seed(1);assert(m.attack(other,target,m.stats(other)));
  assert.equal(m.seed,seed(1));m.clearOrder(other);
 }
 start(f);
 m.damage(ally,target,1,"pure");assert.equal(hero.skillState.headshot.watches.length,1);
 m.damage(hero,target,1,"pure");assert.equal(hero.skillState.headshot.watches.length,0);
});
run("legal-friendly-deny",()=>{
 const f=fixture(),{m,hero}=f;
 const unit=spawn(f,{},hero);
 assert(!m.canAttack(hero,unit,true));unit.hp=Math.floor(unit.maxHp/2)-1;
 assert(m.canAttack(hero,unit,true));start(f,0,unit);
 const hp=unit.hp;m.damage(hero,unit,1,"pure");assert(hp-unit.hp>1);assert(slow(unit));
});
run("damage-without-slow-on-bj1",()=>{
 const ids="n027 u014 u015 u016 u01D u01E u01F u017 u019 u018 u01A u01B u01C".split(" ");
 for(const id of ids){
  const f=fixture(),u=spawn(f,{id}),{m,hero}=f;
  rearm(f,0,u);
  const hp=u.hp;m.damage(hero,u,100,"pure");
  assert(hp-u.hp>100,id);markers(m,u,false);
 }
 return {types:ids.length};
});
run("overlap-first-removal-and-death",()=>{
 const f=fixture(),{m,hero,target}=f;
 rearm(f);m.damage(hero,target,1,"pure");m.advance(5);rearm(f);m.damage(hero,target,1,"pure");
 assert.equal(target.skillState.slows.filter(e=>e.buff==="B0HD").length,1);
 restore(m,5);markers(m,target,true);restore(m,1);markers(m,target,false);
 rearm(f);m.damage(hero,target,1,"pure");markers(m,target,true);
 restore(m,5);markers(m,target,false);
 rearm(f);m.damage(hero,target,1,"pure");markers(m,target,true);
 m.killNoReward(hero,target,"fixture");markers(m,target,false);
 restore(m,12);
});
for(const offset of [-1,0,1]){
 run("target-clock-strict-"+offset,()=>{
  const f=fixture(),{m,hero,target}=f;
  rearm(f);m.damage(hero,target,1,"pure");
  target.skillState.headshotUntilMs=m.frame*50+510+offset;
  restore(m,11);markers(m,target,offset>=0);
  m.killNoReward(hero,target,"fixture");markers(m,target,false);
 });
}
run("lethal-bonus-once",()=>{
 const f=fixture(),{m,hero,target}=f;rearm(f);
 target.hp=bonus(f)-1;m.damage(hero,target,100,"pure");
 assert.equal(target.hp,0);assert.equal(target.deaths,1);
 assert.equal(m.events.filter(e=>e.kind==="death"&&e.target===target.id).length,1);
 markers(m,target,false);restore(m,12);
});
run("external-gate-and-late-exemption",()=>{
 const f=fixture(),{m,hero,target}=f;
 hero.skillState.nativeIntegers??={};
 hero.skillState.nativeIntegers[4347]=1;
 rearm(f,2);assert.equal(m.seed,seed(2));assert.equal(hero.skillState.headshot.watches.length,0);
 hero.skillState.nativeIntegers[4347]=2;
 rearm(f,2);assert.equal(hero.skillState.headshot.watches.length,1);
 target.nativeAbilities=["A04R"];
 const hp=target.hp;m.damage(hero,target,1,"pure");assert.equal(hp-target.hp,1+bonus(f));markers(m,target,true);
});
run("pre-life-physical-damage-profile",()=>{
 const f=fixture(),{m,hero,target}=f;
 rearm(f);
 const hp=target.hp,events=[],damage=m.damage;
 m.damage=function(source,victim,amount,type,options){
  const before=victim.hp;
  const result=damage.call(this,source,victim,amount,type,options);
  events.push({before,amount,type,options,source:source.id,target:victim.id});
  return result;
 };
 try{m.damage(hero,target,123,"pure");}finally{delete m.damage;}
 assert.equal(events.length,2);
 assert.deepEqual(events[0],{before:hp,amount:1500,type:"physical",source:hero.id,target:target.id,options:{origin:"script",attack:true,ranged:true,attackType:"ATTACK_TYPE_HERO",damageType:"DAMAGE_TYPE_NORMAL"}});
 assert.equal(hp-target.hp,123+bonus(f));
});
run("caster-death-does-not-erase-flight",()=>{
 const f=fixture(),{m,hero,target}=f;
 start(f);restore(m,hero.windup.at-m.frame);
 const shot=m.effects.find(e=>e.kind==="attack");
 const hp=target.hp,armor=m.stats(target).armor100;
 m.killNoReward(target,hero,"fixture");hero.respawn=99999;
 restore(m,shot.at-m.frame);
 assert.equal(hp-target.hp,armorDamage(shot.amount,armor)+bonus(f));
 markers(m,target,true);restore(m,11);markers(m,target,false);
});
run("death-retires-slow-timer",()=>{
 const f=fixture(),{m,hero,target}=f;
 rearm(f);m.damage(hero,target,1,"pure");markers(m,target,true);
 m.killNoReward(hero,target,"fixture");markers(m,target,false);
 m.advance(3);target.hp=target.maxHp;target.deathNotified=false;
 rearm(f);m.damage(hero,target,1,"pure");markers(m,target,true);
 restore(m,8);markers(m,target,true);
 restore(m,3);markers(m,target,false);
});
run("ordinary-slows-do-not-display-headshot",()=>{
 const {m,target}=fixture();
 target.slowUntil=m.frame+99;target.attackSlowUntil=m.frame+99;
 assert(!visibleBuffs(m,target,1).some(e=>e.id==="B0HD"));
});
report.passed=report.failures.length===0;
await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,cases:report.cases.length,failed:report.failures.map(row=>row.name),restores:report.restored,operations:report.operations}));
assert(report.passed);
