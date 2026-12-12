import assert from "node:assert/strict";
import {createRequire,registerHooks}from "node:module";
import {pathToFileURL}from "node:url";

const require=createRequire(new URL("../../../web/package.json",import.meta.url));
async function loadBattlefield(){
 const resolution=registerHooks({resolve(specifier,context,next){
  try{return next(specifier,context);}
  catch(error){
   if(error.code!=="ERR_MODULE_NOT_FOUND"||specifier.startsWith("."))throw error;
   return {url:pathToFileURL(require.resolve(specifier)).href,shortCircuit:true};
  }
 }});
 try{
  const {Battlefield}=await import("../web/battlefield.mjs");
  const {CooldownOverlay}=await import("../web/cooldown-overlay.mjs");
  return {Battlefield,CooldownOverlay};
 }finally{resolution.deregister();}
}

export async function verifyVisageMotion(match,unit){
 const {Battlefield,CooldownOverlay}=await loadBattlefield(),before=match.checksum(),owner=unit.ownerActor,definition=match.blueprint(unit);
 const result={scope:"Real Match, Battlefield.sync/animate, isolated animation sink",unit:unit.key,frame:match.frame,checks:[]};
 const overlay=Object.create(CooldownOverlay.prototype);
 overlay.windows=new Map();
 overlay.update(match,unit,match.ownedAbilities(owner,unit.id));
 result.cooldown=overlay.windows.get("owned:0");
 assert(result.cooldown?.known);
 assert.equal(result.cooldown.durationMs,26000);
 assert.equal(result.cooldown.beginFrame,unit.skillState.familiar.stone.begin);
 assert.equal(result.cooldown.remainingFrames,unit.skillState.familiar.cooldown-match.frame);
 const sample=(name,override,expected)=>{
  const body={...unit,animationOverride:override},units=new Map([[body.id,body]]);
  const scene=Object.create(match);scene.units=units;
  const world={cameraTarget:[unit.x/256,unit.y/256],hero:{unit:match.hero(owner)},distance:2100,camera:{aspect:1},doodads:new Map(),objects:[],
   frameWidth:1280,frameHeight:960,project:()=>[640,480],height:()=>0};
  const noop=()=>{};
  const sequences=Object.keys(definition.nativeSequences).map(name=>({name}));
  const instance={position:{set:noop},scale:{setScalar:noop},rotation:{},visible:true,source:{model:{sequences,extent:{min:[-16,-16,0],max:[16,16,80]}}},
   alternate:false,sequenceIndex:0,elapsed:0,
   sequence(pattern){const found=sequences.findIndex(entry=>pattern.test(entry.name)&&this.alternate===/\balternate\b/.test(entry.name));if(found>=0)this.sequenceIndex=found;},
   updateAnimation(elapsed){this.elapsed+=elapsed;}
  };
  const object={model:definition.model,fields:{},instance};
  const field=Object.create(Battlefield.prototype);
  Object.assign(field,{world,data:{},round:match.round,match:scene,unitMap:units,lastFrame:-1,dynamic:new Map([[body.id,object]]),static:new Map(),ground:new Map(),
   treeEffects:new Map(),fog:{update:noop},visuals:{bindModel:noop,unbindModel:noop,sampleSounds:noop,sync:noop,animate:noop},drawBars:noop});
  field.sync(scene,owner);
  const start=instance.elapsed;
  field.animate(50);
  const elapsedUs=Math.round((instance.elapsed-start)*1000);
  assert.equal(elapsedUs,50*expected,"Familiar animation clock "+name);
  result.checks.push({name,elapsedUs,sequence:sequences[instance.sequenceIndex].name});
 };
 const movement=unit.animationOverride;
 sample("active",movement,unit.skillState.nativeTimeScaleMilli);
 sample("unmarked",{...movement,whilePaused:false},0);
 sample("none",null,0);
 sample("not started",{...movement,begin:match.frame+1,until:match.frame+2},0);
 sample("last active",{...movement,until:match.frame+1},unit.skillState.nativeTimeScaleMilli);
 sample("expiry",{...movement,until:match.frame},0);
 assert.equal(match.checksum(),before);
 return result;
}
