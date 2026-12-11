import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/native-critical/",base);await mkdir(out,{recursive:true});
const report={passed:false,scope:"Isolated original AOcr table/float32/inclusive23bit thresholds with actual DotaMatch units and checkpoints",nativeRuntimeObserved:false,cases:[]};await writeFile(new URL("result.json",out),JSON.stringify(report));
try{
 const {nativeCriticalCoefficient,rollNativeCritical}=await import("../shared/native-critical.mjs"),coefficients=[0,38,147,320,547,819,1126,1461,1815,2184,2562,2953,3333,3781,4203,4607,5000,5799,6666,7706,10000];
 for(let index=1;index<coefficients.length;index++)assert.equal(nativeCriticalCoefficient(index*500),coefficients[index]);
 for(const chance of [0,-1,10001,1500.5,1499,NaN,Infinity])assert.throws(()=>nativeCriticalCoefficient(chance));
 report.cases.push("original20-positive-canonical-table-entries-and-explicit-unsupported-rate-rejection");
 const data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base))),match=new DotaMatch(grid,data,"duel");assert(match.apply({actor:0,type:"pick",arg:heroes.indexOf("sven"),sequence:1,frame:1}));match.advance();const unit=match.hero(0),random=match.random;
 for(const chance of [1500,2000,2500,3000,3500])for(const adjacent of [-1,0,1]){unit.skillState={};const threshold=Math.floor(Math.fround(Math.fround(nativeCriticalCoefficient(chance)/10000))*8388608);let calls=0;match.random=()=>{calls++;return threshold+adjacent;};assert.equal(rollNativeCritical(match,unit,{ability:"A00K",chanceBasisPoints:chance}),adjacent<=0);assert.equal(unit.skillState.nativeCriticalPrd.A00K.counter,adjacent<=0?1:2);assert.equal(calls,1);}
 report.cases.push("five-hero-rates-exact-adjacent-fixed23bit-thresholds-single-precision-and-inclusive-equality");
 unit.skillState={};match.random=()=>8388607;assert(!rollNativeCritical(match,unit,{ability:"A00K",chanceBasisPoints:2000}));assert(!rollNativeCritical(match,unit,{ability:"A00K",chanceBasisPoints:2500}));assert.equal(unit.skillState.nativeCriticalPrd.A00K.counter,3);assert(!rollNativeCritical(match,unit,{ability:"A03Q",chanceBasisPoints:1500}));assert.equal(unit.skillState.nativeCriticalPrd.A03Q.counter,2);assert.equal(unit.skillState.nativeCriticalPrd.A00K.counter,3);const other={id:100,skillState:{}};assert(!rollNativeCritical(match,other,{ability:"A00K",chanceBasisPoints:2000}));assert.equal(other.skillState.nativeCriticalPrd.A00K.counter,2);match.random=()=>0;assert(rollNativeCritical(match,unit,{ability:"A00K",chanceBasisPoints:2000}));assert.equal(unit.skillState.nativeCriticalPrd.A00K.counter,1);
 report.cases.push("failure-increments-success-resets-one-rate-change-preserves-counter-unit-and-ability-isolation");
 let calls=0;other.skillState={};match.random=()=>{calls++;return 8388607;};for(let count=0;count<18;count++)assert(!rollNativeCritical(match,other,{ability:"A00K",chanceBasisPoints:2000}));assert(rollNativeCritical(match,other,{ability:"A00K",chanceBasisPoints:2000}));assert.equal(calls,19);const before=JSON.stringify(unit.skillState);for(const options of [{ability:"invalid",chanceBasisPoints:2000},{ability:"A00K",chanceBasisPoints:0}])assert.throws(()=>rollNativeCritical(match,unit,options));assert.equal(JSON.stringify(unit.skillState),before);assert.equal(calls,19);
 report.cases.push("linear-native-coefficient-guarantee-consumes-one-draw-and-invalid-input-is-transactional");
 match.random=random;const peer=new DotaMatch(grid,data,"duel");peer.restore(match.checkpoint());for(let n=0;n<100;n++){assert.equal(rollNativeCritical(match,unit,{ability:"A00K",chanceBasisPoints:3500}),rollNativeCritical(peer,peer.hero(0),{ability:"A00K",chanceBasisPoints:3500}));assert.equal(match.checksum(),peer.checksum());}report.cases.push("actual-match-checkpoint-restores-ability-counter-seed-and100-identical-rolls");report.passed=true;
}finally{await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
