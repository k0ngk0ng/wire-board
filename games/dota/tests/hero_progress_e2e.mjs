import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createHash}from "node:crypto";
import {heroes}from "../shared/combat-rules.mjs";
import {heroKit}from "../shared/hero-kits/registry.mjs";
import {ruleVersion}from "../shared/match.mjs";

const base=new URL("../../../.local/dota/",import.meta.url);
const dir=new URL("validation/full-roster/",base);
await mkdir(dir,{recursive:true});
const read=async path=>JSON.parse(await readFile(path));
const digest=async path=>createHash("sha256").update(await readFile(path)).digest("hex");
const marks=await read(new URL("../research/hero-progress.json",import.meta.url));
const roster=await read(new URL("result.json",dir));
const slots=await read(new URL("validation/unit-panel/buffs/roster.json",base));
const combat=new URL("assets/combat.json",base),data=await read(combat);
const summary={passed:false,ruleVersion,combat:await digest(combat),heroes:[],slots:0,tests:0,passiveCommands:0};
try{
 assert(roster.passed&&roster.sameData&&roster.sameSource&&slots.passed&&!slots.candidate);
 assert.equal(slots.ruleVersion,ruleVersion);
 assert.equal(roster.combat,summary.combat);
 assert.equal(slots.combatSha256,summary.combat);
 assert.equal(roster.manifest,await digest(new URL("assets/manifest.json",base)));
 assert.deepEqual(roster.heroes,Object.keys(data.heroes));
 assert.deepEqual(new Set(heroes),new Set(roster.heroes));
 assert.equal(heroes.length,112);
 assert.equal(roster.cases.length,112);
 assert.equal(slots.heroes.length,112);
 const results=new Set();
 for(const row of roster.cases){
  assert.equal(row.exit,0,row.key);
  assert.equal(row.sha256,await digest(new URL(row.test,import.meta.url)));
  assert.equal(row.logSha256,await digest(new URL(row.log,dir)));
  results.add(row.key);
 }
 assert.deepEqual(results,new Set(["sven_sniper","combat_extensions",...roster.heroes.slice(2)]));
 summary.tests=results.size;
 const ids=new Set();
 for(const key of heroes){
  const h=data.heroes[key],sample=slots.heroes.find(entry=>entry.key===key);
  assert(heroKit(key)&&h&&!ids.has(h.id),key);
  ids.add(h.id);
  assert.equal(sample.cases.length,4,key);
  for(const [slot,entry]of sample.cases.entries()){
   assert.equal(entry.slot,slot,key);
   assert.equal(entry.id,h.abilities[slot],key);
   assert(entry.accepted&&data.abilities[entry.id],key);
   if(entry.mode==="passive")summary.passiveCommands++;
   summary.slots++;
  }
  summary.heroes.push({key,id:h.id,abilities:h.abilities});
 }
 assert.equal(summary.slots,448);
 assert.equal(marks.requiredHeroes,heroes.length);
 assert.equal(marks.basicDefinitions,heroes.length);
 assert.equal(marks.manualKits,heroes.length);
 assert.equal(marks.candidate.ruleVersion,ruleVersion);
 assert.equal(marks.candidate.sourceCombatSha256,summary.combat);
 assert.deepEqual(marks.candidate.heroes,roster.heroes);
 assert.equal(marks.heroes.length,heroes.length);
 for(const h of summary.heroes){
  const row=marks.heroes.find(unit=>unit.id===h.id);
  assert.equal(row.key,h.key);
  assert.deepEqual(row.abilities,h.abilities);
  assert.equal(row.status,"manual-scenarios-validated");
 }
 summary.passed=true;
}finally{
 await writeFile(new URL("progress.json",dir),JSON.stringify(summary,null,2)+"\n");
}
console.log(JSON.stringify({...summary,heroes:summary.heroes.length}));
