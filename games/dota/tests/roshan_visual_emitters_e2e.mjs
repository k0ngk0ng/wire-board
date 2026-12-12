import assert from "node:assert/strict";
import {mkdir,readFile,writeFile,unlink} from "node:fs/promises";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

const root=new URL("../../../",import.meta.url),assets=new URL(".local/dota/assets/",root),out=new URL(".local/dota/validation/roshan-visual/",root);
const require=createRequire(new URL("web/package.json",root));
const report={passed:false,scope:"CPU lifecycle of original MDX particle and ribbon tracks. Browser verifies actual textures and GPU output.",cases:[]};
await mkdir(out,{recursive:true});
const runtime=new URL("emitter-runtime.mjs",out);
try{
 const bundle=await require("esbuild").build({
  stdin:{contents:'export {BattleEffects} from "./games/dota/web/battle-effects.mjs";export {EffectEmitters} from "./games/dota/web/effect-emitters.mjs";export {NativeModels} from "./games/dota/web/model.mjs";export * as THREE from "three";',resolveDir:fileURLToPath(root)},
  write:false,platform:"node",format:"esm",bundle:true,nodePaths:[fileURLToPath(new URL("web/node_modules",root))],
 });
 await writeFile(runtime,bundle.outputFiles[0].contents);
 const {THREE,NativeModels,EffectEmitters,BattleEffects}=await import(runtime.href);
 const manifest=JSON.parse(await readFile(new URL("manifest.json",assets))),data=JSON.parse(await readFile(new URL("combat.json",assets)));
 const slam=data.roshan.combat.slam.effect.model,glaive="abilities\\weapons\\glaivemissile\\glaivemissile.mdx";
 const raw={bytes:new Map(),unresolved:new Set(),image(){return {width:64,height:64};}};
 for(const [name,item] of Object.entries(manifest.assets)){
  if([slam,glaive].includes(name))raw.bytes.set(name,await readFile(new URL(item.file,assets)));
  else if(name.endsWith(".blp"))raw.bytes.set(name,item.sha256);
 }
 const models=new NativeModels(raw),camera=new THREE.PerspectiveCamera(45,1,1,3000),scene=new THREE.Scene();
 camera.position.set(0,-700,400);camera.lookAt(0,0,0);camera.updateMatrixWorld();
 for(const name of [slam,glaive]){
  const emitters=new EffectEmitters({models,camera,scene});
  const effects=Object.assign(Object.create(BattleEffects.prototype),{world:{camera,scene,assets:raw},emitters,take:path=>models.create(path,0),put:mesh=>mesh.removeFromParent()});
  const start=()=>effects.spawn(name,0,/^stand$/i,true);
  const first=start(),next=start();
  const run=dt=>{
   for(const mesh of [first,next])if(emitters.active.has(mesh)){mesh.position.x+=dt/4;mesh.updateAnimation(dt,camera);}
   emitters.update(dt);
  };
  for(let i=0;i<10;i++)run(16);
  const owner=emitters.active.get(first),other=emitters.active.get(next);
  const count=state=>name===slam?emitters.particles.filter(p=>p.record.state===state).length:state.records.reduce((n,r)=>n+r.points.length,0);
  const before=count(owner),total=count(other);
  assert(before>0&&total===before);
  const record={model:name,before,total};
  report.cases.push(record);
  effects.release(first);
  run(1);
  assert.equal(count(owner),before);
  effects.release(next,{discard:true});
  run(0);
  record.after={original:count(owner),discarded:count(other),states:emitters.states.size};
  assert.equal(count(other),0);
  assert(!emitters.states.has(other)&&emitters.states.has(owner)&&count(owner)===before);
  assert(!emitters.release(next,{discard:true}));
  run(1800);
  assert.equal(emitters.states.size,0);
  assert.equal(emitters.particles.length,0);
  assert.equal(emitters.ribbonSegments,0);
  assert.equal(emitters.errors.size,0);
 }
 function firstEmission(delta,placed){
  const emitters=new EffectEmitters({models,camera,scene});
  const model=models.create(slam,0);
  model.sequence(/^stand$/i);
  const put=()=>{model.position.set(...data.roshan.spawn,768);model.scale.setScalar(2);model.updateAnimation(0,camera);};
  if(placed)put();
  emitters.bind(model);
  put();
  model.updateAnimation(delta,camera);
  emitters.update(delta);
  assert.equal(emitters.particles.length,110);
  return emitters.particles.map(p=>p.position.toArray());
 }
 report.initial=[];
 for(const delta of [1,16,17,33,50]){
  const before=firstEmission(delta,true),after=firstEmission(delta,false);
  const maximum=Math.max(...before.map((a,i)=>Math.hypot(...a.map((v,j)=>v-after[i][j]))));
  report.initial.push({delta,maximum,expected:before[0],actual:after[0]});
 }
 assert(report.initial.every(row=>row.maximum<0.0001),"First emission inherited a stale transform");
 assert.equal(raw.unresolved.size,0);
 report.passed=true;
}finally{
 await writeFile(new URL("emitters.json",out),JSON.stringify(report,null,2)+"\n");
 await unlink(runtime).catch(error=>{if(error.code!=="ENOENT")throw error;});
}
console.log(JSON.stringify(report));
