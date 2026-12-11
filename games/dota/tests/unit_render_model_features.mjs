import {readFile}from "node:fs/promises";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url)),require=createRequire(path.join(root,"web/package.json")),module=require("mdx-m3-viewer/dist/cjs/parsers/mdlx/model.js"),Model=module.default??module,body=await readFile(process.argv[2]),model=new Model();
model.load(body.buffer.slice(body.byteOffset,body.byteOffset+body.byteLength));
const node=value=>({name:value.name,objectId:value.objectId,parentId:value.parentId,flags:value.flags,emissionRate:value.emissionRate,lifeSpan:value.lifeSpan,squirt:value.squirt,textureId:value.textureId,materialId:value.materialId,textureSlot:value.textureSlot,animations:(value.animations??[]).map(animation=>({name:animation.name,interpolationType:animation.interpolationType,globalSequenceId:animation.globalSequenceId,frames:Array.from(animation.frames),values:animation.values.map(entry=>Array.from(entry))}))});
console.log(JSON.stringify({sequences:model.sequences.map(sequence=>({name:sequence.name,interval:Array.from(sequence.interval),nonLooping:sequence.nonLooping})),geosets:model.geosets.length,particleEmitters2:model.particleEmitters2.map(node),ribbonEmitters:model.ribbonEmitters.map(node),attachments:model.attachments.map(attachment=>({name:attachment.name,path:attachment.path,objectId:attachment.objectId})),eventObjects:model.eventObjects.map(event=>({name:event.name,objectId:event.objectId,globalSequenceId:event.globalSequenceId,tracks:Array.from(event.tracks)})),textures:model.textures.map(texture=>({path:texture.path,replaceableId:texture.replaceableId})),globalSequences:Array.from(model.globalSequences)}));
