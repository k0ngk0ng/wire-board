import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import inputs from "./construction-inputs.json" with {type:"json"};

function digest(body){return createHash("sha256").update(body).digest("hex");}
export async function loadConstructionLayers(root){
 const base=new URL(".local/starcraft/layers/construction/",root),manifest=JSON.parse(await readFile(new URL("manifest.json",base))),assets=new Map(),seen=new Set(),expected=await readFile(new URL("games/starcraft/build/construction-inputs.json",root)),program=await readFile(new URL("games/starcraft/shared/animation-data.json",root));
 if(manifest.version!==1||manifest.originalFrameParityVerified!==false||manifest.inputsSHA256!==digest(expected)||manifest.scriptSHA256!==digest(program)||JSON.stringify(manifest.provenance)!==JSON.stringify(inputs.provenance)||!Array.isArray(manifest.files))throw Error("施工图像来源或版本不符");
 for(const file of manifest.files){
  if(!/^(?:construction[.]json|construction-[a-z-]+(?:-team)?[.]png)$/.test(file.path)||seen.has(file.path)||!Number.isSafeInteger(file.bytes)||file.bytes<=0||!/^[a-f0-9]{64}$/.test(file.sha256))throw Error("施工图像路径或清单不符");
  seen.add(file.path);const body=await readFile(new URL(file.path,base));if(body.length!==file.bytes||digest(body)!==file.sha256)throw Error("施工图像内容不符");const name=file.path==="construction.json"?file.path:"construction/"+file.path;assets.set(name,{body,file:{...file,path:name}});
 }
 if(assets.size!==15||!assets.has("construction.json"))throw Error("施工图像交付不完整");return assets;
}
