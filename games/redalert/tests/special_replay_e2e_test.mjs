import assert from 'node:assert/strict';
import { readFileSync,writeFileSync,mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { NativeWorld } from '../web/runtime.ts';

const root=resolve(import.meta.dirname,'../../..');
const output=resolve(root,'.local/redalert/verification/special-replay');
mkdirSync(output,{recursive:true});
const require=createRequire(resolve(root,'web/package.json'));
const {unzipSync}=require('fflate');
const reference=JSON.parse(readFileSync(resolve(root,'.local/redalert/verification/world/nuclear-replay.json'),'utf8'));
const world=await NativeWorld.create(new Uint8Array(readFileSync(resolve(root,'.local/redalert/verification/world-build/core/world.wasm'))),new Map(Object.entries(unzipSync(new Uint8Array(readFileSync(resolve(root,'.local/redalert/verification/rules-data/resources/rules.zip')))))),new Uint8Array(readFileSync(resolve(root,'.local/redalert/verification/world/nuclear-initial.bin'))));
let index=0;
for(let frame=1;frame<=reference.frames;frame++){
 while(index<reference.operations.length&&reference.operations[index].frame===frame){const operation=reference.operations[index++];world.action(operation.actor,operation.action);}
 world.advance();
}
assert.equal(index,reference.operations.length);
assert.equal(world.crc(),reference.crc);
assert.deepEqual(world.view(1,true),reference.final);
assert.ok(reference.operations.some(operation=>operation.action.kind==='special'));
assert.ok(reference.operations.some(operation=>operation.action.kind==='forceAttack'));
writeFileSync(resolve(output,'result.json'),JSON.stringify({passed:true,frames:reference.frames,operations:index,crc:reference.crc,actualNuclearLaunch:true,actualForcedAttack:true,goV8Equal:true},null,2)+'\n');
