import assert from "node:assert/strict";
import {mkdir,readFile,writeFile,lstat,realpath,mkdtemp,rename,rm} from "node:fs/promises";
import {createHash} from "node:crypto";
import {gzipSync,gunzipSync} from "node:zlib";
import {fileURLToPath,pathToFileURL} from "node:url";
import {join,resolve} from "node:path";
import {computerMatrixCases,computerMatrixSources,verifyComputerMatrix} from "./computer-matrix-proof.mjs";
import {ruleVersion} from "../shared/catalog.mjs";

const workspace=fileURLToPath(new URL("../../../",import.meta.url)),directory=".local/starcraft/validation/computer/matrix/",cacheName=directory+"accepted.bin",maximumFileBytes=134217728,maximumTotalBytes=536870912;
function digest(body){return createHash("sha256").update(body).digest("hex");}
function names(){return ["result.json",...computerMatrixCases().flatMap(spec=>[spec.id+"-end.json",spec.id+"-result.json"])].sort();}
async function boundary(root){const path=fileURLToPath(root),actual=await realpath(path);assert(actual===workspace.slice(0,-1)||actual.startsWith(workspace));assert.equal(actual,path.replace(/\/$/,""));return pathToFileURL(actual+"/");}
async function safe(root,name){
 const target=new URL(name,root),base=fileURLToPath(root),path=fileURLToPath(target);assert(path.startsWith(base));let current=base;
 for(const part of path.slice(base.length).split("/")){if(!part)continue;assert(part!==".."&&part!==".");current=join(current,part);try{assert(!(await lstat(current)).isSymbolicLink(),"Matrix cache path contains a symbolic link");}catch(error){if(error.code!=="ENOENT")throw error;break;}}return target;
}
async function temporary(root){const path=await safe(root,".local/starcraft/tmp/");await mkdir(path,{recursive:true});return pathToFileURL((await mkdtemp(new URL("matrix-cache-",path)))+"/");}
export async function sealMatrixCache(selected){
 const root=await boundary(selected),proof=await verifyComputerMatrix(root),entries=[];let totalBytes=0;
 for(const name of Object.keys(proof.sources))await safe(root,name);
 for(const name of names()){const body=await readFile(await safe(root,directory+name));assert(body.length>0&&body.length<=maximumFileBytes);const sha256=digest(body);if(name!=="result.json")assert.deepEqual({bytes:body.length,sha256},proof.artifacts[directory+name]);totalBytes+=body.length;assert(totalBytes<=maximumTotalBytes);entries.push({path:name,bytes:body.length,sha256,compressed:gzipSync(body,{level:9,mtime:0}).toString("base64")});}
 assert.deepEqual(await computerMatrixSources(root),proof.sources);await verifyComputerMatrix(root);const body=Buffer.from(JSON.stringify({version:1,ruleVersion,sources:proof.sources,entries})+"\n");assert(body.length<=67108864);const target=await safe(root,cacheName),stage=await temporary(root);
 try{const path=new URL("accepted.bin",stage);await writeFile(path,body);await rename(path,target);}finally{await rm(stage,{recursive:true,force:true});}
 return {passed:true,files:entries.length,bytes:totalBytes,cacheBytes:body.length,sha256:digest(body),networkRequests:0};
}
export async function restoreMatrixCache(selected){
 const root=await boundary(selected),path=await safe(root,cacheName),stat=await lstat(path);assert(stat.isFile()&&stat.size>0&&stat.size<=67108864);const cache=JSON.parse(await readFile(path)),sources=await computerMatrixSources(root),expected=names();
 assert.deepEqual(Object.keys(cache).sort(),["entries","ruleVersion","sources","version"]);assert.equal(cache.version,1);assert.equal(cache.ruleVersion,ruleVersion);assert.deepEqual(cache.sources,sources);assert(Array.isArray(cache.entries));assert.deepEqual(cache.entries.map(entry=>entry.path).sort(),expected);let totalBytes=0;
 for(const entry of cache.entries){assert.deepEqual(Object.keys(entry).sort(),["bytes","compressed","path","sha256"]);assert(Number.isSafeInteger(entry.bytes)&&entry.bytes>0&&entry.bytes<=maximumFileBytes);assert(typeof entry.sha256==="string"&&/^[a-f0-9]{64}$/.test(entry.sha256));assert(typeof entry.compressed==="string");const compressed=Buffer.from(entry.compressed,"base64");assert.equal(compressed.toString("base64"),entry.compressed);totalBytes+=entry.bytes;assert(totalBytes<=maximumTotalBytes);await safe(root,directory+entry.path);}
 const stage=await temporary(root);let restored=0,reused=0;
 try{
  for(const [name,sha256]of Object.entries(sources)){const body=await readFile(await safe(root,name));assert.equal(digest(body),sha256);const target=new URL(name,stage);await mkdir(new URL(".",target),{recursive:true});await writeFile(target,body);}
  for(const entry of cache.entries){const body=gunzipSync(Buffer.from(entry.compressed,"base64"),{maxOutputLength:entry.bytes});assert.equal(body.length,entry.bytes);assert.equal(digest(body),entry.sha256);const target=new URL(directory+entry.path,stage);await mkdir(new URL(".",target),{recursive:true});await writeFile(target,body);}
  await verifyComputerMatrix(stage);assert.deepEqual(await computerMatrixSources(root),sources);
  for(const entry of cache.entries){const target=await safe(root,directory+entry.path);let current;try{current=await readFile(target);}catch(error){if(error.code!=="ENOENT")throw error;}if(current&&current.length===entry.bytes&&digest(current)===entry.sha256){reused++;continue;}await rename(new URL(directory+entry.path,stage),target);restored++;}
  await verifyComputerMatrix(root);
 }finally{await rm(stage,{recursive:true,force:true});}
 return {passed:true,files:expected.length,restored,reused,bytes:totalBytes,networkRequests:0};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 const args=process.argv.slice(2);assert.equal(args.length,1);assert(args[0]==="--seal"||args[0]==="--restore");const result=await(args[0]==="--seal"?sealMatrixCache:restoreMatrixCache)(new URL("../../../",import.meta.url));console.log(JSON.stringify(result));
}
