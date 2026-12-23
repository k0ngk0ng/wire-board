import assert from "node:assert/strict";
import {readFile,readdir,mkdir,writeFile} from "node:fs/promises";
import {createHash} from "node:crypto";
import {spawnSync} from "node:child_process";
import {ruleVersion} from "../shared/catalog.mjs";

const base=new URL("../../../.local/starcraft/assets/",import.meta.url),out=new URL("../../../.local/starcraft/validation/",import.meta.url),report={passed:false,ruleVersion,cases:[],errors:[]};await mkdir(out,{recursive:true});
try{
 const economy=JSON.parse(await readFile(new URL("economy.json",base))),sounds=JSON.parse(await readFile(new URL("sounds.json",base)));
 assert.deepEqual((await readdir(base)).filter(name=>name.startsWith("sound-")).sort(),[...new Set(Object.values(sounds.clips).map(clip=>clip.file))].sort(),"Unused generated audio must be cleaned");
 for(const [key,imageId]of [["minerals",397],["minerals-small",398],["protoss-gas",399],["protoss-gas-small",400],["zerg-gas",401],["zerg-gas-small",402],["terran-gas",403],["terran-gas-small",404]]){const image=economy.cargo[key];assert.equal(image.imageId,imageId);const bytes=await readFile(new URL(image.image,base));assert.equal(bytes.readUInt32BE(16),image.atlasWidth);assert(image.frames.length>0);}
 for(const worker of ["scv","probe","drone"]){assert(economy.workers[worker].offsets.length>16);assert.equal(economy.workers[worker].offsets[0].length,2);assert(/\.lo[a-z]$/.test(economy.workers[worker].source));}
 assert.deepEqual(sounds.units.scv.select,[377,378,379,380]);assert.deepEqual(sounds.units.scv.confirm,[381,382,383,384]);assert.deepEqual(sounds.units.scv.ready,[368]);
 assert.deepEqual(sounds.units.scv.mine,[174,175]);assert.deepEqual(sounds.units.probe.mine,[614]);assert.deepEqual(sounds.units.drone.mine,[847]);
 for(const race of ["terran","protoss","zerg"]){assert(sounds.errors[race].minerals.length);assert(sounds.errors[race].gas.length);assert(sounds.errors[race].placement.length);}
 for(const [id,clip]of Object.entries(sounds.clips)){
  const body=await readFile(new URL(clip.file,base));assert.equal(createHash("sha256").update(body).digest("hex"),clip.sha256);assert.equal(body.length,clip.bytes);
  if(clip.mime==="audio/flac"){assert.equal(body.subarray(0,4).toString(),"fLaC");assert.equal(body[4]&127,0);assert.equal(Number(body.readBigUInt64BE(18)&((1n<<36n)-1n)),clip.frames,"Native media requires finite FLAC duration: "+id);}
  const decoded=spawnSync("ffmpeg",["-v","error","-i",new URL(clip.file,base).pathname,"-f","s16le","-acodec","pcm_s16le","-"],{maxBuffer:32*1024*1024});assert.equal(decoded.status,0,String(id));assert.equal(createHash("sha256").update(decoded.stdout).digest("hex"),clip.pcmSha256);assert.equal(decoded.stdout.length,clip.frames*clip.channels*2);
 }
 report.cases=["eight-original-resource-cargo-images","three-worker-native-carry-offsets","original-scv-voice-identities","three-race-advisor-errors","all-compressed-clips-restore-identical-pcm"].map(name=>({name,passed:true}));report.clips=Object.keys(sounds.clips).length;report.passed=true;
}catch(error){report.errors.push(error.stack);console.error(error.stack);}
await writeFile(new URL("economy-assets.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
