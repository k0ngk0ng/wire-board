import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {createRequire} from "node:module";
import {fileURLToPath} from "node:url";

const root=new URL("../../../",import.meta.url), base=new URL(".local/dota/assets/",root);
const out=new URL(".local/dota/validation/disruptor/emitters/",root);
const require=createRequire(new URL("web/package.json",root));
const report={passed:false,nativeRuntimeObserved:false,cases:[]};
await mkdir(out,{recursive:true});
try {
  const built=await require("esbuild").build({
    stdin:{contents:'export {NativeModels} from "./games/dota/web/model.mjs";export {EffectEmitters} from "./games/dota/web/effect-emitters.mjs";export * as THREE from "three";',resolveDir:fileURLToPath(root)},
    nodePaths:[fileURLToPath(new URL("web/node_modules",root))],bundle:true,format:"esm",platform:"node",write:false,
  });
  const bundle=new URL("runtime.mjs",out);
  await writeFile(bundle,built.outputFiles[0].contents);
  const {THREE,NativeModels,EffectEmitters}=await import(bundle.href);
  const manifest=JSON.parse(await readFile(new URL("manifest.json",base)));
  const data=JSON.parse(await readFile(new URL("combat.json",base)));
  const path=data.abilities.A1TV.ground.model;
  const assets={bytes:new Map(),unresolved:new Set(),image:()=>({width:64,height:64})};
  async function asset(name) {
    const entry=manifest.assets[name], bytes=await readFile(new URL(entry.file,base));
    assert.equal(createHash("sha256").update(bytes).digest("hex"),entry.sha256);
    assets.bytes.set(name,new Uint8Array(bytes));
    return entry.sha256;
  }
  report.model=path;
  report.sha256=await asset(path);
  assert.equal(report.sha256,"e8c0185235189b998a0db13a453eca591d98e27087d75548882eeb94d53ac5ea");
  const models=new NativeModels(assets), source=models.load(path);
  assert.equal(source.model.geosets.length,0);
  assert.equal(source.model.particleEmitters2.length,2);
  for(const node of source.model.particleEmitters2) {
    assert.deepEqual([...node.animations.find(track=>track.name==="KGSC").values[0]],[1,1,0]);
  }
  report.textureHashes=[];
  for(const texture of source.model.textures) report.textureHashes.push(await asset(texture.path.toLowerCase()));
  const camera=new THREE.PerspectiveCamera(60,4/3,2,5000);
  camera.position.set(-760,-900,1000);
  camera.lookAt(-760,832,0);
  const scene=new THREE.Scene();
  const cases=[
    {name:"native",scale:[1,1,0]},
    {name:"history",scale:[1,1,0],history:true},
    {name:"zero-x",scale:[0,1,2]},
    {name:"zero-y",scale:[1,0,2]},
    {name:"one-axis",scale:[0,2,0]},
    {name:"point",scale:[0,0,0]},
    {name:"regular",scale:[1,2,3]},
    {name:"reflected",scale:[-1,2,3]},
  ];
  for(const test of cases) {
    const model=models.create(path,0);
    model.position.set(-760,832,35);
    model.rotation.z=0.937;
    model.scale.setScalar(1.15);
    if(!["native","history"].includes(test.name)) {
      for(const node of source.model.particleEmitters2) node.animations.find(track=>track.name==="KGSC").values[0].set(test.scale);
    }
    if(test.history) {
      model.elapsed=300;
      model.nativeEmitterHistory=[0,300].map(elapsedMs=>({elapsedMs,x:-760*256,y:832*256,height:35,facingMilliRadians:937}));
    }
    model.updateAnimation(0,camera);
    const emitters=new EffectEmitters({scene,camera,models});
    assert.equal(emitters.bind(model),2);
    if(test.history) emitters.update(0);
    else for(let i=0;i<10;i++) {
      model.updateAnimation(30,camera);
      emitters.update(30);
    }
    const records=emitters.active.get(model).records;
    const quads=[...emitters.batches.values()].map(batch=>batch.geometry.attributes.position.array.subarray(0,batch.count*12));
    const positions=quads.flatMap(array=>Array.from(array));
    const invalid=positions.filter(value=>!Number.isFinite(value));
    const info={...test,quads:positions.length/12,nonfinite:invalid.length,particles:emitters.particles.length,recovered:emitters.recoveredInstances};
    report.cases.push(info);
    assert(info.particles>100&&emitters.heads>0&&emitters.tails>0,JSON.stringify(info));
    assert.equal(info.nonfinite,0,"Non-finite emitter vertices in "+test.name);
    assert.equal(info.recovered,test.history?1:0);
    assert.equal(emitters.errors.size,0);
    for(const record of records) {
      assert(record.rotation.toArray().every(Number.isFinite));
      assert.equal(Math.round(record.rotation.length()*1000000),1000000);
      for(const [index,expected] of record.bone.matrixWorld.elements.entries()) {
        assert(Math.abs(Math.round((record.matrix.elements[index]-expected)*1000000))<=1,"Lost transform "+test.name+" at "+index);
      }
    }
    for(const particle of emitters.particles) {
      assert(particle.velocity.toArray().every(Number.isFinite));
      assert(particle.position.toArray().every(Number.isFinite));
    }
    if(["native","history"].includes(test.name)) {
      for(const particle of emitters.particles) {
        assert.equal(Math.round(particle.position.z*100),4650);
        assert(Math.round(particle.velocity.z*100)===0);
      }
      for(let index=2; index<positions.length; index+=12) {
        const centerZ=(positions[index]+positions[index+3]+positions[index+6]+positions[index+9])/4;
        assert.equal(Math.round(centerZ*100),4650);
      }
      const xs=positions.filter((_,index)=>index%3===0);
      info.widthHundredths=Math.round((Math.max(...xs)-Math.min(...xs))*100);
      assert(info.widthHundredths>10000,"Ground effect lost its horizontal extent");
    }
    emitters.release(model);
    emitters.update(1000);
    assert.equal(emitters.particles.length,0);
    assert.equal(emitters.states.size,0);
    for(const batch of emitters.batches.values()) scene.remove(batch.mesh);
  }
  assert.equal(assets.unresolved.size,0);
  report.passed=true;
} finally {
  await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
