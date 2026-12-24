import {readFile} from "node:fs/promises";
import {createHash} from "node:crypto";

function digest(body){return createHash("sha256").update(body).digest("hex");}
export async function loadResourceHud(root){
 const base=new URL(".local/starcraft/layers/resources/",root),manifest=JSON.parse(await readFile(new URL("manifest.json",base))),input=await readFile(new URL("games/starcraft/build/resource-inputs.json",root)),assets=new Map();
 if(manifest.version!==1||manifest.inputsSHA256!==digest(input)||manifest.files.length!==2)throw Error("原版资源栏身份不符");
 for(const file of manifest.files){if(!["resource-hud.json","resource-hud.png"].includes(file.path)||assets.has(file.path))throw Error("原版资源栏路径不符");const body=await readFile(new URL(file.path,base));if(body.length!==file.bytes||digest(body)!==file.sha256)throw Error("原版资源栏内容不符");assets.set(file.path,{body,file});}
 return assets;
}
