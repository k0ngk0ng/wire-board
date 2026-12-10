import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {pathToFileURL}from "node:url";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/hero-kits/protection/",base);await mkdir(output,{recursive:true});
const data=JSON.parse(await readFile(process.argv[2]?pathToFileURL(process.argv[2]):new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const report={passed:false,cases:[],scope:"Original native indicator fixtures in the real command pipeline; native consumption/recovery scheduling remains separately unobserved"};
function fixture(key){
 const match=new DotaMatch(grid,data,"duel");assert(match.pick(0,heroes.indexOf(key)));assert(match.pick(1,key==="sniper"?0:1));
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 const hero=match.hero(0),target=match.hero(1);Object.assign(hero,worldPoint(-960,832),{level:16,skills:[1,1,0,0],idleAggro:false,order:{type:"hold"}});Object.assign(target,worldPoint(-620,832),{level:16,idleAggro:false,order:{type:"hold"}});match.updateVitals(hero);match.updateVitals(target);match.vision.update(match,true);return {match,hero,target};
}
try{
 for(const key of ["sven","sniper","skeletonKing","lich","zeus"]){
  const {match,hero,target}=fixture(key),slot=key==="sniper"?3:0;hero.skills[slot]=1;
  for(const marker of ["B0BI","BNss","B0EV"]){target.buffs=[marker];assert.equal(match.canCast(hero,slot,target),true,key+":"+marker);}
  for(const marker of ["A0S6","A179","ACmi","A0SU","B014","A0H3"]){target.buffs=[marker];assert.equal(match.canCast(hero,slot,target),false,key+":"+marker);}
 }
 report.cases.push("all-migrated-unit-spells-separate-spell-shields-and-magic-immunity");
 {
  const {match,hero,target}=fixture("skeletonKing");target.buffs=["B0BI"];
  const changed=new DotaMatch(grid,data,"duel");changed.restore(match.checkpoint());changed.hero(1).buffs=[];assert.notEqual(match.checksum(),changed.checksum());
  const hp=target.hp,mana=hero.mana;assert(match.apply({actor:0,type:"cast",arg:0,target:target.id,sequence:1,frame:match.frame+1}));
  for(let n=0;n<60&&!match.events.some(event=>event.kind==="impact"&&event.source===hero.id);n++)match.advance();
  assert(hero.mana<mana);assert(hero.cooldowns[0]>match.frame);assert.equal(target.hp,hp);assert.equal(target.stunUntil,0);assert(!hero.skillState?.skeletonKing?.blasts.length);
  assert(match.events.some(event=>event.kind==="spellBlock"&&event.target===target.id));
  report.cases.push("shielded-hellfire-is-admitted-spends-resources-and-blocks-both-native-and-script-effects");
 }
 {
  const {match,hero,target}=fixture("zeus");target.buffs=["B0BI"];hero.skills[2]=1;
  const hp=target.hp,raw=Math.floor(hp*match.rank(hero,2).currentHealthBasisPoints/10000),expected=Math.floor(raw*75/100);
  assert(match.apply({actor:0,type:"cast",arg:1,target:target.id,sequence:1,frame:match.frame+1}));
  for(let n=0;n<15&&!match.events.some(event=>event.kind==="cast"&&event.source===hero.id);n++)match.advance();
  assert.equal(hp-target.hp,expected);assert(!hero.skillState.zeus.delayed.length);
  report.cases.push("original-static-field-registration-runs-before-unit-bolt-nni-gate");
 }
 report.passed=true;
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
