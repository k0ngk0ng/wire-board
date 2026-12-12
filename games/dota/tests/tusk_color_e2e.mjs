import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import {temporaryRecord,temporaryState}from "../shared/dynamic-destructibles.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/tusk/",base);
await mkdir(out,{recursive:true});
const report={passed:false,scope:"Original B006 pathing and color through temporary records and WebGL mesh material input",cases:[]};
try{
  const data=JSON.parse(await readFile(new URL("assets/combat.json",base)));
  const old=data.abilities[data.heroes.earthshaker.abilities[0]].wall;
  const crystal=JSON.parse(await readFile(new URL("data.json",out))).abilities.A1YO.wall;
  assert.deepEqual(crystal.vertexColor,["colorR","colorG","colorB"].map(name=>Number(crystal.nativeFields[name])));
  const place=(definition,id)=>temporaryRecord(definition,{source:1,x:0,y:0,facingMilliDegrees:0,scaleBasisPoints:6000,variation:1,durationMs:7000},id,12);
  const wall=place(crystal,2),fissure=place(old,3);
  assert.deepEqual(wall.vertexColor,[150,150,255]);
  assert(!Object.hasOwn(fissure,"vertexColor"));
  crystal.vertexColor[2]=1;
  assert.equal(wall.vertexColor[2],255);
  const restored=temporaryState(JSON.parse(JSON.stringify({schema:2,epoch:4,entries:[wall,fissure]})));
  assert.deepEqual(restored.entries,[wall,fissure]);
  assert.notEqual(restored.entries[0].vertexColor,wall.vertexColor);
  report.cases.push("B006 original RGB bytes copied independently, existing Fissure has no added fields");
  for(const invalid of [null,0,"150,150,255",[],[1,2],[1,2,3,4],[1,,2],[1,2,3.5],[1,-1,255],[1,255,256]]){
    assert.throws(()=>place({...crystal,vertexColor:invalid},2));
    assert.throws(()=>temporaryState({schema:2,epoch:4,entries:[{...wall,vertexColor:invalid}]}));
  }
  report.cases.push("Invalid channels fail creation and checkpoint validation");
  const require=createRequire(new URL("../../../web/package.json",import.meta.url));
  const result=await require("esbuild").build({entryPoints:[fileURLToPath(new URL("../web/dynamic-destructibles.mjs",import.meta.url))],nodePaths:[fileURLToPath(new URL("../../../web/node_modules/",import.meta.url))],bundle:true,write:false,format:"esm",legalComments:"none"});
  const {DynamicDestructibles}=await import("data:text/javascript;base64,"+Buffer.from(result.outputFiles[0].contents).toString("base64"));
  const mesh={position:{set(){}},rotation:{set(){}},scale:{setScalar(){}},sequence(){},updateAnimation(){}};
  const renderer=new DynamicDestructibles({world:{height:()=>0},visuals:{bindModel(){},unbindModel(){},nearby:()=>true},take:()=>mesh,release(){}});
  const match={frame:12,round:2,destructibles:{temporary:new Map([[wall.id,wall]])}};
  renderer.sync(match,-1);
  assert.deepEqual(mesh.nativeTint.toArray(),[150/255,150/255,1]);
  renderer.reset();
  match.destructibles.temporary=new Map([[fissure.id,fissure]]);
  renderer.sync(match,-1);
  assert.equal(mesh.nativeTint,null);
  report.cases.push("Original RGB reached renderer, reuse with an uncolored model cleared the tint");
  report.passed=true;
}finally{
  await writeFile(new URL("color.json",out),JSON.stringify(report,null,2)+"\n");
}
console.log(JSON.stringify(report));
