import {createHash}from "node:crypto";
import {readFile}from "node:fs/promises";
import {createServer}from "node:http";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const directory=fileURLToPath(new URL("./",import.meta.url));
const root=path.resolve(directory,"../../.."),assets=path.join(root,".local/dota/assets");
const require=createRequire(path.join(root,"web/package.json"));
const scripts=["registered_hero_effects_scene.mjs","unit_panel_scene.mjs","nearby_rewards_scene.mjs","sven_strength_scene.mjs"];
if(process.argv.includes("--combat"))scripts.push("sven_combat_scene.mjs");
const parts=await Promise.all(scripts.map(name=>readFile(path.join(directory,name),"utf8")));
const entry='await import("../web/client.mjs");';
if(!parts[0].includes(entry))throw Error("Missing registered client entry");
parts[0]=parts[0].replace(entry,"");
const bundle=await require("esbuild").build({
  stdin:{contents:[...parts,entry].join("\n"),resolveDir:directory,sourcefile:"sven-strength.mjs"},
  bundle:true,minify:true,write:false,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")],
  define:{"import.meta.env":JSON.stringify({BASE_URL:"/"})},
  plugins:[{name:"sven-strength-audio",setup(builder){
    builder.onResolve({filter:/\.html\?raw$/},args=>({path:path.resolve(args.resolveDir,args.path.slice(0,-4)),namespace:"html"}));
    builder.onLoad({filter:/.*/,namespace:"html"},async args=>({contents:"export default "+JSON.stringify(await readFile(args.path,"utf8")),loader:"js"}));
    builder.onLoad({filter:/\.css$/},()=>({contents:"",loader:"js"}));
  }}]
});
const pages=new Map([["/client.js",[bundle.outputFiles[0].contents,"text/javascript"]]]);
for(const [url,file,mime]of [
  ["/",path.join(directory,"../web/index.html"),"text/html"],
  ["/style.css",path.join(directory,"../web/style.css"),"text/css"],
  ...["manifest.json","combat.json","scene.json","scene.w3x"].map(name=>["/"+name,path.join(assets,name),name.endsWith(".json")?"application/json":"application/octet-stream"])
])pages.set(url,[await readFile(file),mime]);
const hashes=Object.fromEntries([...pages].map(([url,[bytes]])=>[url,createHash("sha256").update(bytes).digest("hex")]));
const allowed=new Set(Object.values(JSON.parse(pages.get("/manifest.json")[0]).assets).map(entry=>entry.file));
const server=createServer(async(request,response)=>{
  try{
    const url=new URL(request.url,"http://127.0.0.1").pathname;
    let page=pages.get(url);
    if(!page&&url.startsWith("/objects/")&&allowed.has(url.slice(9)))page=[await readFile(path.join(assets,url.slice(9))),"application/octet-stream"];
    if(!page){response.writeHead(404);response.end();return;}
    response.writeHead(200,{"Content-Type":page[1],"Content-Length":page[0].length});
    response.end(page[0]);
  }catch(error){
    console.error(error);
    response.writeHead(500);
    response.end();
  }
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
console.log(JSON.stringify({hashes,origin:"http://127.0.0.1:"+server.address().port}));
