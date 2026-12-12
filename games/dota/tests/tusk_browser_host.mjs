import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {createServer} from "node:http";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const base=path.join(root,".local/dota/assets");
const require=createRequire(path.join(root,"web/package.json"));
const scene=fileURLToPath(new URL("registered_hero_effects_scene.mjs",import.meta.url));
const original=await readFile(scene,"utf8"),marker='await import("../web/client.mjs");';
const matchStart='new DotaMatch(stream.grid,stream.data,"duel");';
const opponent='if(!match.apply(op))throw Error("Opponent pick rejected");';
assert(original.includes(marker)&&original.includes(matchStart)&&original.includes(opponent));
const extra='if(!match.apply(decodeOperation(encodeOperation({actor:2,type:"pick",arg:heroes.indexOf("sven"),sequence:1,frame:1}))))throw Error("Ally pick rejected");';
const source=original.replace(matchStart,'new DotaMatch(stream.grid,stream.data,"duel",{playerTeams:[0,1,0]});').replace(opponent,opponent+extra);
const inject='setupTusk(()=>({field,world,match:stream.state,install,sync}),pixels,clickable,advance);';
const contents='import {setupTusk} from "./tusk_browser_scene.mjs";\n'+source.replace(marker,inject+"\n"+marker);
const built=await require("esbuild").build({
  stdin:{contents,resolveDir:path.dirname(scene),sourcefile:scene},
  bundle:true,minify:true,write:false,format:"esm",target:"chrome110",nodePaths:[path.join(root,"web/node_modules")],
  define:{"import.meta.env":JSON.stringify({BASE_URL:"/"})},
  plugins:[{name:"tusk-fixture",setup(builder){
    builder.onResolve({filter:/\.html\?raw$/},args=>({path:path.resolve(args.resolveDir,args.path.slice(0,-4)),namespace:"html"}));
    builder.onLoad({filter:/.*/,namespace:"html"},async args=>({contents:"export default "+JSON.stringify(await readFile(args.path,"utf8")),loader:"js"}));
    builder.onLoad({filter:/\.css$/},()=>({contents:"",loader:"js"}));
  }}],
});
const manifest=JSON.parse(await readFile(path.join(base,"manifest.json")));
const objects=new Set(Object.values(manifest.assets).map(row=>row.file));
const pages=new Map([["/client.js",[built.outputFiles[0].contents,"text/javascript"]]]);
for(const [name,file,mime] of [
  ["/",path.join(root,"games/dota/web/index.html"),"text/html"],
  ["/style.css",path.join(root,"games/dota/web/style.css"),"text/css"],
  ...["manifest.json","combat.json","scene.json","scene.w3x"].map(name=>["/"+name,path.join(base,name),name.endsWith(".json")?"application/json":"application/octet-stream"]),
])pages.set(name,[await readFile(file),mime]);
const server=createServer(async(request,response)=>{
  try{
    const url=new URL(request.url,"http://127.0.0.1").pathname;
    let page=pages.get(url);
    const name=url.slice(9);
    if(!page&&url.startsWith("/objects/")&&objects.has(name))page=[await readFile(path.join(base,name)),"application/octet-stream"];
    if(!page){response.writeHead(404);response.end();return;}
    response.writeHead(200,{"Content-Type":page[1],"Content-Length":page[0].length});
    response.end(page[0]);
  }catch(error){console.error(error);response.writeHead(500);response.end();}
});
await new Promise(resolve=>server.listen(0,"127.0.0.1",resolve));
console.log("http://127.0.0.1:"+server.address().port);
