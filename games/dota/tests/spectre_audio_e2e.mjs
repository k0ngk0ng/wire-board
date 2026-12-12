import assert from "node:assert/strict";
import {execFileSync}from "node:child_process";
import {createHash}from "node:crypto";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import {DotaSound}from "../web/sound.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/spectre/",base);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Original audio transfer, resource grouping and spatial dispatch",cases:[]};
const python=script=>execFileSync("python3",["-B","-c",script],{cwd:fileURLToPath(new URL("../build/",import.meta.url)),env:{...process.env,TMPDIR:fileURLToPath(out)}});
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
try{
  const require=createRequire(new URL("../../../web/package.json",import.meta.url));
  const compiled=await require("esbuild").build({entryPoints:[fileURLToPath(new URL("../web/sound-bank.ts",import.meta.url))],bundle:true,format:"esm",write:false,legalComments:"none"});
  const {DotaSoundBank}=await import("data:text/javascript;base64,"+Buffer.from(compiled.outputFiles[0].contents).toString("base64"));
  const mp3="sounds\\spectral dagger.mp3",manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
  const wav=Object.keys(manifest.assets).find(path=>path.endsWith(".wav"));
  const bytes=new Map([[mp3,python('from archive import Archive\nfrom pathlib import Path\nimport sys\na=Archive(Path("../../../.local/dota/provided/DotA v6.83d.w3x"))\nassert a.sha256=="326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495"\nsys.stdout.buffer.write(a.read(r"Sounds\\Spectral Dagger.mp3"))')],[wav,await readFile(new URL("assets/"+manifest.assets[wav].file,base))]]);
  assert.equal(bytes.get(mp3).length,3348);
  assert.equal(bytes.get(mp3).readUInt16BE(0),0xfff3);
  const bank=new DotaSoundBank(),messages=[];
  const assets={bytes,manifest:{assets:Object.fromEntries([...bytes].map(([path,body])=>[path,{sha256:sha(body)}]))}};
  globalThis.document={hidden:false,addEventListener(){}};
  const sound=new DotaSound(null,{prepareSound:(key,source)=>bank.register({key,source}),send:(type,value)=>{if(type==="sound")messages.push(value);}});
  await sound.prepare(assets,{spectreDagger:[mp3],spectreHaunt:[wav]});
  for(const [path,mime] of [[mp3,"mpeg"],[wav,"wav"]]){
    const body=bytes.get(path),source=bank.get(sha(body));
    assert(source?.startsWith("data:audio/"+mime+";base64,"),path);
    assert.deepEqual(Buffer.from(source.split(",")[1],"base64"),body);
  }
  assert.equal(bank.size,2);
  const originalSize=bank.bytes;
  for(const source of ["https://example.invalid/clip.mp3","data:audio/aac;base64,AA==","data:application/octet-stream;base64,AA==","data:audio/mpeg;base64,"+"x".repeat(2800000)]){
    assert(!bank.register({key:sha(bytes.get(mp3)),source}));
  }
  assert.equal(bank.bytes,originalSize);
  const limited=new DotaSoundBank(bank.get(sha(bytes.get(mp3))).length-1);
  assert(!limited.register({key:"mpeg",source:bank.get(sha(bytes.get(mp3)))}));
  report.cases.push("MPEG and WAV payloads retain native bytes and bounded bank admission");
  const profile=JSON.parse(await readFile(new URL("data.json",out)));
  const match={units:new Map([[1,{id:1,x:0,y:0,team:0}]]),data:{explicitSounds:profile.explicitSounds},visibleTo:()=>true};
  const world={camera:{position:{x:0,y:0,z:0}},height:()=>0};
  for(const x of [700,700+1/256])sound.event({source:1,kind:"skillSound",key:"spectreDagger",x,y:0,z:0},match,0,world);
  assert.equal(messages.length,1);
  assert.equal(messages[0].spatial.distanceCutoff,700);
  sound.event({source:1,kind:"skillSound",key:"spectreHaunt",global:true},match,0,world);
  assert.equal(messages.length,2);
  assert.equal(messages[1].spatial,undefined);
  report.cases.push("Exact point cutoff and global Haunt dispatch");
  const groups=JSON.parse(python('import json\nfrom extract import combat_resource_group\nprint(json.dumps([combat_resource_group(name) for name in ["clip.mp3","clip.wav","model.mdx","icon.blp"]]))'));
  assert.deepEqual(groups,["audio","audio","models","hud"]);
  if(manifest.assets[mp3]){
    assert(manifest.groups.audio.includes(mp3)&&!manifest.groups.hud.includes(mp3));
    assert.equal(manifest.assets[mp3].sha256,sha(bytes.get(mp3)));
    report.exportVerified=true;
  }
  report.cases.push("Combat resource groups");
  report.mp3Sha256=sha(bytes.get(mp3));
  report.passed=true;
}finally{
  await writeFile(new URL("audio.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
