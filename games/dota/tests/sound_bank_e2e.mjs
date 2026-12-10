import assert from "node:assert/strict";
import {mkdir,writeFile}from "node:fs/promises";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";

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
 for(const value of [{key:"",source},{key:"x",source:"https://example.invalid/audio.wav"},{key:"x",source:"data:audio/wav;base64,"+"a".repeat(2800000)},{key:1,source},{key:"x".repeat(129),source},null])assert.equal(bank.register(value),false);
 report.cases.push("all-eighty-resident-clips-after-first-thirtytwo","duplicate-replacement-without-double-accounting","malformed-source-and-per-clip-limits");
 const limited=new DotaSoundBank(source.length*2,3);
 assert(limited.register({key:"a",source}));assert(limited.register({key:"b",source}));assert.equal(limited.bytes,source.length*2);
 assert.equal(limited.register({key:"c",source}),false);assert.equal(limited.get("a"),source);assert.equal(limited.size,2);
 assert.equal(limited.register({key:"a",source:source+"A"}),false);assert.equal(limited.get("a"),source);
 const entries=new DotaSoundBank(source.length*4,2);assert(entries.register({key:"a",source}));assert(entries.register({key:"b",source}));assert(!entries.register({key:"c",source}));assert(entries.register({key:"a",source}));
 report.cases.push("exact-aggregate-byte-limit-and-preserved-entry-on-rejection","exact-entry-count-limit-and-existing-key-update");report.passed=true;
}finally{await writeFile(new URL("bank.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
