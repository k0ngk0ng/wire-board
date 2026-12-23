const pending=new Map();
export function deliveryManifest(key,map="heartbreak-ridge"){
 if(!pending.has(key)){const promise=(async()=>{const response=await fetch("/starcraft-delivery.json",{cache:"no-cache"});if(!response.ok)throw Error("缺少星际资源目录");const data=await response.json();if(!data.runtime?.bootstrap?.url||!data.runtime.css?.url||!data.assets?.["manifest.json"])throw Error("星际资源目录不完整");return data;})();pending.set(key,promise);if(pending.size>2)pending.delete(pending.keys().next().value);void promise.catch(()=>{if(pending.get(key)===promise)pending.delete(key);});}
 return pending.get(key).then(data=>{const selected=data.maps?.[map];if(!selected)throw Error("缺少所选地图资源");return {...data,map,assets:{...data.assets,...selected.assets},assetBytes:selected.assetBytes};});
}
export async function deliveryResources(key,map="heartbreak-ridge"){const data=await deliveryManifest(key,map),records=[...Object.values(data.assets),...Object.values(data.runtime)];return records.map(record=>{if(!Number.isSafeInteger(record.bytes)||record.bytes<=0)throw Error("星际资源大小不符");return {url:record.url,bytes:record.bytes};});}
