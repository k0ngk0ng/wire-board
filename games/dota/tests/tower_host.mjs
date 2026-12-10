import {readFile,access}from "node:fs/promises";
import {createServer}from "node:http";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url)),require=createRequire(path.join(root,"web/package.json"));
const base=path.join(root,".local/dota/assets"),manifest=JSON.parse(await readFile(path.join(base,"manifest.json"))),files=new Set(Object.values(manifest.assets).map(row=>row.file));
const scene=process.argv.includes("--battle")?"tower_scene.mjs":"tower_pose_scene.mjs";
const built=await require("esbuild").build({entryPoints:[path.join(root,"games/dota/tests",scene)],bundle:true,format:"esm",write:false,legalComments:"none",nodePaths:[path.join(root,"web/node_modules")]});
const pages=new Map([["/client.js",[built.outputFiles[0].contents,"text/javascript"]],["/models.json",[await readFile(path.join(root,".local/dota/validation/towers/models.json")),"application/json"]]]);
if(scene==="tower_pose_scene.mjs")pages.set("/",[Buffer.from('<body style="margin:0;background:#26352b"><canvas></canvas><script type="module" src="/client.js"></script>'),"text/html"]);
else pages.set("/",[await readFile(path.join(root,"games/dota/web/index.html")),"text/html"]);
for(const name of ["manifest.json","scene.json","combat.json","scene.w3x"])pages.set("/"+name,[await readFile(path.join(base,name)),name.endsWith("json")?"application/json":"application/octet-stream"]);
const candidate=path.join(root,".local/dota/validation/towers/candidate/combat.json");
if(await access(candidate).then(()=>true,()=>false))pages.set("/combat.json",[await readFile(candidate),"application/json"]);
pages.set("/style.css",[await readFile(path.join(root,"games/dota/web/style.css")),"text/css"]);
const server=createServer(async(request,response)=>{
 const url=new URL(request.url,"http://localhost");let record=pages.get(url.pathname);
 if(!record&&url.pathname.startsWith("/objects/")&&files.has(url.pathname.slice(9)))record=[await readFile(path.join(base,url.pathname.slice(9))),"application/octet-stream"];
 response.writeHead(record?200:404,{"Content-Type":record?.[1]??"text/plain"});response.end(record?.[0]);
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));console.log("http://127.0.0.1:"+server.address().port);
