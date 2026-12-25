import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import maps from "../shared/maps.json" with {type:"json"};
import {loadImageLayers} from "./layer-delivery.mjs";
import {loadConstructionLayers} from "./construction-delivery.mjs";
import {loadResourceHud} from "./resource-delivery.mjs";
import {loadCursors} from "./cursor-delivery.mjs";

function sha256(bytes){return createHash("sha256").update(bytes).digest("hex");}
export async function loadPresentation(root,options={}){
 const base=new URL(".local/starcraft/",root),nativeBody=await readFile(new URL("assets/manifest.json",base)),native=JSON.parse(nativeBody),original=new Map(native.files.map(file=>[file.path,file])),extra=new Map(),overrides=new Map();let manifest=native,bytes=nativeBody,enhanced;
 try{enhanced=JSON.parse(await readFile(new URL("enhanced/manifest.json",base)));}catch(error){if(error.code!=="ENOENT")throw error;}
 if(enhanced){
  if(enhanced.model!=="gpt-image-2.5"||enhanced.scale!==2||enhanced.sourceZip!==native.sourceZip||!Array.isArray(enhanced.files)||!enhanced.sprites||!Object.keys(enhanced.sprites).length)throw Error("增强素材身份不一致");
  const spriteBytes=await readFile(new URL("assets/sprites.json",base));if(sha256(spriteBytes)!==original.get("sprites.json")?.sha256)throw Error("原版图像表摘要不一致");const sprites=JSON.parse(spriteBytes),used=new Set();
  for(const file of enhanced.files){
   if(!/^enhanced\/[a-z][a-z0-9-]*-[a-f0-9]{64}\.png$/.test(file.path)||extra.has(file.path)||file.mime!=="image/png"||!Number.isSafeInteger(file.bytes)||file.bytes<=0)throw Error("增强素材路径无效");
   const body=await readFile(new URL(file.path,base));if(body.length!==file.bytes||sha256(body)!==file.sha256||!file.path.includes(file.sha256))throw Error("增强素材摘要不一致");extra.set(file.path,{file,body});
  }
  for(const [kind,entry]of Object.entries(enhanced.sprites)){
   const source=sprites[kind];if(!source||entry.scale!==2||entry.width!==source.width||entry.height!==source.height||entry.frames!==source.frames.length||entry.sourceImage?.path!==source.image||entry.sourceTeamImage?.path!==source.teamImage||entry.sourceImage.sha256!==original.get(source.image)?.sha256||entry.sourceTeamImage.sha256!==original.get(source.teamImage)?.sha256||!extra.has(entry.image)||!extra.has(entry.teamImage))throw Error("增强图集与原版帧不匹配");used.add(entry.image);used.add(entry.teamImage);
  }
  if(used.size!==extra.size)throw Error("增强素材存在未登记图集");manifest={...native,enhanced:{model:enhanced.model,scale:enhanced.scale,sprites:enhanced.sprites,uniqueFrames:enhanced.uniqueFrames},files:[...native.files,...enhanced.files]};bytes=Buffer.from(JSON.stringify(manifest)+"\n");
 }
 const layers=await loadImageLayers(root);for(const [path,entry]of layers){if(original.has(path)||extra.has(path))throw Error("独立图层与已有资源冲突");extra.set(path,entry);}manifest={...manifest,layers:{index:"image-layers.json",imageIds:[235,251,254]},files:[...manifest.files,...[...layers.values()].map(entry=>entry.file)]};bytes=Buffer.from(JSON.stringify(manifest)+"\n");
 const construction=await loadConstructionLayers(root);for(const [path,entry]of construction){if(original.has(path)||extra.has(path))throw Error("施工图层与已有资源冲突");extra.set(path,entry);}manifest={...manifest,construction:{index:"construction.json"},files:[...manifest.files,...[...construction.values()].map(entry=>entry.file)]};bytes=Buffer.from(JSON.stringify(manifest)+"\n");
 const resources=await loadResourceHud(root);for(const [path,entry]of resources){if(original.has(path)||extra.has(path))throw Error("原版资源栏与已有图集冲突");extra.set(path,entry);}manifest={...manifest,resourceHUD:{index:"resource-hud.json"},files:[...manifest.files,...[...resources.values()].map(entry=>entry.file)]};bytes=Buffer.from(JSON.stringify(manifest)+"\n");
 const cursors=await loadCursors(root);for(const [path,entry]of cursors){if(original.has(path)||extra.has(path))throw Error("光标与已有素材冲突");extra.set(path,entry);}manifest={...manifest,cursors:{index:"cursors.json"},files:[...manifest.files,...[...cursors.values()].map(entry=>entry.file)]};bytes=Buffer.from(JSON.stringify(manifest)+"\n");
 if(options.map!==undefined){
  const expected=Object.hasOwn(maps,options.map)?maps[options.map]:null;if(!expected)throw Error("地图未登记");const directory=new URL("maps/",base),catalog=JSON.parse(await readFile(new URL("manifest.json",directory))),entry=catalog.maps?.[options.map];
  if(catalog.version!==1||catalog.sourceZip!==native.sourceZip||!entry||["sourceHash","mapSha256","width","height","slots"].some(key=>entry[key]!==expected[key])||entry.terrainName!==expected.terrain)throw Error("地图素材身份不一致");
  for(const [alias,file,wanted]of [["map.json",entry.map,options.map+".json"],["terrain.png",entry.terrain,options.map+".png"],["team-colors.json",catalog.colors,"team-colors.json"]]){
   if(file?.path!==wanted||!Number.isSafeInteger(file.bytes)||file.bytes<=0||!/^[a-f0-9]{64}$/.test(file.sha256))throw Error("地图素材路径无效");const body=await readFile(new URL(file.path,directory));if(body.length!==file.bytes||sha256(body)!==file.sha256)throw Error("地图素材摘要不一致");overrides.set(alias,{body,file:{path:alias,bytes:file.bytes,sha256:file.sha256}});
  }
  const map=JSON.parse(overrides.get("map.json").body);if(map.sourceHash!==expected.sourceHash||map.width!==expected.width||map.height!==expected.height||map.terrain!==expected.terrain||map.starts.length!==expected.slots||map.walk.length!==map.width*map.height)throw Error("地图正文与目录不符");
  manifest={...manifest,map:options.map,files:[...manifest.files.filter(file=>!overrides.has(file.path)),...[...overrides.values()].map(value=>value.file)]};bytes=Buffer.from(JSON.stringify(manifest)+"\n");
 }
 return {manifest,bytes,async readAsset(name){if(name==="manifest.json")return bytes;if(overrides.has(name))return overrides.get(name).body;if(extra.has(name))return extra.get(name).body;const file=original.get(name);if(!file)throw Object.assign(Error("素材未登记"),{code:"ENOENT"});const body=await readFile(new URL("assets/"+name,base));if(sha256(body)!==file.sha256)throw Error("原版素材摘要不一致");return body;}};
}
