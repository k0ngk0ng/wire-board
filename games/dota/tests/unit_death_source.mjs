import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createRequire}from "node:module";
import {createHash}from "node:crypto";
import {fileURLToPath}from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url)),out=new URL("../../../.local/dota/validation/unit-death/",import.meta.url);await mkdir(out,{recursive:true});
const require=createRequire(path.join(root,"web/package.json")),module=require("mdx-m3-viewer/dist/cjs/parsers/mdlx/model.js"),Model=module.default??module,base=path.join(root,".local/dota/assets"),manifest=JSON.parse(await readFile(path.join(base,"manifest.json"))),data=JSON.parse(await readFile(path.join(base,"combat.json"))),models=new Map(),units=[];
const entries=[...Object.entries(data.heroes).map(([key,definition])=>({kind:"hero",key,definition})),...Object.entries(data.creeps).flatMap(([team,roles])=>Object.entries(roles).map(([role,definition])=>({kind:"creep",key:team+":"+role,definition})))];
for(const {kind,key,definition}of entries){
 const modelPath=definition.model.toLowerCase().replaceAll("/","\\"),entry=manifest.assets[modelPath];assert(entry,modelPath);let source=models.get(modelPath);
 if(!source){const bytes=await readFile(path.join(base,entry.file));assert.equal(createHash("sha256").update(bytes).digest("hex"),entry.sha256);const model=new Model();model.load(bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength));source={sha256:entry.sha256,archive:entry.source,sequences:model.sequences.map((sequence,index)=>({index,name:sequence.name,beginMs:sequence.interval[0],endMs:sequence.interval[1],durationMs:sequence.interval[1]-sequence.interval[0],nonLooping:Boolean(sequence.nonLooping)})),events:model.eventObjects.map(node=>({name:node.name,globalSequenceId:node.globalSequenceId,tracks:Array.from(node.tracks)})),particleEmitters2:model.particleEmitters2.length,ribbonEmitters:model.ribbonEmitters.length,attachments:model.attachments.filter(node=>node.path.trim()).map(node=>({name:node.name,path:node.path}))};models.set(modelPath,source);}
 units.push({kind,key,id:definition.id,model:modelPath,deathMs:definition.deathMs,animationProperties:definition.animationProperties??[],deathSequences:source.sequences.filter(sequence=>/^(?:death|decay|dissipate)\b/i.test(sequence.name))});
}
assert(units.filter(unit=>unit.kind==="hero").every(unit=>unit.deathSequences.some(sequence=>/^death\b/i.test(sequence.name))));assert(units.filter(unit=>unit.kind==="creep").every(unit=>unit.deathSequences.some(sequence=>/^death\b/i.test(sequence.name))));
const report={passed:true,scope:"Authenticated original MDX death/decay/dissipate sequence and model-event metadata for currently registered heroes and lane creeps; native removal scheduling is separately sourced by core owner",nativeRuntimeObserved:false,units,models:Object.fromEntries(models)};await writeFile(new URL("source.json",out),JSON.stringify(report,null,2)+"\n");console.log(JSON.stringify({passed:true,units:units.length,models:models.size,examples:units.filter(unit=>unit.key==="sniper"||unit.key==="axe"||unit.kind==="creep")}));
