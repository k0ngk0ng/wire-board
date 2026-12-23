import {mkdirSync,rmSync} from "node:fs";
import {spawnSync} from "node:child_process";
import path from "node:path";

export function prepareStarcraftDelivery(root){
 const directory=path.join(root,".local/starcraft/platform/production-public"),temporary=path.join(root,".local/starcraft/tmp");rmSync(directory,{recursive:true,force:true});mkdirSync(path.join(directory,"starcraft"),{recursive:true});mkdirSync(temporary,{recursive:true});
 if(!process.env.CDN_ORIGIN)return directory;
 const result=spawnSync(process.execPath,["games/starcraft/build/prepare-delivery.mjs"],{cwd:root,env:{...process.env,TMPDIR:temporary},encoding:"utf8"});if(result.error)throw result.error;if(result.status!==0)throw Error(result.stderr||result.stdout||"星际资源构建失败");return directory;
}
