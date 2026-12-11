export async function load(url,context,nextLoad){
 const loaded=await nextLoad(url,context);
 if(url.endsWith("/games/dota/shared/summoned-units.mjs")){
  const source=String(loaded.source),current='const definition=Object.hasOwn(hit,"weapon")?hit.weapon:match.blueprint(source),splash=definition?.splash;';
  if(!source.includes(current))throw Error("The old weapon-read baseline requires the explicit production snapshot admission expression");
  return {...loaded,source:source.replace(current,"const definition=match.blueprint(source),splash=definition?.splash;")};
 }
 return loaded;
}
