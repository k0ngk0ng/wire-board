import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { NativeWorld } from '../web/runtime.ts';
import { LocalClient, ResyncRequired } from '../web/client.ts';

const root = resolve(import.meta.dirname, '../../..');
const output = resolve(root, '.local/redalert/verification/prediction');
mkdirSync(output, { recursive: true });
const require = createRequire(resolve(root, 'web/package.json'));
const { unzipSync } = require('fflate');
const program = new Uint8Array(readFileSync(resolve(root, '.local/redalert/verification/world-build/core/world.wasm')));
const files = new Map(Object.entries(unzipSync(new Uint8Array(readFileSync(resolve(root, '.local/redalert/verification/rules-data/resources/rules.zip'))))));
const initial = new Uint8Array(readFileSync(resolve(root, '.local/redalert/verification/lockstep/initial-browser.bin')));
const reference = JSON.parse(readFileSync(resolve(root, '.local/redalert/verification/lockstep/go-replay.json'), 'utf8'));
const samples = new Map(reference.samples.map(sample => [sample.frame, sample]));
const kinds = ['select', 'command', 'build', 'hold', 'cancel', 'placement', 'place', 'stop', 'area', 'sell', 'repair', 'guard', 'scatter', 'selectAdd', 'dismiss', 'forceAttack', 'forceMove', 'special'];
const encode = operation => {
  const action = operation.action;
  const row = [operation.frame, operation.actor, 0, kinds.indexOf(action.kind), action.objectType ?? 0, action.id ?? 0, action.x ?? 0, action.y ?? 0, action.x2 ?? 0, action.y2 ?? 0];
  if (action.units?.length) row.push(action.units.length, ...action.units.flat());
  else while (row.length > 4 && row.at(-1) === 0) row.pop();
  return row;
};
const world = await NativeWorld.create(program, files, initial);
const sent = [];
let changes = 0;
const client = new LocalClient(world, 0, '0123456789abcdef', () => { changes++; }, async input => { sent.push(input); }, 0);
const mcv = world.view(0).objects.find(object => object.name === 'MCV');
client.select([[mcv.type, mcv.id]]);
const before = changes;
client.submit({ kind: 'command', units: [[mcv.type, mcv.id]], x: mcv.centerX + 48, y: mcv.centerY }, 0);
assert.ok(changes > before, 'local input waited for a network acknowledgement');
assert.equal(sent.length, 1);
const records = [];
let previousFrame = 0;
for (let frame = 1; frame <= reference.frames; frame++) {
  const now = Math.floor(frame * 1000 / 15);
  for (let at = Math.floor((frame - 1) * 1000 / 15); at < now; at += 17) client.step(at);
  if (frame % 3 === 0 || samples.has(frame)) {
    const commands = reference.operations.filter(operation => operation.frame > previousFrame && operation.frame <= frame).map(encode);
    const sample = samples.get(frame);
    client.accept({ e: '0123456789abcdef', a: 0, f: frame, r: frame >= 3 ? 1 : 0, s: 0, x: frame >= 3 ? 1 : 0, l: 255, c: commands, ...(sample ? { h: sample.crc.toString(16).padStart(8, '0'), hf: frame } : {}) }, now);
    previousFrame = frame;
    if (sample) {
      assert.equal(client.authoritativeCRC, sample.crc, `authority CRC differs at ${frame}`);
      const actual = structuredClone(client.authoritativeView);
      for (const object of actual.objects) object.selected = false;
      assert.deepEqual(actual, sample.view, `authority projection differs at ${frame}`);
      records.push({ frame, crc: sample.crc });
    }
  }
  assert.ok(world.frame <= client.confirmedFrame + 3, 'prediction exceeded its frozen window');
}
assert.equal(client.pendingCount, 0);
assert.doesNotThrow(()=>client.accept({e:'0123456789abcdef',a:0,f:reference.frames+1,b:reference.frames-179,resync:true,r:1,s:0,x:1,l:255,c:[]},Math.floor((reference.frames+1)*1000/15)));
const failedWorld=await NativeWorld.create(program,files,initial);
const failedClient=new LocalClient(failedWorld,0,'0123456789abcdef',()=>{},async()=>{throw new Error('operation refused');},0);
const failedMCV=failedWorld.view(0).objects.find(object=>object.name==='MCV');
failedClient.select([[failedMCV.type,failedMCV.id]]);
failedClient.submit({kind:'command',x:failedMCV.centerX+48,y:failedMCV.centerY},0);
await Promise.resolve();await Promise.resolve();
assert.throws(()=>failedClient.step(20),ResyncRequired,'rejected network prediction did not request recovery');

client.step(300000);
assert.ok(world.frame <= client.confirmedFrame + 3, 'missing updates allow unlimited prediction');
assert.throws(() => client.accept({ e: 'changed', a: 0, f: reference.frames, r: 0, s: 0, l: 255 }, 300001));
writeFileSync(resolve(output, 'result.json'), JSON.stringify({ passed: true, frames: reference.frames, samples: records, immediateLocalInput: true, rejectedInputRolledBack: true, predictionLimit: 3, changes }, null, 2) + '\n');
