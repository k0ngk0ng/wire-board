import {mkdirSync,existsSync,readFileSync,writeFileSync,cpSync,rmSync}from "node:fs";
import {spawnSync}from "node:child_process";
import path from "node:path";

export function prepareDotaDelivery(root) {
 const directory=path.join(root,".local/dota/platform/public"),output=path.join(directory,"dota");
 const packages=path.join(root,".local/dota/platform/packages");
 const release=path.join(root,".local/dota/platform/release");
 const base=process.env.DOTA_CDN_BASE_URL||(process.env.CDN_ORIGIN?process.env.CDN_ORIGIN.replace(/\/$/,"")+"/bga/dota/":null);

 rmSync(output,{recursive:true,force:true});mkdirSync(output,{recursive:true});mkdirSync(packages,{recursive:true});
 if(!base)return directory;
 if(!existsSync(path.join(root,".local/dota/assets/manifest.json")))throw Error("缺少已提取的 DotA 资源缓存");
 const previous=path.join(packages,"manifest.json");
 const steps=[
  ["python3",["-B","games/dota/build/pack.py","--output",packages,...(existsSync(previous)?["--previous",previous]:[])]],
  ["node",["games/dota/build/release.mjs","--packed",packages,"--output",release,"--cdn-base",base]],
 ];
 for(const [command,args]of steps){
  const run=spawnSync(command,args,{cwd:root,env:process.env,encoding:"utf8"});
  if(run.status)throw Error(run.stderr||run.stdout);
 }
 const manifest=JSON.parse(readFileSync(path.join(release,"app/manifest.json"),"utf8"));
 const files=new Set([...Object.values(manifest.runtime),...Object.values(manifest.delivery.packs)].map(record=>record.file));
 for(const name of files)if(!/^[a-f0-9]{64}\.(?:pack\.gz|js|css)$/.test(name))throw Error("DotA 发布对象文件名无效");
 writeFileSync(path.join(directory,"dota-delivery.json"),JSON.stringify(manifest));
 for(const name of files)cpSync(path.join(release,"cdn",name),path.join(output,name));
 const publisher=process.env.DOTA_LOCAL_CDN_DIRECTORY;
 if(publisher){
  const target=path.resolve(root,publisher);
  if(!target.startsWith(path.join(root,".local/dota")+path.sep))throw Error("本地 CDN 路径必须位于 DotA 工作区");
  mkdirSync(target,{recursive:true});
  for(const name of files)cpSync(path.join(release,"cdn",name),path.join(target,name),{errorOnExist:false});
 }
 return directory;
}
