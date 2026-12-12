import assert from "node:assert/strict";
import {mkdir,writeFile}from "node:fs/promises";

const out=new URL("../../../.local/dota/validation/pugna/",import.meta.url);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Ethereal damage and fixed-hit contracts in isolation",cases:[]};
try{
 const {etherealDamage,etherealAttackBlocked,fixedHitDamage}=await import("../shared/ethereal.mjs");
 const match={frame:10,blueprint:unit=>unit.definition??{}};
 const hero={kind:"hero"},creep={kind:"creep"},target={hp:500};
 for(const value of [0,1,24,25,26,99,100,101,10000]){
  assert.equal(etherealAttackBlocked(match,target),false);
  for(const type of ["magic","physical","pure"])assert.equal(etherealDamage(match,target,value,type),value);
  assert.equal(fixedHitDamage(match,hero,target,value),value);
 }
 report.cases.push("unstated-life-and-attack-passthrough");
 target.skillState={buffs:["B01N"],ethereal:{buff:"B01N",until:11,damageBasisPoints:14000}};
 for(const frame of [10,11,12]){
  match.frame=frame;
  assert.equal(etherealAttackBlocked(match,target),frame<11);
  assert.equal(etherealDamage(match,target,10000,"magic"),frame<11?14000:10000);
  assert.equal(etherealDamage(match,target,10000,"physical"),frame<11?0:10000);
  assert.equal(etherealDamage(match,target,10000,"pure"),10000);
 }
 match.frame=10;target.skillState.buffs=[];
 assert(!etherealAttackBlocked(match,target));
 assert.equal(etherealDamage(match,target,10000,"magic"),10000);
 target.skillState.buffs=["B01N"];target.hp=0;
 assert(!etherealAttackBlocked(match,target));
 report.cases.push("buff-dispel-death-and-three-deadline-positions");
 Object.assign(target,{kind:"summoned",hp:400,expires:11,skillState:{fixedHitPoints:{hero:100,unit:25}}});
 for(const amount of [1,24,25,26,99,100,101,10000]){
  assert.equal(fixedHitDamage(match,hero,target,amount),100);
  assert.equal(fixedHitDamage(match,creep,target,amount),25);
 }
 assert.equal(fixedHitDamage(match,hero,target,0),0);
 match.frame=11;assert.equal(fixedHitDamage(match,hero,target,250),250);
 match.frame=10;target.hp=0;assert.equal(fixedHitDamage(match,hero,target,250),250);
 report.cases.push("four-hero-or-sixteen-creep-hit-scheduled-body");
 report.passed=true;
}finally{
 await writeFile(new URL("ethereal.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
