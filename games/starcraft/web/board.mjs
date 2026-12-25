import {BroodWarMatch} from "../shared/match.mjs";
import {catalog,races,fixedScale,tileSize,tickMillis,isBuilding,isWorker,matchesKind,isHidden,isFlying,canMove} from "../shared/catalog.mjs";
import {footprint,tileIndex} from "../shared/pathing.mjs";
import {researchCatalog,researchCost} from "../shared/research.mjs";
import {ClassicHud} from "./hud.mjs";
import {ClassicEffects} from "./effects.mjs";
import {ClassicEcology} from "./ecology.mjs";
import {ClassicConstruction} from "./construction.mjs";
import {ClassicResources} from "./resource-hud.mjs";
import {concealed,energyMaximum} from "../shared/abilities.mjs";
import {spellCatalog,spellKnown,disabled} from "../shared/spells.mjs";
import {canLift,canRally} from "../shared/navigation.mjs";
import {canInfest,canEnterNydus} from "../shared/operations.mjs";
import {arsenalState,canRecharge} from "../shared/arsenal.mjs";
import {StarcraftSound} from "./sound.mjs";
import {currentRuntime} from "./runtime.mjs";
import {canRepair,canResumeConstruction} from "../shared/maintenance.mjs";
import {allied,hostile} from "../shared/diplomacy.mjs";
import {RenderLists} from "./render-lists.mjs";
import {animationFrame,animationHeading,animationFlipped,animationOffsetX,animationOffsetY} from "../shared/animation.mjs";
import {turretPresentation} from "../shared/turrets.mjs";
import {ClassicSelection} from "./selection.mjs";
import {ClassicCursor} from "./cursor.mjs";
import spellData from "../shared/spell-data.json" with {type:"json"};

const shell=document.querySelector(".sc-shell"),canvas=document.querySelector(".sc-canvas"),context=canvas.getContext("2d"),minimap=document.querySelector(".sc-minimap"),miniContext=minimap.getContext("2d");
const status=document.querySelector(".sc-status"),commands=document.querySelector(".sc-commands"),help=document.querySelector(".sc-help"),loading=document.querySelector(".sc-loading");
const hitSurface=document.createElement("canvas"),hitContext=hitSurface.getContext("2d",{willReadFrequently:true});hitSurface.width=1;hitSurface.height=1;
const nativeSelection=new ClassicSelection();
const platform=currentRuntime(),actor=Number(platform.actor??new URL(location.href).searchParams.get("actor")??0),viewActor=actor<0?0:actor;
if(!Number.isInteger(actor)||actor< -1||actor>7)throw Error("无效的观看席位");
shell.dataset.scActor=String(actor);
const testing=!platform.hosted&&new URL(location.href).searchParams.has("test"),images={},tints={},pointers=new Map(),groups=new Map(),assetSources=new Set();
const camera={x:0,y:0,zoom:1},colors=[];
const parameters=new URL(location.href).searchParams;
const renderLists=new RenderLists(!testing||parameters.get("render-cache")!=="off"),constructionPresentations=new Map();
let minimapView,cameraRevision=0,minimapRevision=-1,layoutScale=1;
let enhancedAssets={model:null,scale:1,kinds:[],frames:0};
const count=Number(parameters.get("players")??2);if(!Number.isSafeInteger(count)||count<2||count>8)throw Error("无效的参赛人数");
let matchRaces=parameters.has("races")?parameters.get("races").split(","):Array.from({length:count},(value,index)=>parameters.get(index===0?"race":"versus")??"terran");
const matchTeams=parameters.has("teams")?parameters.get("teams").split(",").map(Number):undefined;
const heldKeys=new Set();
const boxHoldMs=400;
let game,map,sprites,imageLayers,constructionMetadata,nativeConstruction,resourceMetadata,nativeResources,cursorMetadata,nativeCursor,hud,effects,effectPalette,teamPalette,nativeEffects,nativeHud,nativeEconomy,ecology,nativeEcology,sound,manifest,selected=[],mode="select",buildMenu=null,dragMode="pan",anchor,drag,hover,buttonKey="",lastTime=0,accumulated=0,battleWidth=0,battleHeight=0,renderedFrame=0,renderedEffects=[],renderedStatuses=[],renderedSprites={},renderedMirrors={},renderedOffsets={},renderedTurrets=[],renderedBars=[],renderedCircles=[],renderedCargo=[],renderedCreep=[],renderedDamage=[],renderedConstruction=[],gesture,revision="",errors=[],feedback=[],inputAt=0,lastResponse=0,assetBytes=0,trustedTouches=0,targetFeedback=null,edgeX=0,edgeY=0,lastAnimation=0;
function assetURL(path){return platform.assetURL?platform.assetURL(path):"/assets/"+path+"?map="+encodeURIComponent(parameters.get("map")??"heartbreak-ridge");}
async function fetchAsset(path){
 const response=await fetch(assetURL(path));
 if(!response.ok)throw Error("加载失败 "+path);
 const bytes=new Uint8Array(await response.arrayBuffer());loadedAsset(path,bytes.length);
 return bytes;
}
function loadedAsset(path,bytes){const source=platform.assetURL?platform.assetURL(path):path;if(assetSources.has(source))return;assetSources.add(source);assetBytes+=bytes;platform.progress?.(assetBytes);}
function loadImage(path){
 return new Promise((resolve,reject)=>{
  const image=new Image();image.crossOrigin="anonymous";image.onload=()=>resolve(image);image.onerror=()=>reject(Error("图像加载失败 "+path));image.src=assetURL(path);
 });
}
function point(object){return [(object.x/fixedScale-camera.x)*camera.zoom+battleWidth/2,(object.y/fixedScale-camera.y)*camera.zoom+battleHeight/2];}
function world(x,y){return {x:Math.round(((x-battleWidth/2)/camera.zoom+camera.x)*fixedScale),y:Math.round(((y-battleHeight/2)/camera.zoom+camera.y)*fixedScale)};}
function local(event){const rect=canvas.getBoundingClientRect();return [event.clientX-rect.left,event.clientY-rect.top];}
function cameraBounds(){
 cameraRevision++;
 const halfWidth=battleWidth/(2*camera.zoom),halfHeight=battleHeight/(2*camera.zoom);
 camera.x=Math.max(halfWidth,Math.min(map.width*32-halfWidth,camera.x));
 camera.y=Math.max(halfHeight,Math.min(map.height*32-halfHeight,camera.y));
}
function resize(){
 nativeHud?.resize();
 if(pointers.size&&(battleWidth!==canvas.clientWidth||battleHeight!==canvas.clientHeight))releaseInput();
 const scale=Number(shell.style.getPropertyValue("--sc-ui-scale"))||1;camera.zoom=camera.zoom*scale/layoutScale;layoutScale=scale;
 battleWidth=canvas.clientWidth;battleHeight=canvas.clientHeight;
 const ratio=Math.min(2,window.devicePixelRatio||1);
 canvas.width=Math.round(battleWidth*ratio);canvas.height=Math.round(battleHeight*ratio);
 context.setTransform(ratio,0,0,ratio,0,0);context.imageSmoothingEnabled=false;
 minimap.width=256;minimap.height=map?Math.round(256*map.height/map.width):192;miniContext.imageSmoothingEnabled=false;
 if(map){cameraBounds();draw();}
}
function center(){
 if(battleWidth!==canvas.clientWidth||battleHeight!==canvas.clientHeight)resize();
 const base=game.owned(viewActor,races[game.players[viewActor].race].base)[0]??game.owned(viewActor)[0];
 if(base){camera.x=base.x/fixedScale;camera.y=base.y/fixedScale;}
 cameraBounds();draw();
}
function message(text){status.textContent=text;}
function buildError(reason,kind){
 const spec=catalog[kind],player=game.players[viewActor],text={minerals:"水晶矿不足（需要 "+spec.minerals+"，当前 "+player.minerals+"）",gas:"瓦斯不足（需要 "+spec.gas+"，当前 "+player.gas+"）",requirements:"尚未完成前置建筑",occupied:"这里被单位、建筑或资源占用",terrain:"这里的地形不能建造",vision:"需要先获得这里的视野",power:"需要水晶塔供能",creep:"需要菌毯","creep-blocked":"菌毯上不能建造这类建筑",geyser:"必须建在瓦斯泉上",bounds:"建造位置超出地图",alignment:"建造位置未对齐"};
 message(text[reason]??"无法在这里建造");sound?.error(reason,player.race);
}
function beginBuild(kind){
 const spec=catalog[kind],player=game.players[viewActor],reason=!game.hasRequirements(actor,kind)?"requirements":player.minerals<spec.minerals?"minerals":player.gas<spec.gas?"gas":null;
 if(reason){buildError(reason,kind);return;}mode="build:"+kind;buildMenu=null;message("");
}
function send(type,fields={}){
 inputAt=performance.now();
 if(actor<0)return false;
 const accepted=platform.order?platform.order({type,...fields}):game.command({type,actor,sequence:game.sequences[actor]+1,...fields});
 if(platform.display)game=platform.display();
 if(accepted){
  message("");
  if(!["automation","rally"].includes(type))sound?.confirm(game.get(fields.units?.[0]));
  const target=game.get(fields.target),until=performance.now()+(target?.kind==="mineral"?450:900);
  if(target)targetFeedback={id:target.id,type,until};
  else{const origin=hover?null:game.get(selected[0])??game.owned(actor)[0],position=hover??(origin?point(origin):null);if(position)feedback.push({point:position,until:performance.now()+450});}
 }else if(type==="build")buildError(game.buildFailure(actor,fields.kind,fields.x,fields.y),fields.kind);
 else if(type==="repair"){message("该目标无法修理");sound?.error("placement",game.players[viewActor].race);}
 draw();return accepted;
}
function selectedUnits(){return selected.map(id=>game.get(id)).filter(unit=>unit&&!isHidden(unit)&&!catalog[unit.kind].fighter);}
function constructionSelection(id){
 if(game.get(id))return id;
 const previous=game.objects.find(unit=>unit.id===id);if(previous?.actor!==actor)return null;
 if(previous.kind==="drone"){const building=game.owned(actor).find(unit=>unit.worker===id&&unit.remaining&&unit.started&&catalog[unit.kind].race==="zerg");if(building)return building.id;}
 if(catalog[previous.kind].race==="zerg"&&isBuilding(previous.kind)){const worker=game.get(previous.worker);if(worker?.actor===actor&&worker.kind==="drone")return worker.id;}
 return null;
}
function contextMaintenance(units,target){if(!units.length||units.some(unit=>unit.kind!=="scv"||unit.hallucination))return null;if(units.some(unit=>canResumeConstruction(game,unit,target)))return "resume";if(units.some(unit=>canRepair(game,unit,target))&&target.hp<catalog[target.kind].hp*fixedScale)return "repair";return null;}
function choose(ids,append=false){
 const clean=ids.filter(id=>game.get(id)&&!isHidden(game.get(id))&&!catalog[game.get(id).kind].fighter);
 selected=append?[...new Set([...selected.filter(id=>game.get(id)),...clean])].slice(0,12):clean.slice(0,12);
 mode="select";buildMenu=null;revision="";draw();
 sound?.select(game.get(selected[0]));
}
function hit(x,y,accept=()=>true){
 const target=world(x,y);
 const candidates=game.visible(viewActor).filter(o=>accept(o)&&!(o.actor===actor&&catalog[o.kind].fighter)).sort((a,b)=>Number(Boolean(isFlying(b)))-Number(Boolean(isFlying(a)))||Number(Boolean(a.burrowed))-Number(Boolean(b.burrowed))||b.y-a.y||b.id-a.id);
 for(const object of candidates){
  const head=renderedTurrets.find(layer=>layer.unit===object.id);if(head){const entry=imageLayers.images[head.imageId],[baseX,baseY]=point(object);let sx=Math.floor((x-baseX)/camera.zoom-head.offsetX+entry.width/2);const sy=Math.floor((y-baseY)/camera.zoom-head.offsetY+entry.height/2);if(sx>=0&&sy>=0&&sx<entry.width&&sy<entry.height){if(head.flipped)sx=entry.width-1-sx;const [left,top]=entry.frames[head.frame];hitContext.clearRect(0,0,1,1);hitContext.drawImage(images[entry.image],left+sx,top+sy,1,1,0,0,1,1);hitContext.drawImage(images[entry.teamImage],left+sx,top+sy,1,1,0,0,1,1);if(hitContext.getImageData(0,0,1,1).data[3])return object;}}
  const appearance=constructionPresentations.get(object.id),entry=appearance?.entry??sprites[object.kind],frame=appearance?.frame??renderedSprites[object.id];if(!entry||frame===undefined)continue;const [baseX,baseY]=point(object),[offsetX,offsetY]=renderedOffsets[object.id],px=baseX+offsetX*camera.zoom,py=baseY+offsetY*camera.zoom;let sx=Math.floor((x-px)/camera.zoom+entry.width/2);const sy=Math.floor((y-py)/camera.zoom+entry.height/2);if(sx<0||sy<0||sx>=entry.width||sy>=entry.height)continue;if(renderedMirrors[object.id]&&!isBuilding(object.kind)&&(object.actor>=0||object.neutralUnit))sx=entry.width-1-sx;const [left,top]=entry.frames[frame];hitContext.clearRect(0,0,1,1);hitContext.drawImage(images[entry.nativeImage??entry.image],left+sx,top+sy,1,1,0,0,1,1);if(images[entry.nativeTeamImage??entry.teamImage])hitContext.drawImage(images[entry.nativeTeamImage??entry.teamImage],left+sx,top+sy,1,1,0,0,1,1);if(hitContext.getImageData(0,0,1,1).data[3])return object;
 }
 return candidates.filter(o=>{
  const spec=catalog[o.kind];
  if(spec.w){const b=spec.bounds;return target.x>=o.x-b.left&&target.x<=o.x+b.right&&target.y>=o.y-b.top&&target.y<=o.y+b.bottom;}
  return (o.x-target.x)**2+(o.y-target.y)**2<Math.max(spec.radius,4500)**2;
 })[0];
}
function order(x,y,queue=false,minimapOrder=false){
 const carrier=selectedUnits()[0],target=minimapOrder?null:hit(x,y,object=>mode!=="load"||game.canBoard(object,carrier)),combatTarget=mode==="attack"||target&&hostile(game,actor,target.actor),units=selectedUnits().filter(o=>o.actor===actor&&(canMove(o)||combatTarget&&catalog[o.kind].damage)).map(o=>o.id),destination=world(x,y);
 if(mode==="land"){
  const unit=selectedUnits()[0];if(unit){const target=game.snapBuild(unit.kind,destination.x,destination.y);if(send("land",{units:selected,...target,queue})){mode="select";revision="";}}draw();return;
 }
 if(mode==="rally"){
  if(send("rally",{units:selected,...destination,target:target?.id})){mode="select";revision="";}draw();return;
 }
 if(mode==="patrol"){
  if(send("patrol",{units,...destination,queue})){if(!queue)mode="select";revision="";}draw();return;
 }
 if(mode==="nydus-exit"){
  const site=game.snapBuild("nydus-canal",destination.x,destination.y);if(send("nydus-exit",{units:selected,...site})){mode="select";revision="";}draw();return;
 }
 if(mode==="nuclear-strike"){
  if(send("nuclear-strike",{units:selected,...destination,target:target?.actor>=0?target.id:undefined,queue})){mode="select";revision="";}draw();return;
 }
 if(mode==="recharge"){
  if(send("recharge",{units:selected,target:target?.id,...destination,queue})){mode="select";revision="";}draw();return;
 }
 if(mode==="repair"){
  if(send("repair",{units:selected,target:target?.id,queue})){mode="select";revision="";}draw();return;
 }
 if(mode.startsWith("cast:")){
  const kind=mode.slice(5),spec=spellCatalog[kind];
  if(send("cast",{units:selected,kind,...spec.target==="point"?destination:{target:target?.id,...destination},queue})){mode="select";revision="";}
  draw();return;
 }
 if(mode==="load"||mode==="unload"||mode==="gather"){
  if(send(mode,{units:mode==="gather"?units:selected.slice(0,1),target:target?.id,...destination})){mode="select";revision="";}
  draw();return;
 }
 if(mode.startsWith("build:")){
  const kind=mode.slice(6),site=game.snapBuild(kind,destination.x,destination.y);
  if(send("build",{units:units.slice(0,1),kind,...site})){mode="select";buildMenu=null;}
  revision="";draw();return;
 }
 if(selectedUnits().length===1&&canRally(selectedUnits()[0])){send("rally",{units:selected,...destination,target:target?.id});mode="select";return;}
 if(!units.length)return;
 if(mode!=="attack"&&target&&canInfest(game,target)&&selectedUnits().length&&selectedUnits().every(unit=>unit.kind==="queen")){send("cast",{units,kind:"infestation",target:target.id,queue});mode="select";return;}
 if(mode!=="attack"&&target&&selectedUnits().length&&selectedUnits().every(unit=>canEnterNydus(game,unit,target))){send("nydus-enter",{units,target:target.id,queue});mode="select";return;}
 if(mode!=="attack"&&target?.kind==="shield-battery"&&selectedUnits().length&&selectedUnits().every(unit=>canRecharge(game,unit,target))){send("recharge",{units,target:target.id,queue});mode="select";return;}
 if(target&&allied(game,actor,target.actor)&&mode!=="move"&&selectedUnits().every(unit=>unit.kind==="medic")){send("cast",{units,kind:"healing",target:target.id,queue});mode="select";return;}
 if(!["move","attack"].includes(mode)&&target&&selectedUnits().length&&selectedUnits().every(unit=>game.canBoard(unit,target))){send("load",{units,target:target.id});mode="select";return;}
 const maintenance=mode==="select"?contextMaintenance(selectedUnits(),target):null;
 if(maintenance){send(maintenance,{units,target:target.id,queue});mode="select";return;}
 if(mode!=="attack"&&target&&allied(game,actor,target.actor)&&!(mode!=="move"&&catalog[target.kind].gasBuilding&&target.actor===actor&&selectedUnits().every(unit=>isWorker(unit.kind)))&&selectedUnits().every(unit=>unit.id!==target.id&&canMove(unit))){send("follow",{units,target:target.id,queue});mode="select";return;}
 let type=mode==="attack"?"attack-move":"move";
 if(!["attack","move"].includes(mode)&&target&&(target.kind==="mineral"||catalog[target.kind].gasBuilding&&target.actor===actor)&&units.some(id=>isWorker(game.get(id).kind)))type="gather";
 else if(target&&hostile(game,actor,target.actor)||mode==="attack"&&target&&(target.actor>=0||target.neutralStructure||target.neutralUnit))type="attack";
 send(type,{units,x:destination.x,y:destination.y,target:target?.id,queue});
 if(!queue||!["move","attack"].includes(mode))mode="select";
}
function tap(x,y,secondary,queue,touch){
 if(secondary&&(mode!=="select"||buildMenu)){mode="select";buildMenu=null;revision="";draw();return;}
 if(mode.startsWith("build:")||mode.startsWith("cast:")||["attack","move","load","unload","gather","repair","recharge","nydus-exit","nuclear-strike","land","rally","patrol"].includes(mode)||secondary){order(x,y,queue);return;}
 const object=hit(x,y);
 const gasTarget=object&&catalog[object.kind].gasBuilding&&object.actor===actor&&!object.remaining&&selectedUnits().every(o=>isWorker(o.kind));
 const nydusTarget=object&&selectedUnits().length&&selectedUnits().every(unit=>canEnterNydus(game,unit,object));
 const rechargeTarget=object?.kind==="shield-battery"&&selectedUnits().length&&selectedUnits().every(unit=>canRecharge(game,unit,object));
 const boardingTarget=object&&selectedUnits().length&&selectedUnits().every(unit=>game.canBoard(unit,object));
 if(touch&&selectedUnits().some(o=>o.actor===actor&&!isBuilding(o.kind))&&(object?.actor!==actor||gasTarget||boardingTarget||rechargeTarget||nydusTarget||contextMaintenance(selectedUnits(),object))){order(x,y,queue);return;}
 if(object&&queue&&selected.includes(object.id))choose(selected.filter(id=>id!==object.id));
 else if(object)choose([object.id],queue);
 else if(!queue)choose([]);
}
function pointerDown(event){
 if(!game||game.winner!==null)return;
 canvas.focus({preventScroll:true});canvas.setPointerCapture(event.pointerId);inputAt=performance.now();
 if(event.pointerType==="touch"&&event.isTrusted)trustedTouches++;
 edgeX=0;edgeY=0;
 const p=local(event);pointers.set(event.pointerId,p);hover=p;
 if(pointers.size>1){
  if(pointers.size===2){const a=[...pointers.values()];gesture={distance:Math.hypot(a[0][0]-a[1][0],a[0][1]-a[1][1]),zoom:camera.zoom};}
  anchor=null;drag=null;draw();return;
 }
 const touch=event.pointerType==="touch"||event.pointerType==="pen";
 const selectable=event.button===0&&mode==="select";
 anchor={id:event.pointerId,point:p,camera:{x:camera.x,y:camera.y},button:event.button,shift:event.shiftKey,touch,at:Math.floor(event.timeStamp),held:false,canHold:touch&&selectable&&actor>=0&&!game.players[actor].automated,selecting:selectable&&(!touch||dragMode==="select")};
 drag=null;
}
function armBox(time){
 if(!anchor?.touch||drag||anchor.held||Math.floor(time)-anchor.at<boxHoldMs)return;
 anchor.held=true;
 anchor.selecting=anchor.canHold&&mode==="select";
}
function moveDrag(p,time){
 armBox(time);
 const dx=p[0]-anchor.point[0],dy=p[1]-anchor.point[1];
 const distance=Math.round(Math.hypot(dx,dy)*256);
 if(!drag&&(anchor.touch?distance<12*256:distance<=6*256))return;
 drag={from:anchor.point,to:p};
 if(!anchor.selecting&&(mode==="select"||anchor.button!==0||anchor.touch)){
  camera.x=anchor.camera.x-dx/camera.zoom;camera.y=anchor.camera.y-dy/camera.zoom;cameraBounds();
 }
}
function pointerMove(event){
 const p=local(event);hover=p;
 updateCursor(event.timeStamp,true);
 if(pointers.has(event.pointerId))pointers.set(event.pointerId,p);
 if(pointers.size>=2&&gesture){
  const a=[...pointers.values()];camera.zoom=Math.max(.35*layoutScale,Math.min(2.5*layoutScale,gesture.zoom*Math.hypot(a[0][0]-a[1][0],a[0][1]-a[1][1])/Math.max(1,gesture.distance)));cameraBounds();draw();return;
 }
 if(!anchor||anchor.id!==event.pointerId){if(mode.startsWith("build:"))draw();return;}
 moveDrag(p,event.timeStamp);
 draw();
}
function pointerUp(event){
 if(!pointers.delete(event.pointerId))return;
 const p=local(event);
 if(gesture){if(!pointers.size)gesture=null;anchor=null;drag=null;draw();return;}
 if(!anchor||anchor.id!==event.pointerId)return;
 if(anchor.touch)moveDrag(p,event.timeStamp);
 if(drag&&anchor.selecting){
  const [x1,y1]=drag.from,[x2,y2]=drag.to;
  const units=game.owned(actor).filter(o=>!isBuilding(o.kind)&&!isHidden(o)&&!catalog[o.kind].fighter&&!catalog[o.kind].special).filter(o=>{const [x,y]=point(o);return x>=Math.min(x1,x2)&&x<=Math.max(x1,x2)&&y>=Math.min(y1,y2)&&y<=Math.max(y1,y2);});
  choose(units.map(o=>o.id),anchor.shift);
 }else if(!drag&&!anchor.held)tap(p[0],p[1],anchor.button===2,anchor.shift,anchor.touch);
 anchor=null;drag=null;draw();
}
let cursorKey="",cursorTarget=null;
function updateCursor(time,refresh=false){
 if(!nativeCursor||!game)return;let name="arrow";const key=[game.frame,mode,selected.join(","),hover?.join(","),cameraRevision].join(":");
 if(refresh||key!==cursorKey){cursorTarget=hover?hit(...hover):null;cursorKey=key;}
 if(gesture||drag&&!anchor?.selecting)name="drag";
 else if(edgeX||edgeY)name="scroll_"+(edgeY<0?"t":edgeY>0?"b":"")+(edgeX<0?"l":edgeX>0?"r":"");
 else if(mode!=="select"){name="targ_"+(cursorTarget&&hostile(game,actor,cursorTarget.actor)?"r":cursorTarget?.actor<0?"y":"g");if(mode.startsWith("build:"))name="arrow";}
 else if(cursorTarget)name="mag_"+(hostile(game,actor,cursorTarget.actor)?"r":cursorTarget.actor<0?"y":"g");
 nativeCursor.apply(canvas,name,time);nativeCursor.apply(shell,"arrow",time);nativeCursor.apply(minimap,mode==="select"?"arrow":"targ_g",time);
}
function tint(name,actor,entry=sprites[name]){
 const key=name+":"+actor;if(tints[key])return tints[key];
 const result=document.createElement("canvas"),mask=images[entry.teamImage];
 result.width=mask.width;result.height=mask.height;
 const brush=result.getContext("2d");brush.drawImage(mask,0,0);const image=brush.getImageData(0,0,result.width,result.height),ramp=teamPalette.shades[actor],enhanced=entry.sourceScale===2;
 for(let at=0;at<image.data.length;at+=4){
  if(!image.data[at+3])continue;const value=image.data[at];let color=ramp[Math.max(0,Math.min(7,Math.round((255-value)/24)))];
  if(enhanced){if(value<87)color=ramp[7].map(channel=>Math.round(channel*value/87));else{const index=Math.min(6,Math.floor((255-value)/24)),weight=255-value-index*24;color=ramp[index].map((channel,part)=>Math.round((channel*(24-weight)+ramp[index+1][part]*weight)/24));}}
  image.data.set(color,at);
 }
 brush.putImageData(image,0,0);
 tints[key]=result;return result;
}
function unitCircles(object){
 const origin=point(object),circle=selected.includes(object.id)?nativeSelection.drawCircle(context,object,actor,origin,camera.zoom):null;if(circle)renderedCircles.push(circle);
 if(targetFeedback?.id===object.id&&targetFeedback.until>performance.now()){const color=hostile(game,actor,object.actor)?[220,20,20]:object.actor<0?[220,220,60]:[36,152,36],target=nativeSelection.drawCircle(context,object,actor,origin,camera.zoom,color);if(target)renderedCircles.push({...target,target:true,color});}
}
function sprite(object){
 const construction=nativeConstruction.presentation(game,object),entry=construction?.entry??sprites[object.kind],[baseX,baseY]=point(object),legacyPose=Boolean(object.flight||object.burrowed||object.operationPose||object.stance||object.summon||object.casting||object.remaining||spellData.merges[object.kind]),heading=legacyPose?object.heading??0:animationHeading(object),direction=entry.directional?(heading<=16?heading:32-heading):0,flipped=legacyPose?heading>16:animationFlipped(object),offsetX=construction?construction.offsetX:legacyPose?0:animationOffsetX(object),offsetY=construction?construction.offsetY:legacyPose?0:animationOffsetY(object),x=baseX+offsetX*camera.zoom,y=baseY+offsetY*camera.zoom;
 let index=construction?construction.frame:legacyPose?0:animationFrame(object);if(index===null)return;
 if(object.lifted&&object.flight){const pose=spellData.flight[object.kind],trace=object.flight.phase==="land"?pose.land:pose.lift,age=["lift","land"].includes(object.flight.phase)?game.frame-object.flight.start:Number.MAX_SAFE_INTEGER;index=trace.frames.findLast(frame=>frame.at<=age)?.frame??pose.lift.frames.at(-1).frame;}
 if(object.kind==="mineral")index=object.amount<500?2:0;
 if(!construction&&object.remaining&&!['egg','cocoon','lurker-egg'].includes(object.kind))index=entry.frames.length-1;
 if(object.burrowed)index=object.kind==="spider-mine"?11:catalog[object.kind].burrow.frame+direction;
 if(object.kind==="spider-mine"&&object.minePhase==="chase"){const trace=spellData.operations.mineWalking,age=(game.frame-object.mineAt)%trace.delay;index=trace.frames.findLast(frame=>frame.at<=age)?.frame??0;}
 if(object.operationPose){const trace=spellData.operations[object.operationPose.kind],frame=trace.frames.findLast(frame=>frame.at<=game.frame-object.operationPose.start);if(frame)index=frame.frame+direction;}
 if(object.stance){const frame=object.stance.frames.findLast(frame=>frame.at<=game.frame-object.stance.start);if(frame)index=frame.frame+direction;}
 if(object.summon){const pose=spellData.merges[object.kind],birth=game.frame>=object.summon.warpUntil,trace=birth?pose.birth:pose.warp,age=birth?game.frame-object.summon.warpUntil:(game.frame-object.summon.start)%Math.max(1,trace.delay),frame=trace.frames.findLast(frame=>frame.at<=age);if(frame)index=frame.frame+direction;}
 if(object.casting){const frame=object.casting.frames.findLast(frame=>frame.at<=game.frame-object.casting.start);if(frame)index=frame.frame+direction;}
 if(legacyPose&&!construction)index=Math.min(entry.frames.length-1,index);else if(!Number.isSafeInteger(index)||index<0||index>=entry.frames.length)throw Error("原始主体帧不在保留图集中："+object.kind+" / "+index);
 const merging=spellData.merges[object.kind];if(merging){if(!object.summon){const trace=merging.idle,age=(game.frame-(object.mergedAt??0))%Math.max(1,trace.delay);index=trace.frames.findLast(frame=>frame.at<=age)?.frame??0;}else{const birth=game.frame>=object.summon.warpUntil,trace=birth?merging.birth:merging.warp,age=birth?game.frame-object.summon.warpUntil:(game.frame-object.summon.start)%Math.max(1,trace.delay);index=trace.frames.findLast(frame=>frame.at<=age)?.frame??0;}}
 const [sx,sy]=entry.frames[index],width=entry.width*camera.zoom,height=entry.height*camera.zoom,sourceScale=entry.sourceScale??1;
 if(x+width/2<0||y+height/2<0||x-width/2>battleWidth||y-height/2>battleHeight)return;
 if(construction){constructionPresentations.set(object.id,construction);renderedConstruction.push({id:object.id,imageId:construction.imageId,frame:construction.frame,nativeFrame:construction.nativeFrame,stage:construction.stage,atlas:construction.atlas});}
 const nativeCircle=selected.includes(object.id)&&renderedCircles.some(circle=>circle.unit===object.id&&!circle.target);
 context.save();context.translate(x,y);
 if(concealed(object)&&!object.burrowed)context.globalAlpha=.45;
 if(flipped&&!isBuilding(object.kind)&&(object.actor>=0||object.neutralUnit))context.scale(-1,1);
 if(!merging)context.drawImage(images[entry.image],sx*sourceScale,sy*sourceScale,entry.width*sourceScale,entry.height*sourceScale,-width/2,-height/2,width,height);
 renderedSprites[object.id]=index;
 renderedMirrors[object.id]=flipped;
 renderedOffsets[object.id]=[offsetX,offsetY];
 if(!merging&&(object.actor>=0||object.neutralUnit||object.neutralStructure))context.drawImage(tint(construction?"construction-"+construction.atlas:object.kind,object.hallucination&&object.actor===actor?1:object.actor<0?11:object.actor,entry),sx*sourceScale,sy*sourceScale,entry.width*sourceScale,entry.height*sourceScale,-width/2,-height/2,width,height);
 context.restore();
 const turret=turretPresentation(object);if(turret){const layer=imageLayers.images[turret.imageId];if(!layer||!layer.frames[turret.frame])throw Error("缺少独立炮塔图像帧");const [sx,sy]=layer.frames[turret.frame],width=layer.width*camera.zoom,height=layer.height*camera.zoom,tx=baseX+turret.offsetX*camera.zoom,ty=baseY+turret.offsetY*camera.zoom;context.save();context.translate(tx,ty);if(concealed(object))context.globalAlpha=.45;if(turret.flipped)context.scale(-1,1);context.drawImage(images[layer.image],sx,sy,layer.width,layer.height,-width/2,-height/2,width,height);context.drawImage(tint("layer"+turret.imageId,object.hallucination&&object.actor===actor?1:object.actor<0?11:object.actor,layer),sx,sy,layer.width,layer.height,-width/2,-height/2,width,height);context.restore();renderedTurrets.push({unit:object.id,...turret,x:tx-width/2,y:ty-height/2,width,height});}
 if(object.cargo>0&&nativeEconomy?.workers[object.kind]){
  const key=(object.cargoKind==="gas"?(object.cargoRace??catalog[object.kind].race)+"-gas":"minerals")+(object.cargo<8?"-small":""),cargo=nativeEconomy.cargo[key],offset=nativeEconomy.workers[object.kind].offsets[index]??[0,0],[cx,cy]=cargo.frames[0],ox=offset[0]*(flipped?-1:1),oy=offset[1],left=x+(ox-cargo.width/2)*camera.zoom,top=y+(oy-cargo.height/2)*camera.zoom;
  context.drawImage(images[cargo.image],cx,cy,cargo.width,cargo.height,left,top,cargo.width*camera.zoom,cargo.height*camera.zoom);renderedCargo.push({unit:object.id,imageId:cargo.imageId,image:cargo.image,x:left,y:top,width:cargo.width*camera.zoom,height:cargo.height*camera.zoom,pixels:cargo.width*cargo.height});
 }
 if(merging){combatEffect({weapon:object.kind+"-energy",x:object.x,y:object.y,heading:0,frameIndex:index},0,true);if(!object.summon){const trace=merging.body,age=(game.frame-(object.mergedAt??0))%Math.max(1,trace.delay),base=trace.frames.findLast(frame=>frame.at<=age)?.frame??0,before=renderedEffects.length;combatEffect({weapon:object.kind+"-body",x:object.x,y:object.y,heading,frameIndex:base+direction},0,true);if(renderedEffects.length>before)renderedStatuses.push({unit:object.id,state:"archon-body",...renderedEffects.at(-1)});}}
 if(selected.includes(object.id)){
  if(!nativeCircle){context.strokeStyle="#83ec64";context.lineWidth=1;const size=(catalog[object.kind].radius??catalog[object.kind].w*tileSize/2)/fixedScale*camera.zoom;context.beginPath();context.ellipse(x,y+height/5,Math.max(9,size),Math.max(4,size/3),0,0,Math.PI*2);context.stroke();}
  if(selected.includes(object.id)){const bars=nativeSelection.draw(context,game,object,actor,[baseX,baseY],camera.zoom,battleHeight);if(bars)renderedBars.push(bars);}
 }
}
function fog(brush,width,height,small=false){
 const explored=new Set(game.explored[viewActor]),visible=game.visibility[viewActor],size=32*camera.zoom;
 const x1=small?0:Math.max(0,Math.floor((camera.x-width/(2*camera.zoom))/32));
 const x2=small?map.width:Math.min(map.width,Math.ceil((camera.x+width/(2*camera.zoom))/32));
 const y1=small?0:Math.max(0,Math.floor((camera.y-height/(2*camera.zoom))/32));
 const y2=small?map.height:Math.min(map.height,Math.ceil((camera.y+height/(2*camera.zoom))/32));
 for(let y=y1;y<y2;y++)for(let x=x1;x<x2;x++){
  const key=y*map.width+x;if(visible.has(key))continue;
  brush.fillStyle=explored.has(key)?"rgba(0,0,0,0.58)":"#000";
  if(small)brush.fillRect(x*width/map.width,y*height/map.height,width/map.width+1,height/map.height+1);
  else brush.fillRect((x*32-camera.x)*camera.zoom+width/2,(y*32-camera.y)*camera.zoom+height/2,size+1,size+1);
 }
}
function combatEffect(effect,age,flying=false){
 if(effect.weapon===109&&flying)return;
 const entry=effects[effect.weapon];if(!entry||entry.original.includes("circle14"))return;
 const position=effect.weapon===25?{x:effect.originX,y:effect.originY}:effect;
 if(!game.visibility[viewActor].has(tileIndex(map,position.x,position.y)))return;
 const stages=Math.max(1,Math.floor(entry.frames.length/(entry.directional?17:1))),stage=Math.floor(age/2);
 if(!flying&&age>=Math.min(effect.weapon===31?spellData.operations.nukeImpact.delay:24,stages*2))return;
 const direction=effect.heading<=16?effect.heading:32-effect.heading,index=effect.frameIndex??(entry.directional?(stage%stages)*17+direction:flying?stage%stages:Math.min(stages-1,stage)),coordinates=entry.frames[index];if(!coordinates)return;
 const [x,y]=point(position),width=entry.width*camera.zoom,height=entry.height*camera.zoom;
 if(x+width/2<0||x-width/2>battleWidth||y+height/2<0||y-height/2>battleHeight)return;
 let blended={};
 if(entry.blend)blended=nativeEffects.draw(context,canvas,entry,index,x,y,camera.zoom,entry.directional&&effect.heading>16,canvas.width/battleWidth);
 else{context.save();context.translate(x,y);if(entry.directional&&effect.heading>16)context.scale(-1,1);context.drawImage(images[entry.image],coordinates[0],coordinates[1],entry.width,entry.height,-width/2,-height/2,width,height);context.restore();}
 renderedEffects.push({projectile:effect.projectile??effect.id,weapon:effect.weapon,frame:index,image:entry.image,blend:entry.blend,...blended});
}
function statusEffect(object,state,age,back=false){
 const flags=catalog[object.kind]?.flags??0,size=flags&33554432?1:flags&67108864?2:0,key=state+(back?"-back":"")+(["matrix","irradiate","lockdown","restoration","flare","stasis","ensnare","plague","maelstrom","mind-control","feedback","recharge"].includes(state)&&size?"-"+size:"");
 const before=renderedEffects.length;
 const timeline=state==="yamato-charge"?spellData.casting.battlecruiser.trace.children.find(child=>child.trace.imageId===543)?.trace.frames:null,frameIndex=timeline?.findLast(frame=>frame.at<=age)?.frame;
 combatEffect({weapon:key,x:object.x,y:object.y,heading:0,frameIndex},age,true);
 if(renderedEffects.length>before)renderedStatuses.push({unit:object.id,state,...renderedEffects.at(-1)});
}
function draw(){
 if(!game||!images["terrain.png"])return;
 if(anchor?.canHold&&(game.players[actor].automated||game.winner!==null||mode!=="select"))releaseInput();
 const view=renderLists.resolve(game,viewActor,true),visible=view.visible,visibleIds=view.ids;
 selected=selected.map(constructionSelection).filter(id=>id!==null&&game.get(id)&&!isHidden(game.get(id))&&!catalog[game.get(id).kind].fighter&&(game.get(id).actor===actor||visibleIds.has(id)));
 context.fillStyle="#000";context.fillRect(0,0,battleWidth,battleHeight);
 context.drawImage(images["terrain.png"],(battleWidth/2-camera.x*camera.zoom),(battleHeight/2-camera.y*camera.zoom),map.width*32*camera.zoom,map.height*32*camera.zoom);
 renderedConstruction=[];constructionPresentations.clear();renderedSprites={};renderedMirrors={};renderedOffsets={};renderedTurrets=[];renderedBars=[];renderedCircles=[];renderedEffects=[];renderedStatuses=[];renderedCargo=[];renderedDamage=[];renderedCreep=nativeEcology.draw(context,game,camera,battleWidth,battleHeight,true,viewActor);
 const audible=platform.confirmed?.()??game;
 sound?.update(audible,new Set(renderLists.resolve(audible,viewActor).visible.filter(object=>{const [x,y]=point(object);return x>=-128&&y>=-128&&x<=battleWidth+128&&y<=battleHeight+128;}).map(object=>object.id)));
 function paintUnit(object){
  if(object.matrixHp&&!object.burrowed)statusEffect(object,"matrix",game.frame-object.matrixAt,true);
  sprite(object);
  for(const damage of nativeEcology.damage(game,object,renderedSprites[object.id]??0)){const before=renderedEffects.length;combatEffect(damage,0,true);if(renderedEffects.length>before)renderedDamage.push({unit:object.id,imageId:damage.imageId,slot:damage.slot,...renderedEffects.at(-1)});}
  if(object.matrixHp&&!object.burrowed)statusEffect(object,"matrix",game.frame-object.matrixAt);
  if(object.irradiateTicks&&!object.burrowed)statusEffect(object,"irradiate",game.frame-object.irradiatedAt);
  if(object.lockdownTicks)statusEffect(object,"lockdown",game.frame-object.lockedAt);
  if(object.restoredAt!==undefined&&game.frame-object.restoredAt<24)statusEffect(object,"restoration",game.frame-object.restoredAt);
  if(object.flaredAt!==undefined&&game.frame-object.flaredAt<24)statusEffect(object,"flare",game.frame-object.flaredAt);
  for(const state of ["stasis","ensnare","plague","maelstrom"])if(object[state+"Ticks"])statusEffect(object,state,game.frame-object[state+"At"]);
  if(object.controlledAt!==undefined&&game.frame-object.controlledAt<24)statusEffect(object,"mind-control",game.frame-object.controlledAt);
  if(object.feedbackAt!==undefined&&game.frame-object.feedbackAt<24)statusEffect(object,"feedback",game.frame-object.feedbackAt);
  if(object.recalledAt!==undefined&&game.frame-object.recalledAt<24)statusEffect(object,"recall",game.frame-object.recalledAt);
  if(object.kind==="infested-command-center")statusEffect(object,"infested-command-center",game.frame);
  if(object.rechargedAt!==undefined&&game.frame-object.rechargedAt<2)statusEffect(object,"recharge",game.frame-object.rechargedAt);
  if(object.casting?.kind==="yamato-gun")statusEffect(object,"yamato-charge",game.frame-object.casting.start);
 }
 const ordered=view.ordered;
 for(const object of ordered)unitCircles(object);
 for(const object of ordered)if(!isFlying(object))paintUnit(object);
 for(const field of game.fields)combatEffect({weapon:field.kind,x:field.x,y:field.y,heading:0},game.frame-field.start,true);
 for(const object of ordered)if(isFlying(object))paintUnit(object);
 for(const ghost of game.owned(actor,"ghost")){const missile=game.get(ghost.nukeMissile);if(missile?.nukeTarget)statusEffect({id:ghost.id,...missile.nukeTarget},"nuke-target",game.frame);}
 for(const scan of game.scans)if(scan.actor===actor)for(const fragment of spellData.scan.fragments)if(game.frame-scan.start>=fragment.at)statusEffect({id:scan.id,x:scan.x+fragment.x*fixedScale,y:scan.y+fragment.y*fixedScale},"scan",game.frame-scan.start-fragment.at);
 for(const projectile of game.projectiles)if(game.frame>=projectile.activates)combatEffect(projectile,game.frame-projectile.launched,true);
 for(let index=game.events.length-1;index>=0;index--){const event=game.events[index];if(game.frame-event.frame>Math.max(24,spellData.operations.nukeImpact.delay))break;if(event.type==="impact")combatEffect(event,game.frame-event.frame);}
 fog(context,battleWidth,battleHeight);
 if(drag&&anchor?.selecting){context.strokeStyle="#72e15a";context.strokeRect(drag.from[0],drag.from[1],drag.to[0]-drag.from[0],drag.to[1]-drag.from[1]);}
 else if(anchor?.held&&anchor.selecting){
  const [x,y]=anchor.point;
  context.save();context.strokeStyle="#72e15a";context.lineWidth=2;context.strokeRect(Math.round(x)-18,Math.round(y)-18,36,36);context.restore();
 }
 if(mode==="land"&&hover&&selectedUnits().length===1){const unit=selectedUnits()[0],raw=world(...hover),target=game.snapBuild(unit.kind,raw.x,raw.y),spec=catalog[unit.kind],[x,y]=point(target);context.fillStyle=game.canLand(unit,target,true)?"#42ab5877":"#c8444477";context.fillRect(x-spec.w*sizePixels()/2,y-spec.h*sizePixels()/2,spec.w*sizePixels(),spec.h*sizePixels());}
 if(mode.startsWith("build:")&&hover){
  const kind=mode.slice(6),raw=world(...hover),site=game.snapBuild(kind,raw.x,raw.y),spec=catalog[kind],[x,y]=point(site);
  context.fillStyle=game.canBuild(actor,kind,site.x,site.y)?"#42ab5877":"#c8444477";context.fillRect(x-spec.w*sizePixels()/2,y-spec.h*sizePixels()/2,spec.w*sizePixels(),spec.h*sizePixels());
 }
 const now=performance.now();
 if(targetFeedback&&targetFeedback.until<=now)targetFeedback=null;
 feedback=feedback.filter(f=>f.until>now);
 for(const f of feedback){context.strokeStyle="#69df55";context.beginPath();context.arc(f.point[0],f.point[1],7+(f.until-now)/100,0,Math.PI*2);context.stroke();}
 if(inputAt){lastResponse=now-inputAt;inputAt=0;}
 const miniWidth=minimap.width,miniHeight=minimap.height;
 if(!renderLists.enabled||minimapView!==view||minimapRevision!==cameraRevision){
  const brush=miniContext;
  brush.fillStyle="#000";brush.fillRect(0,0,miniWidth,miniHeight);brush.drawImage(images["terrain.png"],0,0,miniWidth,miniHeight);nativeEcology.draw(brush,game,{x:map.width*16,y:map.height*16,zoom:miniWidth/(map.width*32)},miniWidth,miniHeight,false,viewActor);fog(brush,miniWidth,miniHeight,true);
  for(const object of visible){brush.fillStyle=object.actor<0?(object.neutralUnit?colors[11]:"#6dcfea"):colors[object.actor];brush.fillRect(object.x/fixedScale/(map.width*32)*miniWidth-1,object.y/fixedScale/(map.height*32)*miniHeight-1,3,3);}
  miniContext.strokeStyle="#c6ddac";miniContext.strokeRect((camera.x-battleWidth/(2*camera.zoom))/(map.width*32)*miniWidth,(camera.y-battleHeight/(2*camera.zoom))/(map.height*32)*miniHeight,battleWidth/camera.zoom/(map.width*32)*miniWidth,battleHeight/camera.zoom/(map.height*32)*miniHeight);
  minimapView=view;
  minimapRevision=cameraRevision;
 }
 updatePanel();renderedFrame=game.frame;shell.dataset.scFrame=String(game.frame);
}
function sizePixels(){return 32*camera.zoom;}
function updatePanel(){
 const player=game.players[viewActor],units=selectedUnits(),supply=game.supply(viewActor,units.find(unit=>unit.actor===actor)?catalog[units.find(unit=>unit.actor===actor).kind].race:player.race);
 nativeResources.update(game,viewActor,units.find(unit=>unit.actor===actor)?catalog[units.find(unit=>unit.actor===actor).kind].race:player.race,supply);
 const seconds=Math.floor(game.frame*tickMillis/1000);
 document.querySelector(".sc-clock").textContent=String(Math.floor(seconds/60)).padStart(2,"0")+":"+String(seconds%60).padStart(2,"0");
 const pending=units[0],pendingKind=pending?.morphKind??pending?.kind,transport=units.length===1&&pending.actor===actor&&game.transportReady(pending)?pending:null,cargo=transport?game.passengers(transport):[],space=transport?game.transportSpace(transport):null,ready=units.every(unit=>!unit.remaining&&!unit.stance&&!unit.summon&&!disabled(unit));
 nativeHud.update(game,units,cargo,viewActor);
 let production="",remaining,total;
 if(units.length===1&&pending.actor===actor){
  if(pending.summon){production="合体";total=pending.summon.until-pending.summon.start;remaining=pending.summon.until-game.frame;}
  else if(pending.research){production=researchCatalog[pending.research.kind].label;total=pending.research.time;remaining=pending.research.remaining;}
  else if(pending.stance){production=pending.stance.enabled?"潜地":"出土";total=pending.stance.until-pending.stance.start;remaining=pending.stance.until-game.frame;}
  else if(pending.tankTransform)production="切换模式";
  else if(pending.remaining){production=pending.unitMorph?"变形":pending.kind==="egg"?"孵化":"建造";total=catalog[pendingKind].time;remaining=pending.remaining;}
  else if(pending.queue.length){production=pending.queue.map(q=>catalog[q.kind].label).join(" · ");total=catalog[pending.queue[0].kind].time;remaining=pending.queue[0].remaining;}
  else if(catalog[pending.kind].fighterKind)production=arsenalState(game,pending).count+" / "+arsenalState(game,pending).capacity;
  else if(transport)production=space.used+" / "+space.capacity;
 }
 nativeHud.production(production,remaining,total);
 const nextKey=selected.join(",")+":"+mode+":"+buildMenu+":"+units.map(o=>o.kind+":"+Boolean(o.remaining)+":"+o.research?.kind+":"+Boolean(o.tankTransform)+":"+Boolean(o.cargo)+":"+Boolean(o.cloaked)+":"+Boolean(o.burrowed)+":"+Boolean(o.stance)+":"+Boolean(o.summon)+":"+Boolean(o.queue.length)+":"+Boolean(o.lifted)+":"+o.flight?.phase+":"+Boolean(o.nydusExit)+":"+Boolean(o.nuke)+":"+disabled(o)).join(",")+":"+player.automated+":"+JSON.stringify(player.upgrades)+":"+cargo.map(o=>o.id).join(",")+":"+game.owned(actor,"nuclear-silo").some(silo=>game.get(silo.nuke)?.nukePhase==="ready");
 if(nextKey!==revision){
  revision=nextKey;nativeHud.begin(units,buildMenu);document.querySelector(".sc-unit-list").replaceChildren();
  for(const unit of units)if(units.length>1){const button=document.createElement("button");button.setAttribute("aria-label",catalog[unit.kind].label);button.title=catalog[unit.kind].label;button.append(nativeHud.unitIcon(unit.kind));button.onclick=()=>choose([unit.id]);document.querySelector(".sc-unit-list").append(button);}
  for(const unit of cargo){const button=document.createElement("button");button.dataset.scPassenger=unit.id;button.setAttribute("aria-label","卸载 "+catalog[unit.kind].label);button.title="卸载 "+catalog[unit.kind].label;button.append(nativeHud.unitIcon(unit.kind,true));button.onclick=()=>send("unload",{units:[transport.id],passenger:unit.id});document.querySelector(".sc-unit-list").append(button);}
  if(mode==="select"&&units.length&&units.every(o=>o.actor===actor)){
   if(!buildMenu&&units.length===1&&canRally(units[0]))addButton("集结点","rally","R",()=>{mode="rally";});
   if(buildMenu&&units.every(o=>isWorker(o.kind))){
    for(const kind of Object.keys(catalog).filter(key=>!catalog[key].unbuildable&&catalog[key].building&&catalog[key].race===catalog[units[0].kind].race&&!catalog[key].addonFor&&!catalog[key].morphFrom&&Boolean(catalog[key].advanced)===(buildMenu==="advanced")))addButton(catalog[kind].label,"build-"+kind,price(kind),()=>beginBuild(kind),catalog[kind].buildKey);
    addButton("返回","cancel-build","Esc",()=>{buildMenu=null;mode="select";});
   }else if(ready&&units.every(o=>!catalog[o.kind].special&&(canMove(o)||catalog[o.kind].damage))){
    if(units.every(o=>canMove(o)&&!o.burrowed))addButton("移动","move","M",()=>{mode="move";});
    addButton("停止","stop","S",()=>send("stop",{units:selected}));if(units.some(o=>catalog[o.kind].damage&&(!catalog[o.kind].requiresBurrow||o.burrowed)))addButton("攻击","attack","A",()=>{mode="attack";});
    if(units.every(o=>isWorker(o.kind))){addButton("采集","gather","G",()=>{mode="gather";});if(units.some(o=>o.cargo>0))addButton("交还资源","return-cargo","C",()=>send("return-cargo",{units:selected}));}
    else if(units.every(o=>!isBuilding(o.kind))){if(units.every(unit=>hud.buttonSets[catalog[unit.kind].id]?.some(button=>button.icon===254))&&!units.some(unit=>unit.burrowed))addButton("巡逻","patrol","P",()=>{mode="patrol";});}
    if(units.every(unit=>unit.kind==="scv"&&!unit.hallucination))addButton("修理","repair","R",()=>{mode="repair";});
    if(units.every(o=>!isBuilding(o.kind)&&!isWorker(o.kind)))addButton("原地防守","hold","H",()=>send("hold",{units:selected}));
   }
   if(!buildMenu&&ready&&units.every(o=>isWorker(o.kind)&&!o.burrowed&&!o.hallucination)){
    addButton("基础建筑","basic-build","B",()=>{buildMenu="basic";mode="select";});
    addButton("高级建筑","advanced-build","V",()=>{buildMenu="advanced";mode="select";});
   }
   const larvae=units.filter(o=>o.kind==="larva"),producer=larvae.length&&units.every(o=>["larva","egg"].includes(o.kind))?"larva":units.length===1&&!units[0].remaining&&(!isBuilding(units[0].kind)||!isFlying(units[0]))?units[0].kind:null;
   if(producer)for(const kind of Object.keys(catalog))if(catalog[kind].producer===producer&&!units[0].hallucination)addButton(catalog[kind].label,"train-"+kind,price(kind),()=>send("train",{kind,units:producer==="larva"?larvae.map(o=>o.id):selected}),catalog[kind].trainKey);
   if(units.length===1&&!units[0].remaining&&(!isBuilding(units[0].kind)||!isFlying(units[0]))&&!units[0].research){
    for(const kind of Object.keys(catalog)){
     if(catalog[kind].addonFor===units[0].kind)addButton(catalog[kind].label,"addon-"+kind,price(kind),()=>send("addon",{kind,units:selected}),catalog[kind].addonKey??"C");
     if(catalog[kind].morphFrom===units[0].kind)addButton(catalog[kind].label,"morph-"+kind,price(kind),()=>send("morph",{kind,units:selected}),catalog[kind].morphKey??"L");
    }
    for(const [kind,spec]of Object.entries(researchCatalog))if(matchesKind(units[0].kind,spec.producer)&&(player.upgrades[kind]??0)<spec.maxLevel){
     const level=player.upgrades[kind]??0,cost=researchCost(kind,level);
     addButton(spec.label+(spec.maxLevel>1?" "+(level+1):""),"research-"+kind,cost.minerals+" ◆ "+cost.gas+" ●",()=>send("research",{kind,units:selected}));
    }
   }
   if(ready&&!buildMenu){
    if(units.length===1&&canLift(game,units[0]))addButton("升空","lift","L",()=>send("lift",{units:selected}));
    if(units.length===1&&units[0].lifted&&["air","approach"].includes(units[0].flight?.phase))addButton("降落","land","L",()=>{mode="land";});
    if(units.length===1&&units[0].kind==="nydus-canal"&&!game.get(units[0].nydusExit))addButton("建造坑道虫出口","nydus-exit","N",()=>{mode="nydus-exit";});
    if(units.length===1&&units[0].kind==="ghost"&&game.owned(actor,"nuclear-silo").some(silo=>game.get(silo.nuke)?.nukePhase==="ready"))addButton("核打击","nuclear-strike","N",()=>{mode="nuclear-strike";});
    if(units.length===1&&units[0].kind==="shield-battery")addButton("补充护盾","recharge","R",()=>{mode="recharge";});
    for(const [kind,spec]of Object.entries(catalog))if(spec.mergeFrom&&units.length>=2&&units.every(unit=>unit.kind===spec.mergeFrom&&!unit.hallucination))addButton(spec.label,"merge-"+kind,"R",()=>send("merge",{units:selected,kind}));
    for(const [kind,spec]of Object.entries(spellCatalog))if(units.every(unit=>!unit.burrowed&&spellKnown(game,unit,kind)))addButton(spec.label,"cast-"+kind,spec.energy?spec.energy+" 能量":"",()=>{if(spec.target==="self")send("cast",{units:selected,kind});else mode="cast:"+kind;});
    for(const [kind,spec]of Object.entries(catalog))if(spec.unitMorphFrom&&units.every(unit=>unit.kind===spec.unitMorphFrom&&!unit.burrowed&&!unit.hallucination))addButton(spec.label,"morph-"+kind,price(kind),()=>send("morph",{kind,units:selected}),spec.morphKey);
    if(units.every(unit=>!unit.hallucination&&catalog[unit.kind].cloakTech&&player.upgrades[catalog[unit.kind].cloakTech]))addButton(units.some(unit=>unit.cloaked)?"解除隐形":"隐形","cloak","C",()=>send("cloak",{units:selected}));
    if(units.every(unit=>!unit.hallucination&&catalog[unit.kind].burrow&&(catalog[unit.kind].requiresBurrow||player.upgrades.burrowing)))addButton(units.every(unit=>unit.burrowed)?"出土":"潜地","burrow","U",()=>send("burrow",{units:selected}));
   }
   if(units.every(o=>["siege-tank","siege-tank-deployed"].includes(o.kind)))addButton(units.every(o=>o.kind==="siege-tank-deployed")?"收起":"架起","siege","O",()=>send("siege",{units:selected}));
   if(transport){
    addButton("装载","load","L",()=>{mode="load";});
    addButton("卸载","unload","U",()=>{if(catalog[transport.kind].garrison)send("unload",{units:[transport.id]});else mode="unload";});
   }
   if(units.length===1&&catalog[units[0].kind].depot&&catalog[units[0].kind].race==="zerg")addButton("幼虫","select-larvae","S",()=>choose(game.owned(actor,"larva").filter(o=>o.hatchery===units[0].id).map(o=>o.id)));
   if(units.length===1&&(isBuilding(units[0].kind)||catalog[units[0].kind].fighterKind||units[0].kind==="egg"||units[0].unitMorph)&&(units[0].remaining||units[0].research||units[0].queue.length))addButton(units[0].research?"取消研究":units[0].unitMorph?"取消变形":units[0].remaining?"取消建造":"取消生产","cancel","Esc",()=>send("cancel",{units:selected}));
  }
  if(mode!=="select")addButton("取消","cancel-mode","Esc",()=>{mode="select";});
 }
 document.querySelector('[data-sc-action="automation"]').textContent=player.automated?"取消托管":"开启托管";
 const outcome=document.querySelector(".sc-outcome");outcome.hidden=Boolean(platform.hosted)||game.winner===null;
 if(game.winner!==null)document.querySelector("[data-sc-outcome]").textContent=game.winner<0?"平局":actor<0?"对局结束":game.winners.includes(actor)?"胜利":"战败";
 for(const button of document.querySelectorAll('[data-sc-action="pan"],[data-sc-action="select"]'))button.setAttribute("aria-pressed",String(button.dataset.scAction===dragMode));
}
function price(kind){const spec=catalog[kind];return spec.minerals+" ◆"+(spec.gas?" "+spec.gas+" ●":"");}
function addButton(label,command,caption,run,hotkey){
 nativeHud.button(label,command,caption,()=>{inputAt=performance.now();run();revision="";draw();canvas.focus({preventScroll:true});},hotkey);
}
function reset(options={}){
 matchRaces=options.races??matchRaces;
 game=new BroodWarMatch(map,{seed:1161,automated:matchRaces.map((race,index)=>actor!==index),teams:matchTeams,...options,races:matchRaces});if(actor>=game.players.length)throw Error("观看席位未参加本局");selected=actor>=0?[game.owned(actor,races[game.players[viewActor].race].base)[0].id]:[];mode="select";buildMenu=null;revision="";accumulated=0;feedback=[];targetFeedback=null;groups.clear();releaseInput();sound?.bind(game);message("");center();draw();
 document.querySelector("[data-sc-player-race]").value=matchRaces[0];document.querySelector("[data-sc-enemy-race]").value=matchRaces[1];
}
function inspect(){
 const rect=canvas.getBoundingClientRect();
 const site=mode.startsWith("build:")?game.findBuildSite(actor,mode.slice(6)):null;
 const result={map:{id:manifest.map,width:map.width,height:map.height,slots:map.starts.length,sourceHash:map.sourceHash},actor,frame:game.frame,phase:game.winner===null?"playing":"ended",winner:game.winner,winners:game.winners,players:game.players,minerals:game.players[viewActor].minerals,gas:game.players[viewActor].gas,supply:game.supply(viewActor),selected,mode,buildMenu,targetFeedback,controlGroups:Object.fromEntries(groups),fullscreen:Boolean(platform.fullscreen||shell.closest("[data-room-fullscreen]")),placement:site?{...site,screen:[point(site)[0]+rect.left,point(site)[1]+rect.top]}:null,renderedFrame,renderedEffects,renderedStatuses,renderedSprites,renderedMirrors,renderedOffsets,renderedTurrets,renderedBars,renderedCircles,renderedCargo,renderedCreep,renderedDamage,renderedConstruction,audio:sound?.inspect(),scans:game.scans.filter(scan=>scan.actor===actor),fields:game.fields,projectiles:game.projectiles.filter(projectile=>game.frame>=projectile.activates&&game.visibility[viewActor].has(tileIndex(map,projectile.x,projectile.y))).map(projectile=>({...projectile,screen:[point(projectile)[0]+rect.left,point(projectile)[1]+rect.top]})),counts:Object.fromEntries(Object.keys(catalog).map(kind=>[kind,game.owned(actor,kind).length])),battleWidth,battleHeight,canvasTop:rect.top,canvasLeft:rect.left,camera:{...camera},lastResponse,trustedTouches,assets:{enhanced:enhancedAssets,spriteFrames:Object.values(sprites).reduce((sum,entry)=>sum+entry.frames.length,0),terrainTiles:map.terrainTiles,bytes:assetBytes,source:manifest.sourceZip},objects:game.visible(viewActor).map(o=>({id:o.id,kind:o.kind,actor:o.actor,lifted:o.lifted,flight:o.actor===actor?o.flight:undefined,landingSite:o.actor===actor?o.landingSite:undefined,rally:o.actor===actor?o.rally:undefined,neutralStructure:o.neutralStructure,neutralUnit:o.neutralUnit,x:o.x,y:o.y,hp:o.hp,shields:o.shields,energy:o.actor===actor?o.energy:undefined,cloaked:o.cloaked,burrowed:o.burrowed,stance:o.actor===actor?o.stance:undefined,unitMorph:o.actor===actor?o.unitMorph:undefined,acidSpores:o.acidSpores,hallucination:o.hallucination,summon:o.summon,passiveCloak:o.passiveCloak,parasiteMask:o.parasiteMask,ensnareTicks:o.ensnareTicks,plagueTicks:o.plagueTicks,stasisTicks:o.stasisTicks,maelstromTicks:o.maelstromTicks,blind:o.blind,stimTicks:o.stimTicks,lockdownTicks:o.lockdownTicks,matrixHp:o.matrixHp,irradiateTicks:o.irradiateTicks,casting:o.actor===actor?o.casting:undefined,cargo:o.cargo,cargoKind:o.cargoKind,gatherTarget:o.gatherTarget,gatherUntil:o.gatherUntil,remaining:o.remaining,queue:o.queue,research:o.research,tankTransform:o.actor===actor?o.tankTransform:undefined,order:o.order,parent:o.parent,addon:o.addon,mines:o.actor===actor?o.mines:undefined,minePhase:o.actor===actor?o.minePhase:undefined,nuke:o.actor===actor?o.nuke:undefined,nukePhase:o.actor===actor?o.nukePhase:undefined,nydusExit:o.actor===actor?o.nydusExit:undefined,arsenal:o.actor===actor&&catalog[o.kind].fighterKind?arsenalState(game,o):undefined,fighterPhase:o.actor===actor?o.fighterPhase:undefined,passengers:o.actor===actor&&(catalog[o.kind].transport||catalog[o.kind].garrison)?game.passengers(o).map(unit=>({id:unit.id,kind:unit.kind,hp:unit.hp})):undefined,screen:[point(o)[0]+rect.left,point(o)[1]+rect.top]})),events:game.events.slice(-300),errors,checksum:game.checksum()};
 if(platform.hosted){
  const visible=new Set(result.objects.map(unit=>unit.id));result.players=game.players.map(player=>player.actor===actor?{...player}:{actor:player.actor,race:player.race,team:player.team,defeated:player.defeated});
  result.objects=result.objects.map(unit=>unit.actor===actor?unit:Object.fromEntries(Object.entries(unit).filter(([key])=>["id","kind","actor","x","y","hp","shields","cloaked","burrowed","acidSpores","ensnareTicks","plagueTicks","stasisTicks","maelstromTicks","screen"].includes(key))));
  result.events=result.events.filter(event=>event.actor===actor||visible.has(event.id??event.source));result.fields=result.fields.filter(field=>field.actor===actor||game.visibility[viewActor].has(tileIndex(map,field.x,field.y)));result.hosting=platform.inspect?.();
 }
 return result;
}
shell.addEventListener("pointerdown",event=>{
 if(event.target!==canvas&&pointers.size)releaseInput();
 shell.dataset.scInput=event.pointerType==="mouse"?"mouse":"touch";
},{capture:true});
canvas.addEventListener("pointerdown",pointerDown);canvas.addEventListener("pointermove",pointerMove);canvas.addEventListener("pointerup",pointerUp);
function releaseInput(){
 nativeHud?.releaseCommands();
 miniPointer=null;pointers.clear();heldKeys.clear();anchor=null;drag=null;gesture=null;edgeX=0;edgeY=0;hover=null;lastTime=0;lastAnimation=0;
}
canvas.addEventListener("pointercancel",()=>{releaseInput();draw();});
canvas.addEventListener("lostpointercapture",event=>{if(pointers.has(event.pointerId)){releaseInput();draw();}});
canvas.addEventListener("contextmenu",event=>event.preventDefault());
canvas.addEventListener("wheel",event=>{event.preventDefault();const before=world(...local(event));camera.zoom=Math.max(.35*layoutScale,Math.min(2.5*layoutScale,camera.zoom*(event.deltaY>0?.9:1.1)));const after=world(...local(event));camera.x+=(before.x-after.x)/fixedScale;camera.y+=(before.y-after.y)/fixedScale;cameraBounds();draw();},{passive:false});
function focusSelection(){
 const unit=selectedUnits()[0];
 if(unit){camera.x=unit.x/fixedScale;camera.y=unit.y/fixedScale;cameraBounds();}
}
window.addEventListener("keydown",event=>{
 if(event.isComposing||event.altKey||event.metaKey||event.target?.closest?.('input,textarea,select,[contenteditable]:not([contenteditable="false"])'))return;
 if(event.target?.closest?.("button")&&(event.key==="Enter"||event.key===" "))return;
 buttonKey=event.key.toLowerCase();
 if(buttonKey==="f10"){event.preventDefault();if(!event.repeat&&game){if(help.open)help.close();else help.showModal();releaseInput();}return;}
 if(buttonKey==="escape"){
  if(event.repeat||event.defaultPrevented)return;
  const cancel=mode==="select"&&!buildMenu&&!help.open?commands.querySelector('[data-sc-command="cancel"]'):null;
  if(cancel)cancel.click();else{mode="select";buildMenu=null;revision="";help.close();}
  event.preventDefault();releaseInput();draw();return;
 }
 if(help.open||event.defaultPrevented||!game)return;
 if(["ArrowLeft","ArrowRight","ArrowUp","ArrowDown"].includes(event.key)){heldKeys.add(event.key);event.preventDefault();return;}
 if(event.repeat)return;
 const digit=event.code?.match(/^Digit([0-9])$/)?.[1]??(!event.code&&/^[0-9]$/.test(buttonKey)?buttonKey:null);
 if(digit!==null){
  const members=selectedUnits().filter(o=>o.actor===actor).map(o=>o.id);
  if(event.ctrlKey){if(members.length)groups.set(digit,members.slice(0,12));}
  else if(event.shiftKey){if(members.length)groups.set(digit,[...new Set([...(groups.get(digit)??[]).filter(id=>game.get(id)?.actor===actor),...members])].slice(0,12));}
  else if(groups.has(digit)){
   const living=groups.get(digit).filter(id=>game.get(id)?.actor===actor&&!isHidden(game.get(id))&&!catalog[game.get(id).kind].fighter);
   if(living.length){choose(living);focusSelection();}
  }
 }
 else if(event.ctrlKey)return;
 else if([...commands.querySelectorAll("[data-sc-hotkey]")].some(button=>button.dataset.scHotkey===buttonKey))commands.querySelector('[data-sc-hotkey="'+buttonKey+'"]').click();
 else if(buttonKey==="h")send("hold",{units:selected});
 else if(buttonKey==="home"||buttonKey===" "){focusSelection();}
 else return;
 event.preventDefault();draw();
});
window.addEventListener("keyup",event=>heldKeys.delete(event.key));
shell.addEventListener("pointermove",event=>{
 edgeX=0;edgeY=0;
 if(!(platform.fullscreen||shell.closest("[data-room-fullscreen]"))||event.pointerType!=="mouse"||event.buttons||pointers.size||help.open||event.target.closest("button,input,textarea,select,[contenteditable]"))return;
 const box=shell.getBoundingClientRect();
 edgeX=event.clientX<box.left+16?-1:event.clientX>=box.right-16?1:0;
 edgeY=event.clientY<box.top+16?-1:event.clientY>=box.bottom-16?1:0;
},true);
shell.addEventListener("pointerleave",()=>{edgeX=0;edgeY=0;});
function updateCamera(elapsed){
 if(!map||document.hidden||help.open||game.winner!==null)return;
 const dx=Number(heldKeys.has("ArrowRight"))-Number(heldKeys.has("ArrowLeft"))+edgeX,dy=Number(heldKeys.has("ArrowDown"))-Number(heldKeys.has("ArrowUp"))+edgeY;
 if((dx||dy)&&elapsed>0){const speed=700*elapsed/(1000*camera.zoom);camera.x+=Math.sign(dx)*speed;camera.y+=Math.sign(dy)*speed;cameraBounds();}
}
document.querySelector(".sc-tools").addEventListener("click",event=>{
 const action=event.target.closest("button")?.dataset.scAction;if(!action)return;
 if(action==="pan"||action==="select")dragMode=action;
 if(action==="zoom-in")camera.zoom=Math.min(2.5*layoutScale,camera.zoom*1.2);
 if(action==="zoom-out")camera.zoom=Math.max(.35*layoutScale,camera.zoom/1.2);
 if(action==="center")center();
 cameraBounds();draw();
});
document.addEventListener("click",event=>{
 const action=event.target.closest("button")?.dataset.scAction;
 if(action==="help")help.showModal();
 if(action==="close-help")help.close();
 if(action==="restart"&&!platform.hosted)reset();
 if(action==="start-races"&&!platform.hosted){reset({races:[document.querySelector("[data-sc-player-race]").value,document.querySelector("[data-sc-enemy-race]").value]});help.close();}
 if(action==="automation"){if(platform.automate)platform.automate();else send("automation",{enabled:!game.players[viewActor].automated});help.close();}
 if(action==="surrender"){send("surrender");help.close();}
});
let miniPointer=null;
minimap.addEventListener("pointerdown",event=>{
 if(!game||game.winner!==null||event.button===1)return;event.preventDefault();canvas.focus({preventScroll:true});
 if(event.button===2&&(mode!=="select"||buildMenu)){mode="select";buildMenu=null;revision="";draw();return;}
 if(event.button===2||["attack","move","patrol","rally","unload","nuclear-strike"].includes(mode)||mode.startsWith("cast:")){
  const box=minimap.getBoundingClientRect(),position={x:Math.max(0,Math.min(map.width*32-1,(event.clientX-box.left)/box.width*map.width*32)),y:Math.max(0,Math.min(map.height*32-1,(event.clientY-box.top)/box.height*map.height*32))};
  order((position.x-camera.x)*camera.zoom+battleWidth/2,(position.y-camera.y)*camera.zoom+battleHeight/2,event.shiftKey,true);draw();return;
 }
 if(event.button!==0)return;miniPointer=event.pointerId;minimap.setPointerCapture(event.pointerId);miniPan(event);
});
minimap.addEventListener("pointermove",event=>{if(miniPointer===event.pointerId&&minimap.hasPointerCapture(event.pointerId))miniPan(event);});
for(const name of ["pointerup","pointercancel","lostpointercapture"])minimap.addEventListener(name,event=>{if(miniPointer===event.pointerId)miniPointer=null;});
function miniPan(event){const box=minimap.getBoundingClientRect();camera.x=(event.clientX-box.left)/box.width*map.width*32;camera.y=(event.clientY-box.top)/box.height*map.height*32;cameraBounds();draw();}
window.addEventListener("blur",releaseInput);
document.addEventListener("visibilitychange",()=>{releaseInput();accumulated=0;});
document.addEventListener("fullscreenchange",()=>{releaseInput();resize();});
const fullscreenSurface=shell.closest("[data-game-fullscreen-surface]");
if(fullscreenSurface)new MutationObserver(()=>{releaseInput();resize();}).observe(fullscreenSurface,{attributes:true,attributeFilter:["data-room-fullscreen"]});
new ResizeObserver(resize).observe(shell);
window.addEventListener("resize",resize);
window.addEventListener("error",event=>{errors.push(event.message);message(event.message);});
if(platform.hosted){shell.dataset.scRoom="true";document.querySelector(".sc-race-options").hidden=true;document.querySelector(".sc-outcome").hidden=true;}
try{
 manifest=JSON.parse(new TextDecoder().decode(await fetchAsset("manifest.json")));
 const files=new Map(manifest.files.map(file=>[file.path,file]));
 const json=async name=>{
  const bytes=await fetchAsset(name),hash=await crypto.subtle.digest("SHA-256",bytes);
  const checksum=[...new Uint8Array(hash)].map(n=>n.toString(16).padStart(2,"0")).join("");
  if(checksum!==files.get(name).sha256)throw Error("资源摘要不一致 "+name);
  return JSON.parse(new TextDecoder().decode(bytes));
 };
 [map,sprites,hud,effects,effectPalette,nativeEconomy,ecology,teamPalette,imageLayers,constructionMetadata,resourceMetadata,cursorMetadata]=await Promise.all([json("map.json"),json("sprites.json"),json("hud.json"),json("effects.json"),json("effect-palette.json"),json("economy.json"),json("ecology.json"),json("team-colors.json"),json("image-layers.json"),json("construction.json"),json("resource-hud.json"),json("cursors.json")]);
 if(imageLayers.version!==1||Object.keys(imageLayers.images).join(",")!=="235,251,254")throw Error("独立图层目录不完整");
 if(teamPalette.shades.length!==16||teamPalette.minimap.length!==16)throw Error("原版队色表无效");colors.push(...teamPalette.minimap.map(color=>"rgb("+color.join(",")+")"));
 if(manifest.enhanced&&parameters.get("art")!=="classic"){
  const entries=manifest.enhanced.sprites;
  for(const [kind,entry]of Object.entries(entries)){const original=sprites[kind];if(!original||entry.scale!==2||entry.width!==original.width||entry.height!==original.height||entry.frames!==original.frames.length||entry.sourceImage.sha256!==files.get(original.image)?.sha256||entry.sourceTeamImage.sha256!==files.get(original.teamImage)?.sha256)throw Error("增强图集与原版数据不一致");sprites[kind]={...original,nativeImage:original.image,nativeTeamImage:original.teamImage,image:entry.image,teamImage:entry.teamImage,sourceScale:entry.scale};}
  enhancedAssets={model:manifest.enhanced.model,scale:manifest.enhanced.scale,kinds:Object.keys(entries),frames:Object.values(entries).reduce((sum,entry)=>sum+entry.frames,0)};
 }
 sound=await StarcraftSound.create(platform,await json("sounds.json"),fetchAsset,actor);
 await Promise.all(manifest.files.filter(f=>f.path.endsWith(".png")).map(async file=>{images[file.path]=await loadImage(file.path);loadedAsset(file.path,file.bytes);}));
 nativeCursor=new ClassicCursor(images[cursorMetadata.image],cursorMetadata);
 nativeConstruction=new ClassicConstruction(constructionMetadata,sprites);nativeResources=new ClassicResources(document.querySelector(".sc-resources"),document.querySelector(".sc-menu-label"),images,resourceMetadata);nativeHud=await ClassicHud.create(shell,images,hud,map);nativeEffects=new ClassicEffects(images,effects,effectPalette);nativeEcology=new ClassicEcology(images,ecology);resize();
 if(platform.open){game=await platform.open(map);if(actor>=game.players.length)throw Error("观看席位未参加本局");matchRaces=game.players.map(player=>player.race);selected=actor>=0?[game.owned(actor,races[game.players[viewActor].race].base)[0]?.id].filter(Boolean):[];sound.bind(game);center();}else reset();
 if(matchRaces.length>2)document.querySelector(".sc-race-options").hidden=true;
 window.starcraft={inspect,center};
 if(testing)Object.assign(window.starcraft,{reset,restore(state){game=BroodWarMatch.restore(map,state);selected=[];mode="select";buildMenu=null;revision="";groups.clear();releaseInput();sound?.bind(game);center();draw();},checkpoint(){return game.checkpoint();},advance(frames){game.advance(frames);draw();return game.frame;}});
 loading.hidden=true;shell.dataset.scReady="true";platform.ready?.();
 function animate(time){
  armBox(time);
  const ratio=Math.min(2,window.devicePixelRatio||1);if(canvas.width!==Math.round(battleWidth*ratio)||canvas.height!==Math.round(battleHeight*ratio))resize();
  if(lastAnimation)updateCamera(Math.min(100,time-lastAnimation));
  lastAnimation=time;
  if(platform.tick){const next=platform.tick(time);if(next)game=next;}
  else if(!testing&&!document.hidden){
   if(lastTime)accumulated+=Math.min(250,time-lastTime);
   for(let steps=0;steps<6&&accumulated>=tickMillis;steps++){game.advance(1);accumulated-=tickMillis;}
   lastTime=time;
  }
  draw();updateCursor(time);requestAnimationFrame(animate);
 }
 requestAnimationFrame(animate);
}catch(error){loading.textContent=error.message;errors.push(error.stack);shell.dataset.scError="true";platform.error?.(error.message);}
