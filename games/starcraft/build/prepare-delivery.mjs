import {prepareRoomDelivery} from "./room-delivery.mjs";
import {spawnSync} from "node:child_process";

if(!process.env.CDN_ORIGIN)throw Error("缺少星际资源发布地址");
const restored=spawnSync("python3",["-B","games/starcraft/build/runtime_inputs.py"],{cwd:new URL("../../../",import.meta.url),encoding:"utf8"});if(restored.error)throw restored.error;if(restored.status!==0)throw Error(restored.stderr||restored.stdout||"星际缓存输入恢复失败");
const result=await prepareRoomDelivery(new URL("../../../",import.meta.url),{baseURL:process.env.CDN_ORIGIN.replace(/\/$/,"")+"/bga/starcraft/",production:true});
console.log(JSON.stringify({created:result.created,publicPath:result.publicPath,identity:result.manifest.identity,maps:Object.keys(result.manifest.maps)}));
