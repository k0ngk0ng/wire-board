import {fitOriginalFrame}from "../web/world.mjs";
import {DotaAssets}from "../web/assets.mjs";
import {DotaHUD}from "../web/hud.mjs";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";
import {MissFeedback}from "../web/miss-feedback.mjs";

const root=document.querySelector("main");
const fit=()=>fitOriginalFrame(root);
fit();
window.addEventListener("resize",fit);
try{
 const manifest=await(await fetch("/manifest.json")).json(),assets=new DotaAssets(manifest);
 await assets.prepare();
 const font=new FontFace("Warcraft",assets.bytes.get("fonts\\nim_____.ttf"));await font.load();document.fonts.add(font);
 const scene=await(await fetch("/scene.json")).json(),data=await(await fetch("/combat.json")).json();
 const hud=new DotaHUD(root,assets,{...scene.selection,commands:scene.commands});
 const miss=new MissFeedback(root,{battle:{localActor:0,actor:0,observer:false},canvas:root.querySelector(".dota-world"),project:point=>[point.x,point.y]},data.attackRules.text);
 let match=new DotaMatch(new Uint8Array(assets.bytes.get("dota-pathing.bin")),data,"duel");
 const tavern={id:"tavern",type:"n01B",isTavern:true,displayName:"Sentinel Strength"};
 let selected=tavern,menu="",intent=null,maxOperationBytes=0;
 const controls={intent:()=>intent,send:(type,fields)=>{
  if(type==="pick"){match.apply({type,actor:0,sequence:1,frame:1,...fields});match.advance();selected={id:"hero",battleId:1,unit:match.hero(0),displayName:"Sven"};}
  render();
 },focus:()=>{selected={id:"hero",battleId:1,unit:match.hero(0),displayName:"Sven"};render();},target:type=>{intent={type};render();},openSkills:()=>{menu="learn";render();},back:()=>{menu="";intent=null;render();},learn:arg=>{const bytes=encodeOperation({actor:0,type:"learn",arg,sequence:match.sequences[0]+1,frame:match.frame+1});maxOperationBytes=Math.max(maxOperationBytes,bytes.byteLength);if(!match.apply(decodeOperation(bytes)))throw Error("Native HUD research command was rejected");match.advance();menu="";render();},cast:()=>{},use:()=>{},notify:()=>{}};
 const render=()=>{fit();hud.signature=null;hud.update(match,0,selected,menu,controls);};
 render();root.querySelector(".dota-loading").hidden=true;
 window.hudFixture={
  attributeHero:key=>{match=new DotaMatch(new Uint8Array(assets.bytes.get("dota-pathing.bin")),data,"duel");for(const [actor,picked]of [[0,key],[1,"sniper"]]){if(!match.apply({actor,type:"pick",arg:heroes.indexOf(picked),sequence:1,frame:match.frame+1}))throw Error("Native attribute fixture hero could not be selected");match.advance();}for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;selected={id:key,battleId:match.hero(0).id,unit:match.hero(0),displayName:data.heroes[key].properName};menu="";intent=null;maxOperationBytes=0;render();return match.frame;},
  attributeState:()=>{const hero=match.hero(0),stats=match.stats(hero);return {rank:hero.attributeRank,points:hero.points,skills:[...hero.skills],stats:{STR:stats.STR,AGI:stats.AGI,INT:stats.INT},maxOperationBytes};},
  show:mode=>{if(mode==="pick"){match=new DotaMatch(new Uint8Array(assets.bytes.get("dota-pathing.bin")),data,"duel");selected=tavern;}else{if(!match.hero(0))controls.send("pick",{arg:0});selected={id:"hero",battleId:1,unit:match.hero(0),displayName:"Sven"};}menu=mode==="learn"?"learn":"";render();},
  image:name=>assets.image(name).toDataURL("image/png"),
  frame:()=>hud.canvas.toDataURL("image/png"),
  miss:ageMs=>{miss.clear();match.frame=Math.round(ageMs/50);miss.event({frame:0,x:640,y:360},match);miss.update(match);return miss.inspect();},
  holes:()=>{
   const image=hud.context.getImageData(0,0,1600,1200),result=[];
   for(const y of [955,1050,1150]){
    const spans=[];let begin=-1;
    for(let x=1200;x<1600;x++){
     const index=(y*1600+x)*4,black=image.data[index]===0&&image.data[index+1]===0&&image.data[index+2]===0;
     if(black&&begin<0)begin=x;
     if((!black||x===1599)&&begin>=0){if(x-begin>30)spans.push([begin,x]);begin=-1;}
    }
    result.push({y,spans});
   }
   return result;
  },
  inspect:()=>({viewport:[innerWidth,innerHeight],frame:["x","y","width","height"].map(field=>root.getBoundingClientRect()[field]),commands:[...root.querySelectorAll(".dota-commands button")].map(b=>{const r=b.getBoundingClientRect();return {id:b.dataset.command,area:b.style.gridArea,rect:[r.x,r.y,r.width,r.height],text:b.textContent,counts:b.querySelectorAll(".dota-command-count").length};})}),
 };
 document.body.dataset.ready="true";
}catch(error){document.body.dataset.failed=String(error);throw error;}
