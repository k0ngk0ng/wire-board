import {readFile}from "node:fs/promises";
import {createServer}from "node:http";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url)),require=createRequire(path.join(root,"web/package.json")),base=path.join(root,".local/dota/assets"),manifest=JSON.parse(await readFile(path.join(base,"manifest.json"))),objects=new Set(Object.values(manifest.assets).map(entry=>entry.file));
const built=await require("esbuild").build({entryPoints:[path.join(root,"games/dota/tests/rooted_runtime_scene.mjs")],bundle:true,minify:true,write:false,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")]});
const pages=new Map([["/",[await readFile(path.join(root,"games/dota/web/index.html")),"text/html"]],["/style.css",[await readFile(path.join(root,"games/dota/web/style.css")),"text/css"]],["/client.js",[built.outputFiles[0].contents,"text/javascript"]],["/manifest.json",[Buffer.from(JSON.stringify(manifest)),"application/json"]]]);
for(const name of ["combat.json","scene.json","scene.w3x"]){const override=name==="combat.json"?process.env.DOTA_ROOTED_COMBAT:name==="scene.json"?process.env.DOTA_ROOTED_SCENE:null;pages.set("/"+name,[await readFile(override??path.join(base,name)),name.endsWith("json")?"application/json":"application/octet-stream"]);}
const server=createServer(async(request,response)=>{try{const url=new URL(request.url,"http://localhost");let entry=pages.get(url.pathname);if(!entry&&url.pathname.startsWith("/objects/")&&objects.has(url.pathname.slice(9)))entry=[await readFile(path.join(base,url.pathname.slice(9))),"application/octet-stream"];if(!entry){response.writeHead(404);response.end();return;}response.writeHead(200,{"Content-Type":entry[1],"Content-Length":entry[0].length});response.end(entry[0]);}catch(error){console.error(error);response.writeHead(500);response.end();}});await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));console.log("http://127.0.0.1:"+server.address().port);
