import {readFile}from "node:fs/promises";
import {createServer}from "node:http";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url)),require=createRequire(path.join(root,"web/package.json")),base=path.join(root,".local/dota/assets"),resources=path.join(root,".local/dota/validation/unit-render/resources"),manifest=JSON.parse(await readFile(path.join(resources,"manifest.json"))),objects=new Set(Object.values(manifest.assets).map(entry=>entry.file)),units=JSON.parse(await readFile(path.join(resources,"units.json"))),combat=JSON.parse(await readFile(path.join(base,"combat.json")));
combat.summonedUnits={...combat.summonedUnits,...units};combat.resources=[...new Set([...combat.resources,...Object.values(units).map(unit=>unit.model).filter(Boolean)])];
const bundle=await require("esbuild").build({entryPoints:[path.join(root,"games/dota/tests/unit_render_scene.mjs")],bundle:true,minify:true,write:false,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")]});
const pages=new Map([["/",[await readFile(path.join(root,"games/dota/web/index.html")),"text/html"]],["/style.css",[await readFile(path.join(root,"games/dota/web/style.css")),"text/css"]],["/client.js",[bundle.outputFiles[0].contents,"text/javascript"]],["/manifest.json",[Buffer.from(JSON.stringify(manifest)),"application/json"]],["/combat.json",[Buffer.from(JSON.stringify(combat)),"application/json"]],["/units.json",[Buffer.from(JSON.stringify(units)),"application/json"]]]);
for(const name of ["scene.json","scene.w3x"])pages.set("/"+name,[await readFile(path.join(base,name)),name.endsWith("json")?"application/json":"application/octet-stream"]);
const server=createServer(async(request,response)=>{try{const url=new URL(request.url,"http://localhost");let item=pages.get(url.pathname);if(!item&&url.pathname.startsWith("/objects/")&&objects.has(url.pathname.slice(9))){const file=url.pathname.slice(9);let bytes;try{bytes=await readFile(path.join(base,file));}catch{bytes=await readFile(path.join(resources,"objects",file));}item=[bytes,"application/octet-stream"];}if(!item){response.writeHead(404);response.end();return;}response.writeHead(200,{"Content-Type":item[1],"Content-Length":item[0].length});response.end(item[0]);}catch(error){console.error(error);response.writeHead(500);response.end();}});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));console.log("http://127.0.0.1:"+server.address().port);
