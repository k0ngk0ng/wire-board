import {readFile}from "node:fs/promises";
import {createServer}from "node:http";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url)),require=createRequire(path.join(root,"web/package.json")),base=path.join(root,".local/dota/assets"),candidate=process.argv[2]??path.join(root,".local/dota/validation/current-feedback/candidate/combat.json"),manifest=JSON.parse(await readFile(path.join(base,"manifest.json"))),objects=new Set(Object.values(manifest.assets).map(asset=>asset.file));
const bundle=await require("esbuild").build({entryPoints:[path.join(root,"games/dota/tests/hero_effects_scene.mjs")],bundle:true,minify:true,write:false,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")],define:{"import.meta.env":JSON.stringify({BASE_URL:"/"})},plugins:[{name:"allied-feedback-platform-assets",setup(build){build.onResolve({filter:/\.html\?raw$/},args=>({path:path.resolve(args.resolveDir,args.path.slice(0,-4)),namespace:"html"}));build.onLoad({filter:/.*/,namespace:"html"},async args=>({contents:"export default "+JSON.stringify(await readFile(args.path,"utf8")),loader:"js"}));build.onLoad({filter:/\.css$/},()=>({contents:"",loader:"js"}));}}]});
const pages=new Map([["/",[await readFile(path.join(root,"games/dota/web/index.html")),"text/html"]],["/style.css",[await readFile(path.join(root,"games/dota/web/style.css")),"text/css"]],["/client.js",[bundle.outputFiles[0].contents,"text/javascript"]],["/manifest.json",[Buffer.from(JSON.stringify(manifest)),"application/json"]],["/combat.json",[await readFile(candidate),"application/json"]]]);
for(const name of ["scene.json","scene.w3x"])pages.set("/"+name,[await readFile(path.join(base,name)),name.endsWith("json")?"application/json":"application/octet-stream"]);
const server=createServer(async(request,response)=>{
 try{
  const url=new URL(request.url,"http://localhost");let item=pages.get(url.pathname);
  if(!item&&url.pathname.startsWith("/objects/")&&objects.has(url.pathname.slice(9)))item=[await readFile(path.join(base,url.pathname.slice(9))),"application/octet-stream"];
  if(!item){response.writeHead(404);response.end();return;}
  response.writeHead(200,{"Content-Type":item[1],"Content-Length":item[0].length});response.end(item[0]);
 }catch(error){console.error(error);response.writeHead(500);response.end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));console.log("http://127.0.0.1:"+server.address().port);
