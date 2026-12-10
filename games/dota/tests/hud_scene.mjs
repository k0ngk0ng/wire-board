import {DotaAssets}from "../web/assets.mjs";
import {DotaHUD}from "../web/hud.mjs";
import {DotaMatch}from "../shared/match.mjs";
import {MissFeedback}from "../web/miss-feedback.mjs";

const root=document.querySelector("main");
try{
 const manifest=await(await fetch("/manifest.json")).json(),assets=new DotaAssets(manifest);
 await assets.prepare();
 const font=new FontFace("Warcraft",assets.bytes.get("fonts\\nim_____.ttf"));await font.load();document.fonts.add(font);
 const scene=await(await fetch("/scene.json")).json(),data=await(await fetch("/combat.json")).json();
 const hud=new DotaHUD(root,assets,{...scene.selection,commands:scene.commands});
 const miss=new MissFeedback(root,{canvas:root.querySelector(".dota-world"),project:point=>[point.x,point.y]},data.attackRules.text);
 let match=new DotaMatch(new Uint8Array(assets.bytes.get("dota-pathing.bin")),data,"duel");
 const tavern={id:"tavern",type:"n01B",isTavern:true,displayName:"Sentinel Strength"};
 let selected=tavern,menu="",intent=null;
 const controls={intent:()=>intent,send:(type,fields)=>{
  if(type==="pick"){match.apply({type,actor:0,sequence:1,frame:1,...fields});match.advance();selected={id:"hero",battleId:1,unit:match.hero(0),displayName:"Sven"};}
  render();
 },focus:()=>{selected={id:"hero",battleId:1,unit:match.hero(0),displayName:"Sven"};render();},target:type=>{intent={type};render();},openSkills:()=>{menu="learn";render();},back:()=>{menu="";intent=null;render();},learn:()=>{},cast:()=>{},use:()=>{},notify:()=>{}};
 const render=()=>{hud.signature=null;hud.update(match,0,selected,menu,controls);};
 render();root.querySelector(".dota-loading").hidden=true;
 window.hudFixture={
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
  inspect:()=>({viewport:[innerWidth,innerHeight],commands:[...root.querySelectorAll(".dota-commands button")].map(b=>{const r=b.getBoundingClientRect();return {id:b.dataset.command,area:b.style.gridArea,rect:[r.x,r.y,r.width,r.height],text:b.textContent,counts:b.querySelectorAll(".dota-command-count").length};})}),
 };
 document.body.dataset.ready="true";
}catch(error){document.body.dataset.failed=String(error);throw error;}
