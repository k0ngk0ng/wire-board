import assert from "node:assert/strict";
import {spawnSync} from "node:child_process";
import {mkdir,writeFile} from "node:fs/promises";
const out=new URL("../../../.local/starcraft/validation/",import.meta.url);
await mkdir(out,{recursive:true});
const samples=[
 ["README.md","# 开发版\n",true],
 ["shared/good.mjs","export const tickMillis=42;\n",true],
 ["web/catalog.tsx","export {default} from './room-catalog.mjs';\n",true],
 ["web/room-module.d.mts","declare const game: unknown;\nexport default game;\n",true],
 ["web/wrong.tsx","const bad_name=1;\nexport default bad_name;\n",false],
 ["web/wrong.d.mts","declare const bad_name: unknown;\nexport default bad_name;\n",false],
 ["web/comment.tsx","export const frame=1;"+"/"+"/ forbidden\n",false],
 ["web/comment.d.mts","declare const frame: number;"+"/"+"/ forbidden\n",false],
 ["web/output.tsx","export const output='.local/other/file';\n",false],
 ["shared/bad.mjs","export const bad_name=42;\n",false],
 ["shared/comment.mjs","export const frame=1;"+"/"+"/ forbidden\n",false],
 ["shared/clock.mjs","export const clock=Date.now();\n",false],
 ["shared/fraction.mjs","export const speed=2.5;\n",false],
 ["shared/wasm.mjs","export const runtime=WebAssembly;\n",false],
 ["web/audio.mjs","export const sound=new Audio();\n",false],
 ["web/context.mjs","export const sound=new AudioContext();\n",false],
 ["tests/browser.mjs","const env={AGENT_BROWSER_EXECUTABLE_PATH:'/fixed/chrome'};\n",false],
 ["tests/browser.mjs","const env=browserEnvironment(process.env);\n",true],
 ["tests/browser.mjs","browser(\"eval\",code,\"--json\");\n",false],
 ["tests/browser.mjs","browser(which,\"eval\",code,\"--json\");\n",false],
 ["tests/browser.mjs","spawnSync(\"agent-browser\",[\"eval\",code,\"--json\"]);\n",false],
 ["tests/browser.mjs","spawnSync(\"agent-browser\",[\"eval\",\"--stdin\",\"--json\"],{input:code});\n",true],
 ["tests/browser.mjs","evaluateBrowser(code,{args:[\"--session\",session],cwd:root,env});\n",true],
 ["tests/browser.mjs","browser(\"get\",\"eval\");\n",true],
 ["misc/thing.mjs","export const frame=1;\n",false],
 ["web/wrong.css",".other {color:red}\n",false],
 ["web/good.css",".sc-panel {color:red}\n",true],
 ["build/output.mjs","export const target='.local/other/output';\n",false],
 ["build/bad.py","badName = 1\n",false],
 ["build/good.py","frame_count = 1\n",true],
 ["build/note.py","frame_count = 1"+String.fromCharCode(35)+" comment\n",false],
 ["server/good.go","package starcraft\n\nconst tickMillis = 42\n",true],
 ["server/bad.go","package starcraft\n\nconst tick_millis = 42\n",false],
 ["server/comment.go","package starcraft\n\n"+"/"+"/ forbidden\nconst frame = 1\n",false],
 ["server/format.go","package starcraft\nconst frame=1\n",false],
 ["server/Bad.go","package starcraft\n\nconst frame = 1\n",false],
 ["server/path.go","package starcraft\n\nconst output = \".local/other/file\"\n",false],
 ["server/runtime.go","package starcraft\n\nimport \"os/exec\"\n\nvar run = exec.Command\n",false]
];
const cases=[];
for(const [path,source,accepted]of samples){
 const run=spawnSync("node",["games/starcraft/build/lint.mjs","--stdin",path],{input:source,encoding:"utf8"});
 assert.equal(run.status===0,accepted,path+" "+run.stderr+" "+run.stdout);
 cases.push({path,accepted,passed:true});
}
await writeFile(new URL("lint-cases.json",out),JSON.stringify({passed:true,cases},null,2)+"\n");
console.log("Source policy positive and negative cases passed.");
