import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";
import {loadPresentation} from "./presentation.mjs";
import maps from "../shared/maps.json" with {type:"json"};

export async function prepareRoomDelivery(root,options){
 const rootPath=fileURLToPath(root),require=createRequire(rootPath+"web/package.json"),base=new URL(".local/starcraft/",root),publicPath=new URL(options.production?"platform/production-public/":"platform/public/",base),cdn=options.production?new URL("starcraft/",publicPath):new URL("platform/cdn/starcraft/",base),presentation=await loadPresentation(root,{map:"heartbreak-ridge"}),native=presentation.manifest,host=JSON.parse(await readFile(new URL("games/starcraft/shared/host-data.json",root)));let created=0;
 if(!options.baseURL)throw Error("缺少星际资源发布地址");await mkdir(cdn,{recursive:true});await mkdir(publicPath,{recursive:true});
 async function store(bytes,extension,mime){const sha256=createHash("sha256").update(bytes).digest("hex"),filename=sha256+"."+extension,path=new URL(filename,cdn);try{const old=await readFile(path);if(!old.equals(Buffer.from(bytes)))throw Error("不可变对象冲突");}catch(error){if(error.code!=="ENOENT")throw error;await writeFile(path,bytes,{flag:"wx"});created++;}return {url:new URL(filename,options.baseURL).href,bytes:bytes.length,sha256,mime};}
 const built=await require("esbuild").build({entryPoints:[rootPath+"games/starcraft/web/room-bootstrap.mjs"],outdir:rootPath+".local/starcraft/platform/runtime",bundle:true,format:"esm",target:"es2022",write:false,legalComments:"none",logLevel:"silent",nodePaths:[rootPath+"web/node_modules"],tsconfig:rootPath+"web/tsconfig.json"}),runtime={};
 for(const output of built.outputFiles){if(output.path.endsWith(".js"))runtime.bootstrap=await store(output.contents,"mjs","text/javascript");else if(output.path.endsWith(".css"))runtime.css=await store(output.contents,"css","text/css");}
 if(!runtime.bootstrap||!runtime.css)throw Error("星际界面构建不完整");
 const records={},jsons=new Set(["map.json","sprites.json","hud.json","effects.json","effect-palette.json","ecology.json","economy.json","sounds.json","team-colors.json","image-layers.json","construction.json","resource-hud.json","cursors.json"]),mime={png:"image/png",flac:"audio/flac",wav:"audio/wav",json:"application/json"};
 for(const entry of [...native.files,{path:"manifest.json"}]){
  const extension=entry.path.split(".").at(-1);if(extension==="json"&&!jsons.has(entry.path)&&entry.path!=="manifest.json")continue;
  const bytes=await presentation.readAsset(entry.path);if(entry.sha256&&createHash("sha256").update(bytes).digest("hex")!==entry.sha256)throw Error("派生资源摘要不符 "+entry.path);records[entry.path]=await store(bytes,extension,mime[extension]??"application/octet-stream");
 }
 records["cover.png"]=await store(await readFile(new URL(".local/starcraft/assets/cover.png",root)),"png","image/png");
 function assetBytes(assets){return [...new Map(Object.values(assets).map(record=>[record.url,record])).values()].reduce((sum,record)=>sum+record.bytes,0);}
 const groups={};for(const [id,map]of Object.entries(maps)){const selected=await loadPresentation(root,{map:id}),assets={};for(const path of ["manifest.json","map.json","terrain.png"]){const extension=path.split(".").at(-1);assets[path]=await store(await selected.readAsset(path),extension,mime[extension]);}groups[id]={name:map.name,sourceHash:map.sourceHash,width:map.width,height:map.height,slots:map.slots,assets,assetBytes:assetBytes({...records,...assets})};}
 const manifest={version:1,identity:host.identity,sourceZip:native.sourceZip,runtime,assets:records,assetBytes:assetBytes(records),maps:groups};await writeFile(new URL("starcraft-delivery.json",publicPath),JSON.stringify(manifest)+"\n");return {manifest,created,publicPath:fileURLToPath(publicPath)};
}
