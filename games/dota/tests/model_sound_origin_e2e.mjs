import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createRequire}from "node:module";
import {ModelSoundEvents}from "../web/model-sounds.mjs";

const require=createRequire(new URL("../../../web/package.json",import.meta.url)),Model=require("mdx-m3-viewer/dist/cjs/parsers/mdlx/model.js").default,base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/silencer-audio/",base);await mkdir(output,{recursive:true});
const report={passed:false,scope:"Original MDX SND events retain caller-provided actual world origin through copied presentation events and recovery suppression",cases:[],nativeRuntimeObserved:false};
try{
 const data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),model=new Model(),path=data.abilities.AHtb.castEffects[0].model;model.load(await readFile(new URL("assets/"+manifest.assets[path].file,base)));const sequenceIndex=model.sequences.findIndex(value=>value.name==="Birth");assert(sequenceIndex>=0);const played=[],events=new ModelSoundEvents(data.modelSounds,(key,event)=>played.push({key,event})),instance={source:{path,model},sequenceIndex,elapsed:0,effectOneShot:true},origin={x:1200,y:-850,z:75};events.sample(instance,"cast:1",false,origin);assert.equal(played.length,1);assert.deepEqual(played[0].event.origin,{x:1200,y:-850,z:75});assert.notEqual(played[0].event.origin,origin);Object.assign(origin,{x:9000,y:8000,z:7000});assert.deepEqual(played[0].event.origin,{x:1200,y:-850,z:75});assert.equal(played[0].event.event,"MFRB");const binding=data.modelSounds.MFRB;assert.equal(binding.definition.Flags.includes("WANT3D"),true);assert(Number.parseInt(binding.definition.MinDistance)>0);assert(Number.parseInt(binding.definition.DistanceCutoff)>0);report.cases.push("original-snd-first-frame-and-source-distance-metadata-world-origin-copied-before-reused-vector-mutation");
 events.sample(instance,"cast:1",false,origin);assert.equal(played.length,1);instance.elapsed=1000;events.sample(instance,"restored:1",true,origin);assert.equal(played.length,1);instance.elapsed=0;events.sample(instance,"cast:2",false,origin);assert.equal(played.length,2);assert.deepEqual(played[1].event.origin,origin);assert.equal(played[1].event.token,"cast:2");assert.deepEqual(events.inspect().map(value=>value.origin),[{x:1200,y:-850,z:75},{x:9000,y:8000,z:7000}]);report.cases.push("deduplication-recovered-history-suppression-and-new-world-origin-new-playback-identity");const THREE=require("three"),level=new Model(),levelPath="abilities\\spells\\other\\levelup\\levelupcaster.mdx";
 level.load(await readFile(new URL("assets/"+manifest.assets[levelPath].file,base)));
 const eventNode=level.eventObjects.find(node=>node.name==="SNDXAHER");
 assert.equal(eventNode.objectId,13);
 const bone=new THREE.Bone(),parent=new THREE.Group();
 parent.position.set(976,-618,370);
 parent.scale.setScalar(1.25);
 parent.rotation.z=Math.PI/2;
 bone.position.set(32,-9,15);
 parent.add(bone);
 parent.updateMatrixWorld(true);
 const caster={source:{model:level},sequenceIndex:0,effectOneShot:true,elapsed:32,bones:{[eventNode.objectId]:bone}};
 events.sample(caster,"level:3",false,parent.position);
 assert.equal(played.length,2);
 caster.elapsed=33;
 events.sample(caster,"level:3",false,parent.position);
 const expected=bone.localToWorld(new THREE.Vector3().fromArray(level.pivotPoints[13]));
 const fixed=point=>[point.x,point.y,point.z].map(value=>Math.round(value*256));
 assert.equal(played.length,3);
 assert.notDeepEqual(fixed(expected),fixed(parent.position));
 assert.deepEqual(fixed(played[2].event.origin),fixed(expected));
 bone.position.set(0,0,0);parent.updateMatrixWorld(true);
 events.sample(caster,"level:3",false,parent.position);
 assert.equal(played.length,3);
 assert.deepEqual(fixed(played[2].event.origin),fixed(expected));
 report.cases.push("SNDXAHER-pivot-in-world-coordinates-at-33ms");
 report.passed=true;
}finally{await writeFile(new URL("model-origin.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
