import {isPaused}from "../shared/status.mjs";
import {detectedTo}from "../shared/detection.mjs";

function inspectBash(){
 const match=stream.state,hero=match.hero(0),enemy=match.hero(1);
 const proxy=match.units.get(hero.skillState?.facelessVoid?.spheres[0]?.proxy);
 const object=field.dynamic.get(hero.id),bubble=proxy&&field.dynamic.get(proxy.id);
 return {...state(3),x:hero.x,y:hero.y,model:object?.instance.source.path,visible:object?.instance.visible,
  paused:isPaused(match,enemy),detected:detectedTo(match,hero.team,enemy),
  proxy:proxy?.id??null,sphere:bubble?.instance.source.path??null,stunUntil:enemy.stunUntil};
}

function inspectIcons(){
 const match=stream.state,hero=match.hero(0);
 return match.data.heroes[hero.key].abilities.map((id,slot)=>{
  const ability=match.data.abilities[id],button=document.querySelector('[data-command="cast-'+slot+'"]');
  const canvas=button?.querySelector("canvas"),image=world.assets.image(ability.icon);
  if(!canvas||canvas.width!==image.width||canvas.height!==image.height)throw Error("Missing native icon "+id);
  const expected=document.createElement("canvas");
  expected.width=image.width;expected.height=image.height;expected.getContext("2d").drawImage(image,0,0);
  const rgba=element=>element.getContext("2d").getImageData(0,0,element.width,element.height).data;
  const actual=rgba(canvas),original=rgba(expected);
  let channels=0,pixels=0;
  for(let i=0;i<actual.length;i++){if(actual[i]!==original[i])channels++;if(i%4===3&&actual[i])pixels++;}
  const rect=button.getBoundingClientRect();
  return {id,path:ability.icon,disabled:button.disabled,passive:ability.kind==="passive",channels,pixels,x:Math.round(rect.x),y:Math.round(rect.y)};
 });
}

async function measureDynamic(unitId){
 for(let index=0;index<18;index++){
  await new Promise(resolve=>requestAnimationFrame(resolve));
  const instance=field.dynamic.get(unitId)?.instance;
  if(!instance?.visible)continue;
  const sample=pixels([{kind:"unit",mesh:instance}]);
  if(sample.pixels>=4&&sample.maximum>12)return {...sample,frame:stream.state.frame,model:instance.source.path};
 }
 throw Error("No visible dynamic model for "+unitId);
}

window.bashProbe={inspectBash,inspectIcons,measureDynamic};
