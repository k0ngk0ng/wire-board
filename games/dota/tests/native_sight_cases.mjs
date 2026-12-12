import assert from "node:assert/strict";
import {readFileSync}from "node:fs";
import {createRequire}from "node:module";
import {fileURLToPath}from "node:url";
import {inflateSync}from "node:zlib";
import {DotaMatch}from "../shared/match.mjs";
import {fixed}from "../shared/navigation.mjs";

const {build}=createRequire(new URL("../../../web/package.json",import.meta.url))("esbuild");
const bundle=await build({entryPoints:[fileURLToPath(new URL("native_sight_runner.mjs",import.meta.url))],bundle:true,format:"iife",globalName:"SightProbe",target:"es2015",supported:{"exponent-operator":true},platform:"neutral",write:false,legalComments:"none"});
const input=JSON.parse(readFileSync(0,"utf8"));
const decode=key=>inflateSync(Buffer.from(input[key],"base64"));
const data=JSON.parse(decode("rules"));
const match=new DotaMatch(new Uint8Array(decode("grid")),data,"duel");
const {vision}=match;
const {origin,columns,rows}=vision;
const cases=[];
const source=(x,y,radius,flying=false)=>({x,y,radius,flying});
function add(name,sources,options={}){
 cases.push({name,sources,...options});
}
function center(index){
 return [(origin[0]+(index%columns)*64+32)*fixed,(origin[1]+Math.floor(index/columns)*64+32)*fixed];
}
function seen(at,radius,flying=false){
 const values=new Uint8Array(rows*columns);
 vision.reveal(values,source(...at,radius,flying),radius,flying);
 return values;
}
for(const [phase,frame]of [["day",0],["night",4800]]){
 match.frame=frame;
 assert.equal(match.isNight(),phase==="night");
 const buildings=match.structures.map(unit=>source(unit.x,unit.y,match.sight(unit),match.blueprint(unit).movementType==="fly"));
 assert(buildings.length>60);
 add("buildings-"+phase,buildings,{initial:true});
}
assert.notDeepEqual(cases[0].sources,cases[1].sources);
const low=vision.ground.findIndex((height,index)=>index%columns<columns-1&&vision.ground[index+1]>height&&vision.blockers[index]===0&&vision.blockers[index+1]===0);
assert(low>=0);
const bottom=center(low),top=center(low+1);
assert.equal(seen(bottom,512)[low+1],0);
assert.equal(seen(bottom,512,true)[low+1],1);
assert.equal(seen(top,512)[low],1);
add("uphill",[source(...bottom,512)]);
add("downhill",[source(...top,512)]);
add("flight",[source(...bottom,512,true)]);
add("slope",[source(bottom[0]+31*fixed+19,bottom[1]+97,900)],{omit:true});
const prior=seen(center(rows*columns-1-low),384,true);
const remembered=[];
for(const [index,visible]of prior.entries())if(visible&&index!==low)remembered.push(index);
assert(remembered.length>0);
add("moved-after-exploration",[source(...bottom,1)],{remembered});
for(const radius of [-1,0,1,63,64,65,127,128,129,320,1800,24000]){
 add("radius-"+radius,[source(...bottom,radius,true)]);
}
add("subcell",[source(bottom[0]+32*fixed-1,bottom[1]-32*fixed,1)]);
const left=origin[0]*fixed,right=left+columns*64*fixed;
const lower=origin[1]*fixed,upper=lower+rows*64*fixed;
add("outside",[[left-1,0],[right,0],[0,lower-1],[0,upper]].map(([x,y])=>source(x,y,1900)));
for(const [x,y]of [[left,lower],[left,upper-1],[right-1,lower],[right-1,upper-1]]){
 add("edge-"+x+"-"+y,[source(x,y,1600)]);
}
let seed=683;
function random(bound){
 seed=(Math.imul(seed,1664525)+1013904223)>>>0;
 return seed%bound;
}
for(let i=0;i<48;i++){
 const point=source(left+random(right-left),lower+random(upper-lower),1+random(2000),i%7===0);
 add("fixed-"+i,[point],{omit:i%3===0,initial:i%3===1});
}
const tree=match.destructibles.livingTrees().find(entry=>{
 const cell=vision.index(entry.x,entry.y);
 return cell>2&&vision.blockers[cell]>vision.ground[cell]&&vision.blockers[cell-2]===0;
});
assert(tree);
const treeCell=vision.index(tree.x,tree.y);
const near=center(treeCell-2);
const before=seen(near,900);
const removed=match.destructibles.killSquare(tree.x,tree.y,320);
assert(removed>0);
const changes=[];
for(const [i,height]of vision.blockers.entries())if(height!==vision.baseBlockers[i])changes.push([i,height]);
assert(changes.length);
assert.notDeepEqual(before,seen(near,900));
add("trees-intact",[source(...near,900)]);
add("trees-cut",[source(...near,900)],{changes});
add("trees-restored",[source(...near,900)]);
const terrain=vision.ground.findIndex((height,i)=>i%columns>3&&i%columns<columns-3&&vision.blockers[i]===0&&vision.blockers[i+1]===0&&vision.blockers[i+2]===0&&height===vision.ground[i+1]&&height===vision.ground[i+2]);
assert(terrain>=0);
for(const delta of [-1,0,1]){
 add("blocker-"+delta,[source(...center(terrain),400)],{changes:[[terrain+1,vision.ground[terrain]+delta]]});
}
process.stdout.write(JSON.stringify({script:bundle.outputFiles[0].text,vision:data.vision,cases}));
