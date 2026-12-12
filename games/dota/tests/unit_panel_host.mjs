import {createHash}from "node:crypto";
import {readFile}from "node:fs/promises";
import {createServer}from "node:http";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const directory=fileURLToPath(new URL("./",import.meta.url));
const root=path.resolve(directory,"../../..");
const assets=path.join(root,".local/dota/assets");
const validation=path.join(root,".local/dota/validation");
const shots=path.dirname(process.cwd());
const require=createRequire(path.join(root,"web/package.json"));
const scenes=["registered_hero_effects_scene.mjs","unit_panel_scene.mjs"];
const parts=await Promise.all(scenes.map(name=>readFile(path.join(directory,name),"utf8")));
const bundle=await require("esbuild").build({
 stdin:{contents:parts.join("\n"),resolveDir:directory,sourcefile:"unit-panel.mjs"},
 bundle:true,minify:true,write:false,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")],
});
const pages=new Map([["/client.js",[bundle.outputFiles[0].contents,"text/javascript"]]]);
pages.set("/focus",[Buffer.from('<!doctype html><button autofocus>Focus</button>'),"text/html"]);
for(const [url,file,mime]of [
 ["/",path.join(directory,"../web/index.html"),"text/html"],
 ["/style.css",path.join(directory,"../web/style.css"),"text/css"],
 ...["manifest.json","combat.json","scene.json","scene.w3x"].map(name=>["/"+name,path.join(assets,name),name.endsWith(".json")?"application/json":"application/octet-stream"]),
])pages.set(url,[await readFile(file),mime]);
const sha=url=>createHash("sha256").update(pages.get(url)[0]).digest("hex");
const originals={sven:"native/original/sven-selected.png",tavern:"native/original/strength-tavern.png",tower:"native-session/runtime-live-tower-select.png",barracks:"native-session/ranged-final-select.png"};
const evidence={};
for(const [key,source]of Object.entries(originals)){
 const url="/reference/"+key+".png";
 pages.set(url,[await readFile(path.join(validation,source)),"image/png"]);
 evidence[key]={source,sha256:sha(url)};
}
const identity={evidence,styleSha256:sha("/style.css"),htmlSha256:sha("/"),combatSha256:sha("/combat.json"),manifestSha256:sha("/manifest.json"),sceneSha256:sha("/scene.json"),clientSha256:sha("/client.js")};
if(process.argv.includes("--build-only")){
 console.log(JSON.stringify(identity));
}else{
 if(path.dirname(shots)!==path.join(validation,"unit-panel/browser"))throw Error("Invalid unit panel evidence directory");
 const permitted=new Set(Object.values(JSON.parse(pages.get("/manifest.json")[0]).assets).map(entry=>entry.file));
 const server=createServer(async(request,response)=>{
  try{
   const url=new URL(request.url,"http://localhost").pathname;
   let page=pages.get(url);
   if(/^\/observed\/[a-z0-9-]+\.png$/.test(url))page=[await readFile(path.join(shots,path.basename(url))),"image/png"];
   if(!page&&url.startsWith("/objects/")&&permitted.has(url.slice(9)))page=[await readFile(path.join(assets,url.slice(9))),"application/octet-stream"];
   if(!page){response.writeHead(404);response.end();return;}
   response.writeHead(200,{"Content-Type":page[1],"Content-Length":page[0].length});response.end(page[0]);
  }catch(error){console.error(error);response.writeHead(500);response.end();}
 });
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 console.log(JSON.stringify({...identity,origin:"http://127.0.0.1:"+server.address().port}));
}
