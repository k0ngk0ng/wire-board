import {createServer}from "node:http";
import {readFile}from "node:fs/promises";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const directory=fileURLToPath(new URL("./",import.meta.url)),root=path.resolve(directory,"../../..");
const base=path.join(root,".local/dota/assets"),require=createRequire(path.join(root,"web/package.json"));
const scene=await readFile(path.join(directory,"registered_hero_effects_scene.mjs"),"utf8");
const probe=await readFile(path.join(directory,"native_bash_browser_scene.mjs"),"utf8");
const build=await require("esbuild").build({
 stdin:{contents:scene+"\n"+probe,resolveDir:directory,sourcefile:"native-bash-scene.mjs"},
 bundle:true,minify:true,write:false,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")]
});
const manifest=JSON.parse(await readFile(path.join(base,"manifest.json")));
const permitted=new Set(Object.values(manifest.assets).map(asset=>asset.file));
const pages=new Map([["/client.js",[build.outputFiles[0].contents,"text/javascript"]]]);
for(const [url,filepath,mime]of [
 ["/",path.join(root,"games/dota/web/index.html"),"text/html"],
 ["/style.css",path.join(root,"games/dota/web/style.css"),"text/css"],
 ...["manifest.json","combat.json","scene.json","scene.w3x"].map(file=>["/"+file,path.join(base,file),file.endsWith("json")?"application/json":"application/octet-stream"])
])pages.set(url,[await readFile(filepath),mime]);
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,"http://localhost").pathname;
  let page=pages.get(url);
  if(!page&&url.startsWith("/objects/")&&permitted.has(url.slice(9)))page=[await readFile(path.join(base,url.slice(9))),"application/octet-stream"];
  if(!page){res.writeHead(404);res.end();return;}
  res.writeHead(200,{"Content-Type":page[1],"Content-Length":page[0].length});res.end(page[0]);
 }catch(error){console.error(error);res.writeHead(500);res.end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
console.log("http://127.0.0.1:"+server.address().port);
