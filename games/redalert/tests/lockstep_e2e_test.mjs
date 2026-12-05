import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { NativeWorld } from '../web/runtime.ts';

const root = resolve(import.meta.dirname, '../../..');
const output = resolve(root, '.local/redalert/verification/lockstep');
mkdirSync(output, { recursive: true });
const require = createRequire(resolve(root, 'web/package.json'));
const { unzipSync } = require('fflate');
const files = new Map(Object.entries(unzipSync(new Uint8Array(readFileSync(resolve(root, '.local/redalert/verification/rules-data/resources/rules.zip'))))));
const program = new Uint8Array(readFileSync(resolve(root, '.local/redalert/verification/world-build/core/world.wasm')));
const initial = new Uint8Array(readFileSync(resolve(output, 'initial-browser.bin')));
const reference = JSON.parse(readFileSync(resolve(output, 'go-replay.json'), 'utf8'));
const damaged = initial.slice();
damaged[damaged.length - 1] ^= 1;
await assert.rejects(() => NativeWorld.create(program, files, damaged));
const world = await NativeWorld.create(program, files, initial);
const samples = new Map(reference.samples.map((sample) => [sample.frame, sample]));
let next = 0;
const records = [];
const started = performance.now();
for (let frame = 1; frame <= reference.frames; frame++) {
  while (next < reference.operations.length && reference.operations[next].frame === frame) {
    const command = reference.operations[next++];
    world.action(command.actor, command.action);
  }
  world.advance();
  const view = world.view(0);
  for (const object of view.objects) object.selected = false;
  const sample = samples.get(frame);
  if (sample) {
    assert.equal(world.crc(), sample.crc, `native CRC differs at frame ${frame}`);
    assert.deepEqual(view, sample.view, `native projection differs at frame ${frame}`);
    records.push({ frame, crc: sample.crc, objects: view.objects.length });
  }
}
assert.equal(next, reference.operations.length);
writeFileSync(resolve(output, 'v8-replay.json'), JSON.stringify({ passed: true, frames: reference.frames, operations: next, samples: records, durationMS: Math.round(performance.now() - started), checkpointBytes: initial.length, host: 'browser-compatible WebAssembly and in-memory WASI; V8 execution' }, null, 2) + '\n');
