import assert from "node:assert/strict";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {catalog,ruleVersion} from "../shared/catalog.mjs";
import researchData from "../shared/research-data.json" with {type:"json"};
const root=new URL("../../../",import.meta.url),base=new URL(".local/starcraft/assets/",root);
const manifest=JSON.parse(await readFile(new URL("manifest.json",base)));
assert.equal(manifest.sourceZip,"1b9f0bf5b719c59ec44563ba0df834bfc7087332315d7a9e67b0731268ae90dc");
for(const file of manifest.files){
 const bytes=await readFile(new URL(file.path,base));
 assert.equal(bytes.length,file.bytes);
 assert.equal(createHash("sha256").update(bytes).digest("hex"),file.sha256);
}
const map=JSON.parse(await readFile(new URL("map.json",base))),sprites=JSON.parse(await readFile(new URL("sprites.json",base)));
assert.equal(map.width,128);
assert.equal(map.height,96);
assert.equal(map.starts.length,2);
assert(map.resources.length>=16);
assert.equal(map.walk.length,map.width*map.height);
for(const key of Object.keys(catalog)){
 assert(sprites[key].frames.length>=1,key);
 assert(sprites[key].width>0&&sprites[key].height>0);
}
assert(sprites.marine.frames.length>40);
assert.equal(map.terrainTiles,12288);
const sourceCatalog=JSON.parse(await readFile(new URL("catalog-source.json",base)));
for(const kind of Object.keys(catalog)){
 for(const field of ["hp","minerals","gas","time","sight"])assert.equal(catalog[kind][field],sourceCatalog[kind][field],kind+" "+field);
 assert.equal(catalog[kind].supplyHalf??(catalog[kind].supply??0)*2,sourceCatalog[kind].supplyHalf);
 assert.equal(catalog[kind].capacity??0,sourceCatalog[kind].capacity);
 for(const field of ["groundWeapon","airWeapon","size","spaceRequired","spaceProvided","bounds","groundPattern","flags","burrow","unburrow"])assert.deepEqual(catalog[kind][field],sourceCatalog[kind][field],kind+" "+field);
}
assert(manifest.observed["arr\\weapons.dat"]);
assert(manifest.observed["arr\\upgrades.dat"]&&manifest.observed["arr\\techdata.dat"]);
assert.deepEqual(researchData,JSON.parse(await readFile(new URL("research-source.json",base))));
const spellData=JSON.parse(await readFile(new URL("../../../games/starcraft/shared/spell-data.json",base)));
assert.deepEqual(spellData,JSON.parse(await readFile(new URL("spell-source.json",base))));
assert.equal(spellData.weapons.length,130);
assert.equal(spellData.weapons[30].damage,260);
assert(manifest.observed["arr\\orders.dat"]);
for(const key of ["matrix","irradiate","lockdown","restoration","flare","scan"]){const effects=JSON.parse(await readFile(new URL("effects.json",base)));assert(effects[key]?.frames.length>0,key);}
assert(map.geysers.length>=2);
const out=new URL(".local/starcraft/validation/",root);
await mkdir(out,{recursive:true});
await writeFile(new URL("assets.json",out),JSON.stringify({passed:true,ruleVersion,map:map.name,source:manifest.sourceZip,files:manifest.files,tiles:map.terrainTiles,frames:Object.values(sprites).reduce((sum,entry)=>sum+entry.frames.length,0)},null,2)+"\n");
console.log("Source identity, map and sprite atlas passed.");
