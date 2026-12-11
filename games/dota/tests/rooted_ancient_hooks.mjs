import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url)),out=new URL("../../../.local/dota/validation/unit-death/rooted/",import.meta.url),temporary=new URL("tmp/",out);await mkdir(temporary,{recursive:true});
const require=createRequire(path.join(root,"web/package.json")),built=await require("esbuild").build({stdin:{contents:'export{NativeModels}from"./games/dota/web/model.mjs";export*as THREE from"three";',resolveDir:root},bundle:true,format:"esm",platform:"node",write:false,minify:true,legalComments:"none",nodePaths:[path.join(root,"web/node_modules")]});await writeFile(new URL("runtime.mjs",temporary),built.outputFiles[0].contents);
const {NativeModels,THREE}=await import(new URL("runtime.mjs",temporary)),base=new URL("../../../.local/dota/assets/",import.meta.url),manifest=JSON.parse(await readFile(new URL("manifest.json",base))),assets={bytes:new Map(),unresolved:new Set(),image(){return {width:64,height:64};}};
for(const [key,entry]of Object.entries(manifest.assets)){const bytes=await readFile(new URL(entry.file,base));assets.bytes.set(key,bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));}
const factory=new NativeModels(assets),report={passed:false,scope:"Actual NativeModels rooted static instances versus independent original-index CPU skinning from original MDX source, sequence start/global0; no native runtime observation",cases:[],nativeRuntimeObserved:false};
for(const name of ["ancientprotector","ancientofwar","ancientoflore","ancientofwind","ancientofwonder"])for(const profile of ["alternate","normal-capability"]){
 const expected=JSON.parse(await readFile(new URL("../../../.local/dota/validation/native-rooted-ancients/poses/"+name+"-canonical-start.json",import.meta.url))),model="buildings\\nightelf\\"+name+"\\"+name+".mdx",instance=factory.createStatic(model,0,{},undefined,profile==="alternate"?["alternate"]:[],true),reference=profile==="alternate"?expected.alternate:expected.normal;
 if(!instance?.nativeBuilding){report.cases.push({model,profile,passed:false,error:"Root capability with normal properties must retain its independent animated building instance"});continue;}
 instance.elapsed=0;instance.nativeGlobalElapsedMs=0;instance.updateAnimation(0);const point=new THREE.Vector3(),errors=[];let vertices=0,maximum=0;
 for(const mesh of reference.meshes){const binding=instance.bindings.find(value=>value.geosetIndex===mesh.index);if(!binding)continue;if(Boolean(binding.mesh.visible)!==mesh.visible)errors.push("visibility:"+mesh.index);if(!mesh.visible)continue;for(let index=0;index<mesh.vertices.length;index++){binding.mesh.getVertexPosition(index,point);const actual=point.toArray().map(value=>Math.round(value*1000)),target=mesh.vertices[index].map(value=>Math.round(value*1000));for(let axis=0;axis<3;axis++)maximum=Math.max(maximum,Math.abs(actual[axis]-target[axis]));vertices++;}}
 const sequence=instance.source.model.sequences[instance.sequenceIndex]?.name;instance.sequence(/^attack\b/i);const attack=instance.source.model.sequences[instance.sequenceIndex]?.name,propertiesMatch=/\balternate\b/i.test(attack)===(profile==="alternate");report.cases.push({model,profile,sequence,attack,expectedSequence:reference.sequence,vertices,maximumErrorMilliModelUnits:maximum,visibilityErrors:errors,passed:sequence===reference.sequence&&maximum<=1&&!errors.length&&propertiesMatch});
}
report.passed=report.cases.every(value=>value.passed);await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify(report));assert(report.passed);
