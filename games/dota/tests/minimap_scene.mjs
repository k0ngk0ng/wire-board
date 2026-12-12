import * as THREE from "three";
import {DotaAssets}from "../web/assets.mjs";
import {DotaWorld}from "../web/world.mjs";
import {Battlefield}from "../web/battlefield.mjs";
import {DotaHUD}from "../web/hud.mjs";
import {DotaInput}from "../web/input.mjs";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {worldPoint}from "../shared/simulation-units.mjs";
import {fixed}from "../shared/navigation.mjs";

const errors=[],root=document.querySelector("main");window.addEventListener("error",event=>errors.push(event.error?.stack??event.message));window.addEventListener("unhandledrejection",event=>errors.push(String(event.reason)));
try{
 const manifest=await(await fetch("/manifest.json")).json(),assets=new DotaAssets(manifest);await assets.prepare();
 const fontBody=assets.bytes.get("fonts\\nim_____.ttf");if(fontBody){const font=new FontFace("Warcraft",fontBody);await font.load();document.fonts.add(font);}
 const scene=await(await fetch("/scene.json")).json(),data=await(await fetch("/combat.json")).json(),world=new DotaWorld(root.querySelector(".dota-world"),assets,scene);await world.load(await(await fetch("/scene.w3x")).arrayBuffer());
 const hud=new DotaHUD(root,assets,{...scene.selection,commands:scene.commands}),field=new Battlefield(world,data,root);world.battle=field;await field.prepare();
 const match=new DotaMatch(new Uint8Array(assets.bytes.get("dota-pathing.bin")),data,"duel");
 for(const [actor,key]of [[0,"sven"],[1,"phantomAssassin"]]){match.apply({actor,type:"pick",arg:heroes.indexOf(key),sequence:1,frame:match.frame+1});match.advance();}match.advance();
 for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;
 Object.assign(match.hero(0),worldPoint(-960,832),{order:{type:"hold"},idleAggro:false});Object.assign(match.hero(1),worldPoint(6000,6000),{order:{type:"hold"},idleAggro:false});match.vision.update(match,true);
 world.cameraTarget=[-700,832];world.distance=1650;world.updateCamera();
 const commands=[],input=new DotaInput(root,world,{hover:()=>{},select:object=>world.setSelected(object),feedback:value=>errors.push(value),shortcut:()=>false,cancelTarget:()=>{},targetRequested:()=>false,move:(point,time,object,attack)=>commands.push({point,time,object:object?.battleId??null,attack})});
 const sync=()=>{field.lastFrame=-1;field.sync(match,0);field.fog.update(match,0);field.drawBars();};sync();world.setSelected(world.hero);world.selectPortrait(world.hero);
 const baseline=match.checkpoint();root.querySelector(".dota-loading").hidden=true;world.beforeFrame=elapsed=>input.update(elapsed);world.onFrame=()=>{field.drawBars();};
 const mapImage=assets.image("war3mapmap.blp"),base=document.createElement("canvas"),composite=document.createElement("canvas");base.width=base.height=composite.width=composite.height=256;const baseContext=base.getContext("2d"),compositeContext=composite.getContext("2d");baseContext.drawImage(mapImage,0,0,256,256);const original=baseContext.getImageData(0,0,256,256).data;
 const compose=()=>{compositeContext.clearRect(0,0,256,256);compositeContext.drawImage(base,0,0);compositeContext.drawImage(field.minimap,0,0,256,256);return compositeContext.getImageData(0,0,256,256).data;};
 const inspect=()=>({phase:match.phase,checksum:match.checksum(),cameraRevision:world.cameraRevision,cameraTarget:[...world.cameraTarget],cameraTargetFixed:world.cameraTarget.map(value=>Math.round(value*fixed)),distanceMilli:Math.round(world.distance*1000),layout:{logical:[world.frameWidth,world.frameHeight],backing:[world.canvas.width,world.canvas.height],viewport:[...world.layout.viewport],leftFixed:world.layout.leftFixed,topFixed:world.layout.topFixed,scaleMillionths:Math.round(world.layout.scale*1000000)},minimap:field.minimapView?.inspect()??null,originalMap:{path:"war3mapmap.blp",sha256:manifest.assets["war3mapmap.blp"].sha256,width:mapImage.width,height:mapImage.height},fogMetadata:data.vision.fogColors,maskedAreasPartiallyVisible:data.vision.maskedAreasPartiallyVisible,commands:[...commands],errors:[...errors,...world.errors,...field.visuals.emitters.errors]});
 window.minimapTest={
  panWork:()=>{
   const report={samples:0,visible:0,changed:0,redundant:0,fogBuilds:0,checks:0,panUs:0};
   const batches=[...world.models.staticBatches.values()],renderer=field.minimapView,prior=renderer.fog,seen=new Map();
   const from=[...world.cameraTarget],checksum=match.checksum(),planes=new THREE.Frustum(),projection=new THREE.Matrix4();
   const step=()=>{
    world.updateCamera();
    const start=performance.now();
    world.models.updateStatic(world.camera,world.cameraRevision,0,world.performance);
    renderer.draw(match,0);
    report.panUs+=Math.round((performance.now()-start)*1000);
    planes.setFromProjectionMatrix(projection.multiplyMatrices(world.camera.projectionMatrix,world.camera.matrixWorldInverse));
    for(const batch of batches){
     const placements=batch.placements.filter(item=>item.visible&&planes.intersectsSphere(item.nativeSphere));
     report.visible+=placements.length;
     for(const {mesh}of batch.meshes){
      const old=seen.get(mesh),version=mesh.instanceMatrix.version;
      if(mesh.count!==placements.length)throw Error("stale visible instance count");
      const copy=mesh.instanceMatrix.array;
      for(const [index,item]of placements.entries()){
       if(item.matrixWorld.elements.some((v,i)=>Math.fround(v)!==copy[index*16+i]))throw Error("stale visible instance matrix");
       report.checks++;
      }
      if(old&&version!==old.version){
       if(placements.every((p,i)=>old.placements[i]===p))report.redundant++;
       else report.changed++;
      }
      seen.set(mesh,{placements,version});
     }
    }
    report.samples++;
    return renderer.viewport.clippedMapFixed[0][0];
   };
   try{
    renderer.fog=function(...args){report.fogBuilds++;return prior.apply(this,args);};
    world.cameraTarget=[-1500,256];
    step();
    const terrain=[...world.doodads.values()].find(({instance})=>instance.visible&&planes.intersectsSphere(instance.nativeSphere));
    terrain.instance.visible=false;
    try{step();}finally{terrain.instance.visible=true;}
    step();
    report.fogBuilds=0;
    const first=step();
    for(let i=0;i<60;i++){world.cameraTarget[0]+=50;step();}
    report.viewportMoved=step()!==first;
    const scans=report.fogBuilds;
    renderer.draw(match,1);
    renderer.draw(match,0);
    const snapshot=match.vision.snapshot();
    match.vision.restore(snapshot);
    renderer.draw(match,0);
    report.invalidations=report.fogBuilds-scans;
    report.fogBuilds=scans;
    if(checksum!==match.checksum())throw Error("pan mutated match");
    return report;
   }finally{
    renderer.fog=prior;
    world.cameraTarget=from;
    world.updateCamera();
   }
  },
  inspect,
  render:()=>{const before=match.checksum();field.drawBars();return {before,after:match.checksum(),view:inspect()};},
  scenario:mode=>{match.restore(baseline);world.cameraTarget=[-700,832];world.distance=1650;world.updateCamera();if(mode==="picking")match.phase="picking";if(["unseen","visible","memory"].includes(mode)){match.vision.visible[0].fill(mode==="visible"?1:0);match.vision.explored[0].fill(mode==="unseen"?0:1);match.vision.cached=null;}sync();return inspect();},
  camera:(x,y)=>{world.cameraTarget=[x,y];world.updateCamera();sync();return inspect();},
  zoom:factor=>{world.zoomAt(800,450,factor);sync();return inspect();},
  projectReference:()=>{const definition=field.minimapView?.inspect()?.viewport;if(!definition)return null;let maximum=0;const alpha=[];const context=hud.canvas.getContext("2d");for(let index=0;index<definition.screenFixed.length;index++){const screen=definition.screenFixed[index],point=definition.worldFixed[index],projected=new THREE.Vector3(point[0]/fixed,point[1]/fixed,point[2]/fixed).project(world.camera),px=Math.round((projected.x+1)*world.frameWidth*128),py=Math.round((1-projected.y)*world.frameHeight*128);maximum=Math.max(maximum,Math.abs(px-screen[0]),Math.abs(py-screen[1]));const x=Math.min(hud.canvas.width-1,Math.max(0,Math.floor(screen[0]/256))),y=Math.min(hud.canvas.height-1,Math.max(0,Math.floor(screen[1]/256)));alpha.push(context.getImageData(x,y,1,1).data[3]);}return {maximumErrorFixed:maximum,hudAlphas:alpha,points:definition.screenFixed.length};},
  metrics:()=>{const painted=compose(),ratios=[],quadrants=[0,0,0,0];let identical=0,total=0;for(let y=8;y<248;y+=8)for(let x=8;x<248;x+=8){const offset=(y*256+x)*4,brightness=original[offset]+original[offset+1]+original[offset+2];if(brightness<120)continue;total++;if([0,1,2].every(channel=>painted[offset+channel]===original[offset+channel]))identical++;const ratio=Math.floor((painted[offset]+painted[offset+1]+painted[offset+2])*10000/brightness);ratios.push(ratio);if(ratio>=7400)quadrants[(y>=128?2:0)+(x>=128?1:0)]++;}return {minimumBrightnessBasisPoints:Math.min(...ratios),identical,total,quadrants};},
  image:()=>{compose();return composite.toDataURL("image/png");},
  originalImage:()=>base.toDataURL("image/png"),
  borderPixels:()=>{const renderer=field.minimapView;if(!renderer)return {pixels:0,missingModule:true};renderer.draw(match,0);const before=field.minimap.getContext("2d").getImageData(0,0,256,256).data;renderer.draw(match,0,{showViewport:false});const after=field.minimap.getContext("2d").getImageData(0,0,256,256).data;let pixels=0,maximum=0;for(let index=0;index<before.length;index+=4){const difference=Math.max(...[0,1,2].map(channel=>Math.abs(before[index+channel]-after[index+channel])));if(difference>8)pixels++;maximum=Math.max(maximum,difference);}renderer.draw(match,0);return {pixels,maximum};},
  enemy:flags=>{const enemy=match.hero(1);Object.assign(enemy,worldPoint(-832,832));enemy.invisible=Boolean(flags.invisible);enemy.nativeAbilities=flags.locust?["Aloc"]:[];enemy.skillState.phantomAssassin.blur.minimapHiddenForEnemies=Boolean(flags.blur);match.vision.visible[0].fill(flags.visible?1:0);match.vision.explored[0].fill(1);match.vision.cached=null;sync();if(flags.observer)field.minimapView?.draw(match,0,{observer:true});return {enemyId:enemy.id,rulesVisible:match.visibleTo(0,enemy),view:field.minimapView?.inspect()??null};},
  bench:count=>{const renderer=field.minimapView;if(!renderer)return null;for(let n=0;n<5;n++)renderer.draw(match,0);const begin=performance.now();for(let n=0;n<count;n++)renderer.draw(match,0);const elapsedUs=Math.round((performance.now()-begin)*1000);return {count,totalUs:elapsedUs,meanUs:Math.ceil(elapsedUs/count)};},
 };
 document.body.dataset.ready="true";
}catch(error){document.body.dataset.failed=String(error);throw error;}
