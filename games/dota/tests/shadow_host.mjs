import {readFile}from "node:fs/promises";
import {createServer}from "node:http";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const require=createRequire(path.join(root,"web/package.json"));
const base=path.join(root,".local/dota/assets");
const manifest=JSON.parse(await readFile(path.join(base,"manifest.json")));
const objects=new Set(Object.values(manifest.assets).map(a=>a.file));
const scene=process.argv.includes("--stun")?"stun_scene.mjs":"shadow_scene.mjs";
const build=await require("esbuild").build({entryPoints:[path.join(root,"games/dota/tests",scene)],bundle:true,minify:true,write:false,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")]});
const pages=new Map();
pages.set("/",[await readFile(path.join(root,"games/dota/web/index.html")),"text/html"]);
pages.set("/style.css",[await readFile(path.join(root,"games/dota/web/style.css")),"text/css"]);
pages.set("/client.js",[build.outputFiles[0].contents,"text/javascript"]);
for(const name of ["manifest.json","combat.json","scene.json","scene.w3x"])pages.set("/"+name,[await readFile(path.join(base,name)),name.endsWith("json")?"application/json":"application/octet-stream"]);
const server=createServer(async(request,response)=>{
 try{
  const url=new URL(request.url,"http://localhost");let item=pages.get(url.pathname);
  if(!item&&url.pathname.startsWith("/objects/")&&objects.has(url.pathname.slice(9)))item=[await readFile(path.join(base,url.pathname.slice(9))),"application/octet-stream"];
  if(!item){response.writeHead(404);response.end();return;}
  response.writeHead(200,{"Content-Type":item[1],"Content-Length":item[0].length});response.end(item[0]);
 }catch{response.writeHead(500);response.end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
console.log("http://127.0.0.1:"+server.address().port);
