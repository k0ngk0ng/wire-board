import assert from "node:assert/strict";
import {mkdir,writeFile}from "node:fs/promises";
import {applyBlind,rollBlind}from "../shared/blind.mjs";

const out=new URL("../../../.local/dota/validation/night-stalker/",import.meta.url);
await mkdir(out,{recursive:true});
const report={passed:false,cases:[],decisions:[],nativeRuntimeObserved:false};
try{
 for(const draw of [830472,830473,830474]){
  const unit={id:2,hp:100,skillState:{}};
  let draws=0;
  const match={frame:10,data:{},blueprint:()=>({}),random(){draws++;return draw;}};
  assert(applyBlind(match,unit,3000,"B02M",{ability:"A08C",source:1,missBasisPoints:1000}),"Daytime A08C native 10% payload must enter the shared CurseAttack consumer");
  const miss=rollBlind(match,unit);
  assert.equal(miss,draw<830473);
  assert.equal(draws,1);
  report.decisions.push({draw,miss,draws});
 }
 report.cases.push("original day rank 5 and shared blind decision boundary");
 const {heroKit}=await import("../shared/hero-kits/registry.mjs");
 const nightStalkerKit=heroKit("nightStalker")??(await import("../shared/hero-kits/night-stalker.mjs")).nightStalkerKit;
 assert.deepEqual([0,1,2,3].map(slot=>nightStalkerKit.target(slot)),["unit","unit","passive","none"]);
 report.passed=true;
}finally{await writeFile(new URL("hooks.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
