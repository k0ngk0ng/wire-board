import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {fixed}from "../shared/navigation.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {heroVisuals}from "../shared/hero-kits/registry.mjs";
import {visibleBuffs}from "../web/unit-buffs.mjs";
import {applyBlind}from "../shared/blind.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/sven-combat/match/",base);
await mkdir(out,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const report={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),nativeRuntimeObserved:false,operations:0,maxBytes:0,checks:0,cases:[],failures:[]};
const create=()=>new DotaMatch(grid,data,"duel",{playerTeams:[1,0,1,0]});
const specials=(m,name)=>m.events.filter(e=>e.kind==="skillEffect"&&e.phase===name);
const badges=(m,u)=>visibleBuffs(m,u,0).some(row=>row.id==="B0BV");
const active=(m,u)=>heroVisuals(m).filter(e=>e.target===u.id&&e.model?.endsWith("voodooauratarget.mdx"));
function test(name,run){
 try{report.cases.push({name,...run()});}
 catch(error){report.failures.push({name,error:error.stack.slice(0,780)});}
}
function send(m,type,arg=0,target=0,actor=0,extra={}){
 const packet=encodeOperation({type,actor,arg,target,frame:m.frame+1,sequence:m.sequences[actor]+1,...extra});
 assert(m.apply(decodeOperation(packet)));
 report.operations++;
 report.maxBytes=Math.max(report.maxBytes,packet.byteLength);
 m.advance();
 assert(!m.events.some(e=>e.kind==="rejected"&&e.frame===m.frame&&e.actor===actor));
}
function place(m,u,x,y=0){
 const p=worldPoint(-960,832);
 Object.assign(u,{x:p.x+x,y:p.y+y,nextAttack:100000,idleAggro:false,order:{type:"hold"},route:[],cursor:0});
 m.unitBodies.invalidate();
 m.vision.update(m,true);
}
function arena(slot,rank){
 const m=create();
 for(const [actor,key] of ["sven","sniper","lina","axe"].entries())send(m,"pick",heroes.indexOf(key),0,actor);
 for(const u of m.units.values())if(u.kind!=="hero")u.hp=0;
 for(const u of m.players){
  m.giveExperience(u,15200);m.updateVitals(u);
  u.hp=u.maxHp;u.mana=u.maxMana;
  place(m,u,[0,120,-160,545][u.actor]*fixed);
 }
 for(let i=0;i<rank;i++)send(m,"learn",slot);
 return {m,h:m.hero(0),main:m.hero(1),ally:m.hero(2),other:m.hero(3)};
}
function unit(m,owner,x,y=0,fields={}){
 const def={...data.creeps.sentinel.melee,hp:2000,collision:24,...fields};
 const u=m.spawnSummoned(owner,def,[-630,832]);
 place(m,u,x*fixed,y*fixed);
 return u;
}
function replay(m,count){
 const peer=create();
 peer.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.equal(peer.events.length,0);
 assert.equal(m.checksum(),peer.checksum());
 for(let i=0;i<count;i++){
  const before=m.eventId;
  m.advance();peer.advance();
  assert.deepEqual(m.events.filter(e=>e.n>before),peer.events.filter(e=>e.n>before));
  assert.equal(m.checksum(),peer.checksum());
  report.checks++;
 }
 assert.deepEqual(JSON.parse(JSON.stringify(m.checkpoint())),JSON.parse(JSON.stringify(peer.checkpoint())));
}
function cast(m){
 const previous=specials(m,"warcry").length;
 send(m,"cast",2);
 assert.equal(specials(m,"warcry").length,previous);
 m.advance(6);
 assert.equal(m.events.filter(e=>e.kind==="cast"&&e.skill===2).at(-1)?.frame,m.frame);
 return m.frame;
}
function hit(m,h,main){
 h.nextAttack=0;
 send(m,"attack",0,main.id);
 assert(h.windup?.at>m.frame);
 replay(m,h.windup.at-m.frame);
 assert.equal(m.events.filter(e=>e.kind==="strike"&&e.source===h.id).length,1);
}
for(const rank of [1,2,3,4])test("Warcry rank "+rank,()=>{
 const {m,h,main,ally}=arena(2,rank),before=m.stats(ally),mana=h.mana;
 const within=unit(m,h,925),outside=unit(m,h,-925);
 within.x--;outside.x--;
 place(m,ally,925*fixed);
 const f=cast(m);
 assert.equal(h.cooldowns[2],f+[640,520,400,280][rank-1]);
 assert.equal(h.mana,mana-2500);
 assert.equal(m.stats(ally).armor100,before.armor100+rank*400);
 assert.equal(m.stats(ally).speed,Math.round(before.speed*112/100));
 assert.equal(ally.warcryUntil,f+160);
 assert(badges(m,ally)&&badges(m,h)&&badges(m,within));
 assert(!badges(m,main)&&!badges(m,outside));
 const art=specials(m,"warcry");
 assert.equal(art.length,1);
 assert(art[0].model.endsWith("roarcaster.mdx")&&art[0].target===h.id&&art[0].attachment==="overhead");
 assert.equal(active(m,ally)[0].sequence,"Birth");
 place(m,ally,1400*fixed);place(m,outside,300*fixed);
 replay(m,9);
 assert.equal(active(m,ally)[0].sequence,"Birth");
 replay(m,1);
 assert.equal(active(m,ally)[0].sequence,"Stand");
 assert.equal(active(m,ally)[0].begin,f+10);
 assert.equal(active(m,outside).length,0);
 m.advance(149);
 assert(badges(m,ally));
 replay(m,1);
 assert(!badges(m,ally));
 assert.equal(active(m,ally).length,0);
 assert.equal(m.stats(ally).armor100,before.armor100);
 assert.equal(m.stats(ally).speed,before.speed);
 return {rank,expires:m.frame};
});
test("Warcry CK1, CI1 and BJ1 filters",()=>{
 const {m,h,main,ally}=arena(2,1);
 const allowed=[unit(m,h,150,90,{id:"n004",unitTypes:["ancient"]}),unit(m,h,160,-120,{unitTypes:["mechanical"]}),ally];
 allowed[0].magicImmune=true;ally.invulnerable=true;
 const denied=[unit(m,h,200,120,{id:"n027"}),unit(m,h,240,-90,{id:"u014"}),unit(m,h,230,20,{id:"u01C"}),unit(m,h,180,-230,{unitTypes:["ancient"]}),unit(m,h,300,20,data.creeps.sentinel.siege),main];
 cast(m);
 for(const u of allowed)assert.equal(u.warcryArmor,4,u.key);
 for(const u of denied)assert.equal(u.warcryUntil,0,u.key);
});
test("independent spellbook deadlines and death",()=>{
 for(const upgrade of [false,true]){
  const {m,h,ally,main}=arena(2,1);
  const f=cast(m);
  if(upgrade)send(m,"learn",2);
  h.cooldowns[2]=0;
  const second=cast(m);
  assert.equal(ally.warcryArmor,upgrade?12:4);
  assert.equal(m.stats(ally).speed,Math.round(data.heroes.lina.moveSpeed*112/100));
  h.inventory[0]=m.itemRules.newEntry("I0AW",0);
  m.syncInventory(h);
  m.damage(main,h,h.hp*2,"pure");
  assert(h.aegisPosition);
  assert.equal(h.warcryUntil,0);
  assert(ally.warcryUntil>m.frame);
  m.advance(f+159-m.frame);
  replay(m,1);
  assert.equal(ally.warcryArmor,upgrade?8:0);
  assert.equal(badges(m,ally),upgrade);
  replay(m,second-f);
  assert.equal(ally.warcryUntil,0);
 }
});
for(const rank of [1,2,3,4])test("Cleave secondary effects and damage rank "+rank,()=>{
 const {m,h,main,other,ally}=arena(1,rank);
 const edge=unit(m,main,300,324),wild=unit(m,main,300,-320);
 wild.team=-1;
 const immune=unit(m,main,358,-138);immune.magicImmune=true;
 const blocked=[unit(m,main,-100),unit(m,main,300,-325),unit(m,main,237,140,{targetTypes:["air"],movementType:"fly"}),unit(m,main,300,50),ally,main];
 blocked[3].invulnerable=true;
 const expected=[other,edge,wild,immune];
 hit(m,h,main);
 const hits=specials(m,"cleave");
 assert.deepEqual(hits.map(e=>e.target).sort(),expected.map(u=>u.id).sort());
 assert(hits.every(e=>e.model.endsWith("cleavedamagetarget.mdx")&&e.attachment==="chest"&&e.sequence==="Birth"));
 const stat=m.stats(h),possible=[];
 for(let n=stat.min;n<=stat.max;n++)possible.push(n*[20,35,50,65][rank-1]);
 assert(possible.includes(other.maxHp-other.hp));
 for(const u of expected)assert.equal(u.maxHp-u.hp,other.maxHp-other.hp);
 for(const u of blocked.slice(0,-1))assert.equal(u.hp,u.maxHp);
 assert(main.hp<main.maxHp);
 return {targets:hits.length,damage:other.maxHp-other.hp};
});
test("turned cleave follows the attacker",()=>{
 const {m,h,main,other}=arena(1,3);
 place(m,main,80*fixed,80*fixed);
 const diagonal=unit(m,main,425,425);
 hit(m,h,main);
 assert.deepEqual(specials(m,"cleave").map(e=>e.target),[diagonal.id]);
 assert.equal(other.hp,other.maxHp);
});
test("miss and ranged flying primary do not cleave",()=>{
 for(const miss of [true,false]){
  const {m,h,main,other}=arena(1,1);
  const target=miss?main:unit(m,main,100,30,{targetTypes:["air"],movementType:"fly"});
  if(miss)assert(applyBlind(m,h,3000,"B02P",{source:main.id,ability:"A049",missBasisPoints:10000,stackGroup:"B02P"}));
  if(m.canAttack(h,target,true))hit(m,h,target);
  else assert(!miss);
  if(miss)assert(m.events.some(e=>e.kind==="miss"));
  assert(!specials(m,"cleave").length);
  assert.equal(other.hp,other.maxHp);
 }
});
test("bolt SPELL_CAST fires once at weapon before cost, cancellation suppresses projectile",()=>{
 const {m,h,main}=arena(0,1);
 const mana=h.mana;
 send(m,"cast",0,main.id);
 const effects=specials(m,"stormBoltCast");
 assert.equal(effects.length,1);
 assert.equal(effects[0].frame,m.frame);
 assert.equal(effects[0].attachment,"weapon");
 assert.equal(effects[0].model,data.abilities.A190.stormBolt.castEffect.model);
 assert.equal(h.mana,mana);
 send(m,"stop");
 replay(m,10);
 assert(!m.effects.some(e=>e.ability==="A190"));
 assert.equal(h.cooldowns[0],0);
});
test("dodge marker already active when the projectile launches",()=>{
 const {m,h,main}=arena(0,1);
 place(m,main,500*fixed);
 send(m,"cast",0,main.id);
 m.advance(5);
 main.skillState.nativeIntegers={4422:1};
 replay(m,2);
 const flight=m.effects.find(e=>e.ability==="A190");
 assert(flight?.blocked);
 main.skillState.nativeIntegers[4422]=2;
 replay(m,11);
 assert(!m.effects.includes(flight));
 assert(!m.events.some(e=>e.kind==="impact"&&e.source===h.id));
 assert.equal(main.hp,main.maxHp);
});
report.passed=report.failures.length===0&&report.maxBytes<=20;
await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({...report,cases:report.cases.length,failures:report.failures.map(f=>f.name)}));
assert(report.passed);
