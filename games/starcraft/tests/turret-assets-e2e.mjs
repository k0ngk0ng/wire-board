import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {loadPresentation} from "../build/presentation.mjs";
import {prepareRoomDelivery} from "../build/room-delivery.mjs";
import data from "../shared/animation-data.json" with {type:"json"};
import {ruleVersion} from "../shared/catalog.mjs";

const root=new URL("../../../",import.meta.url),local=new URL(".local/starcraft/",root),out=new URL("validation/turrets/",local),report={passed:false,ruleVersion,cases:[],errors:[]};await mkdir(out,{recursive:true});
function digest(body){return createHash("sha256").update(body).digest("hex");}
async function scenario(name,run){const row={name,passed:false};try{await run(row);row.passed=true;}catch(error){report.errors.push({name,error:error.stack});console.error(name,error.stack);}report.cases.push(row);}
await scenario("independent-heads-and-pinned-body-identities",async row=>{
 const presentation=await loadPresentation(root,{map:"big-game-hunters"}),index=JSON.parse(await presentation.readAsset("image-layers.json")),original=JSON.parse(await readFile(new URL("assets/manifest.json",local))),plain=JSON.parse(await readFile(new URL("layers/manifest.json",local)));
 assert.deepEqual(Object.keys(index.images).map(Number),[235,251,254]);assert.equal(index.nativeLoIdentified,false);for(const [id,count]of [[235,187],[251,17],[254,102]]){const entry=index.images[id];assert.equal(entry.imageId,id);assert.equal(entry.frames.length,count);assert.equal(data.frameCounts[id],count);for(const path of [entry.image,entry.teamImage]){assert(path.startsWith("layers/"));const body=await presentation.readAsset(path),record=presentation.manifest.files.find(file=>file.path===path);assert.equal(body.length,record.bytes);assert.equal(digest(body),record.sha256);assert.equal(record.sha256,plain.files.find(file=>file.path===path.slice(7)).sha256);assert.equal(body.readUInt32BE(16),entry.width*Math.floor(1024/entry.width));}}
 for(const path of ["goliath.png","goliath-team.png","siege-tank.png","siege-tank-deployed.png","scv.png","scv-team.png"]){const body=await presentation.readAsset(path);assert.equal(digest(body),original.files.find(file=>file.path===path).sha256);}row.headFrames=306;row.headImages=3;row.slots=8;
});
await scenario("manifest-mutation-fails-before-publication",async row=>{
 const path=new URL("layers/manifest.json",local),original=await readFile(path);try{for(const change of [value=>{value.images[251].image="../tank-turret.png";},value=>{value.images[251].frames.pop();},value=>{value.files.find(file=>file.path==="tank-turret.png").sha256="0".repeat(64);},value=>{value.images[251].imageId=235;}]){const value=JSON.parse(original);change(value);await writeFile(path,JSON.stringify(value));await assert.rejects(loadPresentation(root,{map:"big-game-hunters"}));}}finally{await writeFile(path,original);}row.rejected=4;
});
await scenario("room-delivers-every-head-once-and-reuses-immutable-objects",async row=>{
 const first=await prepareRoomDelivery(root,{baseURL:"http://127.0.0.1:11619/bga/starcraft/"}),second=await prepareRoomDelivery(root,{baseURL:"http://127.0.0.1:11619/bga/starcraft/"});assert.equal(second.created,0);assert.deepEqual(first.manifest,second.manifest);const record=first.manifest.assets["image-layers.json"];assert(record);const body=await readFile(new URL("platform/cdn/starcraft/"+record.sha256+".json",local)),layers=JSON.parse(body);for(const entry of Object.values(layers.images))for(const path of [entry.image,entry.teamImage])assert(first.manifest.assets[path]);assert.equal(first.manifest.maps["big-game-hunters"].slots,8);row.headAssets=6;row.created=first.created;
});
report.passed=report.errors.length===0;await writeFile(new URL("assets.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
