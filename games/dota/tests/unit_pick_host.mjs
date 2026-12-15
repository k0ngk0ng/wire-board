import {createHash}from "node:crypto";
import {readFile}from "node:fs/promises";
import {createServer}from "node:http";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const directory=fileURLToPath(new URL("./",import.meta.url));
const root=path.resolve(directory,"../../..");
const assets=path.join(root,".local/dota/assets");
const require=createRequire(path.join(root,"web/package.json"));
const scenes=["registered_hero_effects_scene.mjs",process.argv.includes("--fog-cast")?"fog_cast_scene.mjs":"unit_pick_scene.mjs"];
if(process.argv.includes("--assassinate"))scenes.push("sniper_assassinate_scene.mjs");
if(process.argv.includes("--rune-pick"))scenes.push("rune_pick_scene.mjs");
if(process.argv.includes("--portal"))scenes.push("town_portal_scene.mjs");
if(process.argv.includes("--interface"))scenes.push("interface_targeting_scene.mjs");
if(process.argv.includes("--shops"))scenes.push("shop_access_scene.mjs");
if(process.argv.includes("--surface"))scenes.push("target_surface_scene.mjs");
if(process.argv.includes("--feedback"))scenes.push("feedback_scene.mjs");
if(process.argv.includes("--critical"))scenes.push("critical_text_scene.mjs");
const parts=await Promise.all(scenes.map(name=>readFile(path.join(directory,name),"utf8")));
const bundle=await require("esbuild").build({
 stdin:{contents:parts.join("\n"),resolveDir:directory,sourcefile:"unit-pick.mjs"},
 bundle:true,minify:true,write:false,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")],
});
const pages=new Map([["/client.js",[bundle.outputFiles[0].contents,"text/javascript"]]]);
for(const [url,file,mime]of [
 ["/",path.join(directory,"../web/index.html"),"text/html"],
 ["/style.css",path.join(directory,"../web/style.css"),"text/css"],
 ...["manifest.json","combat.json","scene.json","scene.w3x"].map(name=>["/"+name,path.join(assets,name),name.endsWith(".json")?"application/json":"application/octet-stream"]),
])pages.set(url,[await readFile(file),mime]);
const sha=url=>createHash("sha256").update(pages.get(url)[0]).digest("hex");
const identity={worldSha256:createHash("sha256").update(await readFile(path.join(directory,"../web/world.mjs"))).digest("hex"),combatSha256:sha("/combat.json"),manifestSha256:sha("/manifest.json"),sceneSha256:sha("/scene.json"),clientSha256:sha("/client.js")};
if(process.argv.includes("--build-only")){
 console.log(JSON.stringify(identity));
}else{
 const permitted=new Set(Object.values(JSON.parse(pages.get("/manifest.json")[0]).assets).map(entry=>entry.file));
 const server=createServer(async(request,response)=>{
  try{
   const url=new URL(request.url,"http://localhost").pathname;
   let page=pages.get(url);
   if(!page&&url.startsWith("/objects/")&&permitted.has(url.slice(9)))page=[await readFile(path.join(assets,url.slice(9))),"application/octet-stream"];
   if(!page){response.writeHead(404);response.end();return;}
   response.writeHead(200,{"Content-Type":page[1],"Content-Length":page[0].length});response.end(page[0]);
  }catch(error){console.error(error);response.writeHead(500);response.end();}
 });
 await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
 console.log(JSON.stringify({...identity,origin:"http://127.0.0.1:"+server.address().port}));
}
