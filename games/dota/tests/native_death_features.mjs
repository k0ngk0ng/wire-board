import {readFile}from "node:fs/promises";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url)),require=createRequire(path.join(root,"web/package.json")),module=require("mdx-m3-viewer/dist/cjs/parsers/mdlx/model.js"),Model=module.default??module,body=await readFile(process.argv[2]),model=new Model();
model.load(body.buffer.slice(body.byteOffset,body.byteOffset+body.byteLength));
console.log(JSON.stringify(model.sequences.flatMap((sequence,index)=>/\b(death|decay|dissipate)\b/i.test(sequence.name)?[{index,name:sequence.name,beginMs:sequence.interval[0],endMs:sequence.interval[1],durationMs:sequence.interval[1]-sequence.interval[0],nonLooping:sequence.nonLooping}]:[])));
