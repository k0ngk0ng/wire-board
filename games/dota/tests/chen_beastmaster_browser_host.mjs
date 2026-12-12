import {readFile} from "node:fs/promises";
import {createServer} from "node:http";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const base=path.join(root,".local/dota/assets");
const require=createRequire(path.join(root,"web/package.json"));
const scene=fileURLToPath(new URL("registered_hero_effects_scene.mjs",import.meta.url));
const source=await readFile(scene,"utf8"),marker='await import("../web/client.mjs");';
if(!source.includes(marker))throw Error("Missing controlled scene entry");
const code=await readFile(new URL("chen_beastmaster_browser_scene.mjs",import.meta.url),"utf8");
const build=await require("esbuild").build({
  stdin:{contents:source.replace(marker,code+"\\n"+marker),resolveDir:path.dirname(scene),sourcefile:scene},
  bundle:true,minify:true,write:false,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")]
});
const manifest=JSON.parse(await readFile(path.join(base,"manifest.json")));
const objects=new Set(Object.values(manifest.assets).map(item=>item.file));
const pages=new Map([["/client.js",[build.outputFiles[0].contents,"text/javascript"]]]);
for(const [url,file,type] of [
  ["/",path.join(root,"games/dota/web/index.html"),"text/html"],
  ["/style.css",path.join(root,"games/dota/web/style.css"),"text/css"],
  ...["manifest.json","combat.json","scene.json","scene.w3x"].map(name=>["/"+name,path.join(base,name),name.endsWith(".json")?"application/json":"application/octet-stream"])
]) pages.set(url,[await readFile(file),type]);
const server=createServer(async(request,response)=>{
  try{
    const pathname=new URL(request.url,"http://localhost").pathname;
    let page=pages.get(pathname);
    if(!page&&pathname.startsWith("/objects/")&&objects.has(pathname.slice(9)))page=[await readFile(path.join(base,pathname.slice(9))),"application/octet-stream"];
    if(!page){response.writeHead(404);response.end();return;}
    response.writeHead(200,{"Content-Type":page[1],"Content-Length":page[0].length});response.end(page[0]);
  }catch(error){console.error(error);response.writeHead(500);response.end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
console.log("http://127.0.0.1:"+server.address().port);
