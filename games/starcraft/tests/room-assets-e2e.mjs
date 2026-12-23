import assert from "node:assert/strict";
import {readFile,mkdir,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {prepareRoomDelivery} from "../build/room-delivery.mjs";
import {ruleVersion} from "../shared/catalog.mjs";

const root=new URL("../../../",import.meta.url),out=new URL(".local/starcraft/validation/room-assets/",root),report={passed:false,ruleVersion,cases:[],errors:[]};await mkdir(out,{recursive:true});
try{
 const baseURL="http://127.0.0.1:11619/bga/starcraft/",first=await prepareRoomDelivery(root,{baseURL}),second=await prepareRoomDelivery(root,{baseURL}),native=JSON.parse(await readFile(new URL(".local/starcraft/assets/manifest.json",root)));assert.deepEqual(first.manifest,second.manifest);assert.equal(second.created,0);assert(Object.keys(first.manifest.assets).length>native.files.length-8);assert(!first.manifest.assets["catalog-source.json"]);assert(!first.manifest.assets["research-source.json"]);assert(!first.manifest.assets["spell-source.json"]);
 for(const record of [...Object.values(first.manifest.assets),...Object.values(first.manifest.runtime)]){assert(record.url.startsWith(baseURL));assert(/^[a-f0-9]{64}\.[a-z]+$/.test(new URL(record.url).pathname.split("/").at(-1)));const bytes=await readFile(new URL(".local/starcraft/platform/cdn/starcraft/"+new URL(record.url).pathname.split("/").at(-1),root));assert.equal(bytes.length,record.bytes);assert.equal(createHash("sha256").update(bytes).digest("hex"),record.sha256);}
 const unique=[...new Map(Object.values(first.manifest.assets).map(record=>[record.url,record])).values()];assert.equal(first.manifest.assetBytes,unique.reduce((sum,record)=>sum+record.bytes,0),"Loading bytes must deduplicate identical immutable objects");const publicBody=await readFile(new URL(".local/starcraft/platform/public/starcraft-delivery.json",root),"utf8");assert(!publicBody.includes("base64"));assert(!publicBody.includes("data:image"));assert(first.manifest.runtime.bootstrap.url);assert(first.manifest.runtime.css.url);report.cases=["complete-native-resident-manifest","content-addresses-and-byte-identities","unchanged-release-creates-no-new-objects","metadata-only-application-entry","deduplicated-actual-loading-bytes"].map(name=>({name,passed:true}));report.files=Object.keys(first.manifest.assets).length;report.passed=true;
}catch(error){report.errors.push(error.stack);console.error(error.stack);}
await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
