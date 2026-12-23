import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import inputs from "./native-layer-inputs.json" with {type:"json"};
import animation from "../shared/animation-data.json" with {type:"json"};

function digest(body){return createHash("sha256").update(body).digest("hex");}
export async function loadImageLayers(root){
 const base=new URL(".local/starcraft/layers/",root),manifest=JSON.parse(await readFile(new URL("manifest.json",base))),assets=new Map(),images={};
 if(manifest.version!==1||JSON.stringify(manifest.provenance)!==JSON.stringify(inputs.provenance)||JSON.stringify(manifest.tables)!==JSON.stringify(inputs.tables)||!Array.isArray(manifest.files)||new Set(manifest.files.map(file=>file.path)).size!==manifest.files.length)throw Error("图层来源或清单不一致");
 for(const id of [235,251,254]){
  const source=inputs.images.find(entry=>entry.imageId===id),entry=manifest.images?.[id],count=animation.frameCounts[id],width=id===235?76:128;
  if(!entry||entry.imageId!==id||entry.width!==width||entry.height!==width||entry.directional!==Boolean(animation.images[id][1])||entry.image!==source.name+".png"||entry.teamImage!==source.name+"-team.png"||JSON.stringify(entry.source)!==JSON.stringify(source.input)||!Array.isArray(entry.frames)||entry.frames.length!==count)throw Error("独立炮塔图集身份不一致");
  const columns=Math.floor(1024/width);if(entry.frames.some((frame,index)=>!Array.isArray(frame)||frame.length!==2||frame[0]!==index%columns*width||frame[1]!==Math.floor(index/columns)*width))throw Error("独立炮塔图集帧坐标不一致");
  for(const path of [entry.image,entry.teamImage]){
   const record=manifest.files.find(file=>file.path===path);if(!record||record.mime!=="image/png"||!Number.isSafeInteger(record.bytes)||record.bytes<33||!/^[a-f0-9]{64}$/.test(record.sha256))throw Error("独立炮塔图像登记无效");
   const body=await readFile(new URL(path,base));if(body.length!==record.bytes||digest(body)!==record.sha256||body.readUInt32BE(16)!==columns*width||body.readUInt32BE(20)!==Math.ceil(count/columns)*width)throw Error("独立炮塔图像内容不一致");const name="layers/"+path;assets.set(name,{body,file:{...record,path:name}});
  }
  images[id]={...entry,image:"layers/"+entry.image,teamImage:"layers/"+entry.teamImage};
 }
 const body=Buffer.from(JSON.stringify({version:1,nativeLoIdentified:false,images})+"\n");assets.set("image-layers.json",{body,file:{path:"image-layers.json",mime:"application/json",bytes:body.length,sha256:digest(body)}});return assets;
}
