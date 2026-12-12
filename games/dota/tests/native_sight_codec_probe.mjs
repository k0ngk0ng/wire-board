import {DotaVision}from "../shared/vision.mjs";

export function prepare(input){
 const {vision:data,samples}=JSON.parse(input);
 const vision=new DotaVision(data);
 const size=vision.rows*vision.columns;
 const backing=new Uint8Array(4*(size+2)).fill(93);
 const masks=Array.from({length:4},(_,index)=>backing.subarray(index*(size+2)+1,(index+1)*(size+2)-1));
 vision.visible=masks.slice(0,2);
 vision.explored=masks.slice(2);
 const cases=samples.map(({name,state})=>({name,state:state.visionState}));
 function insert(name,values,expected="",overrides={}){
  cases.push({name,expected,state:{schema:1,updated:1,visible:[[2,1],values],explored:[[0,size],[5,1]],...overrides}});
 }
 insert("empty",[]);
 insert("full",[0,size]);
 insert("edges",[-0,1,size-1,1]);
 insert("adjacent",[0,3,3,1,4,2,7,size-7]);
 insert("alternating",Array.from({length:size},(_,index)=>index%2?1:index));
 const invalid="Error:视野检查点无效";
 const bounds="Error:视野检查点越界";
 const mismatch="Error:视野检查点不匹配";
 insert("schema",[],mismatch,{schema:2});
 insert("teams",[],mismatch,{explored:[[]]});
 insert("updated",[],mismatch,{updated:1.5});
 insert("odd",[3],invalid);
 insert("typed",new Int16Array([0,1]),invalid);
 insert("plain",{length:2,0:0,1:1},invalid);
 for(const [name,pair]of [
  ["negative-start",[-1,1]],["negative-count",[0,-1]],["zero-count",[2,0]],["end",[size,1]],["overrun",[1,size]],
  ["overlap",[0,3,2,1]],["descending",[5,1,1,1]],["unsafe",[Number.MAX_SAFE_INTEGER+1,1]],["nan",[NaN,1]],
  ["infinity",[0,Infinity]],["fraction",[0,1.25]],["partial",[3,7,12,2,14.5,1]],["string",["1",1]],["boxed",[Object(0),1]],
  ["null",[null,1]],["boolean",[true,1]],["undefined",[0,undefined]],["hole",new Array(2)],["bigint",[BigInt(1),1]],
 ])insert(name,pair,bounds);
 let current,first,earliest,serialized,reference;
 function enable(native){
  DotaVision.nativeRanges=native?globalThis.dotaVisionRanges:undefined;
  DotaVision.nativeInstall=native?globalThis.dotaVisionInstall:undefined;
  earliest=undefined;
 }
 function select(index){
  current=cases[index];
  vision.updated=-1;vision.cached=null;vision.visualRevision=0;
  for(const mask of masks){mask.fill(7);mask[3]=1;mask[size-1]=0;}
 }
 function restore(){
  try{vision.restore(current.state);return "";}
  catch(error){return error.name+":"+error.message;}
 }
 function encode(){
  vision.cached=null;
  first=vision.snapshot();
 }
 function cached(){return vision.snapshot()===first;}
 function inspect(){
  if(!current.expected&&vision.snapshot()!==current.state)throw Error("restored checkpoint identity changed");
  return [vision.visualRevision,vision.updated,vision.cached===current.state].join(",");
 }
 function serialize(){
  if(![...first.visible,...first.explored].every(Array.isArray))throw Error("vision ranges must be ordinary arrays");
  if(earliest&&JSON.stringify(earliest)!==serialized)throw Error("a later snapshot mutated an earlier mask");
  const encoded=JSON.stringify(first);
  if(!earliest){earliest=first;serialized=encoded;}
  return encoded;
 }
 function parseState(index){reference=JSON.parse(samples[index].raw);}
 function stringifyState(){return JSON.stringify(reference);}
 for(const sample of samples)sample.raw=JSON.stringify(sample.state);
 return {enable,select,restore,encode,cached,inspect,serialize,parseState,stringifyState,backing,cases:JSON.stringify(cases.map(row=>({name:row.name,expected:row.expected})))};
}
