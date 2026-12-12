import assert from "node:assert/strict";
import {readFile}from "node:fs/promises";
import {createServer}from "node:http";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const base=path.join(root,".local/dota/assets"),isolated=process.argv[2]==="isolated";
const overlay=isolated?path.join(root,".local/dota/validation/jakiro/isolated"):base;
const require=createRequire(path.join(root,"web/package.json"));
const scene=path.join(root,"games/dota/tests/registered_hero_effects_scene.mjs");
const source=await readFile(scene,"utf8"),marker='await import("../web/client.mjs");';
assert(source.includes(marker));
const contents='import {setupJakiro}from "./jakiro_browser_scene.mjs";\n'+source.replace(marker,'setupJakiro(()=>({field,world,match:stream.state}),pixels);\n'+marker);
const build=await require("esbuild").build({
 stdin:{contents,resolveDir:path.dirname(scene),sourcefile:scene},
 bundle:true,minify:true,write:false,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")],
 define:{"import.meta.env":JSON.stringify({BASE_URL:"/"})},
 plugins:[{name:"jakiro-fixture",setup(builder){
  builder.onResolve({filter:/\.html\?raw$/},args=>({path:path.resolve(args.resolveDir,args.path.slice(0,-4)),namespace:"html"}));
  builder.onLoad({filter:/.*/,namespace:"html"},async args=>({contents:"export default "+JSON.stringify(await readFile(args.path,"utf8")),loader:"js"}));
  builder.onLoad({filter:/\.css$/},()=>({contents:"",loader:"js"}));
  if(isolated)builder.onLoad({filter:/hero-kits\/registry\.mjs$/},async args=>{
   const registry=await readFile(args.path,"utf8");
   if(/\bjakiro:\s*jakiroKit\b/.test(registry))return;
   assert(registry.includes("export const heroKeys="));
   return {contents:'import {jakiroKit}from "./jakiro.mjs";\n'+registry.replace("export const heroKeys=","kits.jakiro=jakiroKit;\nexport const heroKeys="),loader:"js"};
  });
 }}],
});
const manifest=JSON.parse(await readFile(path.join(overlay,"manifest.json")));
const objects=new Set(Object.values(manifest.assets).map(row=>row.file));
const added=isolated?new Set(Object.values(JSON.parse(await readFile(path.join(overlay,"candidate.json"))).added).map(row=>row.file)):new Set();
const pages=new Map([["/client.js",[build.outputFiles[0].contents,"text/javascript"]]]);
for(const [url,file,mime]of [
 ["/",path.join(root,"games/dota/web/index.html"),"text/html"],
 ["/style.css",path.join(root,"games/dota/web/style.css"),"text/css"],
 ...["manifest.json","combat.json","scene.json","scene.w3x"].map(name=>["/"+name,path.join(name.startsWith("scene.")?base:overlay,name),name.endsWith(".json")?"application/json":"application/octet-stream"]),
])pages.set(url,[await readFile(file),mime]);
const server=createServer(async(request,response)=>{
 try{
  const pathname=new URL(request.url,"http://localhost").pathname;
  let page=pages.get(pathname);
  const name=pathname.slice(9);
  if(!page&&pathname.startsWith("/objects/")&&objects.has(name))page=[await readFile(path.join(added.has(name)?overlay:base,name)),"application/octet-stream"];
  if(!page){response.writeHead(404);response.end();return;}
  response.writeHead(200,{"Content-Type":page[1],"Content-Length":page[0].length});response.end(page[0]);
 }catch(error){console.error(error);response.writeHead(500);response.end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
console.log("http://127.0.0.1:"+server.address().port);
