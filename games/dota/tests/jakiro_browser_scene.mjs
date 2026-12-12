import {createHeroEffectsAudio}from "./hero_effects_audio.mjs";
import {jakiroKit}from "../shared/hero-kits/jakiro.mjs";

const audio=createHeroEffectsAudio(document.querySelector(".dota-game"));
window.dotaPreviewAudio=audio.platform;

function compareIcon(world,slot,path){
 const canvas=document.querySelector('[data-command="cast-'+slot+'"] canvas');
 const image=world.assets.image(path),expected=document.createElement("canvas");
 expected.width=image.width;expected.height=image.height;
 expected.getContext("2d").drawImage(image,0,0);
 if(canvas.width!==expected.width||canvas.height!==expected.height)throw Error("Original button size mismatch");
 const pixels=element=>element.getContext("2d").getImageData(0,0,element.width,element.height).data;
 const a=pixels(expected),b=pixels(canvas);
 let paintedPixels=0,differingChannels=0;
 for(let i=0;i<a.length;i++){
  if(a[i]!==b[i])differingChannels++;
  if(i%4===3&&a[i])paintedPixels++;
 }
 return {path,differingChannels,paintedPixels};
}

export function setupJakiro(inspect,pixels){
 const observed=new Map();
 window.jakiroBrowser={
  initial(){
   const {field,world,match}=inspect(),hero=match.hero(0),object=field.dynamic.get(hero.id);
   observed.clear();
   const icons=match.data.heroes.jakiro.abilities.map((id,slot)=>compareIcon(world,slot,match.data.abilities[id].icon));
   return {body:object.instance.source.path,portrait:world.portrait.source.path,flyHeightFixed:Math.round(object.flyHeight*256),skills:[...hero.skills],bodyPixels:pixels([{kind:"body",mesh:object.instance}]),icons};
  },
  state(){
   const {field,world,match}=inspect(),hero=match.hero(0),data=hero.skillState.jakiro;
   const sourceIpTH=jakiroKit.visuals(match,hero).filter(v=>v.ubersplat==="IPTH").map(v=>[v.key,v.createdAtUs]);
   const renderedIpTH=[...(field.visuals.abilitySplats?.records??new Map()).keys()].sort();
   const loopTokens=[...world.sound.loops.keys()].filter(token=>token.startsWith("jakiro:")).sort();
   for(const event of match.events)if(event.kind.startsWith("jakiroLiquid"))observed.set(event.n,event);
   const events=[...observed.values()];
   return {frame:match.frame,sourceIpTH,renderedIpTH,loopTokens,flames:data.flames.length,audioErrors:audio.inspect().errors,postDamage:events.some(v=>v.kind==="jakiroLiquidPostDamageProfile"),liquidTicks:events.filter(v=>v.kind==="jakiroLiquidTick"&&v.target===match.hero(1).id).length};
  },
 };
}
