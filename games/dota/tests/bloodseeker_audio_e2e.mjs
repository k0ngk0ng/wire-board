import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {DotaSound} from "../web/sound.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/bloodseeker/",base);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Production sound transport from registered script and acknowledgement metadata, no physical audio observation",cases:[]};
try{
  globalThis.document={hidden:false,addEventListener(){}};
  const data=JSON.parse(await readFile(new URL("assets/combat.json",base)));
  const messages=[];
  const sound=new DotaSound(null,{send(type,value){if(type==="sound")messages.push(value);}});
  const caster={id:1,x:0,y:0,team:0};
  const match={units:new Map([[1,caster]]),data,visibleTo:()=>true};
  const world={camera:{position:{x:0,y:0,z:0}},height:()=>210};
  const play=(key,x=100)=>sound.event({kind:"skillSound",source:1,x,y:0,z:0,volume:127,key},match,0,world);
  for(const key of ["bloodseekerRiteCast","bloodseekerRiteImpact","bloodseekerSelect","nightStalkerMove"]){
    const path=data.sounds[key][0];
    sound.clips.set(key,[{key,path,ready:true}]);
  }
  const cast=data.explicitSounds.bloodseekerRiteCast.source;
  assert(cast.is3d&&cast.source.endsWith("UnitAckSounds.slk"));
  play("bloodseekerRiteCast");
  const first=messages.at(-1);
  assert.deepEqual(first.spatial?.source,{x:100,y:0,z:0});
  assert.equal(first.spatial.volume,1);
  play("bloodseekerRiteCast");
  assert.equal(messages.length,2);
  report.cases.push("IO1 script can place an acknowledgement at a world point without the response throttle");
  const impact=data.explicitSounds.bloodseekerRiteImpact.source.nativeFields;
  const cutoff=Number(impact.DistanceCutoff);
  for(const offset of [-1,0,1]){
    const before=messages.length;
    play("bloodseekerRiteImpact",cutoff+offset/256);
    assert.equal(messages.length,before+Number(offset<=0));
    if(offset<=0){
      const position=messages.at(-1).spatial;
      assert.equal(position.minDistance,Number(impact.MinDistance));
      assert.equal(position.maxDistance,Number(impact.MaxDistance));
      assert.equal(position.distanceCutoff,cutoff);
    }
  }
  report.cases.push("explicit 3D impact uses original distance fields and exact adjacent fixed256 cutoffs");
  for(const key of ["bloodseekerSelect","nightStalkerMove"]){
    const before=messages.length;
    sound.play(key);
    sound.play(key);
    assert.equal(messages.length,before+1);
    assert.equal(messages.at(-1).spatial,undefined);
  }
  report.cases.push("ordinary unit replies keep centered audio and single acknowledgement");
  const before=messages.length;
  match.visibleTo=()=>false;
  play("bloodseekerRiteCast");
  assert.equal(messages.length,before);
  report.cases.push("explicit sound from a hidden enemy does not leak");
  report.passed=true;
}finally{
  await writeFile(new URL("audio.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
