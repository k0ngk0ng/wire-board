type Resource={url:string;bytes:number;sha256:string};
export type Delivery={runtime:{js:Resource;css:Resource;bootstrap:Resource};delivery:{baseURL:string;packs:Record<string,{file:string;bytes:number;sha256:string}>}};
const pending=new Map<string,Promise<Delivery>>();
export function deliveryManifest(key:string){
 let promise=pending.get(key);
 if(!promise){
  promise=(async()=>{
   const response=await fetch("/dota-delivery.json",{cache:"no-cache"});
   if(!response.ok)throw Error("缺少 DotA 发布清单");
   const manifest=await response.json() as Delivery;
   if(!manifest.runtime?.js?.url||!manifest.runtime.css?.url||!manifest.runtime.bootstrap?.url||!manifest.delivery?.packs)throw Error("DotA 发布清单缺少界面模块");
   return manifest;
  })();
  if(pending.size>2)pending.delete(pending.keys().next().value!);
  pending.set(key,promise);
  void promise.catch(()=>{if(pending.get(key)===promise)pending.delete(key);});
 }
 return promise;
}
export async function deliveryResources(key:string){
 const manifest=await deliveryManifest(key);
 const resources=[manifest.runtime.js,manifest.runtime.css,manifest.runtime.bootstrap,...Object.values(manifest.delivery.packs).map(p=>({...p,url:new URL(p.file,manifest.delivery.baseURL).href}))];
 return resources.map(({url,bytes})=>{
  if(!Number.isSafeInteger(bytes)||bytes<=0)throw Error("DotA 资源目录大小无效");
  return {url,bytes};
 });
}
