import assert from "node:assert/strict";
import {createHash}from "node:crypto";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {registerHooks,createRequire}from "node:module";
import {pathToFileURL}from "node:url";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/native-models/",base);
await mkdir(out,{recursive:true});
const require=createRequire(new URL("../../../web/package.json",import.meta.url));
const hook=registerHooks({resolve(specifier,context,next){
 try{return next(specifier,context);}
 catch(error){
  if(error.code!=="ERR_MODULE_NOT_FOUND"||specifier.startsWith("."))throw error;
  return {url:pathToFileURL(require.resolve(specifier)).href,shortCircuit:true};
 }
}});
const {NativeModels}=await import("../web/model.mjs");
hook.deregister();
const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
const assets={bytes:new Map(),unresolved:new Set(),manifest},models=new NativeModels(assets);
const digest=data=>createHash("sha256").update(new Uint8Array(data)).digest("hex");
const report={passed:false,models:0,versions:{},failures:[]},ice="war3mapimported\\icebolt.mdx";
try{
 for(const [name,entry]of Object.entries(manifest.assets)){
  if(!name.endsWith(".mdx"))continue;
  const raw=await readFile(new URL("assets/"+entry.file,base)),body=Uint8Array.from(raw).buffer;
  assert.equal(digest(body),entry.sha256);
  const version=raw.readUInt32LE(12);
  report.versions[version]=(report.versions[version]??0)+1;
  assets.bytes.set(name,body);
  try{
   const source=models.load(name);
   assert.equal(models.load(name),source);
   if(name===ice){
    assert.equal(version,1300);
    const {model}=source;
    assert.deepEqual(model.sequences.map(s=>s.name),["Birth","Stand","Death"]);
    assert.equal(model.materials[0].layers.length,3);
    assert.equal(model.particleEmitters2.length,6);
    assert.equal(model.ribbonEmitters.length,4);
    assert.equal(model.textures.length,4);
    for(const texture of model.textures)assert(manifest.assets[texture.path.toLowerCase()],texture.path);
    report.ice={sha256:entry.sha256,sourceVersion:version,version:model.version,bytes:raw.length};
   }
   assert.equal(digest(assets.bytes.get(name)),entry.sha256);
   report.models++;
  }catch(error){report.failures.push({name,error:String(error)});}
 }
 assert.deepEqual(report.failures,[]);
 assert(report.ice);
 const original=assets.bytes.get(ice),changed=original.slice(0);
 new Uint8Array(changed)[30]^=1;
 for(const [path,body]of [["other.mdx",original],[ice,changed],[ice,original.slice(0,-1)]]){
  const other=new NativeModels({...assets,bytes:new Map([[path,body]])});
  assert.throws(()=>other.load(path));
 }
 assert.equal(assets.unresolved.size,0);
 report.passed=true;
}finally{await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
