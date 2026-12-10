import {cpSync,mkdirSync,readFileSync,existsSync,readdirSync,writeFileSync}from "node:fs";
import {createHash}from "node:crypto";
import {createRequire}from "node:module";
import {fileURLToPath,pathToFileURL}from "node:url";
import path from "node:path";
import {prepareDotaDelivery}from "./platform-delivery.mjs";
import {gameLoadManifest}from "../../../web/scripts/game-load-manifest.mjs";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const require=createRequire(path.join(root,"web/package.json"));
const {build}=await import(pathToFileURL(require.resolve("vite")).href);
const {default:react}=await import(pathToFileURL(require.resolve("@vitejs/plugin-react")).href);
if(!process.env.DOTA_CDN_BASE_URL)throw Error("DotA 平台验收需要明确的本地 CDN 地址");
const directory=prepareDotaDelivery(root);
cpSync(path.join(root,"web/public"),directory,{recursive:true});
const published=JSON.parse(readFileSync(path.join(root,"web/src/ui/published-images.json")));
const needed=new Set(Object.values(published));
const resources=JSON.parse(readFileSync(path.join(root,"assets/resources.json")));
for(const [file,record]of Object.entries(resources.files)){
 if(!needed.has(record.key)||!existsSync(path.join(root,file)))continue;
 const target=path.join(directory,record.key.replace(/^bga\//,""));mkdirSync(path.dirname(target),{recursive:true});cpSync(path.join(root,file),target);
}
const output=path.join(root,".local/dota/platform/web-dist");mkdirSync(output,{recursive:true});
const base=process.env.CDN_ORIGIN+"/bga/";
await build({root:path.join(root,"web"),base,configFile:false,publicDir:directory,plugins:[react(),gameLoadManifest()],define:{"import.meta.env.VITE_CDN_ORIGIN":JSON.stringify(process.env.CDN_ORIGIN??"")},resolve:{dedupe:["react","react-dom","lucide-react","three","fflate"]},worker:{format:"es"},build:{outDir:output,target:"es2022",emptyOutDir:true}});
const metadata=new Set(["index.html","game-load-manifest.json","dota-delivery.json","cdn-assets-manifest.json"]),files={};
const mime={".js":"text/javascript",".css":"text/css",".json":"application/json",".png":"image/png",".svg":"image/svg+xml",".webp":"image/webp",".gz":"application/gzip",".woff":"font/woff",".woff2":"font/woff2",".wav":"audio/wav",".mp3":"audio/mpeg"};
function inventory(directory,prefix=""){
 for(const item of readdirSync(directory,{withFileTypes:true})){
  const name=prefix+item.name,target=path.join(directory,item.name);
  if(item.isDirectory())inventory(target,name+"/");
  else if(item.isFile()&&!metadata.has(name)){
   const body=readFileSync(target);
   files["/"+name]={url:new URL(name,base).href,bytes:body.length,sha256:createHash("sha256").update(body).digest("hex"),mime:mime[path.extname(name)]??"application/octet-stream"};
  }
 }
}
inventory(output);
writeFileSync(path.join(output,"cdn-assets-manifest.json"),JSON.stringify({version:1,assetBase:base,files}));
