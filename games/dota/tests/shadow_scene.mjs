import {DotaAssets}from "../web/assets.mjs";
import {DotaWorld}from "../web/world.mjs";
import {Battlefield}from "../web/battlefield.mjs";
import {DotaHUD}from "../web/hud.mjs";
import {DotaMatch}from "../shared/match.mjs";
import {worldPoint}from "../shared/combat-rules.mjs";

const errors=[];
window.addEventListener("error",e=>errors.push(e.message));window.addEventListener("unhandledrejection",e=>errors.push(String(e.reason)));
const root=document.querySelector("main");
try{
 const manifest=await(await fetch("/manifest.json")).json();
 const assets=new DotaAssets(manifest);await assets.prepare();
 const scene=await(await fetch("/scene.json")).json(),data=await(await fetch("/combat.json")).json();
 const world=new DotaWorld(root.querySelector("canvas"),assets,scene);
 await world.load(await(await fetch("/scene.w3x")).arrayBuffer());
 new DotaHUD(root,assets,{...scene.selection,commands:scene.commands});
 const field=new Battlefield(world,data,root);world.battle=field;await field.prepare();
 const match=new DotaMatch(new Uint8Array(assets.bytes.get("dota-pathing.bin")),data,"duel");
 for(const actor of [0,1]){match.apply({actor,type:"pick",arg:actor,sequence:1,frame:match.frame+1});match.advance();}
 field.sync(match,0);world.setSelected(world.hero);world.selectPortrait(world.hero);world.resetCamera();
 root.querySelector(".dota-loading").hidden=true;
 const building=world.shadows.records.find(r=>r.def.id==="PQ"),baseline=world.shadows.values.slice();
 const hero=match.hero(0),originalHp=hero.hp;
 window.shadowTest={
  inspect:()=>({fixture:"isolated-original-map-rendering",terrain:world.shadows.inspect(),units:world.unitShadows.inspect(),hero:{x:world.hero.x,y:world.hero.y},fog:{masked:field.fog.values.reduce((n,v)=>n+(v===0?1:0),0),dim:field.fog.values.reduce((n,v)=>n+(v===128?1:0),0),visible:field.fog.values.reduce((n,v)=>n+(v===255?1:0),0)},rooted:scene.units.filter(u=>u.animationProperties?.includes("alternate")).map(u=>({id:u.id,model:u.model,sequence:world.models.inspectStatic(u.model)?.sequence})),errors:[...errors,...world.errors]}),
  camera:(x,y)=>{world.cameraTarget=[x,y];world.updateCamera();field.sync(match,0);field.fog.update(match,0);},
  setupVision:(low,high,upper=false,ward=false)=>{
    world.onFrame=null;
    for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
    const source=match.hero(0),target=match.hero(1);
    Object.assign(source,upper?high:low,{hp:source.maxHp});Object.assign(target,upper?low:high,{hp:target.maxHp});
    if(ward){const observer={...source,id:match.nextId++,kind:"summoned",key:"o004",...high};match.units.set(observer.id,observer);}
    match.vision.update(match,true);world.cameraTarget=[Math.round((low.x+high.x)/512),Math.round((low.y+high.y)/512)];world.updateCamera();field.sync(match,0);field.fog.update(match,0);
    return {visible:match.visibleTo(0,target),rendered:world.objects.some(o=>o.unit?.id===target.id),source:[source.x,source.y],target:[target.x,target.y],sourceHeight:match.vision.height(source.x,source.y),targetHeight:match.vision.height(target.x,target.y),explored:match.vision.stateAt(0,target.x,target.y)};
  },
  pixel:async(x,y)=>{
    await new Promise(requestAnimationFrame);
    const [px,py]=world.project({x,y},0),color=new Uint8Array(4),gl=world.renderer.getContext();
    gl.readPixels(Math.round(px),world.canvas.height-1-Math.round(py),1,1,gl.RGBA,gl.UNSIGNED_BYTE,color);return {color:[...color],screen:[px,py]};
  },
  buildingDeath:()=>{building.object.instance.visible=false;world.shadows.update();return {changed:world.shadows.values.reduce((n,v,i)=>n+(v!==baseline[i]?1:0),0),basePreserved:world.shadows.values.every((v,i)=>v>=world.shadows.base[i]),id:building.def.id};},
  buildingRestore:()=>{building.object.instance.visible=true;world.shadows.update();return world.shadows.values.every((v,i)=>v===baseline[i]);},
  heroDeath:()=>{hero.hp=0;field.sync(match,0);world.unitShadows.update();return world.unitShadows.inspect();},
  heroRestore:()=>{hero.hp=originalHp;field.sync(match,0);world.unitShadows.update();},
  move:()=>{match.apply({actor:0,type:"move",x:-6100,y:-6400,sequence:2,frame:match.frame+1});let time=performance.now();world.onFrame=now=>{while(now-time>=50){match.advance();time+=50;}field.sync(match,0);};},
 };
 document.body.dataset.ready="true";
}catch(error){document.body.dataset.failed=String(error);throw error;}
