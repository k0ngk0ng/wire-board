import {readFile}from "node:fs/promises";
import {createHash}from "node:crypto";
import {createServer}from "node:http";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url)),base=path.join(root,".local/dota/assets");
const require=createRequire(path.join(root,"web/package.json"));
const built=await require("esbuild").build({entryPoints:[path.join(root,"games/dota/tests/night_stalker_browser_scene.mjs")],bundle:true,minify:true,write:false,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")]});
const pages=new Map([["/client.js",[built.outputFiles[0].contents,"text/javascript"]]]);
for(const [url,file,type]of [["/",path.join(root,"games/dota/web/index.html"),"text/html"],["/style.css",path.join(root,"games/dota/web/style.css"),"text/css"],...["manifest.json","combat.json","scene.json","scene.w3x"].map(key=>["/"+key,path.join(base,key),key.endsWith(".json")?"application/json":"application/octet-stream"])]){
 pages.set(url,[await readFile(file),type]);
}
const members=new Set(Object.values(JSON.parse(pages.get("/manifest.json")[0]).assets).map(value=>value.file));
const server=createServer(async(request,response)=>{
 try{
  const url=new URL(request.url,"http://localhost").pathname;let result=pages.get(url);
  if(!result&&url.startsWith("/objects/")&&members.has(url.slice(9)))result=[await readFile(path.join(base,url.slice(9))),"application/octet-stream"];
  if(!result){response.writeHead(404);response.end();return;}
  response.writeHead(200,{"Content-Type":result[1],"Content-Length":result[0].length});response.end(result[0]);
 }catch(error){console.error(error);response.writeHead(500);response.end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
const digest=data=>createHash("sha256").update(data).digest("hex");
console.log(JSON.stringify({origin:"http://127.0.0.1:"+server.address().port,clientSha256:digest(pages.get("/client.js")[0]),combatSha256:digest(pages.get("/combat.json")[0]),manifestSha256:digest(pages.get("/manifest.json")[0])}));
