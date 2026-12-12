import assert from "node:assert/strict";
import {mkdir,readFile,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {heroes}from "../shared/combat-rules.mjs";
import {fixed}from "../shared/navigation.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),out=new URL("validation/natures-prophet/runtime/",base);
await mkdir(out,{recursive:true});
const report={passed:false,nativeRuntimeObserved:false,cases:[]};
try{
 const data=JSON.parse(await readFile(new URL("assets/combat.json",base)));
 const manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base)));
 const grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
 const prepared=JSON.parse(await readFile(new URL("validation/natures-prophet/data.json",base)));
 report.usesCandidateMetadata=!data.abilities.AEfn?.nativeTargets;
 if(report.usesCandidateMetadata)data.abilities.AEfn=prepared.abilities.AEfn;
 const sprout=prepared.abilities.A21E.tree,wall=data.abilities.A0SK.wall;
 const match=new DotaMatch(grid,data,"duel");
 assert(match.pick(0,heroes.indexOf("sven")));
 assert(match.pick(1,heroes.indexOf("sniper")));
 const trees=match.destructibles;
 assert.equal(typeof trees.queryNativeCircle,"function");
 const target=trees.livingTrees().find(tree=>tree.type==="ATtr"&&tree.hp>0);
 const point={x:target.x,y:target.y};
 const options={targetMask:64,alive:true};
 const circle=(position=point,radius=0)=>trees.queryNativeCircle(position,radius,options);
 const includes=(position,radius)=>circle(position,radius).some(tree=>tree.id===target.id);
 assert(includes(point,0));
 for(const offset of [-1,0,1]){
  assert.equal(includes({x:point.x+150*fixed+offset,y:point.y},150*fixed),offset<=0);
  assert.equal(includes({x:point.x+90*fixed+offset,y:point.y+120*fixed},150*fixed),offset<=0);
 }
 assert.deepEqual(trees.queryNativeCircle(point,150*fixed,{targetMask:32,alive:true}),[]);
 assert.deepEqual(circle(point,-1),[]);
 assert.deepEqual(circle({x:point.x+0.5,y:point.y},fixed),[]);
 const hash=match.checksum();
 for(const tree of circle())tree.hp=0;
 assert.equal(match.checksum(),hash);
 assert(includes(point,0));
 report.cases.push("target-mask-adjacent-fixed256-axial-and-diagonal-boundaries-freshness");
 const create=definition=>trees.createTemporary(definition,{source:match.hero(0).id,...point,facingMilliDegrees:270000,scaleBasisPoints:10000,variation:0,durationMs:1000});
 const duplicate=create(sprout),rock=create(wall);
 assert(circle().some(tree=>tree.id===duplicate));
 assert(!circle().some(tree=>tree.id===rock));
 assert(trees.killTree(target.id));
 assert(!includes(point,0));
 const tree=trees.temporary.get(duplicate);
 assert(tree.cells.every(([cell,mask])=>(match.nav.cells[cell]&mask)===mask));
 assert(tree.occlusionCells.every(cell=>match.vision.blockers[cell]>=match.vision.ground[cell]+tree.occlusionHeight));
 assert(trees.killTree(duplicate));
 assert(!trees.killTree(duplicate));
 assert(!circle().some(entry=>entry.id===duplicate));
 report.cases.push("overlapping-static-and-sprout-liveness-mask-occlusion-no-decoration");
 const replay=new DotaMatch(grid,data,"duel");
 replay.restore(JSON.parse(JSON.stringify(match.checkpoint())));
 assert.equal(match.checksum(),replay.checksum());
 for(let i=0;i<20;i++){
  match.advance();
  replay.advance();
  assert.equal(match.checksum(),replay.checksum());
  assert.deepEqual(circle(),replay.destructibles.queryNativeCircle(point,0,options));
 }
 assert(!trees.temporary.has(duplicate));
 assert(!trees.temporary.has(rock));
 assert(!trees.alive(target.id));
 report.cases.push("exact-removal-dead-static-persistence-and-json-replay");
 report.passed=true;
}finally{await writeFile(new URL("trees.json",out),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
