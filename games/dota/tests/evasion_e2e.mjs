import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/evasion/",base);await mkdir(output,{recursive:true});
const report={passed:false,scope:"Actual non-PA inventory aggregation, real melee evasion/on-hit pipeline and native-static23bit uniform boundaries",cases:[],maxOperationBytes:0,nativeRuntimeObserved:false};await writeFile(new URL("match.json",output),JSON.stringify(report));
try{
 const {evasionBasisPoints,rollEvasion,syncNativeEvasion,updateNativeEvasion,uniformDraw}=await import("../shared/evasion.mjs");
 const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("validation/phantom-assassin/candidate/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 function fixture(){const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"antiMage"],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;const hero=match.hero(0),target=match.hero(1);Object.assign(hero,worldPoint(-960,832),{level:16,skills:[1,0,0,0],points:0,idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(-860,832),{level:16,skills:[0,0,0,0],points:0,idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);match.vision.update(match,true);return {match,hero,target};}
 function restore(match){const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());return peer;}
 function equip(match,unit,slot,id){unit.inventory[slot]=id?match.itemRules.newEntry(id,0):null;match.syncInventory(unit);}
 {
  const words=[0xffffffff,4000000000,3999999999],ranges=[],value=uniformDraw({random(min,max){ranges.push([min,max]);return words.shift();}},1000000000);assert.equal(value,999999999);assert.equal(ranges.length,3);assert(ranges.every(([min,max])=>min===0&&max===0xffffffff));assert.equal(uniformDraw({random(){return 0xffffffff;}},4294967296),0xffffffff);for(const scale of [0,-1,1.5,4294967297])assert.throws(()=>uniformDraw({random(){return 0;}},scale));assert.throws(()=>uniformDraw({random(){return -1;}},100));
  report.cases.push("unbiased-raw32word-exact-rejection-limit-neighbors-full-range-and-invalid-inputs");
 }
 {
  const {match,target,hero}=fixture();equip(match,target,0,"I0AI");assert.equal(target.skillState.nativeAbilityLevels.A2V3,7);equip(match,target,1,"I0J6");assert.equal(target.skillState.nativeAbilityLevels.A2V3,10);assert.equal(evasionBasisPoints(match,target,hero,{}),5000);equip(match,target,1,null);assert.equal(evasionBasisPoints(match,target),5000);const peer=restore(match);match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());assert.equal(evasionBasisPoints(match,target),3500);assert.equal(target.skillState.nativeAbilityLevels.A2V3,7);
  report.cases.push("actual-non-pa-butterfly-talisman-gt1-item-gain-immediate-drop-zero-timer-and-checkpoint");
 }
 {
  const {match,target}=fixture();target.skillState.nativeAbilityLevels={A03P:1};equip(match,target,0,"I0J6");assert.equal(target.skillState.nativeAbilityLevels.A2V3,7);assert.equal(evasionBasisPoints(match,target),3500);target.skillState.nativeAbilityLevels.A03P=2;const boots=Object.values(data.itemCatalog).find(item=>item.name==="Boots of Speed");assert(boots);equip(match,target,1,boots.id);assert.equal(target.skillState.nativeAbilityLevels.A2V3,7);assert.equal(evasionBasisPoints(match,target),3500);equip(match,target,0,null);match.advance();assert.equal(evasionBasisPoints(match,target),3000);target.skillState.nativeAbilityLevels.A03P=0;target.skillState.nativeAbilityLevels.A0MX=4;equip(match,target,0,"I0AI");assert.equal(evasionBasisPoints(match,target),5000);equip(match,target,2,"I0OV");assert.equal(evasionBasisPoints(match,target),6000);
  report.cases.push("actual-global-native-levels-original-float32-35percent-boots-ignore-stale-aggregate-and-a0mx");
 }
 {
  const {match,target,hero}=fixture();equip(match,target,0,"I0AI");const before=match.checksum();assert.equal(evasionBasisPoints(match,target,hero,{neverMiss:true}),0);assert.equal(match.checksum(),before);const missing={data:{abilities:{}},random(){throw Error("No random without a declared profile");}};assert.equal(rollEvasion(missing,{skillState:{}},0),false);assert.throws(()=>rollEvasion(missing,{skillState:{}},3500));for(const bp of [-1,10001,0.5])assert.throws(()=>rollEvasion(match,target,bp));
  report.cases.push("never-miss-query-is-pure-and-missing-static-profile-or-invalid-probability-is-explicit");
 }
 {
  const {match,target}=fixture(),before=JSON.stringify(target),controlled={data:match.data,word:8388607,random(min,max){assert.equal(min,0);assert.equal(max,0xffffffff);return this.word;}};for(let n=0;n<64;n++)assert.equal(rollEvasion(controlled,target,1500),false);assert.equal(rollEvasion(controlled,target,5000),false);assert.equal(JSON.stringify(target),before);
  for(const [word,bp,expected]of [[4194303,5000,true],[4194304,5000,false],[4194305,5000,false],[1677721,2000,true],[1677722,2000,false],[0xffffffff,10000,true]]){controlled.word=word;assert.equal(rollEvasion(controlled,target,bp),expected);}assert.equal(JSON.stringify(target),before);
  report.cases.push("native-static-uniform-no-failure-counter-or-guarantee-strict23bit-float32-threshold-neighbors");
 }
 {
  const {match,hero,target}=fixture();target.hp=target.maxHp=1000000;equip(match,target,0,"I0AI");equip(match,target,1,"I0J6");const bytes=encodeOperation({actor:0,type:"attack",target:target.id,sequence:match.sequences[0]+1,frame:match.frame+1});report.maxOperationBytes=Math.max(report.maxOperationBytes,bytes.byteLength);assert(match.apply(decodeOperation(bytes)));let found=false;for(let n=0;n<200&&!found;n++){const hp=target.hp,mana=target.mana,previous=match.eventId;match.advance();if(match.events.some(value=>value.n>previous&&value.kind==="miss"&&value.target===target.id&&value.reason==="evasion")){const second=(match.frame-match.started)%20===0;assert.equal(target.hp,Math.min(target.maxHp,hp+(second?match.stats(target).hpRegen:0)));assert.equal(target.mana,Math.min(target.maxMana,mana+(second?match.stats(target).manaRegen:0)));assert(!match.events.some(value=>value.n>previous&&value.kind==="manaBreak"));found=true;}}assert(found);const peer=restore(match);for(let n=0;n<60;n++){match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}assert.equal(target.skillState.evasionPrd,undefined);
  report.cases.push("actual-encoded-attack-evasion-miss-no-health-or-mana-loss-no-feedback-hit-and-seeded-replay");
 }
 {
  const {match,target}=fixture();target.key="phantomAssassin";target.skills=[0,0,1,0];target.inventory[0]={id:"I0J6"};assert.equal(syncNativeEvasion(match,target),false);updateNativeEvasion(match,target);assert.equal(target.skillState.nativeEvasionAggregate,undefined);report.cases.push("shared-aggregation-does-not-duplicate-owned-pa-gt1-hook");
 }
 report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
