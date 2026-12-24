import assert from "node:assert/strict";
import {readFile,mkdir,writeFile,rm} from "node:fs/promises";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";

const root=fileURLToPath(new URL("../../../",import.meta.url)),out=root+".local/starcraft/validation/resource-hud/assets/",report={passed:false,cases:[],errors:[]};await mkdir(out,{recursive:true});
function check(path){return spawnSync("python3",["-B","games/starcraft/build/resource_hud.py","--check",...path?["--inputs",path]:[]],{cwd:root,encoding:"utf8"});}
try{
 const result=check();assert.equal(result.status,0,result.stdout+result.stderr);const data=JSON.parse(await readFile(root+".local/starcraft/layers/resources/resource-hud.json")),manifest=JSON.parse(await readFile(root+".local/starcraft/layers/resources/manifest.json"));assert.deepEqual(Object.keys(data.font.glyphs).sort(),[..."0123456789/"].sort());assert.deepEqual(data.layout,{columns:[0,68,136],valueX:16,iconY:3,textY:6,width:204,height:20});assert.equal(data.provenance.nativeVersion,"1.16.1");assert.equal(data.provenance.captures.length,4);for(const file of manifest.files){const body=await readFile(root+".local/starcraft/layers/resources/"+file.path);assert.equal(body.length,file.bytes);assert.equal(createHash("sha256").update(body).digest("hex"),file.sha256);}report.cases.push({name:"native-source-glyphs-and-three-race-resource-icons",passed:true});
 const original=JSON.parse(await readFile(root+"games/starcraft/build/resource-inputs.json"));for(const [name,mutate]of [["missing-glyph",value=>{delete value.glyphs["/"];}],["outside-source",value=>{value.glyphs["0"].source[0]=99999;}],["source-digest",value=>{value.iconSource.sha256="0".repeat(64);}],["source-path",value=>{value.fontSource.path="../outside.png";}]]){const value=structuredClone(original);mutate(value);const path=out+name+".json";await writeFile(path,JSON.stringify(value));assert.notEqual(check(path).status,0,name);await rm(path);report.cases.push({name,passed:true});}report.passed=true;
}catch(error){report.errors.push(error.stack);console.error(error.stack);}
await writeFile(out+"result.json",JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
