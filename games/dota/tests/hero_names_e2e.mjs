import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const output=new URL("validation/hero-kits/",base);await mkdir(output,{recursive:true});
const report={passed:false,scope:"Original weighted proper-name pool with declared deterministic match RNG; native RNG stream unobserved",counts:{}};
try{
 assert.deepEqual(data.heroes.zeus.properNames,["Merlini","Zeus","Zeus","Zeus","Zeus","Zeus","Zeus","Zeus"]);
 for(let seed=0;seed<64;seed++){
  const host=new DotaMatch(grid,data,"duel"),peer=new DotaMatch(grid,data,"duel");host.seed=peer.seed=seed;
  assert(host.pick(0,heroes.indexOf("zeus")));assert(peer.pick(0,heroes.indexOf("zeus")));
  const hero=host.hero(0),name=hero.properName;assert(data.heroes.zeus.properNames.includes(name));assert.equal(peer.hero(0).properName,name);assert.equal(host.checksum(),peer.checksum());
  report.counts[name]=(report.counts[name]??0)+1;
  const restored=new DotaMatch(grid,data,"duel");restored.restore(host.checkpoint());assert.equal(restored.hero(0).properName,name);assert.equal(restored.checksum(),host.checksum());
  restored.hero(0).properName=name==="Zeus"?"Merlini":"Zeus";assert.notEqual(restored.checksum(),host.checksum());
 }
 assert.deepEqual(report.counts,{Zeus:56,Merlini:8});report.passed=true;
}finally{await writeFile(new URL("names.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
