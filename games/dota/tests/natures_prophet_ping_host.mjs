import {readFile}from "node:fs/promises";
import {createServer}from "node:http";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url)),base=path.join(root,".local/dota/assets");
const require=createRequire(path.join(root,"web/package.json"));
const build=await require("esbuild").build({entryPoints:[path.join(root,"games/dota/tests/natures_prophet_ping_scene.mjs")],bundle:true,minify:true,write:false,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")]});
const pages=new Map([["/client.js",[build.outputFiles[0].contents,"text/javascript"]]]);
for(const [url,filename,mime]of [["/","index.html","text/html"],["/style.css","style.css","text/css"]])pages.set(url,[await readFile(path.join(root,"games/dota/web",filename)),mime]);
for(const name of ["manifest.json","combat.json","scene.json","scene.w3x"])pages.set("/"+name,[await readFile(path.join(base,name)),name.endsWith(".json")?"application/json":"application/octet-stream"]);
const members=new Set(Object.values(JSON.parse(pages.get("/manifest.json")[0]).assets).map(value=>value.file));
const server=createServer(async(request,response)=>{
 try{
  const url=new URL(request.url,"http://localhost").pathname;
  let result=pages.get(url);
  if(!result&&url.startsWith("/objects/")&&members.has(url.slice(9)))result=[await readFile(path.join(base,url.slice(9))),"application/octet-stream"];
  if(!result){response.writeHead(404);response.end();return;}
  response.writeHead(200,{"Content-Type":result[1],"Content-Length":result[0].length});
  response.end(result[0]);
 }catch{response.writeHead(500);response.end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
console.log("http://127.0.0.1:"+server.address().port);
