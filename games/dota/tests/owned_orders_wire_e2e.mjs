import assert from "node:assert/strict";
import {mkdir,writeFile}from "node:fs/promises";
import {encodeOperation,decodeOperation,decodeOperations}from "../shared/movement.mjs";

const out=new URL("../../../.local/dota/validation/owned-orders/",import.meta.url);
await mkdir(out,{recursive:true});
const cases=[],entries=[
 ["unitAbilityOrder",26,{arg:65535}],
 ["unitAbilityTarget",27,{arg:65535,target:0xffffffff}],
 ["unitAbilityPoint",28,{arg:1,x:-8192,y:8191}],
 ["unitPickup",29,{arg:0,target:1}],
];
for(const queue of [false,true]){
 const packets=[];
 for(const [type,code,fields]of entries){
  const op={type,actor:9,frame:500,sequence:packets.length+1,unit:0xffffffff,...fields,...(queue?{queue:true}:{})};
  const encoded=encodeOperation(op),packet=new Uint8Array(encoded);
  assert.equal(packet.length,code===26?16:20);
  assert.equal(packet[0],code|(queue?128:0));
  assert.deepEqual(decodeOperation(encoded),{x:0,y:0,target:0,...op});
  assert.throws(()=>decodeOperation(encoded.slice(0,-4)));
  for(const unit of [0,-1,0x100000000,1.5])assert.throws(()=>encodeOperation({...op,unit}));
  if(code!==29)for(const arg of [-1,65536,2.5])assert.throws(()=>encodeOperation({...op,arg}));
  if(code===28)for(const field of ["x","y"])for(const value of [-8193,8192,0.5])assert.throws(()=>encodeOperation({...op,[field]:value}));
  if(code===27||code===29)for(const target of [0,-1,0x100000000,0.5])assert.throws(()=>encodeOperation({...op,target}));
  packets.push(packet);
 }
 const stream=Buffer.concat(packets);
 assert.equal(stream.length,76);
 assert.deepEqual(decodeOperations(stream),packets.map(packet=>decodeOperation(packet.buffer)));
 assert.throws(()=>decodeOperations(stream.subarray(0,-1)));
 cases.push({queue,hex:stream.toString("hex"),bytes:packets.map(packet=>packet.byteLength)});
}
assert.equal(cases[1].hex,"9a09ffff01000000f4010000ffffffff9b09ffff02000000f4010000ffffffffffffffff9c09010003000000f4010000ffffffff00e0ff1f9d09000004000000f4010000ffffffff01000000");
await writeFile(new URL("wire.json",out),JSON.stringify({passed:true,cases},null,2)+"\n");
console.log(JSON.stringify(cases));
