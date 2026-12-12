import assert from "node:assert/strict";
import {execFileSync} from "node:child_process";
import {createHash} from "node:crypto";
import {mkdirSync,readFileSync,writeFileSync,unlinkSync} from "node:fs";
import {createRequire} from "node:module";
import {fileURLToPath,pathToFileURL} from "node:url";
import path from "node:path";

const root=fileURLToPath(new URL("../../../",import.meta.url));
const base=path.join(root,".local/dota"),assets=path.join(base,"assets"),out=path.join(base,"validation/unit-picking/source");
const require=createRequire(path.join(root,"web/package.json"));
const mapSha256="326d7ea8fb2bf20bd540259ebc3e80d398cf1be79fe1827691927c9008107495";
const sha=body=>createHash("sha256").update(body).digest("hex");
const write=(name,value)=>writeFileSync(path.join(out,name+".json"),JSON.stringify(value,null,2)+"\n");
const round=value=>Math.round(value*10000)/10000;
const values=row=>Array.from(row,round);
const vector=v=>values(v.toArray());
const focus=["sven","sniper","naturesProphet","sentinel-melee","sentinel-ranged","sentinel-siege","scourge-melee","scourge-ranged","scourge-siege"];
const archiveReader=String.raw`import hashlib, json, sys
from pathlib import Path
root=Path(sys.argv[1]); out=Path(sys.argv[2])
sys.path.insert(0,str(root/'games/dota/build'))
from archive import Archive, AssetStore, normalize
from extract import slk, string_sections, model_path
cache=root/'.local/dota/cache/mpq'
class Reader(Archive):
    def read_range(self,offset,length):
        prefix=self.sha256+'-'+str(offset)+'-'+str(length)
        blob,meta=cache/(prefix+'.bin'),cache/(prefix+'.json')
        if blob.exists() and meta.exists():
            data,reference=blob.read_bytes(),json.loads(meta.read_bytes())
            if len(data)==length and hashlib.sha256(data).hexdigest()==reference['sha256'] and reference.get('evidence_id'):
                self.evidence[prefix]=reference['evidence_id']
                return data
        return super().read_range(offset,length)
source=root/'.local/dota/source'
paths=[root/'.local/dota/provided/DotA v6.83d.w3x',*(source/p for p in ['War3Patch.mpq','War3xLocal.mpq','War3x.mpq','war3.mpq'])]
store=AssetStore.__new__(AssetStore)
store.root=root
store.archives=[Reader(path,out/'archive-workspace') for path in paths]
store.sources={}

members={}
def read(member):
    content=store.read(member)
    members[member]=dict(sha256=hashlib.sha256(content).hexdigest(),bytes=len(content),archive=store.sources[normalize(member)])
    return content
ui=slk(read(r'Units\UnitUI.slk'))
balance=slk(read(r'Units\UnitBalance.slk'))
meta=slk(read(r'Units\UnitMetaData.slk'))
functions={}
for race in ['Human','Orc','Undead','NightElf','Neutral','Campaign']:
    member='Units\\'+race+'UnitFunc.txt'
    for ident,row in string_sections(read(member)).items():
        functions[ident]=(row,member)
units={}
for ident in json.load(sys.stdin):
    if ident not in ui or ident not in balance:
        units[ident]={'error':'Missing native unit definition'}
        continue
    row=ui[ident]
    profile,member=functions.get(ident,({},None))
    base=normalize(model_path(row['file']))
    filename=base
    if ident=='H00Q':
        assert row.get('fileVerFlags')=='2' and 'alternate' in profile.get('animProps','').lower()
        filename=normalize(model_path(row['file']+'_V1'))
        read(base)
    if filename not in members and store.contains(filename):
        read(filename)
    units[ident]=dict(file=row['file'],model=filename,fileVerFlags=row.get('fileVerFlags'),animProps=profile.get('animProps'),profile=member,profileScale=profile.get('Scale'),scale=row.get('scale'),modelScale=row.get('modelScale'),selZ=row.get('selZ'),selCircOnWater=row.get('selCircOnWater'),collision=balance[ident].get('collision'))
keys=['ussc','usca','ucol','uslz','usew']
print(json.dumps(dict(metadata={key:[meta[key]['slk'],meta[key]['field']] for key in keys},archives={a.path.name:dict(sha256=a.sha256,evidence=a.evidence) for a in store.archives},members=members,units=units)))`;

function archiveFields(ids){
 const env={...process.env};
 for(const key of ["HOME","TMPDIR","XDG_CACHE_HOME","XDG_CONFIG_HOME"]){
  env[key]=path.join(out,"tmp",key);
  mkdirSync(env[key],{recursive:true});
 }
 return JSON.parse(execFileSync("python3",["-B","-c",archiveReader,root,out],{env,input:JSON.stringify(ids),maxBuffer:8*1024*1024}));
}

function rawShapes(body){
 assert.equal(body.subarray(0,4).toString(),"MDLX");
 const entries=[];
 let section=null,position=4;
 while(position<body.length){
  const tag=body.subarray(position,position+4).toString("ascii"),size=body.readUInt32LE(position+4);
  position+=8;
  const end=position+size;
  assert(end<=body.length,"Truncated "+tag);
  if(tag!=="CLID"){position=end;continue;}
  assert(!section,"Multiple CLID chunks");
  section={offset:position,bytes:size,sha256:sha(body.subarray(position,end))};
  while(position<end){
   const begin=position,header=body.readUInt32LE(begin);
   assert(header>=96&&position+header+4<=end,"Bad CLID node");
   const objectId=body.readInt32LE(position+84),parentId=body.readInt32LE(position+88),flags=body.readUInt32LE(position+92);
   position+=header;
   const type=body.readUInt32LE(position);
   position+=4;
   assert(type<=3,"Unknown CLID shape type "+type);
   const vertices=[];
   for(let i=0;i<(type===2?1:2);i++){
    vertices.push([0,4,8].map(offset=>body.readFloatLE(position+offset)));
    position+=12;
   }
   const radius=type>=2?body.readFloatLE(position):0;
   if(type>=2)position+=4;
   assert(position<=end&&vertices.flat().every(Number.isFinite)&&Number.isFinite(radius),"Invalid CLID dimensions");
   entries.push({offset:begin,bytes:position-begin,objectId,parentId,type,flags,radius,vertices});
  }
 }
 return {section,entries};
}

function shapeRecords(body,instance){
 const model=instance.source.model,raw=rawShapes(body);
 assert.equal(raw.entries.length,model.collisionShapes.length);
 const objects=new Map(instance.nodes.map(node=>[node.objectId,node]));
 const shapes=model.collisionShapes.map((shape,index)=>{
  const entry=raw.entries[index],{objectId,parentId,type,flags,radius,vertices}=entry;
  assert.deepEqual([shape.objectId,shape.parentId,shape.type,shape.flags,shape.boundsRadius],[objectId,parentId,type,flags,radius]);
  assert.deepEqual(shape.vertices.slice(0,vertices.length).map(v=>Array.from(v)),vertices);
  assert(objects.get(objectId)===shape&&instance.bones[objectId]&&model.pivotPoints[objectId],"Missing CLID bone");
  const parents=[],seen=new Set([objectId]);
  let next=parentId;
  while(next!==-1){
   const parent=objects.get(next);
   assert(parent&&!seen.has(next),"Invalid CLID parent chain");
   seen.add(next);parents.push({id:next,name:parent.name});next=parent.parentId;
  }
  const size=type===2?Array(3).fill(2*radius):vertices[1].map((v,i)=>v-vertices[0][i]);
  if(type===0)assert(size.every(v=>v>0),"Degenerate CLID box");
  if(type>=2)assert(radius>0,"Empty CLID sphere or cylinder");
  return {...entry,name:shape.name,typeName:["box","plane","sphere","cylinder"][type],size,parents,pivot:Array.from(model.pivotPoints[objectId]),
   tracks:shape.animations.map(t=>({name:t.name,globalSequenceId:t.globalSequenceId,interpolation:t.interpolationType,frames:Array.from(t.frames),values:t.values.map(v=>Array.from(v))}))};
 });
 return {section:raw.section,shapes};
}

function geometryRecords(model){
 return model.geosets.map((g,index)=>{
  const count=g.vertices.length/3;
  assert(Number.isInteger(count)&&count>0&&g.vertices.every(Number.isFinite),"Invalid GEOS vertices");
  assert(g.faces.length>0&&g.faces.length%3===0&&g.faces.every(v=>v<count),"Invalid GEOS faces");
  assert([0,4].includes(g.selectionFlags),"Unknown GEOS selection flags");
  return {index,group:g.selectionGroup,flags:g.selectionFlags,selectable:!(g.selectionFlags&4),vertices:count,triangles:g.faces.length/3,
   material:g.materialId,bindings:[...new Set(g.matrixIndices)],extent:[values(g.extent.min),values(g.extent.max)]};
 });
}

function poses(instance,THREE,unit,shapes,geosets){
 const model=instance.source.model,alternate=unit.animationProperties.includes("alternate");
 const camera=new THREE.PerspectiveCamera(45,4/3,1,10000);
 camera.position.set(0,-1000,1600);camera.up.set(0,0,1);camera.lookAt(0,0,0);camera.updateMatrixWorld();
 instance.alternate=alternate;
 instance.effectOneShot=true;
 const variants=model.sequences.map((s,index)=>({index,name:s.name,interval:Array.from(s.interval),
  extent:[values(s.extent.min),values(s.extent.max)],alternate:/\balternate\b/i.test(s.name),
  normalized:s.name.replace(/\balternate\b\s*/ig,"").trim()}));
 const sequences=variants.filter(s=>s.alternate===alternate);
 const matching={stand:/^stand\b/i,walk:/^walk\b/i,attack:/^(?:attack\b|spell attack\b)/i};
 const results={},missing=[];
 const active=shapes.some(shape=>shape.tracks.length||shape.parents.length);
 for(const [kind,pattern] of Object.entries(matching)){
  const choices=sequences.filter(row=>pattern.test(row.normalized));
  if(!choices.length){
   missing.push(kind);
   choices.push(sequences.find(row=>matching.stand.test(row.normalized))??sequences[0]);
  }
  assert(choices[0],"No animation matching source form");
  const animations=[];
  for(const [choice,sequence]of choices.entries()){
   const [begin,end]=sequence.interval;
   assert(end>=begin,"Invalid "+sequence.name+" interval");
   const times=new Set([begin,Math.floor((begin+end)/2),end]);
   if(!choice){
    times.add(begin+Math.floor((end-begin)/4));
    times.add(begin+Math.floor((end-begin)*3/4));
   }
   for(const shape of shapes)for(const track of shape.tracks)for(const key of track.frames)if(key>=begin&&key<=end)times.add(key);
   const samples=[];
   const maxShift=shapes.map(()=>0);
   for(const time of [...times].sort((a,b)=>a-b)){
    if(choice&&!active)break;
    instance.sequenceIndex=sequence.index;
    instance.elapsed=time-begin;
    instance.updateAnimation(0,camera);
    instance.updateMatrixWorld(true);
    const limits=new THREE.Box3();
    const transforms=shapes.map((shape,i)=>{
     const bone=instance.bones[shape.objectId],matrix=bone.matrixWorld;
     assert(matrix.elements.every(Number.isFinite),"Invalid CLID transform "+shape.objectId);
     if(shape.type===2){
      const sphere=new THREE.Sphere(new THREE.Vector3(...shape.vertices[0]),shape.radius).applyMatrix4(matrix);
      limits.union(sphere.getBoundingBox(new THREE.Box3()));
     }else if(shape.type===0){
      const box=new THREE.Box3(...shape.vertices.map(v=>new THREE.Vector3(...v)));
      limits.union(box.applyMatrix4(matrix));
     }
     const points=shape.vertices.map(raw=>{
      const initial=new THREE.Vector3(...raw),point=initial.clone().applyMatrix4(matrix);
      maxShift[i]=Math.max(maxShift[i],initial.distanceTo(point));
      return vector(point);
     });
     return {id:shape.objectId,points,matrix:values(matrix.elements)};
    });
    const sample={time,transforms,collisionBounds:limits.isEmpty()?null:[vector(limits.min),vector(limits.max)]};
    if(!choice){
     const bounds=new THREE.Box3(),vertex=new THREE.Vector3(),visible=new Set();
     for(const binding of instance.bindings){
      const mesh=binding.mesh,index=binding.geosetIndex;
      if(visible.has(index)||!geosets[index].selectable||!mesh.visible||mesh.material.opacity<=0)continue;
      visible.add(index);
      for(let i=0;i<mesh.geometry.attributes.position.count;i++){
       mesh.getVertexPosition(i,vertex).applyMatrix4(mesh.matrixWorld);
       assert(Number.isFinite(vertex.x+vertex.y+vertex.z),"Non-finite skinned vertex");
       bounds.expandByPoint(vertex);
      }
     }
     sample.visibleSelectable=[...visible];
     sample.bounds=bounds.isEmpty()?null:[vector(bounds.min),vector(bounds.max)];
    }
    samples.push(sample);
   }
   animations.push({...sequence,maxShift:values(maxShift),samples});
  }
  results[kind]={fallback:missing.includes(kind),primary:animations[0].name,interval:animations[0].interval,primaryMaxShift:Math.max(0,...animations[0].maxShift),
   maxShift:Math.max(0,...animations.flatMap(s=>s.maxShift)),animations};
 }
 return {alternate,missing,results};
}

const report={passed:false,scope:"Base hero and lane unit object data, authenticated original MDX collision shapes, visible skinned mesh bounds and node transforms. No native engine picking priority inferred.",
 nativeRuntimeObserved:false,issues:[],units:{},missingCollision:[],absentModel:[],malformed:[],fieldGaps:[],animationFallbacks:[],emptyGeometry:[]};
mkdirSync(out,{recursive:true});
try{
 const raw=readFileSync(path.join(assets,"combat.json")),combat=JSON.parse(raw),manifest=JSON.parse(readFileSync(path.join(assets,"manifest.json")));
 const heroes=Object.entries(combat.heroes),creeps=Object.entries(combat.creeps).flatMap(([side,group])=>Object.entries(group).map(([role,unit])=>[side+"-"+role,unit]));
 const entries=[...heroes,...creeps];
 report.combatSha256=sha(raw);report.mapSha256=combat.source.mapSha256;
 assert.equal(report.mapSha256,mapSha256);
 assert.equal(heroes.length,112);assert.equal(creeps.length,6);
 const source=archiveFields(entries.map(([,unit])=>unit.id));
 write("archive",source);
 assert.equal(source.archives["DotA v6.83d.w3x"].sha256,mapSha256);
 for(const [name,record]of Object.entries(source.archives))assert.equal(manifest.sources[name],record.sha256);
 assert.deepEqual(source.metadata,{ussc:["UnitUI","scale"],usca:["UnitUI","modelScale"],ucol:["UnitBalance","collision"],uslz:["UnitUI","selZ"],usew:["UnitUI","selCircOnWater"]});
 for(const name of ["Units\\UnitUI.slk","Units\\UnitBalance.slk"])assert.deepEqual(source.members[name],combat.source.members[name]);
 const bundle=await require("esbuild").build({stdin:{contents:'export {NativeModels} from "./games/dota/web/model.mjs";export * as THREE from "three";',resolveDir:root},
  bundle:true,write:false,format:"esm",platform:"node",nodePaths:[path.join(root,"web/node_modules")]});
 const runtime=path.join(out,"runtime.mjs");
 writeFileSync(runtime,bundle.outputFiles[0].contents);
 const {THREE,NativeModels}=await import(pathToFileURL(runtime).href);
 unlinkSync(runtime);
 report.threeRevision=THREE.REVISION;
 const cache=new Map();
 const bytes={
  has:name=>Object.hasOwn(manifest.assets,name),
  get(name){
   if(!cache.has(name)){
    const entry=manifest.assets[name];
    if(!entry)return;
    const raw=readFileSync(path.join(assets,entry.file));
    assert.equal(raw.length,entry.bytes);
    assert.equal(sha(raw),entry.sha256);
    cache.set(name,raw);
   }
   return cache.get(name);
  }
 };
 const factory=new NativeModels({bytes,unresolved:new Set(),image:()=>({width:1,height:1})});
 for(const [key,unit]of entries){
  const native=source.units[unit.id];
  const result={id:unit.id,key,model:unit.model,profile:native,modelScale:unit.modelScale,selectionScale:unit.selectionScale??null,collision:unit.collision};
  report.units[key]=result;
  try{
   assert(!native.error,native.error);
   const member=source.members[native.model],entry=manifest.assets[unit.model];
   if(!member||!entry)report.absentModel.push(key);
   assert(member&&entry,"Missing declared MDX");
   const body=bytes.get(unit.model);
   assert.equal(unit.model,native.model);
   assert.equal(member.sha256,sha(body));assert.equal(member.archive,entry.source);
   assert.equal(Number(unit.modelScale),Number(native.modelScale??1));
   assert.equal(unit.collision,Number(native.collision??0));
   const scale=native.profileScale??native.scale;
   if(unit.selectionScale===undefined)report.fieldGaps.push({key,field:"selectionScale",original:scale});
   else assert.equal(Number(unit.selectionScale),Number(scale??1),"Unknown selection scale source");
   const instance=factory.create(unit.model,0);
   assert(instance,"Missing original model");
   const model=instance.source.model;
   if(unit.id==="H00Q")assert.equal(model.sequences[17].name,"Walk Alternate - 1");
   const {section,shapes}=shapeRecords(body,instance);
   if(!shapes.length)report.missingCollision.push(key);
   const geosets=geometryRecords(model);
   const animations=poses(instance,THREE,unit,shapes,geosets);
   const stand=animations.results.stand.animations[0],bounds=stand.samples[0].collisionBounds;
   result.clippedByStandExtent=bounds&&bounds[0].some((min,i)=>min<stand.extent[0][i]-0.01||bounds[1][i]>stand.extent[1][i]+0.01);
   if(animations.missing.length)report.animationFallbacks.push({key,missing:animations.missing});
   if(!animations.results.stand.animations[0].samples.some(sample=>sample.bounds))report.emptyGeometry.push(key);
   Object.assign(result,{source:member,selectionSource:native.profileScale===null?"UnitUI.scale":"UnitFunc.Scale",clid:section,shapes,
    extent:[values(model.extent.min),values(model.extent.max)],geosets,animations});
  }catch(error){
   report.malformed.push(key);
   report.issues.push({key,reason:error.message.slice(0,300),at:error.stack.split("\n").find(line=>line.includes("unit_pick_source"))});
  }
 }
 const units=Object.values(report.units),shapes=units.flatMap(u=>u.shapes??[]),geosets=units.flatMap(u=>u.geosets??[]);
 report.summary={heroes:heroes.length,creeps:creeps.length,files:new Set(units.map(u=>u.model)).size,spheres:shapes.filter(s=>s.typeName==="sphere").length,
  boxes:shapes.filter(s=>s.typeName==="box").length,shapes:shapes.length,parented:shapes.filter(s=>s.parents.length).length,
  selectable:geosets.filter(g=>g.selectable).length,unselectable:geosets.filter(g=>!g.selectable).length,
  animated:units.filter(u=>u.shapes?.some(s=>s.tracks.length)).map(u=>u.key),
  clippedByStandExtent:units.filter(u=>u.clippedByStandExtent).map(u=>u.key),
  primaryShifted:Object.fromEntries(["stand","walk","attack"].map(key=>[key,Object.fromEntries(units.filter(u=>u.animations?.results[key].primaryMaxShift>0).map(u=>[u.key,u.animations.results[key].primaryMaxShift]))])),
  shifted:Object.fromEntries(["stand","walk","attack"].map(key=>[key,Object.fromEntries(units.filter(u=>u.animations?.results[key].maxShift>0).map(u=>[u.key,u.animations.results[key].maxShift]))]))};
 write("focus",Object.fromEntries(focus.map(key=>[key,report.units[key]])));
 assert.equal(report.issues.length,0,JSON.stringify(report.issues.slice(0,5)));
 assert.deepEqual([...report.missingCollision].sort(),["venomancer","windrunner"]);
 assert.equal(report.summary.shapes,235);assert.equal(report.summary.spheres,205);
 assert.equal(report.summary.boxes,30);assert.equal(report.summary.parented,0);
 assert.equal(report.summary.selectable,698);assert.equal(report.summary.unselectable,84);
 for(const key of ["sven","sniper","sentinel-melee","sentinel-ranged","scourge-melee","scourge-ranged"])assert(report.units[key].clippedByStandExtent,key);
 assert(report.summary.shifted.attack.naturesProphet>0);
 for(const key of ["sven","sniper","sentinel-melee","scourge-melee"])assert(report.units[key].shapes.every(shape=>!shape.tracks.length));
 report.passed=true;
}finally{
 write("result",report);
 write("summary",{...report,units:undefined});
 console.log(JSON.stringify({...report,units:undefined}));
}
