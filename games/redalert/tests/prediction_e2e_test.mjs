import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { NativeWorld } from '../web/runtime.ts';
import { LocalClient, ResyncRequired, mergeStreamData } from '../web/client.ts';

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

const fastWorld = await NativeWorld.create(program, files, initial);
let fastSaves = 0, fastRestores = 0;
const originalSave = fastWorld.saveMemory.bind(fastWorld);
const originalRestore = fastWorld.restoreMemory.bind(fastWorld);
fastWorld.saveMemory = reuse => { fastSaves++; return originalSave(reuse); };
fastWorld.restoreMemory = snap => { fastRestores++; return originalRestore(snap); };
const fastClient = new LocalClient(fastWorld, 0, '0123456789abcdef', () => {}, async () => {}, 0);
fastClient.accept({ e: '0123456789abcdef', a: 0, f: 0, r: 0, s: 0, l: 255, t: 60 }, 0);
fastClient.step(100);
assert.equal(fastWorld.frame, 6, 'fastest prediction retained the old 15 FPS wall clock');
fastClient.accept({ e: '0123456789abcdef', a: 0, f: 0, r: 0, s: 0, l: 255 }, 100);
fastClient.step(200);
assert.equal(fastWorld.frame, 12, 'sparse stream packets reset the known simulation speed');
fastClient.step(1000);
assert.equal(fastWorld.frame, 12, 'fast prediction must remain bounded to 200 milliseconds');
const savesBeforeClean = fastSaves, restoresBeforeClean = fastRestores;
for (let frame = 4; frame <= 12; frame += 4) fastClient.accept({ e: '0123456789abcdef', a: 0, f: frame, r: 0, s: 0, l: 255 }, 1000 + frame * 17);
assert.equal(fastRestores, restoresBeforeClean, 'clean prediction restored 64MB memory on command-free heartbeat');
assert.equal(fastSaves, savesBeforeClean, 'clean prediction resaved 64MB memory on command-free heartbeat');
assert.equal(mergeStreamData({ e: '0123456789abcdef', a: 0, f: 0, r: 0, s: 0, l: 15, m: 'DESOLATE' }, { e: '0123456789abcdef', a: 0, f: 4, r: 0, s: 0, l: 15 }).m, 'DESOLATE', 'stream delta discarded map id');
assert.throws(() => fastClient.accept({ e: '0123456789abcdef', a: 0, f: 0, r: 0, s: 0, l: 255, t: 7 }, 1000), ResyncRequired);

const targetedInitial = new Uint8Array(readFileSync(resolve(root, '.local/redalert/verification/world/object-target-initial.bin')));
const targetedReference = JSON.parse(readFileSync(resolve(root, '.local/redalert/verification/world/object-target.json'), 'utf8'));
const targetedWorld = await NativeWorld.create(program, files, targetedInitial);
const targetedMCV = targetedWorld.view(0).objects.find(object => object.name === 'MCV' && object.owner === 12);
targetedWorld.action(0, { kind: 'command', objectType: targetedMCV.type + 1, id: targetedMCV.id, units: [[targetedMCV.type, targetedMCV.id]] });
for (let frame = 0; frame < 90; frame++) targetedWorld.advance();
assert.ok(targetedWorld.view(0).objects.some(object => object.name === 'FACT' && object.owner === 12), 'object deployment used stale pointer coordinates');
assert.equal(targetedWorld.crc(), targetedReference.crc, 'object target command differs between Go and V8');

client.step(300000);
assert.ok(world.frame <= client.confirmedFrame + 3, 'missing updates allow unlimited prediction');
assert.throws(() => client.accept({ e: 'changed', a: 0, f: reference.frames, r: 0, s: 0, l: 255 }, 300001));
writeFileSync(resolve(output, 'result.json'), JSON.stringify({ passed: true, frames: reference.frames, samples: records, immediateLocalInput: true, rejectedInputRolledBack: true, predictionLimit: 3, changes }, null, 2) + '\n');
