import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {spawnSync} from "node:child_process";
import {fileURLToPath} from "node:url";
import {createHash} from "node:crypto";

const root=fileURLToPath(new URL("../../../",import.meta.url)),out=root+".local/starcraft/validation/cursors/",report={passed:false,cases:[],errors:[]};await mkdir(out,{recursive:true});
try{
 const compiled=spawnSync("python3",["-B","games/starcraft/build/cursor_graphics.py","--check"],{cwd:root,encoding:"utf8"});assert.equal(compiled.status,0,compiled.stdout+compiled.stderr);
 const folder=root+".local/starcraft/layers/cursors/",data=JSON.parse(await readFile(folder+"cursors.json")),manifest=JSON.parse(await readFile(folder+"manifest.json"));assert.equal(data.frames.arrow.length,5);assert.equal(data.frames.mag_g.length,14);assert.equal(data.frames.targ_r.length,2);for(const direction of ["b","l","r","t","bl","br","tl","tr"])assert.equal(data.frames["scroll_"+direction].length,2);
 for(const sequence of Object.values(data.frames))for(const frame of sequence){assert.equal(frame.hotspotX,32);assert.equal(frame.hotspotY,32);assert.equal(frame.width,64);assert.equal(frame.height,64);}
 for(const file of manifest.files){const bytes=await readFile(folder+file.path);assert.equal(bytes.length,file.bytes);assert.equal(createHash("sha256").update(bytes).digest("hex"),file.sha256);}
 report.cases.push({name:"ordinary-source-cursor-pixels-hotspots-and-frame-sequences",passed:true});report.passed=true;
}catch(error){report.errors.push(error.stack);console.error(error.stack);}
await writeFile(out+"result.json",JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
