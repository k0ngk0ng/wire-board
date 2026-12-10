import assert from "node:assert/strict";
import {readFile,mkdir,writeFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
import {worldPoint,ticks}from "../shared/simulation-units.mjs";

const base=new URL("../../../.local/dota/",import.meta.url),output=new URL("validation/destructibles/",base);
await mkdir(output,{recursive:true});
const data=JSON.parse(await readFile(new URL("assets/combat.json",base))),manifest=JSON.parse(await readFile(new URL("assets/manifest.json",base))),grid=new Uint8Array(await readFile(new URL("assets/"+manifest.assets["dota-pathing.bin"].file,base)));
const report={passed:false,cases:[],scope:"Original-map destructible kill, footprint/LOS recomposition, independent matches and checkpoint; regrowth deadline cases explicitly advance the fixture clock",nativeRuntimeObserved:false};
function fixture(){const match=new DotaMatch(grid,data,"duel");assert(match.pick(0,0));assert(match.pick(1,1));for(const unit of match.units.values())if(unit.kind!=="hero")unit.hp=0;for(const hero of match.players){Object.assign(hero,worldPoint(-960,832),{idleAggro:false,order:{type:"hold"}});}return match;}
try{
 assert(data.destructibles?.entries.length>3000,"Generate source-backed destructible data before match verification");
 const source=data.destructibles,staticCells=new Uint8Array(512*512),owners=new Map();for(const [start,length,flags]of source.staticPathing)staticCells.fill(flags,start,start+length);
 for(const tree of source.entries)if(tree.hp>0)for(const [cell]of tree.cells){const ids=owners.get(cell)??[];ids.push(tree.id);owners.set(cell,ids);}
 const tree=source.entries.find(value=>value.hp>0&&Math.abs(value.x/256)>3000&&value.cells.some(([cell])=>owners.get(cell).length===1&&!(staticCells[cell]&2)));assert(tree);
 const exclusive=tree.cells.find(([cell])=>owners.get(cell).length===1&&!(staticCells[cell]&2))[0],match=fixture(),other=fixture(),otherCells=other.nav.cells.slice(),otherBlockers=other.vision.blockers.slice(),before=match.checksum();
 assert.equal(match.killTreesInSquare(tree.x,tree.y,0),1);assert.equal(match.killTreesInSquare(tree.x,tree.y,0),0);assert.equal(match.nav.cells[exclusive]&2,0);assert.notEqual(match.checksum(),before);assert.deepEqual(other.nav.cells,otherCells);assert.deepEqual(other.vision.blockers,otherBlockers);
 for(const [cell]of tree.cells){let expected=staticCells[cell];for(const id of owners.get(cell))if(id!==tree.id)expected|=source.entries.find(value=>value.id===id).cells.find(([index])=>index===cell)[1];assert.equal(match.nav.cells[cell],expected);}
 report.cases.push("exact-original-type-kill-no-double-death","recomposed-exclusive-overlap-and-static-footprints-with-independent-match");
 const restored=fixture();restored.restore(match.checkpoint());assert.equal(match.checksum(),restored.checksum());assert.deepEqual(match.nav.cells,restored.nav.cells);assert.deepEqual(match.vision.blockers,restored.vision.blockers);for(let n=0;n<30;n++){match.advance();restored.advance();assert.equal(match.checksum(),restored.checksum());}
 report.cases.push("tree-death-checkpoint-replay-and-private-pathing-los");
 for(const delta of [-1,0,1]){const current=fixture(),x=tree.x-300*256+delta;current.killTreesInSquare(x,tree.y,300);assert.equal(current.destroyedTrees.some(value=>value.id===tree.id),delta>=0);}
 report.cases.push("inclusive-square-boundary-and-adjacent-fixed-integers");
 {
  const current=fixture();current.killTreesInSquare(tree.x,tree.y,0);const hero=current.hero(0);Object.assign(hero,{x:tree.x+250*256,y:tree.y,hp:41});current.frame=current.started+ticks(source.regrowth.periodMs)-1;current.advance();assert(current.destroyedTrees.some(value=>value.id===tree.id));
  hero.hp=0;hero.respawn=100000;current.frame=current.started+2*ticks(source.regrowth.periodMs)-1;current.advance();assert(!current.destroyedTrees.some(value=>value.id===tree.id));assert(current.nav.cells[exclusive]&2);
  report.cases.push("original-global-threehundred-second-regrowth-with-250-hero-and-dead-hero-filter");
 }
 match.reset();assert.equal(match.destroyedTrees.length,0);assert.deepEqual(match.nav.cells,grid.subarray(16));assert.deepEqual(match.vision.blockers,otherBlockers);report.cases.push("restart-restores-original-static-map");report.passed=true;report.tree={id:tree.id,type:tree.type,x:tree.x,y:tree.y,exclusive};
}finally{await writeFile(new URL("match.json",output),JSON.stringify(report,null,2)+"\n");}
console.log(JSON.stringify(report));
