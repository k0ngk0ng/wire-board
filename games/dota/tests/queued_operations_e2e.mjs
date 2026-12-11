import assert from "node:assert/strict";
import {mkdir,writeFile}from "node:fs/promises";
import {encodeOperation,decodeOperation,decodeOperations}from "../shared/movement.mjs";

const directory=new URL("../../../.local/dota/validation/queued-operations/",import.meta.url);
await mkdir(directory,{recursive:true});
const results=[];
async function scenario(name,run){try{await run();results.push({name,passed:true});}catch(error){results.push({name,passed:false,error:error.message});}}
const types=["move","attack","stop","hold","patrol","attackMove","pickup","cast","groundCast","use","useTarget","usePoint","unitMove","unitAttack","unitStop","unitHold","abilityOrder"];
function operation(type,queue){return {type,actor:9,sequence:0xffffffff,frame:123,arg:65535,unit:0xffffffff,target:0xfedcba98,x:-8192,y:8191,...(queue===undefined?{}:{queue})};}

await scenario("all queued operations preserve payload and exact byte count",()=>{
 for(const type of types){
  const plain=encodeOperation(operation(type)),queued=encodeOperation(operation(type,true));
  assert.equal(queued.byteLength,plain.byteLength);assert.ok([12,16,20].includes(queued.byteLength));
  const plainBytes=new Uint8Array(plain),queuedBytes=new Uint8Array(queued);
  assert.equal(queuedBytes[0],plainBytes[0]|0x80);assert.deepEqual(queuedBytes.slice(1),plainBytes.slice(1));
  const decoded=decodeOperation(queued);assert.equal(decoded.queue,true);assert.equal(decoded.arg,65535);
  const {queue,...rest}=decoded;assert.deepEqual(rest,decodeOperation(plain));
 }
});
await scenario("mixed stream retains each queue flag and full-width data",()=>{
 const inputs=types.flatMap(type=>[operation(type),operation(type,true)]),parts=inputs.map(op=>new Uint8Array(encodeOperation(op))),length=parts.reduce((sum,part)=>sum+part.length,0),bytes=new Uint8Array(length);let offset=0;
 for(const part of parts){bytes.set(part,offset);offset+=part.length;}
 const values=decodeOperations(bytes);assert.equal(values.length,inputs.length);
 for(let index=0;index<inputs.length;index++){assert.deepEqual(values[index],decodeOperation(parts[index].buffer));assert.equal(values[index].queue,index%2===1?true:undefined);}
 const unit=values.find(op=>op.type==="unitAttack"&&op.queue);assert.equal(unit.unit,0xffffffff);assert.equal(unit.target,0xfedcba98);
 const move=values.find(op=>op.type==="unitMove"&&op.queue);assert.equal(move.x,-8192);assert.equal(move.y,8191);
});
await scenario("false flag preserves old binary and decoded object shape",()=>{
 for(const type of types){assert.deepEqual(new Uint8Array(encodeOperation(operation(type,false))),new Uint8Array(encodeOperation(operation(type))));assert.equal(Object.hasOwn(decodeOperation(encodeOperation(operation(type,false))),"queue"),false);}
 assert.deepEqual(decodeOperations(new Uint8Array()),[]);
});
await scenario("configuration and malformed flags reject on both encode and decode",()=>{
 for(const type of ["pick","learn","buy","sell","restart","clock","autocastOn","autocastOff"]){
  assert.throws(()=>encodeOperation(operation(type,true)));
  const bytes=new Uint8Array(encodeOperation({...operation(type),arg:0}));bytes[0]|=0x80;
  assert.throws(()=>decodeOperation(bytes.buffer));assert.throws(()=>decodeOperations(bytes));
 }
 for(const queue of [null,0,1,"true",[],{}])assert.throws(()=>encodeOperation(operation("move",queue)));
});
await scenario("unknown and truncated queued records reject atomically",()=>{
 for(const code of [0x80,0xff]){const bytes=new Uint8Array(12);bytes[0]=code;assert.throws(()=>decodeOperation(bytes.buffer));assert.throws(()=>decodeOperations(bytes));}
 const bytes=new Uint8Array(encodeOperation(operation("unitMove",true)));
 for(let length=1;length<bytes.length;length++){assert.throws(()=>decodeOperation(bytes.slice(0,length).buffer));assert.throws(()=>decodeOperations(bytes.slice(0,length)));}
});

const report={passed:results.every(result=>result.passed),maximumOperationBytes:20,results};
await writeFile(new URL("protocol.json",directory),JSON.stringify(report,null,2)+"\n");
console.log(JSON.stringify(report));if(!report.passed)process.exitCode=1;
