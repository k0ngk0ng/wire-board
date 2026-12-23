import assert from "node:assert/strict";
import {mkdir,readFile,writeFile} from "node:fs/promises";
import {BroodWarMatch} from "../shared/match.mjs";
import {catalog,ruleVersion,tileSize} from "../shared/catalog.mjs";

const local=new URL("../../../.local/starcraft/",import.meta.url),out=new URL("validation/fork/",local),map=JSON.parse(await readFile(new URL("maps/hunters.json",local))),report={passed:false,ruleVersion,cases:[],errors:[]};await mkdir(out,{recursive:true});
function fixture(races=["terran","zerg","protoss"]){return new BroodWarMatch(map,{races,automated:races.map(()=>true)});}
function immutable(value){if(value===null||typeof value!=="object")return;assert(Object.isFrozen(value));for(const child of Object.values(value))immutable(child);}
function independent(left,right){
 if(left===null||typeof left!=="object")return 0;if(left===right){immutable(left);return 1;}assert.notEqual(left,right);assert.deepEqual(left,right);if(left instanceof Set)return 1;let count=1;for(const key of Object.keys(left))count+=independent(left[key],right[key]);return count;
}
function detached(game,copy){let count=0;for(const key of Object.keys(game.checkpoint()))if(key!=="mapHash")count+=independent(key==="visibleTiles"?game.visibility:game[key],key==="visibleTiles"?copy.visibility:copy[key]);return count;}
async function scenario(name,run){const row={name,passed:false};try{await run(row);row.passed=true;}catch(error){report.errors.push({name,error:error.stack});console.error(name,error.stack);}report.cases.push(row);}
await scenario("three-race-running-fork-matches-save-restore-and-isolates-every-field",row=>{
 const game=fixture();game.advance(48);const state=game.checkpoint(),copy=game.fork(),restored=BroodWarMatch.restore(map,state);assert.deepEqual(copy.checkpoint(),state);assert.deepEqual(restored.checkpoint(),state);assert.equal(copy.checksum(),game.checksum());row.detachedReferences=detached(game,copy);assert(row.detachedReferences>100);assert.equal(copy.map,game.map);
});
await scenario("running-fork-does-not-export-a-save-or-clone-bulk-integer-layers",row=>{
 const game=fixture(),checkpoint=game.checkpoint,clone=globalThis.structuredClone,calls=[];game.checkpoint=()=>{throw Error("Running fork exported a full save");};globalThis.structuredClone=value=>{assert(!Object.hasOwn(value,"knownCreep")&&!Object.hasOwn(value,"explored")&&!Object.hasOwn(value,"visibleTiles"));assert(!value.ecology?.creep);calls.push(Object.keys(value));return clone(value);};let copy;
 try{copy=game.fork();}finally{game.checkpoint=checkpoint;globalThis.structuredClone=clone;}assert.deepEqual(copy.checkpoint(),game.checkpoint());row.genericCloneCalls=calls.length;row.genericCloneFields=calls;
});
await scenario("numeric-layers-preserve-order-tail-values-and-independent-storage",row=>{
 const game=fixture();for(let actor=0;actor<3;actor++){game.explored[actor]=[map.width*map.height-1,0,-1,4294967295];game.knownCreep[actor][0]=actor;game.knownCreep[actor][map.width*map.height-1]=actor+1;game.visibility[actor]=new Set([map.width*map.height-1,0,1]);}game.ecology.creep[map.width*map.height-1]=1;const copy=game.fork();assert.deepEqual(copy.checkpoint(),game.checkpoint());row.detachedReferences=detached(game,copy);copy.knownCreep[0][0]=99;copy.explored[0].push(10);copy.visibility[0].delete(0);copy.ecology.creep[map.width*map.height-1]=0;assert.equal(game.knownCreep[0][0],0);assert.equal(game.explored[0].length,4);assert(game.visibility[0].has(0));assert.equal(game.ecology.creep[map.width*map.height-1],1);
});
await scenario("all-unit-kinds-nested-orders-statuses-and-queues-remain-detached",row=>{
 const game=fixture(),start=map.starts[0];for(const kind of Object.keys(catalog)){const unit=game.add(kind,0,start.x,start.y);unit.orders=[{type:"move",x:start.x+tileSize,y:start.y,units:[unit.id]}];unit.path=[{x:start.x,y:start.y}];unit.acidSpores=[{remaining:20,source:unit.id}];unit.queue=[{kind:"marine",remaining:10}];}const copy=game.fork();assert.deepEqual(copy.checkpoint(),game.checkpoint());row.kinds=Object.keys(catalog).length;row.detachedReferences=detached(game,copy);assert(row.detachedReferences>1000);
});
await scenario("thousand-object-forks-keep-state-and-independent-sibling-references",row=>{
 const game=fixture(Array(8).fill("terran"));for(let actor=0;actor<8;actor++)for(let index=0;index<100;index++){const start=map.starts[actor],point=game.findFree(start.x,start.y);game.add("marine",actor,point.x,point.y);}assert.equal(game.objects.length,1000);game.updateVisibility();const left=game.fork(),right=game.fork();assert.deepEqual(left.checkpoint(),game.checkpoint());row.detachedReferences=detached(left,right);const before=game.checkpoint();left.players[0].minerals++;left.objects[0].amount--;left.events.push({type:"test",frame:0});left.tape.push({type:"test",frame:0});assert.deepEqual(game.checkpoint(),before);assert.deepEqual(right.checkpoint(),before);row.objects=1000;
});
await scenario("same-legal-inputs-and-computers-produce-identical-future-checkpoints",async row=>{
 const game=fixture(),copy=game.fork();for(const world of [game,copy]){const worker=world.owned(0,"scv")[0];assert(world.command({actor:0,sequence:1,type:"gather",units:[worker.id],target:world.nearestMineral(worker).id}));world.advance(96);}assert.deepEqual(copy.checkpoint(),game.checkpoint());const state=game.checkpoint();await writeFile(new URL("continued.json",out),JSON.stringify(state));const restored=BroodWarMatch.restore(map,state);assert.equal(restored.checksum(),copy.checksum());row.frame=96;row.checksum=game.checksum();row.detachedReferences=detached(game,copy);
});
await scenario("long-routes-and-nested-waypoint-values-copy-without-cross-world-mutation",row=>{
 const game=fixture(),workers=game.owned(0,"scv");for(const worker of workers)worker.path=Array.from({length:8192},(value,index)=>({x:index*256,y:(8191-index)*256,partial:index===8191,optional:undefined}));workers[0].order={type:"move",x:0,y:0,probe:{values:new Uint8Array([0,1,255]),seen:new Set([3,1]),nested:[{value:null,edge:-0}]}};const copy=game.fork();assert.deepEqual(copy.checkpoint(),game.checkpoint());row.detachedReferences=detached(game,copy);copy.owned(0,"scv")[0].path[8191].x++;copy.owned(0,"scv")[0].order.probe.values[0]=9;copy.owned(0,"scv")[0].order.probe.seen.add(5);assert.equal(workers[0].path[8191].x,8191*256);assert.equal(workers[0].order.probe.values[0],0);assert(!workers[0].order.probe.seen.has(5));row.waypoints=32768;
});
report.passed=report.errors.length===0;await writeFile(new URL("result.json",out),JSON.stringify(report,null,2)+"\n");if(!report.passed)process.exitCode=1;
