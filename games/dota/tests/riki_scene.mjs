import * as THREE from "three";
import {DotaMatch} from "../shared/match.mjs";
import {isInvisible,detectedTo} from "../shared/detection.mjs";
import {isSilenced} from "../shared/silence.mjs";
import {blindMissBasisPoints} from "../shared/blind.mjs";
import {worldPoint} from "../shared/simulation-units.mjs";
import {fixed} from "../shared/navigation.mjs";
import {Battlefield} from "../web/battlefield.mjs";
import {OperationStream} from "../web/synchronization.mjs";
import {nativeModelTree} from "../web/model.mjs";
import {resourceDigest} from "../web/assets.mjs";

let field,world,stream,controlSequence=0,activeTowerId=0;
const controls=new Map(),prepare=Battlefield.prototype.prepare,installCheckpoint=OperationStream.prototype.installCheckpoint;
Battlefield.prototype.prepare=async function(){field=this;world=this.world;return prepare.call(this);};
OperationStream.prototype.installCheckpoint=function(value){stream=this;return installCheckpoint.call(this,value);};

function sync(){field.lastFrame=-1;stream.onChange(stream.state,stream.state);}
function arrange(layout){
  window.registeredEffects.arrange();
  const match=stream.state,hero=match.hero(0),target=match.hero(1);
  const targetX=layout==="backstab"?-860:layout==="blink"?-700:-450;
  Object.assign(hero,worldPoint(-960,832),{facing:0});
  Object.assign(target,worldPoint(targetX,832),{facing:0});
  activeTowerId=0;
  if(layout==="tower"){
    const tower=[...match.units.values()].find(unit=>unit.kind==="structure"&&unit.team!==hero.team&&match.blueprint(unit).role==="tower");
    if(!tower)throw Error("Original enemy tower missing from complete Match");
    tower.hp=tower.maxHp;activeTowerId=tower.id;
    const offset=[[650,0],[-650,0],[0,650],[0,-650]].find(([x,y])=>{hero.x=tower.x+x*fixed;hero.y=tower.y+y*fixed;match.unitBodies.invalidate();match.vision.update(match,true);return match.vision.stateAt(tower.team,hero.x,hero.y)===2;});
    if(!offset)throw Error("No original tower ordinary-vision fixture position");
    world.cameraTarget=[(tower.x+hero.x)/fixed/2,(tower.y+hero.y)/fixed/2];world.updateCamera();world.camera.updateMatrixWorld();
  }
  match.unitBodies.invalidate();match.vision.update(match,true);sync();
  for(const unit of [hero,target]){
    const object=field.dynamic.get(unit.id);
    if(!object)continue;
    object.x=object.goalX=unit.x/fixed;object.y=object.goalY=unit.y/fixed;
    object.instance.position.set(object.x,object.y,world.height(object.x,object.y)+object.flyHeight);
  }
  controls.clear();
  return state();
}
function clouds(){
  const match=stream.state,hero=match.hero(0);
  return [...match.units.values()].filter(unit=>unit.key==="e003"&&unit.hp>0).map(unit=>{
    const object=field.dynamic.get(unit.id),entry=hero.skillState?.riki?.smokes.find(value=>value.unit===unit.id),definition=match.blueprint(unit);
    return {id:unit.id,ownerActor:unit.ownerActor,team:unit.team,hp:unit.hp,model:object?.instance.source.path??null,nativeOpacityByte:unit.skillState.nativeOpacityByte,renderOpacityByte:object?.instance.nativeOpacityByte??null,scaleBasisPoints:match.stats(unit).modelScaleBasisPoints,renderScaleBasisPoints:object?Math.round(object.instance.scale.x/Number(definition.modelScale??1)*10000):null,sight:definition.sight,until:entry?.until??unit.expires,sequence:object?.instance.source.model.sequences[object.instance.sequenceIndex]?.name??null,geosets:object?.instance.bindings.length??0,particles2:object?.instance.source.model.particleEmitters2.length??0,x:unit.x,y:unit.y};
  }).sort((a,b)=>a.id-b.id);
}
function state(){
  const match=stream.state,hero=match.hero(0),target=match.hero(1),rank=hero.skills[3]?match.rank(hero,3):null,path=match.data.abilities.A0K9.castEffect.model;
  const effects=[...field.visuals.attachments.values(),...field.visuals.skillEffects.values(),...field.visuals.bursts].filter(value=>value.mesh?.source.path===path&&value.mesh.visible);
  return {frame:match.frame,eventId:match.eventId,hero:{id:hero.id,key:hero.key,skills:[...hero.skills],hp:hero.hp,mana:hero.mana,x:hero.x,y:hero.y,facing:hero.facing,order:hero.order,charges:hero.skillState?.nativeIntegers?.[828]??0,nativeAbility:rank?.nativeAbility??null,nativeMana:rank?.mana??null,disjointGeneration:hero.disjointGeneration??0,invisibility:structuredClone(hero.skillState?.riki?.invis??null),invisible:isInvisible(match,hero),silenced:isSilenced(match,hero),buffs:[...hero.skillState?.buffs??[]],agility:match.stats(hero).AGI},target:{id:target.id,hp:target.hp,x:target.x,y:target.y,facing:target.facing,silenced:isSilenced(match,target),blindBasisPoints:blindMissBasisPoints(match,target),slows:structuredClone(target.skillState?.slows??[])},clouds:clouds(),blinkModels:effects.map(value=>({model:path,positionFixed:value.mesh.position.toArray().map(value=>Math.round(value*fixed))})),events:match.events.slice(-200)};
}
function awaitSince(kind,after,slot){
  for(let n=0;n<=100;n++){
    const match=stream.state,source=match.hero(0).id;
    const event=match.events.find(value=>value.n>after&&value.kind===kind&&value.source===source&&(kind!=="cast"||value.skill===slot));
    if(event)return event;
    if(n<100)window.registeredEffects.step(1);
  }
  throw Error("Missing Riki event "+kind+" after "+after+"; "+JSON.stringify(trace()));
}
function hud(){
  return [...document.querySelectorAll('[data-command^="cast-"]')].map(button=>{
    const rect=button.getBoundingClientRect();
    const title=button.dataset.tooltipTitle,label=button.getAttribute("aria-label");
    if(button.hasAttribute("title")||!label||title?.split("\n")[0]!==label)throw Error("Invalid command tooltip on "+button.dataset.command);
    return {slot:Number(button.dataset.command.slice(5)),title,passive:button.dataset.passive==="true",disabled:button.disabled,cell:[Number(button.style.gridRowStart),Number(button.style.gridColumnStart)],countLabels:[...button.querySelectorAll(".dota-command-count")].map(value=>value.textContent),square:Math.round(rect.width*1000)===Math.round(rect.height*1000),insideViewport:Math.round(rect.left)>=0&&Math.round(rect.top)>=0&&Math.round(rect.right)<=innerWidth&&Math.round(rect.bottom)<=innerHeight,widthMilliPixels:Math.round(rect.width*1000),heightMilliPixels:Math.round(rect.height*1000)};
  }).sort((a,b)=>a.slot-b.slot);
}
function icon(command,path){
  const canvas=document.querySelector('[data-command="'+command+'"] canvas');
  if(!canvas)throw Error("Missing original icon canvas "+command);
  const source=world.assets.image(path),expected=document.createElement("canvas");
  expected.width=source.width;expected.height=source.height;expected.getContext("2d").drawImage(source,0,0);
  if(canvas.width!==expected.width||canvas.height!==expected.height)throw Error("Original icon dimensions differ");
  const actual=canvas.getContext("2d").getImageData(0,0,canvas.width,canvas.height).data,original=expected.getContext("2d").getImageData(0,0,expected.width,expected.height).data;
  let mismatchedChannels=0,paintedPixels=0;
  for(let n=0;n<actual.length;n++)if(actual[n]!==original[n])mismatchedChannels++;
  for(let n=3;n<actual.length;n+=4)if(actual[n]>0)paintedPixels++;
  return {command,path,width:canvas.width,height:canvas.height,mismatchedChannels,paintedPixels};
}
function rawPixels(objects){
  const renderer=world.renderer,emitters=field.visuals.emitters,instances=objects.map(value=>value.instance),selected=new Set(instances.flatMap(value=>nativeModelTree(value)));
  const viewport=renderer.getViewport(new THREE.Vector4()),scissor=renderer.getScissor(new THREE.Vector4()),scissorTest=renderer.getScissorTest(),previous=renderer.getRenderTarget();
  const target=new THREE.WebGLRenderTarget(world.canvas.width,world.canvas.height),particles=emitters.particles,states=emitters.states,visible=instances.map(value=>value.visible);
  const capture=()=>{
    const buffer=new Uint8Array(target.width*target.height*4);
    renderer.setRenderTarget(target);renderer.setViewport(0,0,target.width,target.height);renderer.setScissorTest(false);renderer.clear();renderer.render(world.scene,world.camera);renderer.readRenderTargetPixels(target,0,0,target.width,target.height,buffer);
    return buffer;
  };
  try{
    const present=capture();
    for(const instance of instances)instance.visible=false;
    emitters.particles=particles.filter(value=>!selected.has(value.record.state.instance));
    emitters.states=new Set([...states].filter(value=>!selected.has(value.instance)));emitters.draw();
    const absent=capture();
    let pixels=0,maximum=0;
    for(let n=0;n<present.length;n+=4){const difference=Math.max(Math.abs(present[n]-absent[n]),Math.abs(present[n+1]-absent[n+1]),Math.abs(present[n+2]-absent[n+2]));if(difference>8)pixels++;maximum=Math.max(maximum,difference);}
    return {pixels,maximum,width:target.width,height:target.height,roots:objects.length,models:objects.map(value=>({id:value.battleId,model:value.instance.source.path,nativeOpacityByte:value.instance.nativeOpacityByte,geosets:value.instance.bindings.length}))};
  }finally{
    for(const [index,instance]of instances.entries())instance.visible=visible[index];
    emitters.particles=particles;emitters.states=states;emitters.draw();renderer.setRenderTarget(previous);renderer.setViewport(viewport);renderer.setScissor(scissor);renderer.setScissorTest(scissorTest);target.dispose();
  }
}
async function cloudPixels(){
  let result;
  for(let n=0;n<12;n++){
    await new Promise(resolve=>requestAnimationFrame(resolve));
    const objects=clouds().map(value=>field.dynamic.get(value.id)).filter(value=>value?.instance.visible);
    if(!objects.length)throw Error("Missing original raw Cloud unit at frame "+stream.state.frame);
    result=rawPixels(objects);
    if(result.pixels>=4&&result.maximum>12)return {...result,frame:stream.state.frame};
  }
  return {...result,frame:stream.state.frame};
}
async function heroPixels(){
  await new Promise(resolve=>requestAnimationFrame(resolve));
  const object=field.dynamic.get(stream.state.hero(0).id);
  if(!object?.instance.visible)throw Error("Detected invisible Riki has no visible original model");
  return rawPixels([object]);
}
function towerView(){
  const match=stream.state,tower=match.units.get(activeTowerId),hero=match.hero(0);
  if(!tower)throw Error("Original tower fixture is not active");
  const definition=match.blueprint(tower),camera=[(tower.x+hero.x)/fixed/2,(tower.y+hero.y)/fixed/2];
  stream.installCheckpoint({...checkpointPacket(match.checkpoint()),actor:1});sync();world.cameraTarget=camera;world.updateCamera();world.camera.updateMatrixWorld();sync();
  const restored=stream.state,unit=restored.hero(0),object=field.dynamic.get(unit.id);
  return {tower:tower.id,originalType:definition.type,nativeAbilityIds:definition.nativeAbilityIds,trueSightRadius:definition.trueSightRadius,invisible:isInvisible(restored,unit),detected:detectedTo(restored,tower.team,unit),visible:restored.visibleTo(tower.team,unit),renderedRiki:Boolean(object?.instance.visible),observerActor:stream.actor,towerTeam:tower.team,distanceWorld:650,eyeSource:definition.trueSightEffect??null};
}
function saveNoCastControl(){const token=++controlSequence;controls.set(token,{state:stream.state.checkpoint(),playerTeams:[...stream.state.playerTeams]});return token;}
function checkpointDigest(checkpoint){
  const body=JSON.stringify(checkpoint,(_,value)=>!value||typeof value!=="object"||Array.isArray(value)?value:Object.fromEntries(Object.keys(value).sort().map(key=>[key,value[key]])));
  return resourceDigest(new TextEncoder().encode(body));
}
function checkpointPacket(checkpoint){return {actor:stream.actor,token:"",mode:"duel",tickMs:50,identity:stream.identity,state:checkpoint};}
function cloudInstances(){return clouds().map(value=>({id:value.id,instance:field.dynamic.get(value.id).instance.uuid,bound:field.visuals.emitters.active.has(field.dynamic.get(value.id).instance)}));}
async function replay(slot){
  const original=stream.state,checkpoint=JSON.parse(JSON.stringify(original.checkpoint())),before=original.checksum(),instancesBefore=cloudInstances();
  const originalSha256=[await checkpointDigest(checkpoint)];
  stream.installCheckpoint(checkpointPacket(checkpoint));sync();
  const restored=stream.state.checksum(),instancesRestored=cloudInstances(),restoredSha256=[await checkpointDigest(stream.state.checkpoint())],expected=[],actual=[];
  for(let n=0;n<5;n++){
    original.advance();window.registeredEffects.step(1);expected.push(original.checksum());actual.push(stream.state.checksum());
    originalSha256.push(await checkpointDigest(original.checkpoint()));restoredSha256.push(await checkpointDigest(stream.state.checkpoint()));
  }
  return {route:"production OperationStream.installCheckpoint and client onChange/Battlefield.sync, without artificial view/effect resets",slot,before,restored,instancesBefore,instancesRestored,expected,actual,originalSha256,restoredSha256,afterFrame:stream.state.frame};
}
async function persistForRefresh(){
  const checkpoint=stream.state.checkpoint(),saved={packet:checkpointPacket(checkpoint),camera:[...world.cameraTarget],checkpointSha256:await checkpointDigest(checkpoint),sceneUuid:world.scene.uuid,frame:stream.state.frame};
  sessionStorage.setItem("dota-riki-cold-checkpoint",JSON.stringify(saved));
  return {checkpointSha256:saved.checkpointSha256,sceneUuid:saved.sceneUuid,frame:saved.frame};
}
async function restoreColdCheckpoint(){
  const saved=JSON.parse(sessionStorage.getItem("dota-riki-cold-checkpoint"));
  if(!saved?.packet)throw Error("Missing saved active-Cloud checkpoint for new World restoration");
  stream.installCheckpoint(saved.packet);sync();world.cameraTarget=saved.camera;world.updateCamera();world.camera.updateMatrixWorld();sync();
  return {route:"fresh page and World through production installCheckpoint/onChange",checkpointSha256:await checkpointDigest(stream.state.checkpoint()),sceneUuid:world.scene.uuid,frame:stream.state.frame,clouds:clouds(),instances:cloudInstances()};
}
function noCastMana(token,frames){
  const saved=controls.get(token);
  if(!saved)throw Error("Missing zero-charge no-cast control checkpoint");
  const control=new DotaMatch(stream.grid,stream.data,"duel",{playerTeams:saved.playerTeams});control.restore(saved.state);control.advance(frames);
  return control.hero(0).mana;
}
function trace(){return {...window.registeredEffects.trace(),inputPointers:window.dota.inspect().input.pointers,layout:window.dota.inspectLayout(),frame:stream.state.frame};}
function renderer(){const gl=world.renderer.getContext(),extension=gl.getExtension("WEBGL_debug_renderer_info");return {threeRevision:THREE.REVISION,vendor:extension?gl.getParameter(extension.UNMASKED_VENDOR_WEBGL):gl.getParameter(gl.VENDOR),renderer:extension?gl.getParameter(extension.UNMASKED_RENDERER_WEBGL):gl.getParameter(gl.RENDERER),version:gl.getParameter(gl.VERSION)};}

window.rikiBrowser={arrange,state,awaitSince,hud,icon,cloudPixels,heroPixels,towerView,replay,persistForRefresh,restoreColdCheckpoint,saveNoCastControl,noCastMana,trace,renderer};
await import("./registered_hero_effects_scene.mjs");
