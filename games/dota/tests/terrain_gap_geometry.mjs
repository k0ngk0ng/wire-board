import assert from "node:assert/strict";
import {readFileSync,writeFileSync,mkdirSync}from "node:fs";
import {createHash}from "node:crypto";
import * as THREE from "three";
import modelModule from "mdx-m3-viewer/dist/cjs/parsers/mdlx/model.js";
import variationsModule from "mdx-m3-viewer/dist/cjs/viewer/handlers/w3x/variations.js";
import {DotaTerrain}from "../web/terrain.mjs";

const Model=modelModule.default??modelModule;
const variation=variationsModule.default??variationsModule;
const dir=".local/dota/assets/",out=".local/dota/validation/terrain-gaps/"+(process.argv.includes("--red")?"red":"final")+"/";
mkdirSync(out,{recursive:true});
const sha=bytes=>createHash("sha256").update(bytes).digest("hex");
const scene=JSON.parse(readFileSync(dir+"scene.json")),manifest=JSON.parse(readFileSync(dir+"manifest.json"));
const data=new Map(),sources=new Map(),used=new Map();
const norm=path=>path.replaceAll("/","\\").toLowerCase();
for(const path of new Set([...manifest.groups.terrain,"terrainart\\clifftypes.slk","terrainart\\terrain.slk"])){
 const entry=manifest.assets[path],bytes=new Uint8Array(readFileSync(dir+entry.file));
 assert.equal(sha(bytes),entry.sha256,path);
 data.set(path,bytes.buffer);
}

const models={
 texture(path){
  const key=norm(path),raw=new DataView(data.get(key)),image=new THREE.Texture({width:raw.getUint32(12,true),height:raw.getUint32(16,true)});
  image.userData.source=key;
  return image;
 },
 load(path){
  const key=norm(path);
  used.set(key,(used.get(key)??0)+1);
  if(!sources.has(key)){
   const native=new Model();
   assert(data.has(key),key);
   native.load(data.get(key));
   const geometries=native.geosets.map(source=>{
    const geometry=new THREE.BufferGeometry();
    geometry.setAttribute("position",new THREE.BufferAttribute(source.vertices,3));
    geometry.setAttribute("normal",new THREE.BufferAttribute(source.normals,3));
    geometry.setAttribute("uv",new THREE.BufferAttribute(source.uvSets[0],2));
    geometry.setIndex(new THREE.BufferAttribute(source.faces,1));
    return geometry;
   });
   sources.set(key,{model:native,geometries});
  }
  return sources.get(key);
 },
};
const map=new Uint8Array(readFileSync(dir+"scene.w3x"));
const terrain=new DotaTerrain({bytes:data},models,map.buffer,scene.ramps);
const corners=terrain.environment.corners;
const [left,bottom]=terrain.environment.centerOffset;
const report={passed:false,nativeRuntimeObserved:false,sceneSha256:sha(map),w3e:sha(terrain.map.get("war3map.w3e").bytes()),originalModels:{},failures:[]};
const check=(ok,name)=>{if(!ok)report.failures.push(name);};
const covered=new Set(),required=new Map(),outer=new Set(),missing=[],overlapTiles=[];
function count(path){
 const name=norm(path);
 required.set(name,(required.get(name)??0)+1);
 assert(data.has(name),name);
}
for(const [x,y,w,h,,path]of scene.ramps.transitions){
 for(let i=x;i<x+w;i++)for(let j=y;j<y+h;j++)covered.add(j*terrain.columns+i);
 count(path);
}
let walls=0,outerWalls=0;
for(let y=0;y<terrain.rows;y++)for(let x=0;x<terrain.columns;x++){
 const local=[corners[y+1][x],corners[y+1][x+1],corners[y][x+1],corners[y][x]];
 const levels=local.map(c=>c.layerHeight),base=Math.min(...levels);
 const ramp=local.every(c=>c.ramp)&&(levels[0]!==levels[2]||levels[1]!==levels[3]);
 if(covered.has(y*terrain.columns+x)||ramp||levels.every(value=>value===base))continue;
 const tag=levels.map(value=>String.fromCharCode(65+value-base)).join("");
 const profile=terrain.cliffs[local[3].cliffTexture===15?1:local[3].cliffTexture];
 const name=profile.string("cliffModelDir");
 const path=norm("doodads\\terrain\\"+name+"\\"+name+tag+variation(name,tag,local[3].cliffVariation)+".mdx");
 count(path);walls++;
 if(path.endsWith("cliffsbabb1.mdx"))overlapTiles.push({x,y,base,path});
 if(!x||!y){outer.add(path);outerWalls++;}
 if(!terrain.isCliff(x,y)||!terrain.rockFaces[y*terrain.columns+x]?.length)missing.push({x,y,levels,path});
}
for(const [path,instances]of required){
 report.originalModels[path]={sha256:manifest.assets[path].sha256,required:instances,actual:used.get(path)??0};
 check(used.get(path)===instances,"MDX placement "+path);
}
const cliffMeshes=terrain.group.children.filter(mesh=>mesh.name.startsWith("dota-cliffs-"));
report.layout={walls,outerWalls,outerModels:outer.size,transitions:scene.ramps.transitions.length,entrances:terrain.entrances.reduce((a,b)=>a+b),missing,placed:cliffMeshes.reduce((sum,mesh)=>sum+mesh.userData.sourceTiles,0)};
check(walls===2158&&outerWalls===115&&outer.size===49&&covered.size===158&&report.layout.entrances===181,"source heights and transitions");
check(missing.length===0&&report.layout.placed===walls+79,"all original cliff cells");
check(cliffMeshes.length===2&&cliffMeshes.every(mesh=>/\\c_cliff[01]\.blp$/.test(mesh.material.map.userData.source)),"Felwood original materials");
const right=left+terrain.columns*128,top=bottom+terrain.rows*128;
function seams(quantize){
 const free=new Map();
 for(const [meshIndex,mesh]of terrain.group.children.entries()){
  const shape=mesh.geometry,indices=shape.index.array,positions=shape.attributes.position.array;
  const points=[];
  for(let i=0;i<positions.length;i+=3)points.push([positions[i],positions[i+1],positions[i+2]].map(n=>quantize?Math.round(n*quantize)/quantize:n));
  const keys=points.map(row=>row.join(","));
  for(let i=0;i<indices.length;i+=3)for(let j=0;j<3;j++){
   const a=indices[i+j],b=indices[i+(j+1)%3],u=keys[a],v=keys[b];
   if(u===v)continue;
   const key=u<v?u+"|"+v:v+"|"+u;
   if(free.has(key))free.delete(key);
   else free.set(key,{a:points[a],b:points[b],mesh:meshIndex});
  }
 }
 const internal=[];
 for(const edge of free.values()){
  const {a,b}=edge;
  if(a[0]===b[0]&&(a[0]===left||a[0]===right)||a[1]===b[1]&&(a[1]===bottom||a[1]===top))continue;
  internal.push(edge);
 }
 return internal;
}
function inspectOpenEdges(edges){
 const split=edges.filter(({a,b})=>a[0]===b[0]||a[1]===b[1]);
 const shared=split.filter(entry=>entry.mesh===0);
 check(shared.length===3&&split.length===12,"three collinear ramp ends");
 for(const {a,b} of shared){
  const first=Math.min(a[0],b[0]),last=Math.max(a[0],b[0]),height=Math.min(a[2],b[2]);
  const segments=split.filter(edge=>edge.mesh!==0&&edge.a[1]===a[1]&&edge.b[1]===a[1]).map(edge=>[edge.a,edge.b].sort((p,q)=>p[0]-q[0])).sort((p,q)=>p[0][0]-q[0][0]);
  check(segments.length===3&&segments[0][0][0]===first&&segments.at(-1)[1][0]===last&&segments.every(([p,q],i)=>p[2]===height+(p[0]-first)/2&&q[2]===height+(q[0]-first)/2&&(!i||segments[i-1][1][0]===p[0])),"ground and cliff slopes coincide");
 }
 const key=(a,b)=>[a.join(","),b.join(",")].sort().join("|");
 const native=new Set();
 for(const {x,y,base,path}of overlapTiles){
  const g=sources.get(path).model.geosets[0];
  const triangle=Array.from(g.faces.slice(18,21),index=>{
   const wx=left+128*x+g.vertices[index*3+1],wy=bottom+128*y-g.vertices[index*3];
   return [wx,wy,(base-2)*128+g.vertices[index*3+2]+terrain.baseHeight(wx,wy)].map(Math.fround);
  });
  for(let i=0;i<3;i++)native.add(key(triangle[i],triangle[(i+1)%3]));
 }
 const other=edges.filter(({a,b})=>a[0]!==b[0]&&a[1]!==b[1]);
 const matched=other.filter(({a,b})=>native.delete(key(a,b)));
 check(overlapTiles.length===56&&!native.size&&matched.length===other.length,"only original BABB1 reversed faces have odd edge counts");
 report.joints={straightRampEnds:shared.length,collinearEdges:split.length,nativeOverlaps:overlapTiles.length,nativeEdges:matched.length,unexplained:edges.length-matched.length-split.length};
}
for(const scale of [0,256,1]){
 const edges=seams(scale);
 if(!scale)inspectOpenEdges(edges);
 report["edges"+scale]=edges.length;
 writeFileSync(out+"edges-"+scale+".json",JSON.stringify(edges)+"\n");
}
report.meshes=cliffMeshes.map(mesh=>({name:mesh.name,tiles:mesh.userData.sourceTiles,positions:mesh.geometry.attributes.position.count,indices:mesh.geometry.index.count,uv:sha(new Uint8Array(mesh.geometry.attributes.uv.array.buffer)),normal:sha(new Uint8Array(mesh.geometry.attributes.normal.array.buffer))}));
report.buffers=terrain.group.children.map(mesh=>Object.fromEntries(Object.entries({...mesh.geometry.attributes,index:mesh.geometry.index}).map(([name,attr])=>[name,sha(new Uint8Array(attr.array.buffer))])));
const original={vertices:0,indices:0};
for(const [name,instances]of required){
 for(const shape of sources.get(name)?.geometries??[]){
  original.vertices+=shape.attributes.position.count*instances;
  original.indices+=shape.index.count*instances;
 }
}
check(report.meshes.reduce((sum,row)=>sum+row.positions,0)===original.vertices&&report.meshes.reduce((sum,row)=>sum+row.indices,0)===original.indices,"unchanged original vertex and triangle counts");
report.originalGeometry=original;
report.heights=[-640,-576,-512,-448,-384].map(x=>terrain.height(x,-64));
check(JSON.stringify(report.heights)==="[768,800,832,864,896]","river ramp");
terrain.buildWater(scene.water);
report.waterCells=terrain.waterCovered.reduce((sum,current)=>sum+current,0);
check(terrain.waterHeight(-1600,-576)>terrain.height(-1600,-576)&&terrain.height(-195,-290)>terrain.waterHeight(-195,-290),"shoreline");
report.passed=!report.failures.length;
writeFileSync(out+"geometry.json",JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify({passed:report.passed,missing:missing.length,exact:report.edges0,fixed:report.edges256,rounded:report.edges1,failures:report.failures.length}));
if(!report.passed)process.exitCode=1;
