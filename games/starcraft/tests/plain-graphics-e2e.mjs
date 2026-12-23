import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {ruleVersion} from "../shared/catalog.mjs";

const root=new URL("../../../",import.meta.url),local=new URL(".local/starcraft/",root),out=new URL("validation/plain-graphics/",local),report={passed:false,ruleVersion,scope:"public plaintext graphics compiler; no runtime integration",cases:[],errors:[]};await mkdir(out,{recursive:true});
try{const before=await readFile(new URL("assets/manifest.json",local)),run=spawnSync("python3",["-B","games/starcraft/tests/plain_graphics.py"],{cwd:root,encoding:"utf8",timeout:120000,maxBuffer:2*1024*1024});await writeFile(new URL("compiler.log",out),run.stdout+run.stderr);assert.equal(run.status,0,run.stdout+run.stderr);const result=JSON.parse(run.stdout);assert(result.passed);report.cases=result.cases;assert.deepEqual(await readFile(new URL("assets/manifest.json",local)),before);const manifest=await readFile(new URL("layers/manifest.json",local));report.manifest={bytes:manifest.length,sha256:createHash("sha256").update(manifest).digest("hex")};report.runtimeIntegrated=false;report.passed=true;}catch(error){report.errors.push(error.stack);console.error(error.stack);}
await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
