import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import {ModelSoundEvents}from "../web/model-sounds.mjs";

const require=createRequire(new URL("../../../web/package.json",import.meta.url)),Model=require("mdx-m3-viewer/dist/cjs/parsers/mdlx/model.js").default;
const base=new URL("../../../.local/dota/",import.meta.url),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),data=JSON.parse(await readFile(new URL("assets/combat.json",base)));
const output=new URL("validation/hero-kits/audio/",base);await mkdir(output,{recursive:true});
const report={passed:false,cases:[]},played=[];
await writeFile(new URL("timing.json",output),JSON.stringify(report));
const events=new ModelSoundEvents(data.modelSounds,(key,event)=>played.push({key,...event}));
async function instance(path,sequence){
 const model=new Model();model.load(await readFile(new URL("assets/"+manifest.assets[path].file,base)));
 const sequenceIndex=model.sequences.findIndex(value=>value.name.toLowerCase()===sequence.toLowerCase());assert(sequenceIndex>=0);
 return {source:{path,model},sequenceIndex,elapsed:0,effectOneShot:true};
}
try{
 const cast=await instance(data.abilities.AHtb.castEffects[0].model,"Birth");
 events.sample(cast,"cast:10:weapon");assert.equal(played.at(-1).event,"MFRB");assert.equal(played.length,1);
 events.sample(cast,"cast:10:weapon");assert.equal(played.length,1);
 cast.elapsed=1500;events.sample(cast,"cast:10:weapon");assert.equal(played.length,1);
 cast.elapsed=3500;events.sample(cast,"cast:10:weapon");assert.equal(played.length,1);
 report.cases.push("original-cast-first-frame-no-duplicate-and-no-nonloop-repeat");
 const projectile=await instance(data.abilities.AHtb.projectile,"Stand");
 events.sample(projectile,"flight:10");assert.equal(played.length,1);
 projectile.sequenceIndex=projectile.source.model.sequences.findIndex(value=>value.name==="Death");projectile.elapsed=0;
 events.sample(projectile,"impact:20");assert.equal(played.at(-1).event,"ANFI");assert.equal(played.length,2);
 report.cases.push("foreign-sequence-exclusion-and-original-impact-event");
 const skeleton=await instance(data.heroes.skeletonKing.model,"Death");
 events.sample(skeleton,"unit:1:death:30");assert.equal(played.at(-1).event,"DSKE");assert.equal(played.length,3);
 report.cases.push("duplicate-native-skeleton-event-nodes-deduplicated");
 const restored=await instance(data.abilities.AHtb.castEffects[0].model,"Birth");restored.elapsed=1000;
 events.sample(restored,"cast:10:weapon",true);assert.equal(played.length,3);
 restored.elapsed=1200;events.sample(restored,"cast:10:weapon");assert.equal(played.length,3);
 restored.elapsed=0;events.sample(restored,"cast:50:weapon");assert.equal(played.length,4);
 report.cases.push("recovery-skips-history-and-pooled-model-gets-new-identity");
 const delayed=await instance(data.abilities.AHtb.castEffects[0].model,"Birth");
 delayed.source.model.eventObjects[0].tracks=new Uint32Array([delayed.source.model.sequences[delayed.sequenceIndex].interval[0]+100]);
 events.sample(delayed,"boundary");assert.equal(played.length,4);
 delayed.elapsed=99;events.sample(delayed,"boundary");assert.equal(played.length,4);
 delayed.elapsed=100;events.sample(delayed,"boundary");assert.equal(played.length,5);
 delayed.elapsed=101;events.sample(delayed,"boundary");assert.equal(played.length,5);
 report.cases.push("adjacent-integer-event-boundary");
 delayed.effectOneShot=false;delayed.source.model.sequences[delayed.sequenceIndex].nonLooping=0;
 delayed.elapsed=0;events.sample(delayed,"loop");
 delayed.elapsed=100;events.sample(delayed,"loop");assert.equal(played.length,6);
 delayed.elapsed=1600;events.sample(delayed,"loop");assert.equal(played.length,7);
 delayed.elapsed=1601;events.sample(delayed,"loop");assert.equal(played.length,7);
 report.cases.push("next-loop-cycle-at-exact-native-duration");
 const global=await instance(data.abilities.AHtb.castEffects[0].model,"Birth");
 global.source.model.globalSequences.push(200);global.source.model.eventObjects[0].globalSequenceId=global.source.model.globalSequences.length-1;global.source.model.eventObjects[0].tracks=new Uint32Array([100]);
 events.sample(global,"global");global.elapsed=100;events.sample(global,"global");global.elapsed=300;events.sample(global,"global");assert.equal(played.length,9);
 report.cases.push("native-global-event-track");
 report.passed=true;report.played=played;report.sourceManifest=fileURLToPath(new URL("assets/manifest.json",base));
}finally{await writeFile(new URL("timing.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
