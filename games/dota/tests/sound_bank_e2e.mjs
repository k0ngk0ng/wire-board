import assert from "node:assert/strict";
import {mkdir,writeFile}from "node:fs/promises";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import {DotaSound}from "../web/sound.mjs";

const output=new URL("../../../.local/dota/validation/hero-kits/audio/",import.meta.url);
await mkdir(output,{recursive:true});
const report={passed:false,cases:[],scope:"Targeted resident audio bank validation; original-clip playback is separately tested in the browser"};
try{
 const require=createRequire(new URL("../../../web/package.json",import.meta.url)),module=new URL("bank.mjs",output);
 await require("esbuild").build({entryPoints:[fileURLToPath(new URL("../web/sound-bank.ts",import.meta.url))],outfile:fileURLToPath(module),format:"esm",bundle:true,legalComments:"none"});
 const {DotaSoundBank}=await import(module);
 const source="data:audio/wav;base64,UklGRg==",bank=new DotaSoundBank();
 for(let index=0;index<80;index++)assert(bank.register({key:"original:"+index,source}));
 assert.equal(bank.size,80);assert.equal(bank.get("original:79"),source);assert.equal(bank.bytes,80*source.length);
 assert(bank.register({key:"original:0",source}));assert.equal(bank.bytes,80*source.length);
 const compressed="data:audio/flac;base64,ZkxhQw==";
 assert(bank.register({key:"flac",source:compressed}));
 assert.equal(bank.get("flac"),compressed);
 assert(!bank.register({key:"bad",source:"data:audio/flac;base64,UklGRg=="}));
 assert.equal(bank.bytes,80*source.length+compressed.length);
 report.cases.push("flac-header-and-accounting");
 for(const value of [{key:"",source},{key:"x",source:"https://example.invalid/audio.wav"},{key:"x",source:"data:audio/wav;base64,"+"a".repeat(2800000)},{key:1,source},{key:"x".repeat(129),source},null])assert.equal(bank.register(value),false);
 report.cases.push("all-eighty-resident-clips-after-first-thirtytwo","duplicate-replacement-without-double-accounting","malformed-source-and-per-clip-limits");
 const limited=new DotaSoundBank(source.length*2,3);
 assert(limited.register({key:"a",source}));assert(limited.register({key:"b",source}));assert.equal(limited.bytes,source.length*2);
 assert.equal(limited.register({key:"c",source}),false);assert.equal(limited.get("a"),source);assert.equal(limited.size,2);
 assert.equal(limited.register({key:"a",source:source+"A"}),false);assert.equal(limited.get("a"),source);
 const entries=new DotaSoundBank(source.length*4,2);assert(entries.register({key:"a",source}));assert(entries.register({key:"b",source}));assert(!entries.register({key:"c",source}));assert(entries.register({key:"a",source}));
 report.cases.push("exact-aggregate-byte-limit-and-preserved-entry-on-rejection","exact-entry-count-limit-and-existing-key-update");
 globalThis.document={hidden:false,addEventListener(){}};
 const original=Object.getOwnPropertyDescriptor(Uint8Array.prototype,"toBase64");
 try{
  for(const native of [true,false]){
   let conversions=0;
   Object.defineProperty(Uint8Array.prototype,"toBase64",{configurable:true,value:native?function(){conversions++;return Buffer.from(this).toString("base64");}:undefined});
   const payload=Uint8Array.from({length:65539},(_,i)=>i%251);
   payload.set([102,76,97,67]);
   const calls=[],cache=new DotaSoundBank();
   const sounds=new DotaSound(null,{async prepareSound(key,source){calls.push(key);if(key==="silent")throw Error("unavailable");return cache.register({key,source});}});
   const paths=["one.wav","alias.wav","missing.wav","failed.wav","mp3.mp3"];
   const assets={bytes:new Map(paths.map(path=>[path,payload.buffer])),manifest:{assets:{}}};
   for(const [i,path]of paths.entries())assets.manifest.assets[path]={sha256:["one","one","silent","silent","mp3"][i],file:"sample.flac",mime:"audio/flac"};
   assets.manifest.assets["mp3.mp3"]={sha256:"mp3",file:"sample.mp3"};
   await sounds.prepare(assets,{effect:paths,repeat:[paths[1]]});
   assert.deepEqual(calls.sort(),["mp3","one","silent"]);
   assert.equal(conversions,native?3:0);
   const clips=sounds.clips.get("effect");
   assert.deepEqual(clips.map(c=>c.path),paths);
   assert.deepEqual(clips.map(c=>c.ready),[true,true,false,false,true]);
   assert(clips.every(clip=>!Object.hasOwn(clip,"source")));
   assert.equal(cache.get("one"),"data:audio/flac;base64,"+Buffer.from(payload).toString("base64"));
   assert.equal(cache.get("mp3"),"data:audio/mpeg;base64,"+Buffer.from(payload).toString("base64"));
   report.cases.push(native?"one-encoding-per-content":"legacy-browser-encoding");
  }
 }finally{
  if(original)Object.defineProperty(Uint8Array.prototype,"toBase64",original);
  else delete Uint8Array.prototype.toBase64;
 }
 report.passed=true;
}finally{await writeFile(new URL("bank.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
