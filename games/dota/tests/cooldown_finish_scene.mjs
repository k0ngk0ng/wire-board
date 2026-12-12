import mdxModule from "mdx-m3-viewer/dist/cjs/parsers/mdlx/model.js";
import {DotaAssets,resourceDigest,resourcePath} from "../web/assets.mjs";
import {DotaHUD} from "../web/hud.mjs";
import {fitOriginalFrame} from "../web/world.mjs";
import {DotaMatch} from "../shared/match.mjs";
import {heroes,worldPoint} from "../shared/combat-rules.mjs";
import {encodeOperation,decodeOperation} from "../shared/movement.mjs";

const root=document.querySelector("main");
const Model=mdxModule.default??mdxModule;
const controls={intent:()=>null};

async function setup(){
 const [manifest,scene,data]=await Promise.all(["manifest","scene","combat"].map(async name=>(await fetch("/"+name+".json")).json()));
 const assets=new DotaAssets(manifest);
 async function install(path){
  const name=resourcePath(path),entry=manifest.assets[name];
  if(assets.bytes.has(name))return;
  if(!entry)throw Error("Missing original "+name);
  const bytes=await (await fetch("/objects/"+entry.file)).arrayBuffer();
  if(await resourceDigest(bytes)!==entry.sha256)throw Error("Bad original "+name);
  assets.install([name],bytes);
  if(name.endsWith(".mdx")){
   const model=new Model();
   model.load(bytes);
   for(const texture of model.textures)if(texture.path)await install(texture.path);
  }
 }
 const keys=["dota-pathing.bin","war3mapmap.blp","ui/console/nightelf/nightelfui-timeindicator.mdx",scene.selection.commandButtonAutocast,scene.selection.commandButtonCooldown,scene.selection.tipBorder,scene.selection.unitTip];
 for(let i=1;i<=4;i++)keys.push("ui/console/nightelf/nightelfuitile0"+i+".blp");
 for(const item of Object.values(scene.commands))if(item.icon)keys.push(item.icon);
 for(const hero of Object.values(data.heroes))if(hero.tavern===data.heroes.sven.tavern||hero===data.heroes.visage)keys.push(hero.icon);
 for(const hero of [data.heroes.sven,data.heroes.visage]){
  for(const id of hero.abilities)keys.push(data.abilities[id].icon);
 }
 for(const id of data.abilities.A1NE.levels[0].commands)keys.push(data.abilities[id].icon);
 for(const id of ["I0GH","I0AJ"])keys.push(data.itemCatalog[id].icon);
 for(const offer of [data.rules.buyback,data.rules.fortify.teams[0]])keys.push(offer.icon,offer.disabledIcon);
 for(const path of new Set(keys))if(path)await install(path);
 root.querySelector(".dota-loading").remove();
 const hud=new DotaHUD(root,assets,{...scene.selection,commands:scene.commands}),overlay=hud.cooldownOverlay;
 const grid=new Uint8Array(assets.bytes.get("dota-pathing.bin"));
 let round=0;
 function scenario(key){
  fitOriginalFrame(root);
  const packets=[];
  const send=(type,fields={},actor=0)=>{
   const bytes=encodeOperation({type,actor,frame:match.frame+1,sequence:match.sequences[actor]+1,...fields});
   if(!match.apply(decodeOperation(bytes)))throw Error("Invalid operation "+type);
   match.advance();
   packets.push({type,actor,bytes:bytes.byteLength,frame:match.frame});
   if(match.events.at(-1)?.kind==="rejected")throw Error("Rejected "+type);
  };
  const stock=key==="stock",circle=["buyback","fortify"].includes(key),familiar=key==="owned",item=key==="item";
  let match=stock?DotaMatch.open(grid,data,"duel",{selection:"ap"}):new DotaMatch(grid,data,"duel");
  match.round=++round;
  let object,kind="ability",slot=0;
  if(stock){
   const source=data.heroes.sven;
   object={id:"tavern",type:source.tavern,isTavern:true};
   slot=source.button[0]+4*source.button[1];
   kind="stock";
  }else{
   send("pick",{arg:heroes.indexOf(familiar?"visage":"sven")});
   send("pick",{arg:heroes.indexOf("sniper")},1);
   const owner=match.hero(0),enemy=match.hero(1);
   for(const unit of match.units.values())if(unit.kind==="creep"||unit.kind==="neutral")unit.hp=0;
   for(const [hero,x] of [[owner,-960],[enemy,-760]]){
    Object.assign(hero,worldPoint(x,832),{level:16,points:1,order:{type:"hold"},idleAggro:false,gold:50000,nextAttack:100000});
    match.updateVitals(hero);hero.hp=hero.maxHp=200000;hero.mana=hero.maxMana=500000;
   }
   match.unitBodies.invalidate();match.vision.update(match,true);
   object={id:"hero",battleId:owner.id};
   if(circle){
    if(key==="buyback")match.damage(enemy,owner,owner.hp*2,"pure");
    send(key);
    object={id:"circle",seller:{seat:owner.playerColor}};
    kind="circle";slot=key==="fortify"?1:0;
   }else if(item){
    for(let index=0;index<2;index++)owner.inventory[index]=match.itemRules.newEntry("I0GH",0);
    match.syncInventory(owner);send("use",{arg:0});kind="item";
   }else{
    const command=familiar?3:0;
    send("learn",{arg:command});
    send("cast",{arg:command,target:familiar?0:enemy.id});
    if(key==="interrupted"){
     if(!owner.windup)throw Error("No cast to interrupt");
     send("stop");
    }else{
     for(let count=0;!owner.cooldowns[command]&&count<40;count++)match.advance();
     if(!owner.cooldowns[command])throw Error("Missing accepted cast");
     if(familiar){
      const unit=match.events.findLast(e=>e.kind==="visageSummon").units[0];
      send("unitAbilityOrder",{unit,arg:0});
      object={id:"familiar",battleId:unit};
      kind="owned";
     }
     if(key==="refresher"){
      owner.inventory[0]=match.itemRules.newEntry("I0AJ",0);
      match.syncInventory(owner);
     }
    }
   }
  }
  const samples=[];
  const stamp=(name,offset=0)=>{
   const checksum=match.checksum();
   hud.update(match,0,object,"",controls);
   overlay.render(overlay.observedAt+offset);
   if(match.checksum()!==checksum)throw Error("HUD changed the authoritative match");
   const record=overlay.inspect(kind,slot);
   const {phase,sequence,pixels,progressPermille,maskPixels,remainingMs,completionPixels,visibleGeosets,gpuPaints,painted,pixelChecksum,errors}=record;
   const {canvas,context}=overlay;
   const rgba=context.getImageData(0,0,canvas.width,canvas.height).data;
   let alpha=0;
   for(let i=3;i<rgba.length;i+=4)if(rgba[i])alpha++;
   const button=root.querySelector('[data-cooldown-kind="'+kind+'"][data-cooldown-slot="'+slot+'"]');
   const icon=button?.querySelector("canvas");
   if(!icon||!icon.width)throw Error("Missing original HUD icon "+key);
   const all=overlay.inspect().commands;
   const sibling=item?overlay.inspect("item",1):key==="refresher"?overlay.inspect("item",0):null;
   const state={name,frame:match.frame,offset,checksum,phase,sequence,pixels,progressPermille,maskPixels,remainingMs,completionPixels,visibleGeosets,gpuPaints,painted,pixelChecksum,errors,disabled:button.disabled,charge:button.querySelector(".dota-command-count")?.textContent,alpha,hidden:canvas.hidden,active:all.filter(entry=>entry.phase!=="idle").length,count:all.length,sibling:sibling&&[sibling.phase,sibling.maskPixels,sibling.remainingMs]};
   samples.push(state);
   if(["middle","last","ready","after125"].includes(name))state.png=canvas.toDataURL();
   return record;
  };
  const restore=()=>{
   const previous=match.checksum(),snapshot=JSON.parse(JSON.stringify(match.checkpoint()));
   match=new DotaMatch(grid,data,"duel");match.restore(snapshot);
   if(match.checksum()!==previous)throw Error("Checkpoint changed cooldown state");
  };
  const first=stamp("start");
  if(key==="interrupted"){
   match.advance(25);stamp("ready");restore();stamp("restoredReady");
  }else{
   const until=item?match.started+Math.ceil(first.untilMs/50):first.untilFrame;
   if(!Number.isSafeInteger(until)||until<=match.frame)throw Error("Missing real cooldown "+JSON.stringify(first));
   const begin=match.frame,duration=until-begin;
   match.frame=begin+Math.floor(duration/4);stamp("quarter");
   match.frame=begin+Math.floor(duration/2);stamp("middle");
   restore();stamp("restored");
   if(key==="refresher")send("use",{arg:0});
   else{
    match.frame=begin+Math.floor(duration*3/4);stamp("threeQuarters");
    if(key==="skip")match.frame=until+5;
    else{
     match.frame=until-1;stamp("last");stamp("lastOffset",49);
     match.advance();
    }
   }
   stamp("ready");
   for(const offset of [1,16,63,125,250,500,875,999,1000,1150])stamp("after"+offset,offset);
   restore();stamp("restoredReady");
   if(key==="ability"){
    send("cast",{arg:0,target:match.hero(1).id});
    for(let i=0;i<30&&match.hero(0).cooldowns[0]<=match.frame;i++)match.advance();
    stamp("recast");
   }
  }
  return {key,kind,slot,viewport:[innerWidth,innerHeight],packets,samples,unresolved:[...assets.unresolved],model:overlay.model,shared:overlay.renderer===hud.autocastOverlay.renderer};
 }
 window.cooldownFinish=scenario;
}

try{await setup();root.dataset.ready="true";}catch(error){root.dataset.failed=String(error.stack??error);}
