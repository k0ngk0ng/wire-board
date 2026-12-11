import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {createRequire}from "node:module";
import {fileURLToPath,pathToFileURL}from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url)),out=new URL("../../../.local/dota/validation/razor/model-attachments/",import.meta.url);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Original h092 MDX nested36BlueMissile graph, native transform/visibility/clocks and bounded lifecycle; real GPU proof remains Razor browser",nativeRuntimeObserved:false,cases:[]};
try{
 const require=createRequire(path.join(root,"web/package.json")),bundle=await require("esbuild").build({stdin:{contents:'export{NativeModels,nativeModelTree}from"./games/dota/web/model.mjs";export{BattleEffects}from"./games/dota/web/battle-effects.mjs";export*as THREE from"three";',resolveDir:root},bundle:true,platform:"node",format:"esm",write:false,nodePaths:[path.join(root,"web/node_modules")]});
 await writeFile(new URL("runtime.mjs",out),bundle.outputFiles[0].contents);
 const module=await import(pathToFileURL(fileURLToPath(new URL("runtime.mjs",out))).href+"?test="+Date.now());
 assert.equal(typeof module.nativeModelTree,"function","Native model trees must expose original nested instances for renderer/particle isolation");
 const manifest=JSON.parse(await readFile(path.join(root,".local/dota/assets/manifest.json"))),assets={bytes:new Map(),unresolved:new Set(),image(){return {width:64,height:64};}};
 for(const [key,entry]of Object.entries(manifest.assets))assets.bytes.set(key,await readFile(path.join(root,".local/dota/assets",entry.file)));
 const factory=new module.NativeModels(assets),parent=factory.create("war3mapimported\\razor's_plasma_field_fx.mdx",0);
 assert(parent);assert.equal(parent.source.model.attachments.length,36);assert.equal(parent.source.model.geosets.length,0);assert.equal(parent.source.model.particleEmitters2.length,0);
 assert.equal(parent.nativeAttachments.length,36);assert.equal(module.nativeModelTree(parent).length,37);
 assert(parent.nativeAttachments.every(entry=>entry.instance.source.path==="war3mapimported\\bluemissile.mdx"));
 assert.equal(new Set(parent.nativeAttachments.map(entry=>entry.instance.skeleton)).size,36);report.cases.push("source-only-parent36-original-mdl-references-canonical-mdx-independent-child-skeletons");
 parent.position.set(100,200,65);parent.rotation.z=Math.PI/4;parent.scale.setScalar(2);parent.elapsed=100;parent.updateAnimation(0);let moved=0;
 for(const entry of parent.nativeAttachments){const pivot=parent.source.model.pivotPoints[entry.definition.objectId]??[0,0,0],expected=entry.instance.position.clone().fromArray(pivot).applyMatrix4(entry.bone.matrixWorld),actual=entry.instance.getWorldPosition(entry.instance.position.clone());assert.deepEqual(actual.toArray().map(value=>Math.round(value*1000000)),expected.toArray().map(value=>Math.round(value*1000000)));}
 const previous=parent.nativeAttachments.map(entry=>entry.instance.getWorldPosition(entry.instance.position.clone()).toArray().map(value=>Math.round(value*1000)));
 parent.elapsed=1000;parent.updateAnimation(0);for(let index=0;index<36;index++){const current=parent.nativeAttachments[index].instance.getWorldPosition(parent.position.clone()).toArray().map(value=>Math.round(value*1000));if(JSON.stringify(current)!==JSON.stringify(previous[index]))moved++;}
 assert(moved>=35);report.cases.push("real-parent-bone-kgtr-kgrt-pivot-rotation-scale-world-matrices-move-original-ring");
 parent.nativeOpacityByte=128;parent.elapsed=2999;parent.updateAnimation(0);assert(parent.nativeAttachments.every(entry=>entry.instance.visible&&entry.instance.nativeOpacityByte===128));
 parent.elapsed=3000;parent.updateAnimation(0);assert(parent.nativeAttachments.every(entry=>!entry.instance.visible));
 parent.elapsed=3334;parent.updateAnimation(0);assert(parent.nativeAttachments.every(entry=>entry.instance.visible&&entry.instance.nativeAttachmentAgeMs===0));
 report.cases.push("source-katv3333-off-exact-and-adjacent-ms-loop-reappearance-no-artificial-birth-loop");
 const capture=()=>module.nativeModelTree(parent).map(instance=>({path:instance.source.path,sequence:instance.sequenceIndex,elapsed:Math.round(instance.elapsed),visible:instance.visible,world:instance.getWorldPosition(instance.position.clone()).toArray().map(value=>Math.round(value*1000))}));
 parent.elapsed=1500;parent.updateAnimation(0);const snapshot=capture();parent.elapsed=2000;parent.updateAnimation(0);parent.elapsed=1500;parent.updateAnimation(0);assert.deepEqual(capture(),snapshot);
 const source=factory.load("war3mapimported\\razor's_plasma_field_fx.mdx"),original=source.model.attachments[0].path;source.model.attachments[0].path=source.path;const cyclic=factory.create(source.path,0);source.model.attachments[0].path=original;assert.equal(cyclic.nativeAttachments.length,35);assert(factory.attachmentErrors.size>0);assert(module.nativeModelTree(cyclic).length<100);
 report.cases.push("pure-parent-clock-rewind-reproduces-child-world-poses-and-cycle-guard-is-bounded");
 const {THREE,BattleEffects}=module,scene=new THREE.Scene(),camera=new THREE.PerspectiveCamera(45,1,1,10000),geometry=new THREE.BufferGeometry(),pool=[];geometry.setAttribute("position",new THREE.Float32BufferAttribute([0,0,0],3));camera.position.set(0,-1000,700);camera.up.set(0,0,1);camera.lookAt(0,0,0);camera.updateMatrixWorld();const world={assets,models:factory,scene,camera,frame:0,height(){return 0;},terrain:{surfaceMesh:{geometry}}},effects=new BattleEffects(world,{},(name,team)=>{const instance=pool.pop()??factory.create(name,team);scene.add(instance);return instance;},instance=>{instance.removeFromParent();pool.push(instance);});
 const running=effects.spawn(source.path,0,/^stand\b/i,false);assert.equal(effects.emitters.active.size,36);running.elapsed=500;running.updateAnimation(0,camera);effects.emitters.update(50);assert(effects.emitters.particles.length>0);running.nativeEmitterHistory=[{elapsedMs:0,x:0,y:0,height:0,facingMilliRadians:0}];effects.release(running);assert.equal(effects.emitters.active.size,0);effects.emitters.update(10000);assert.equal(effects.emitters.states.size,0);assert.equal(effects.emitters.particles.length,0);
 const reused=effects.spawn(source.path,0,/^stand\b/i,false);assert.equal(reused,running);assert.equal(reused.nativeEmitterHistory,undefined);assert(reused.nativeAttachments.every(entry=>entry.instance.nativeAttachmentAgeMs===0&&entry.instance.visible));assert.equal(effects.emitters.active.size,36);effects.release(reused);effects.emitters.reset();assert.equal(effects.emitters.active.size,0);assert.equal(effects.emitters.states.size,0);report.cases.push("original-child-particle-bind-release-native-lifetime-and-parent-pool-reuse-with-no-stale-motion-history");
 assert.equal(assets.unresolved.size,0,[...assets.unresolved]);report.passed=true;
}finally{await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
