import assert from "node:assert/strict";
import {readFile,mkdir,writeFile,rm} from "node:fs/promises";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";
import {ClassicConstruction} from "../web/construction.mjs";
import {catalog} from "../shared/catalog.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url)),out=root+".local/starcraft/validation/construction/assets/",report={passed:false,cases:[],errors:[]};await mkdir(out,{recursive:true});
function run(extra=[]){return spawnSync("python3",["-B","games/starcraft/build/construction_graphics.py","--check",...extra],{cwd:root,encoding:"utf8",timeout:45000});}
try{
 const built=run();assert.equal(built.status,0,built.stdout+built.stderr);const manifest=JSON.parse(await readFile(root+".local/starcraft/layers/construction/manifest.json"));assert.equal(manifest.version,1);assert.equal(manifest.originalFrameParityVerified,false);assert(manifest.kinds["supply-depot"]&&manifest.kinds.pylon&&manifest.kinds["creep-colony"]);
 for(const file of manifest.files){const body=await readFile(root+".local/starcraft/layers/construction/"+file.path);assert.equal(body.length,file.bytes);assert.equal(createHash("sha256").update(body).digest("hex"),file.sha256);}
 for(const [name,count]of [["terran-small",3],["terran-large",3],["terran-medium",3],["zerg-small",8],["zerg-medium",6],["zerg-large",6],["protoss-warp",12]])assert.equal(manifest.atlases[name].frames.length,count);
 report.cases.push({name:"frozen-inputs-and-exact-compiled-bodies",passed:true,atlases:Object.keys(manifest.atlases).length,kinds:Object.keys(manifest.kinds).length});
 const {loadConstructionLayers}=await import("../build/construction-delivery.mjs"),delivery=await loadConstructionLayers(new URL("../../../",import.meta.url));assert(delivery.has("construction.json"));assert.equal(delivery.size,15);assert([...delivery.keys()].every(name=>name==="construction.json"||name.startsWith("construction/")));report.cases.push({name:"complete-construction-delivery-before-readiness",passed:true,files:delivery.size});
 const metadata=JSON.parse(await readFile(root+".local/starcraft/layers/construction/construction.json")),sprites=JSON.parse(await readFile(root+".local/starcraft/assets/sprites.json")),renderer=new ClassicConstruction(metadata,sprites),coverage=new Set(),timelines=[];
 for(const [kind,definition]of Object.entries(metadata.kinds)){const spec=catalog[kind],game={initialSeed:1161,map:{terrain:"jungle"}},unit={id:timelines.length+1,kind,remaining:spec.time},stages=new Set();assert(Number.isSafeInteger(spec.time)&&spec.time>0);for(let age=0;age<spec.time;age++){unit.remaining=spec.time-age;const before=JSON.stringify([game,unit]),appearance=renderer.presentation(game,unit);assert.equal(JSON.stringify([game,unit]),before);assert(appearance?.entry.frames[appearance.frame],kind+" missing construction frame at "+age);coverage.add(appearance.atlas);stages.add(appearance.stage);}unit.remaining=0;assert.equal(renderer.presentation(game,unit),null);assert.equal(stages.size,definition.race==="protoss"?1:4);timelines.push({kind,frames:spec.time,stages:[...stages]});}
 for(const name of Object.keys(metadata.atlases))assert(coverage.has(name),"Uncovered construction atlas: "+name);assert.equal(timelines.length,51);assert(renderer.states.size<=4096);report.cases.push({name:"all-51-building-timelines-stay-in-bounds-and-leave-rules-unchanged",passed:true,timelines,atlases:[...coverage]});
 const input=JSON.parse(await readFile(root+"games/starcraft/build/construction-inputs.json")),cases=[["source-digest",value=>{value.sources["zerg-sheet"].sha256="0".repeat(64);}],["crop-outside-image",value=>{value.composites["zerg-small"].rects[0][0]=999999;}],["source-outside-workspace",value=>{value.sources["zerg-sheet"].path="../outside.png";}],["zero-sized-crop",value=>{value.composites["protoss-warp"].width=0;}]];
 for(const [name,mutate]of cases){const value=structuredClone(input);mutate(value);const filename=out+name+".json";await writeFile(filename,JSON.stringify(value));const invalid=run(["--inputs",filename]);assert.notEqual(invalid.status,0,name);report.cases.push({name,passed:true});await rm(filename);}
 report.passed=true;
}catch(error){report.errors.push(error.stack);console.error(error.stack);}
await writeFile(out+"result.json",JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
