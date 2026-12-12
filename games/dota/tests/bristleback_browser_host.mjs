import {readFile} from "node:fs/promises";
import {createServer} from "node:http";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const assets=path.resolve(process.argv[2]),combatFile=path.resolve(process.argv[3]);
const manifestBytes=await readFile(path.join(assets,"manifest.json")),manifest=JSON.parse(manifestBytes);
const permitted=new Set(Object.values(manifest.assets).map(row=>row.file));
const require=createRequire(path.join(root,"web/package.json"));
const client=await require("esbuild").build({entryPoints:[path.join(root,"games/dota/tests/bristleback_browser_scene.mjs")],bundle:true,write:false,minify:true,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")]});
const pages=new Map([["/client.js",[client.outputFiles[0].contents,"text/javascript"]],["/manifest.json",[manifestBytes,"application/json"]],["/combat.json",[await readFile(combatFile),"application/json"]]]);
for(const [name,file,type] of [["/","games/dota/web/index.html","text/html"],["/style.css","games/dota/web/style.css","text/css"]])pages.set(name,[await readFile(path.join(root,file)),type]);
for(const [name,type] of [["scene.json","application/json"],["scene.w3x","application/octet-stream"]])pages.set("/"+name,[await readFile(path.join(assets,name)),type]);
const server=createServer(async(request,response)=>{
 try{
  const name=new URL(request.url,"http://localhost").pathname;
  let page=pages.get(name);
  if(!page&&name.startsWith("/objects/")&&permitted.has(name.slice(9)))page=[await readFile(path.join(assets,name.slice(9))),"application/octet-stream"];
  if(!page){response.writeHead(404);response.end();return;}
  response.writeHead(200,{"Content-Type":page[1],"Content-Length":page[0].length});response.end(page[0]);
 }catch(error){console.error(error);response.writeHead(500);response.end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
console.log("http://127.0.0.1:"+server.address().port);
