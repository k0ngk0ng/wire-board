import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {readFile,writeFile,mkdir}from "node:fs/promises";
import {DotaMatch,ruleVersion}from "../shared/match.mjs";
import {openingSeconds,openingGold}from "../shared/opening.mjs";
import {setupModes}from "../shared/setup-modes.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {TopPanel}from "../web/top-panel.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const out=new URL("validation/preparation/",base);
await mkdir(out,{recursive:true});
const raw=await readFile(new URL("assets/combat.json",base)),data=JSON.parse(raw);
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const report={passed:false,ruleVersion,combat:createHash("sha256").update(raw).digest("hex"),cases:[],checkpoints:0,inputs:0,largest:0};
const open=opts=>DotaMatch.open(grid,data,"duel",opts);
const wave=match=>match.draft.opening.waveAt;
const moveTo=(match,frame)=>{assert(frame>=match.frame);match.advance(frame-match.frame);assert.equal(match.frame,frame);};
const units=(match,kind)=>[...match.units.values()].filter(u=>u.kind===kind&&u.hp>0).length;
function send(m,actor,type,arg=0){
 const bytes=encodeOperation({actor,type,arg,sequence:m.sequences[actor]+1,frame:m.frame+1});
 assert(m.apply(decodeOperation(bytes)));
 report.inputs++;
 report.largest=Math.max(report.largest,bytes.byteLength);
}
function rejoin(match){
 const copy=new DotaMatch(grid,data,"duel");
 copy.restore(JSON.parse(JSON.stringify(match.checkpoint())));
 assert.deepEqual(copy.options,match.options);
 assert.equal(wave(copy),wave(match));
 assert.equal(openingSeconds(copy),openingSeconds(match));
 assert.equal(copy.checksum(),match.checksum());
 match.advance();
 copy.advance();
 assert.equal(copy.checksum(),match.checksum());
 assert.deepEqual(copy.events,match.events.filter(e=>e.frame===match.frame));
 report.checkpoints++;
}
function display(m,expected){
 const panel=TopPanel.view(m,0,true);
 assert.equal(panel.minutes*60+panel.seconds,expected);
 assert.equal(openingSeconds(m),expected);
}
try{
 assert.equal(wave(open({})),1200);
 const {preparationChoices,validPreparation}=await import("../shared/preparation.mjs");
 const choices=[30,60,90,120,180,0];
 assert.deepEqual(preparationChoices.map(pair=>pair[0]),choices);
 assert.deepEqual(setupModes.normalize({preparationSeconds:60}),{selection:"ap",easy:false});
 assert.equal(open({}).checksum(),open({preparationSeconds:60}).checksum());
 const invalid=[...choices.flatMap(v=>[v-1,v+1]),null,"60",true,false,89.5,[],{},-1,NaN,Infinity];
 for(const preparationSeconds of invalid){
  assert(!validPreparation(preparationSeconds));
  assert.throws(()=>open({preparationSeconds}));
 }
 report.rejected=invalid.length;
 const original={ap:3020,normal:2120,ar:1820,sd:2420};
 for(const selection of Object.keys(original)){
  for(const seconds of choices){
   const value={selection,preparationSeconds:seconds};
   const at=seconds?seconds*20:original[selection];
   const m=open(value);
   assert.equal(wave(m),at);
   assert.equal(wave(open({...value,easy:true})),at);
   assert.equal(m.options.preparationSeconds??60,seconds);
   assert.equal(m.draft.opening.stockAt,["ap","normal"].includes(selection)?300:0);
   if(seconds){
    display(m,seconds);
    moveTo(m,19);display(m,seconds);
    moveTo(m,20);display(m,seconds-1);
   }
   const horn=at-235;
   moveTo(m,299);
   if(selection==="ap")assert.equal(openingGold(m,0),4375);
   assert.equal(m.wave,0);
   moveTo(m,300);
   if(selection==="ar")assert(m.players.every(Boolean));
   else assert(setupModes.choices(m,0).length);
   if(seconds)display(m,seconds-15);
   assert(!setupModes.apply(m,{selection,preparationSeconds:seconds===60?30:60},true));
   assert(!m.apply({actor:0,sequence:1,frame:m.frame+1,type:"preparationSeconds",arg:30}));
   moveTo(m,horn-1);rejoin(m);
   assert.equal(m.events.filter(e=>e.key==="openingHorn").length,1);
   moveTo(m,at-1);
   if(seconds)display(m,1);
   assert.equal(m.wave,0);
   assert.equal(units(m,"creep"),0);
   assert.equal(m.drops.length,0);
   const unpicked=openingGold(m,0);
   if(selection==="ap")assert.equal(unpicked,4375-({0:74,30:0,60:0,90:13,120:43,180:74})[seconds]);
   rejoin(m);
   display(m,0);
   assert.equal(m.wave,1);
   assert.equal(units(m,"creep"),24);
   assert.equal(m.drops.length,2);
   moveTo(m,at+20);display(m,1);
   assert.equal(m.wave,1);
   report.cases.push({selection,seconds,at,horn,unpicked});
  }
 }
 const m=open({});
 moveTo(m,300);
 send(m,0,"pick",0);send(m,1,"pick",1);
 rejoin(m);
 assert.equal(m.phase,"playing");
 assert.equal(openingGold(m,0),4125);
 moveTo(m,1199);display(m,1);
 assert.equal(m.wave,0);rejoin(m);
 moveTo(m,1659);assert(!m.barracksWorking());
 rejoin(m);assert(m.barracksWorking());
 moveTo(m,1799);assert.equal(units(m,"neutral"),0);
 rejoin(m);assert.equal(m.wave,2);assert(units(m,"neutral")>0);
 const next=open({preparationSeconds:90});
 moveTo(next,310);
 next.phase="ended";next.winner=0;
 send(next,0,"restart");next.advance();
 assert.equal(next.round,2);
 assert.equal(wave(next),next.frame+1800);
 display(next,90);
 assert.equal(next.wave,0);
 rejoin(next);
 assert(report.largest<=20);
 report.passed=true;
}catch(error){report.error=error.stack;}
await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({...report,cases:report.cases.length}));
assert(report.passed);
