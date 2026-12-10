import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
const base=new URL("../../../.local/dota/",import.meta.url);
const data=JSON.parse(await readFile(new URL("assets/combat.json",base)));
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const match=new DotaMatch(grid,data,"duel");
const send=(actor,type,fields={})=>{assert(match.apply({actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,arg:0,...fields}));match.advance();};
send(0,"pick");send(1,"pick",{arg:1});
const recipe=data.recipes.find(r=>r.effectiveComponents.length===3 && r.effectiveComponents.every(id=>data.itemCatalog[id].nativeCost<=500) && data.itemCatalog[r.result].name.includes("Power Treads"));
assert(recipe,"Original Power Treads recipe missing");
for(const id of recipe.effectiveComponents){
 const index=match.itemIds.indexOf(id);assert(index>=0);
 send(0,"buy",{arg:index});
}
assert(match.hero(0).inventory.some(e=>e?.id===recipe.result),"Normal shop orders must combine into the original item");
match.advance(650);
assert([...match.units.values()].some(u=>u.kind==="neutral"));
assert([...match.units.values()].some(u=>u.kind==="roshan"));
const restored=new DotaMatch(grid,data,"duel");restored.restore(match.checkpoint());
match.advance(40);restored.advance(40);
assert.equal(restored.checksum(),match.checksum());
const out=new URL("validation/economy/",base);await mkdir(out,{recursive:true});
const report={passed:true,recipe:recipe.result,inventory:match.hero(0).inventory,neutrals:[...match.units.values()].filter(u=>u.kind==="neutral").length,roshan:[...match.units.values()].find(u=>u.kind==="roshan"),checksum:match.checksum()};
await writeFile(new URL("match.json",out),JSON.stringify(report,null,2));console.log(JSON.stringify({passed:true,neutrals:report.neutrals,recipe:report.recipe}));
