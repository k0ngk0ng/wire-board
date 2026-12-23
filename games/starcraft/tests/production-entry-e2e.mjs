import assert from "node:assert/strict";
import {readFile,mkdir,writeFile,access} from "node:fs/promises";
import {createRequire} from "node:module";
import {spawnSync} from "node:child_process";
import {createHash} from "node:crypto";
import {fileURLToPath} from "node:url";
import nativeCatalog from "../web/room-catalog.mjs";
import {ruleVersion} from "../shared/catalog.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url)),local=root+".local/starcraft/",out=local+"validation/production-entry/",require=createRequire(root+"web/package.json"),report={passed:false,ruleVersion,cases:[],errors:[],sources:{}};
for(const directory of [out,local+"release/entry",local+"tmp"])await mkdir(directory,{recursive:true});
try{
 const names=["catalog.tsx","module.tsx","room-catalog.d.mts","room-module.d.mts"];for(const name of names){const path="games/starcraft/web/"+name;await access(root+path);const source=await readFile(root+path);report.sources[path]={bytes:source.length,sha256:createHash("sha256").update(source).digest("hex")};const lint=spawnSync("node",["games/starcraft/build/lint.mjs","--stdin","web/"+name],{cwd:root,input:source,encoding:"utf8"});assert.equal(lint.status,0,lint.stderr+lint.stdout);}
 const built=await require("esbuild").build({entryPoints:[root+"games/starcraft/web/catalog.tsx"],bundle:true,format:"esm",target:"es2022",write:false,logLevel:"silent"}),catalog=(await import("data:text/javascript;base64,"+Buffer.from(built.outputFiles[0].contents).toString("base64"))).default;assert.deepEqual(catalog,nativeCatalog);assert.equal(catalog.maxPlayers,8);assert.deepEqual(catalog.playerCounts,[2,3,4,5,6,7,8]);assert.equal(catalog.capacityAffectsOptions,true);assert(catalog.supportsBots&&catalog.realtime&&catalog.streamInputOnly);report.cases.push({name:"formal-catalog-build-preserves-two-through-eight-seats",passed:true,playerCounts:catalog.playerCounts});
 const config=local+"release/entry/tsconfig.json";await writeFile(config,JSON.stringify({extends:root+"web/tsconfig.json",compilerOptions:{incremental:false,types:[root+"web/node_modules/vite/client.d.ts"]},include:names.map(name=>root+"games/starcraft/web/"+name)},null,2)+"\n");const typed=spawnSync(process.execPath,[require.resolve("typescript/bin/tsc"),"--project",config,"--pretty","false"],{cwd:root,encoding:"utf8"});await writeFile(out+"typecheck.log",typed.stdout+typed.stderr);assert.equal(typed.status,0,typed.stdout+typed.stderr);report.cases.push({name:"strict-typescript-facades-and-module-contract",passed:true});
 const runtime=await require("esbuild").build({entryPoints:[root+"games/starcraft/web/module.tsx"],outfile:local+"release/entry/runtime.js",bundle:true,format:"esm",target:"es2022",write:false,metafile:true,legalComments:"none",logLevel:"silent",nodePaths:[root+"web/node_modules"],tsconfig:root+"web/tsconfig.json",plugins:[{name:"entry-raw-html",setup(build){build.onLoad({filter:/[.]html$/},async args=>({contents:await readFile(args.path,"utf8"),loader:"text"}));}}]});
 for(const name of ["room-module.mjs","delivery.mjs","hosted-session.mjs","room.css"])assert(Object.keys(runtime.metafile.inputs).some(path=>path.endsWith("/web/"+name)),name);assert(runtime.outputFiles.some(file=>file.path.endsWith(".css")));report.cases.push({name:"formal-runtime-bundles-real-room-bridge-and-styles",passed:true,inputs:Object.keys(runtime.metafile.inputs).length});report.passed=true;
}catch(error){report.errors.push(error.stack);console.error(error.stack);}
await writeFile(out+"result.json",JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
