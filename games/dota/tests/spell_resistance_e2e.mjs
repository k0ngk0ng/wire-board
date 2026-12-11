import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {heroes,armorDamage}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import * as protection from "../shared/spell-protection.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/spell-resistance/",base);await mkdir(out,{recursive:true});
const report={passed:false,nativeRuntimeObserved:false,scope:"Actual DotaMatch normalized intrinsic AIsr damage across unit kinds and checkpoint replay; native stacking pending",cases:[]};await writeFile(new URL("match.json",out),JSON.stringify(report));
try{
 assert.equal(typeof protection.spellDamageTakenBasisPoints,"function");
 const data=JSON.parse(await readFile(new URL("assets/combat.json",base))),source=JSON.parse(await readFile(new URL("source.json",out))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base))),native=Object.values(source.units).find(value=>value.spellResistances.some(entry=>entry.ability==="A03A"));assert(native);
 function fixture(){const match=new DotaMatch(grid,data,"duel");for(const [actor,key]of [[0,"sven"],[1,"sniper"]]){assert(match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1}));match.advance();}for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;const hero=match.hero(0),enemy=match.hero(1);for(const [index,unit]of [hero,enemy].entries())Object.assign(unit,worldPoint(-960+index*200,832),{hp:100000,maxHp:100000,idleAggro:false,order:{type:"hold"}});const target=match.spawnSummoned(enemy,native,[-560,832],{controllable:false});Object.assign(target,{hp:100000,maxHp:100000,idleAggro:false,order:{type:"hold"}});return {match,hero,enemy,target};}
 {
  const {match,hero,target}=fixture();assert.equal(protection.spellDamageTakenBasisPoints(match,target),6700);for(const raw of [99,100,101]){const before=target.hp;assert.equal(match.damage(hero,target,raw,"magic"),Math.floor(raw*6700/10000));assert.equal(before-target.hp,Math.floor(raw*6700/10000));}for(const type of ["pure","physical"]){const expected=type==="pure"?100:armorDamage(100,match.stats(target).armor100);assert.equal(match.damage(hero,target,100,type),expected);}report.cases.push("native-A03A-nonhero-summon-reduces-only-magic-adjacent-hundredth-rounding");
 }
 {
  const {match,hero,target}=fixture();target.removedNativeAbilities=["A03A"];assert.equal(protection.spellDamageTakenBasisPoints(match,target),10000);assert.equal(match.damage(hero,target,100,"magic"),100);target.abilities=["A03A"];assert.equal(protection.spellDamageTakenBasisPoints(match,target),6700);assert.equal(match.damage(hero,target,100,"magic"),67);target.magicImmune=true;assert.equal(match.damage(hero,target,100,"magic"),0);target.magicImmune=false;match.hero(1).hp=0;assert.equal(match.damage(hero,target,100,"magic"),67);report.cases.push("removal-explicit-readdition-immunity-and-dead-owner-use-shared-ability-admission");
 }
 {
  const {match,hero,enemy,target}=fixture(),entries=Object.entries(data.itemCatalog).filter(([,value])=>value.passives?.some(entry=>entry.type==="magicResistance"));assert(entries.length>=2);const picked=entries.slice(0,2);target.inventory=picked.map(([id])=>({id}));const itemFactor=Math.min(...picked.flatMap(([,value])=>value.passives.filter(entry=>entry.type==="magicResistance").map(entry=>entry.damageTakenBasisPoints)));assert.equal(protection.spellDamageTakenBasisPoints(match,target),Math.floor(6700*itemFactor/10000));assert.equal(match.damage(hero,target,10000,"magic"),Math.floor(6700*itemFactor/10000));assert.equal(match.damage(hero,enemy,10000,"magic"),7500);match.data={...match.data,heroes:{...match.data.heroes,[enemy.key]:{...data.heroes[enemy.key],spellResistances:[{ability:"A03A",damageTakenBasisPoints:6700}],nativeAbilityIds:["A03A"]}}};assert.equal(match.damage(hero,enemy,10000,"magic"),5025);report.cases.push("strongest-item-factor-multiplies-intrinsic-factor-and-hero-innate-defense-remains-separate");
 }
 {
  const {match,target}=fixture();for(const factor of [0,1,9999,10000]){target.definition={...native,spellResistances:[{ability:"A03A",damageTakenBasisPoints:factor}]};assert.equal(protection.spellDamageTakenBasisPoints(match,target),factor);}for(const factor of [-1,10001,1.5]){target.definition={...native,spellResistances:[{ability:"A03A",damageTakenBasisPoints:factor}]};assert.throws(()=>protection.spellDamageTakenBasisPoints(match,target),/basis|integer|factor/i);}target.definition={...native,spellResistances:[{ability:"A03A",damageTakenBasisPoints:6700},{ability:"A03B",damageTakenBasisPoints:5000}]};target.abilities=["A03B"];assert.equal(protection.spellDamageTakenBasisPoints(match,target),5000);report.cases.push("integer-basis-point-limits-validate-adjacent-boundaries-and-strongest-intrinsic-profile");
 }
 {
  const {match,hero,target}=fixture(),peer=new DotaMatch(grid,data,"duel");target.removedNativeAbilities=["A03A"];peer.restore(match.checkpoint());for(let n=0;n<20;n++){assert.equal(match.damage(hero,target,100+n,"magic"),peer.damage(peer.hero(0),peer.units.get(target.id),100+n,"magic"));match.advance();peer.advance();assert.equal(match.checksum(),peer.checksum());}report.cases.push("intrinsic-definition-and-removal-state-survive-actual-checkpoint-and20damage-replay");
 }
 report.passed=true;
}finally{await writeFile(new URL("match.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
