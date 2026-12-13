import assert from "node:assert/strict";
import {createServer}from "node:http";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {createHash}from "node:crypto";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const announcer=process.argv.includes("--announcer");
const root=fileURLToPath(new URL("../../../",import.meta.url)),require=createRequire(new URL("../../../web/package.json",import.meta.url)),Model=require("mdx-m3-viewer/dist/cjs/parsers/mdlx/model.js").default,out=path.join(root,".local/dota/validation",announcer?"tp-62/announcer/browser":"silencer-audio/browser"),assets=path.join(root,".local/dota/assets");await mkdir(out,{recursive:true});
const events=[];
if(announcer){
 await import("./kill_announcement_match_e2e.mjs");
 const report=JSON.parse(await readFile(path.join(out,"../match.json")));
 assert(report.passed);
 for(const row of report.events)if(!events.some(other=>other.key===row.key))events.push(row);
 assert.equal(events.length,14);
}
const combat=JSON.parse(await readFile(path.join(assets,"combat.json"))),manifest=JSON.parse(await readFile(path.join(assets,"manifest.json"))),sounds=Object.fromEntries(["model:MFRB","crystalMaidenField","vengeSwapError","openingHorn",...events.map(e=>e.key)].map(key=>[key,combat.sounds[key]])),clips={},sources=[];for(const resource of new Set(Object.values(sounds).flat())){const body=await readFile(path.join(assets,manifest.assets[resource].file)),sha=createHash("sha256").update(body).digest("hex");assert.equal(sha,manifest.assets[resource].sha256);clips[resource]={key:sha,base64:body.toString("base64")};sources.push({resource,sha256:sha,bytes:body.byteLength});}
const modelPath=combat.abilities.AHtb.castEffects[0].model,modelBody=await readFile(path.join(assets,manifest.assets[modelPath].file)),model=new Model();model.load(modelBody);const sequenceIndex=model.sequences.findIndex(value=>value.name==="Birth");assert(sequenceIndex>=0);const data={clips,events,sequenceIndex,model:{sequences:model.sequences.map(value=>({name:value.name,interval:[...value.interval],nonLooping:value.nonLooping})),globalSequences:[...model.globalSequences],eventObjects:model.eventObjects.filter(value=>/^SND/.test(value.name)).map(value=>({name:value.name,globalSequenceId:value.globalSequenceId,tracks:[...value.tracks]}))},combat:{sounds,modelSounds:{MFRB:combat.modelSounds.MFRB},explicitSounds:{crystalMaidenField:combat.explicitSounds.crystalMaidenField,vengeSwapError:combat.explicitSounds.vengeSwapError},source:{sounds:combat.source.sounds}}};
const bundle=path.join(out,"scene.mjs");await require("esbuild").build({entryPoints:[path.join(root,"games/dota/tests/silencer_audio_scene.mjs")],outfile:bundle,bundle:true,format:"esm",target:"es2022",legalComments:"none",nodePaths:[path.join(root,"web/node_modules")],define:{"import.meta.env":JSON.stringify({BASE_URL:"/"})},plugins:[{name:"isolated-board-view-assets",setup(build){build.onResolve({filter:/\.html\?raw$/},args=>({path:path.resolve(args.resolveDir,args.path.slice(0,-4)),namespace:"html"}));build.onLoad({filter:/.*/,namespace:"html"},async args=>({contents:"export default "+JSON.stringify(await readFile(args.path,"utf8")),loader:"js"}));build.onLoad({filter:/\.css$/},()=>({contents:"",loader:"js"}));}}]});
const files=new Map([["/data.json",Buffer.from(JSON.stringify(data))],["/scene.mjs",await readFile(bundle)],["/",Buffer.from('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><main id="game"><button id="begin">播放原版战斗音效</button><button data-command="sound" hidden>声音</button></main><script type="module" src="/scene.mjs"></script>')]]),server=createServer((request,response)=>{const name=new URL(request.url,"http://127.0.0.1").pathname,body=files.get(name);response.writeHead(body?200:404,{"Content-Type":name.endsWith(".mjs")?"text/javascript":name.endsWith(".json")?"application/json":"text/html"});response.end(body);});server.listen(0,"127.0.0.1",async()=>{const origin="http://127.0.0.1:"+server.address().port;await writeFile(path.join(out,"host.json"),JSON.stringify({origin,sources,model:{resource:modelPath,sha256:createHash("sha256").update(modelBody).digest("hex")}},null,2)+"\n");console.log(origin);});process.on("SIGTERM",()=>server.close(()=>process.exit(0)));
