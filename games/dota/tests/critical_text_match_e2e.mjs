import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createHash}from "node:crypto";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {fixed}from "../shared/navigation.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {applyBlind}from "../shared/blind.mjs";
import {launchAttackBounce}from "../shared/attack-projectiles.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/critical-65/",base);
await mkdir(out,{recursive:true});
const read=file=>readFile(new URL("assets/"+file,base));
const raw=await read("combat.json"),data=JSON.parse(raw),manifest=JSON.parse(await read("manifest.json"));
const grid=new Uint8Array(await read(manifest.assets["dota-pathing.bin"].file));
const report={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),cases:[],failures:[],frames:0,maxBytes:0,operations:0};
function test(name,action){
 try{report.cases.push({name,...action()});}
 catch(error){report.failures.push({name,error:error.stack.slice(0,490)});}
}
const create=()=>new DotaMatch(grid,data,"duel");
const displayed=m=>m.events.filter(e=>e.kind==="criticalStrike");
const roll=m=>m.events.findLast(e=>e.kind==="critical");
function send(m,type,fields={},actor=0){
 const bytes=encodeOperation({actor,type,arg:0,frame:m.frame+1,sequence:m.sequences[actor]+1,...fields});
 assert(bytes.byteLength<=20);report.maxBytes=Math.max(report.maxBytes,bytes.byteLength);report.operations++;
 assert(m.apply(decodeOperation(bytes)));m.advance();assert(!m.events.some(e=>e.kind==="rejected"));
}
function setup(key,slot=-1,rank=0,items=[]){
 const m=create();
 for(const [actor,hero]of [key,key==="sniper"?"sven":"sniper"].entries())send(m,"pick",{arg:heroes.indexOf(hero)},actor);
 const [h,target]=m.players;
 for(const u of m.units.values()){
  m.clearOrder(u);
  if(u.kind!=="hero"){u.hp=0;continue;}
  Object.assign(u,worldPoint(-960+u.actor*(key==="sniper"?490:94),832),{idleAggro:false,order:{type:"hold"},level:25,points:25,nextAttack:0});
  m.updateVitals(u);u.hp=u.maxHp=2000000;u.mana=u.maxMana=1000000;
 }
 m.unitBodies.invalidate();m.vision.update(m,true);
 for(let n=0;n<rank;n++)send(m,"learn",{arg:slot});
 for(const [i,id]of items.entries())h.inventory[i]=m.itemRules.newEntry(id,0);
 m.syncInventory(h);
 if(key==="bountyHunter")m.advance(255);
 return {m,h,target};
}
function replay(m,count){
 const peer=create();
 peer.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.deepEqual(peer.events,[]);
 const before=m.eventId;
 for(let i=0;i<count;i++){
  m.advance();peer.advance();report.frames++;
  assert.equal(m.checksum(),peer.checksum());
 }
 assert.deepEqual(displayed(peer),displayed(m).filter(e=>e.n>before));
}
function start(m,h,target){
 const inverse=value=>Math.imul(value-1013904223,4276115653)>>>0;
 m.seed=inverse(inverse(0));
 send(m,"attack",{target:target.id});
 assert.equal(h.windup?.type,"attack");
 assert.equal(displayed(m).length,0);
 replay(m,h.windup.at-m.frame);
}
function validate(m,h,target,multiplier){
 const event=roll(m);
 assert(event,"missing roll");
 assert.equal(event.multiplierBasisPoints,multiplier);
 assert.equal(displayed(m).length,1,"expected exactly one displayed critical");
 const [tag]=displayed(m);
 assert.equal(tag.frame,m.frame);
 assert.equal(tag.text,Math.trunc(event.amount/100)+"!");
 assert.deepEqual([tag.source,tag.target,tag.textTarget],[h.id,target.id,h.id]);
 assert.deepEqual([tag.x*fixed,tag.y*fixed],[h.x,h.y]);
 assert.deepEqual(tag.floatingText,data.attackRules.criticalText);
 assert.equal(tag.amount,event.amount);
 assert(!tag.text.includes("×"));
 return {roll:event.amount,hpLoss:target.maxHp-target.hp,text:tag.text,multiplier,frame:m.frame};
}
for(const [key,slot,values]of [
 ["juggernaut",2,[20000,20000,20000,20000]],["skeletonKing",2,[15000,20000,25000,30000]],
 ["phantomAssassin",3,[23000,34000,45000]],["chaosKnight",2,[15000,20000,25000,30000]],
 ["bountyHunter",1,[15000,17500,20000,22500]],["brewmaster",2,[20000,20000,20000,20000]]
])for(const [i,value]of values.entries())test(key+"-"+(i+1),()=>{
 const {m,h,target}=setup(key,slot,i+1);
 start(m,h,target);
 const sample=validate(m,h,target,value);
 assert(sample.hpLoss>0);replay(m,2);
 return sample;
});
for(const [id,multiplier]of [["I09C",17500],["I0A3",24000]])for(const key of ["sven","sniper"])test(key+"-"+id,()=>{
 const {m,h,target}=setup(key,-1,0,[id]);
 start(m,h,target);assert.equal(roll(m)?.itemId,id);
 if(key==="sniper"){
  assert(!displayed(m).length);
  const shot=m.effects.find(e=>e.kind==="attack"&&e.source===h.id);
  assert(shot&&shot.at>m.frame);h.x+=64*fixed;h.y+=7;replay(m,shot.at-m.frame);
 }
 const result=validate(m,h,target,multiplier);
 assert.notEqual(result.roll,result.hpLoss);
 return result;
});
for(const mode of ["normal","miss","dodge","death","invulnerable","canceled","lethal","both","bounce","evade"])test(mode,()=>{
 const ranged=["dodge","death","invulnerable","evade"].includes(mode);
 const {m,h,target}=ranged?setup("sniper",-1,0,["I09C"]):setup("juggernaut",2,mode==="normal"?0:4,mode==="both"?["I09C","I0A3","I099"]:[]);
 if(mode==="canceled"){
  send(m,"attack",{target:target.id});assert(h.windup);send(m,"stop");replay(m,20);assert(!roll(m)&&!displayed(m).length);return;
 }
 if(mode==="miss")assert(applyBlind(m,h,3000,"B02P",{source:target.id,ability:"A049",missBasisPoints:10000}));
 if(mode==="lethal")target.hp=1;
 if(mode==="evade"){
  target.skillState.nativeAbilityLevels={AEev:1};
  target.skillState.evasionBonuses=[{ability:"AEev",evasionBasisPoints:10000,until:m.frame+300}];
 }
 start(m,h,target);
 if(mode==="normal"){assert(!roll(m)&&!displayed(m).length);return;}
 assert(roll(m));
 if(ranged){
  const shot=m.effects.find(e=>e.kind==="attack"&&e.source===h.id);
  assert(!displayed(m).length);
  if(mode==="dodge")m.disjoint(target);
  if(mode==="death")m.damage(h,target,target.hp,"pure");
  if(mode==="invulnerable")target.invulnerable=true;
  replay(m,shot.at-m.frame);
 }
 if(mode==="miss"||mode==="evade")assert(m.events.some(e=>e.kind==="miss"));
 if(mode==="lethal")assert(!target.hp);
 if(["lethal","both","bounce"].includes(mode)){
  const sample=validate(m,h,target,20000);
  if(mode==="bounce"){
   const extra=[...m.units.values()].find(u=>u.team===1&&u.kind==="creep");
   Object.assign(extra,worldPoint(-760,832),{hp:extra.maxHp});
   launchAttackBounce(m,h,target,extra,{amount:sample.roll,critical:20000,attackType:"hero"},{speed:0});
   assert.equal(displayed(m).length,1);
  }
  return sample;
 }
 assert.equal(displayed(m).length,0);
});
report.passed=!report.failures.length;
await writeFile(new URL(process.argv.includes("--before")?"match-red.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,count:report.cases.length,frames:report.frames,ops:report.operations,failures:report.failures.map(e=>e.name)}));
if(!report.passed)process.exitCode=1;
