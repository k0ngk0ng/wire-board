import assert from "node:assert/strict";
import {mkdir,writeFile}from "node:fs/promises";

const out=new URL("../../../.local/dota/validation/blind/",import.meta.url);await mkdir(out,{recursive:true});
const report={passed:false,scope:"Isolated enumerated blind full-chance lifecycle, pure release query, no invented partial RNG, marker removal and input validation",cases:[],nativeRuntimeObserved:false};await writeFile(new URL("hooks.json",out),JSON.stringify(report));
try{
 const {applyBlind,isBlinded,blindMissBasisPoints,rollBlind,updateBlinds}=await import("../shared/blind.mjs");
 function fixture(snapshot){const unit={id:1,kind:"hero",key:"fixture",hp:10000,maxHp:10000,skillState:{},definition:{nativeAbilityIds:[]},order:{type:"attack",target:2},windup:{type:"attack",target:2,at:8},x:0,y:0},match={frame:0,data:{},units:new Map([[1,unit]]),random(){throw Error("Full-chance blind must not invent a random draw");},blueprint(target){return target.definition;},advance(count=1){for(let index=0;index<count;index++){this.frame++;updateBlinds(this);}},snapshot(){return JSON.stringify({frame:this.frame,units:[...this.units.values()]});}};if(snapshot){const value=JSON.parse(snapshot);match.frame=value.frame;match.units=new Map(value.units.map(unit=>[unit.id,unit]));}return {match,unit:match.units.get(1)};}
 function apply(match,unit,durationMs=3000,buff="B02P",fields={}){return applyBlind(match,unit,durationMs,buff,{source:7,ability:"A049",missBasisPoints:10000,stackGroup:buff,...fields});}
 function replay(match,count){const peer=fixture(match.snapshot()).match;for(let index=0;index<count;index++){match.advance();peer.advance();assert.equal(match.snapshot(),peer.snapshot());}}
 {
  const {match,unit}=fixture(),order=structuredClone(unit.order),windup=structuredClone(unit.windup);assert(apply(match,unit));assert(isBlinded(match,unit));assert.equal(blindMissBasisPoints(match,unit),10000);assert.deepEqual(unit.order,order);assert.deepEqual(unit.windup,windup);assert.equal(unit.skillState.blinds[0].until,60);const before=match.snapshot();assert(rollBlind(match,unit,{}));assert(!rollBlind(match,unit,{neverMiss:true}));assert(!rollBlind(match,unit,{miss:true,missReason:"high-ground"}));assert.equal(match.snapshot(),before);report.cases.push("full-chance-blind-is-pure-at-release-and-never-interrupts-orders-windup-existing-miss-or-never-miss-profile");
 }
 {
  const {match,unit}=fixture();assert(apply(match,unit));replay(match,59);assert(isBlinded(match,unit));replay(match,1);assert(!isBlinded(match,unit));assert.deepEqual(unit.skillState.blinds,[]);assert(!unit.skillState.buffs.includes("B02P"));unit.kind="creep";assert(apply(match,unit,6000));replay(match,119);assert(isBlinded(match,unit));replay(match,1);assert(!isBlinded(match,unit));assert(apply(match,unit,1));assert.equal(unit.skillState.blinds[0].until,181);replay(match,1);assert(!isBlinded(match,unit));report.cases.push("integer50ms-hero60-unit120-frame-expiry-and-one-millisecond-ceiling-neighbors");
 }
 {
  const {match,unit}=fixture();assert(apply(match,unit));unit.skillState.buffs=[];assert(!isBlinded(match,unit));assert(!rollBlind(match,unit,{}));updateBlinds(match);assert.deepEqual(unit.skillState.blinds,[]);assert(apply(match,unit));unit.hp=0;assert(!isBlinded(match,unit));updateBlinds(match);unit.hp=unit.maxHp;assert(!isBlinded(match,unit));assert.deepEqual(unit.skillState.blinds,[]);report.cases.push("dispel-and-death-query-stop-immediately-clean-records-and-never-restore-old-blind-on-revival");
 }
 {
  const {match,unit}=fixture();assert(apply(match,unit));replay(match,20);assert(apply(match,unit,6000,"B02P",{source:8,ability:"A2WB"}));assert.equal(unit.skillState.blinds.length,1);assert.equal(unit.skillState.blinds[0].source,8);assert.equal(unit.skillState.blinds[0].until,140);assert(apply(match,unit,1000,"B007",{stackGroup:"other"}));assert.equal(unit.skillState.blinds.length,2);unit.skillState.buffs=unit.skillState.buffs.filter(value=>value!=="B007");updateBlinds(match);assert.equal(unit.skillState.blinds.length,1);assert(isBlinded(match,unit));assert(unit.skillState.buffs.includes("B02P"));report.cases.push("declared-latest-same-group-refresh-and-independent-marker-cleanup-preserve-live-other-group");
 }
 {
  const {match,unit}=fixture();for(const duration of [0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER]){const before=match.snapshot();assert(!apply(match,unit,duration));assert.equal(match.snapshot(),before);}for(const missBasisPoints of [-1,1,5000,9999,10001,0.5,NaN]){const before=match.snapshot();assert(!apply(match,unit,3000,"B02P",{missBasisPoints}));assert.equal(match.snapshot(),before);}for(const fields of [{source:-1},{source:0.5},{ability:3},{stackGroup:4},{allowMagicImmune:"true"},{allowInvulnerable:1}]){const before=match.snapshot();assert(!apply(match,unit,3000,"B02P",fields));assert.equal(match.snapshot(),before);}assert(!applyBlind(match,null,3000,"B02P"));assert(!applyBlind(match,unit,3000,3));assert(!applyBlind(match,unit,3000,"B02P",null));assert(apply(match,unit,3000,"B02P",{missBasisPoints:0}));assert(!isBlinded(match,unit));assert(!rollBlind(match,unit,{}));report.cases.push("invalid-and-unsupported-partial-probability-requests-are-atomic-and-zero-chance-never-draws-random");
 }
 {
  for(const field of ["invulnerable","magicImmune"]){const {match,unit}=fixture();unit[field]=true;const before=match.snapshot();assert(!apply(match,unit));assert.equal(match.snapshot(),before);assert(apply(match,unit,3000,"B02P",{[field==="invulnerable"?"allowInvulnerable":"allowMagicImmune"]:true}));assert(isBlinded(match,unit));}const {match,unit}=fixture();unit.hp=0;assert(!apply(match,unit));report.cases.push("explicit-immunity-and-invulnerability-admission-does-not-replace-caller-native-target-filter");
 }
 report.passed=true;
}finally{await writeFile(new URL("hooks.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
