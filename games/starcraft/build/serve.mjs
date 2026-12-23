import {createServer} from "node:http";
import {readFile,stat} from "node:fs/promises";
import {fileURLToPath} from "node:url";
import path from "node:path";
import {mkdirSync} from "node:fs";
import {createRequire} from "node:module";
import {loadPresentation} from "./presentation.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url)),game=path.join(root,"games/starcraft"),assets=path.join(root,".local/starcraft/assets");
const delivery=path.join(root,".local/starcraft/delivery"),require=createRequire(path.join(root,"web/package.json"));
mkdirSync(delivery,{recursive:true});
require("esbuild").buildSync({entryPoints:[path.join(game,"web/platform.mjs")],outfile:path.join(delivery,"platform.mjs"),bundle:true,format:"esm",target:"es2022",nodePaths:[path.join(root,"web/node_modules")],tsconfig:path.join(root,"web/tsconfig.json"),jsx:"automatic",legalComments:"none",logLevel:"silent"});
const portFlag=process.argv.indexOf("--port"),port=portFlag>=0?Number(process.argv[portFlag+1]):11611;
const mime={".html":"text/html; charset=utf-8",".mjs":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".json":"application/json",".png":"image/png",".flac":"audio/flac",".wav":"audio/wav"};
const presentations=new Map();
function presentation(map){if(!presentations.has(map))presentations.set(map,loadPresentation(new URL("../../../",import.meta.url),{map}));return presentations.get(map);}
const server=createServer(async(request,response)=>{
 try{
  const url=new URL(request.url,"http://localhost"),asset=url.pathname.startsWith("/assets/"),compiled=url.pathname.startsWith("/delivery/"),base=asset?assets:compiled?delivery:game;
  const name=asset?decodeURIComponent(url.pathname.slice(8)):compiled?decodeURIComponent(url.pathname.slice(10)):url.pathname==="/"?"web/index.html":decodeURIComponent(url.pathname.slice(1)),target=path.resolve(base,name);
  if(!target.startsWith(base+path.sep)||!asset&&(await stat(target)).isDirectory()){response.writeHead(404).end();return;}
  const data=asset?await (await presentation(url.searchParams.get("map")??"heartbreak-ridge")).readAsset(name):await readFile(target);
  response.writeHead(200,{"Content-Type":mime[path.extname(name)]??"application/octet-stream","Content-Length":data.length,"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","Content-Security-Policy":"default-src 'self'; img-src 'self' data: blob:; media-src 'self' data: blob:; style-src 'self'; script-src 'self'; connect-src 'self' blob:; object-src 'none'; frame-ancestors 'none'"}).end(data);
 }catch{response.writeHead(404).end("Resource not found");}
});
server.listen(port,"127.0.0.1",()=>console.log("http://127.0.0.1:"+server.address().port));
process.on("SIGTERM",()=>server.close());
