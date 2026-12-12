import {DotaAssets}from "../web/assets.mjs";
import {DotaWorld}from "../web/world.mjs";
import {Battlefield}from "../web/battlefield.mjs";
import {DotaHUD}from "../web/hud.mjs";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {encodeOperation,decodeOperation}from "../shared/movement.mjs";

const root=document.querySelector("main");
try{
 const manifest=await(await fetch("/manifest.json")).json(),assets=new DotaAssets(manifest);
 await assets.prepare();
 const scene=await(await fetch("/scene.json")).json(),data=await(await fetch("/combat.json")).json();
 const world=new DotaWorld(root.querySelector(".dota-world"),assets,scene);
 await world.load(await(await fetch("/scene.w3x")).arrayBuffer());
 const hud=new DotaHUD(root,assets,{...scene.selection,commands:scene.commands});
 const field=new Battlefield(world,data,root);
 world.battle=field;
 await field.prepare();
 const grid=new Uint8Array(assets.bytes.get("dota-pathing.bin"));
 const playerTeams=[0,0,0,0,0,1,1,1,1,1];
 const match=new DotaMatch(grid,data,"duel",{playerTeams});
 const keys=["sven","lich","sniper","warlock","naturesProphet","crystalMaiden","viper","axe","lina","bountyHunter"];
 function send(actor,type,fields={}){
  const operation={actor,type,sequence:match.sequences[actor]+1,frame:match.frame+1,...fields};
  if(!match.apply(decodeOperation(encodeOperation(operation))))throw Error("Rejected "+type);
  match.advance();
 }
 for(const [actor,key]of keys.entries())send(actor,"pick",{arg:heroes.indexOf(key)});
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 const hero=match.hero(4);
 Object.assign(hero,worldPoint(-960,832),{order:{type:"hold"},idleAggro:false});
 send(4,"learn",{arg:1});
 world.cameraTarget=[-960,832];
 world.distance=1650;
 world.updateCamera();
 field.sync(match,4);
 world.setSelected(world.hero);
 world.selectPortrait(world.hero);
 root.querySelector(".dota-loading").hidden=true;
 const point={x:4096,y:-1024};
 match.vision.explored[0].fill(1);
 send(4,"groundCast",{arg:1,...point});
 if(!match.events.some(event=>event.kind==="prophetTeleportStart"))throw Error("No original channel event");
 const start=match.frame;
 const marker=field.minimapView;
 const ctx=field.minimap.getContext("2d");
 const render=(team,observer=false,showPings=true)=>{
  marker.draw(match,team,{observer,showPings,showViewport:false});
  return ctx.getImageData(0,0,256,256).data;
 };
 const image=()=>field.minimap.toDataURL("image/png");
 const measure=(team,observer=false)=>{
  const before=match.checksum();
  render(team,observer,false);
  const hidden=render(team,observer,false),visible=render(team,observer);
  if(match.checksum()!==before)throw Error("Mutated logical state");
  const changed=[];
  for(let i=0;i<visible.length;i+=4){
   if(visible[i]!==hidden[i]||visible[i+1]!==hidden[i+1]||visible[i+2]!==hidden[i+2])changed.push([i/4%256,Math.floor(i/1024)]);
  }
  return {pixels:changed.length,bounds:changed.length?[Math.min(...changed.map(v=>v[0])),Math.min(...changed.map(v=>v[1])),Math.max(...changed.map(v=>v[0])),Math.max(...changed.map(v=>v[1]))]:null,pings:marker.inspect().pings,frame:match.frame-start};
 };
 const draw=()=>{
  field.sync(match,4);
  field.fog.update(match,0);
  field.drawBars();
  hud.update(match,4,world.selected,"main",{intent:()=>null});
 };
 draw();
 world.onFrame=()=>field.drawBars();
 const sample=frame=>{
  if(frame<match.frame-start)throw Error("Cannot rewind a live match");
  match.advance(frame-(match.frame-start));
  draw();
  const enemy=measure(1),observer=measure(0,true),ally=measure(0);
  return {enemy,observer,ally};
 };
 window.prophetPing={
  sample,image,
  recover(){
   const before=measure(0),first=image();
   match.restore(JSON.parse(JSON.stringify(match.checkpoint())));
   draw();
   const after=measure(0);
   return {before,after,equal:first===image()};
  },
  cancel(){send(4,"stop");return sample(match.frame-start);},
  repeat(){match.vision.explored[0].fill(1);send(4,"groundCast",{arg:1,x:-3072,y:4096});return sample(match.frame-start);},
  source:{roster:keys,model:data.abilities.A01O.minimapIndicator.model,originalBytes:manifest.assets[data.abilities.A01O.minimapIndicator.model].bytes}
 };
 document.body.dataset.ready="true";
}catch(error){document.body.dataset.failed=String(error.stack??error);throw error;}
