import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {heroes,worldPoint}from "../shared/combat-rules.mjs";
import {decodeOperation,encodeOperation}from "../shared/movement.mjs";

const local=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/feedback-64/regen/",local);
await mkdir(out,{recursive:true});
const read=key=>readFile(new URL("assets/"+key,local));
const raw=await read("combat.json"),data=JSON.parse(raw),manifest=JSON.parse(await read("manifest.json"));
const grid=new Uint8Array(await read(manifest.assets["dota-pathing.bin"].file));
const report={ruleVersion,combatSha256:createHash("sha256").update(raw).digest("hex"),passed:false,cases:[],failures:[],frames:0};
const create=()=>new DotaMatch(grid,data,"duel",{playerTeams:[0,0,1]});
const first=create();
for(const [actor,key] of ["sven","axe","sniper"].entries())assert(first.pick(actor,heroes.indexOf(key)));
first.advance();
for(const u of first.units.values()){
 first.clearOrder(u);
 Object.assign(u,{idleAggro:false,nextAttack:99999,order:{type:"hold"}});
 if(u.kind==="hero")Object.assign(u,worldPoint(-960+u.actor*48,832),{hp:20000,mana:5000});
}
first.unitBodies.invalidate();first.vision.update(first,true);
const saved=first.checkpoint();
function test(name,run){
 const m=create();m.restore(saved);
 try{report.cases.push({name,...run(m,...m.players)});}
 catch(error){report.failures.push({name,error:error.stack.slice(0,420)});}
}
function use(m,id,target){
 const h=m.hero(0);
 h.inventory[0]=m.itemRules.newEntry(id,0);m.syncInventory(h);
 const packet=encodeOperation({type:"useTarget",arg:0,target:target.id,actor:0,sequence:1,frame:m.frame+1});
 assert.equal(packet.byteLength,16);assert(m.apply(decodeOperation(packet)));m.advance();
 assert(target.itemRegeneration);
}
function replay(m,frames){
 const other=create();other.restore(JSON.parse(JSON.stringify(m.checkpoint())));
 assert.deepEqual(m.itemVisuals(),other.itemVisuals());
 for(let i=0;i<frames;i++){m.advance();other.advance();assert.equal(m.checksum(),other.checksum());report.frames++;}
}
for(const [id,buff,attachment,model]of [
 ["I05F","B02Z","chest","effects\\sapphiricboost.mdx"],
 ["I05D","BIrm","origin","abilities\\spells\\other\\anrl\\anrltarget.mdx"],
 ...["I0AP","I0AO","I0AN"].map(id=>[id,"B04A","chest","abilities\\spells\\items\\scrollofrejuvenation\\scrollmanahealth.mdx"]),
])for(const ally of [false,true])test(id+"-"+ally,(m,h,a,enemy)=>{
 const target=ally?a:h;
 use(m,id,target);
 const state=target.itemRegeneration;
 assert.equal(state.nativeBuff,buff);assert.equal(state.begin,m.frame);
 assert(manifest.assets[model]);
 replay(m,25);
 const rows=m.itemVisuals().filter(v=>v.model===model);
 const begin=state.begin+(buff==="B02Z"?2:0);
 assert.deepEqual(rows.map(v=>[v.source,v.target,v.attachment,v.begin,v.sequence]),[[h.id,target.id,attachment,begin,buff==="B04A"?"birth":"stand"]]);
 m.damage(enemy,target,0,"pure");assert(target.itemRegeneration);
 m.damage(enemy,target,1,"pure");assert(!target.itemRegeneration);
 assert(!m.itemVisuals().some(v=>v.model===model));return {attachment,model};
});
test("last-tick-and-cleanup",(m,h)=>{
 use(m,"I05F",h);replay(m,199);assert(h.itemRegeneration);
 h.hp=12000;m.advance();assert.equal(h.hp,16000);
 assert(!h.itemRegeneration);assert(!m.itemVisuals().some(v=>v.model.endsWith("sapphiricboost.mdx")));
});
test("death-during-salve",(m,h)=>{
 use(m,"I05F",h);m.damage([...m.units.values()].find(u=>u.kind==="roshan"),h,999999,"pure");
 assert.equal(h.hp,0);replay(m,21);assert.equal(h.hp,0);assert(!h.itemRegeneration);
});
for(const shared of [false,true])test("announcement-"+shared,(m,h,a,enemy)=>{
 for(const player of [h,a])for(let hit=0;hit<2;hit++)m.damage(player,enemy,1,"pure");
 const killer=shared?[...m.units.values()].find(u=>u.team===0&&u.kind==="creep"):h;
 m.damage(killer,enemy,999999,"pure");
 const event=m.events.find(e=>e.kind==="firstBlood");
 assert(event);assert.deepEqual(event.actors,shared?[0,1]:[0]);
 assert.equal(event.gold,150);assert.equal(event.until,m.frame+200);
 assert.equal(m.events.filter(e=>e.reason==="firstBlood").reduce((n,v)=>n+v.gold,0),150);
 m.damage(enemy,a,999999,"pure");
 assert.equal(m.events.filter(e=>e.kind==="firstBlood").length,1);
 const other=create();other.restore(m.checkpoint());assert(!other.events.length);
 return {event};
});
report.passed=!report.failures.length;
await writeFile(new URL(process.argv.includes("--before")?"red.json":"match.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({count:report.cases.length,frames:report.frames,failures:report.failures.map(v=>v.name)}));
assert(report.passed);
