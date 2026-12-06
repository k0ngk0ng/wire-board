import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const root = resolve(import.meta.dirname, '../../..');
const output = resolve(root, '.local/redalert/verification/cursors');
mkdirSync(output, { recursive: true });
mkdirSync(resolve(output, 'tmp'), { recursive: true });
const require = createRequire(resolve(root, 'web/package.json'));
const { unzipSync } = require('fflate');
const manifest = JSON.parse(readFileSync(resolve(root, 'games/redalert/build/runtime-manifest.json'), 'utf8'));
const archive = unzipSync(readFileSync(resolve(root, 'games/redalert/assets/public', manifest.files.art.file)));
const bytes = archive['cursors/MOUSE.SHP'];
const digest = pixels => createHash('sha256').update(pixels).digest('hex');
const reference = resolve(root, 'games/redalert/tests/cursor-frames.json');
if (process.argv.includes('--reference')) {
  const original = resolve(root, '.local/redalert/reference/vanilla-conquer/common');
  const binary = resolve(output, 'reference');
  const built = spawnSync('clang++', ['-std=c++17', '-O2', '-I' + original, resolve(root, 'games/redalert/tests/cursor-reference.cpp'), resolve(original, 'lcw.cpp'), '-o', binary], { encoding: 'utf8', env: { ...process.env, TMPDIR: resolve(output, 'tmp') } });
  assert.equal(built.status, 0, built.stderr);
  writeFileSync(resolve(output, 'MOUSE.SHP'), bytes);
  const result = spawnSync(binary, [resolve(output, 'MOUSE.SHP')]);
  assert.equal(result.status, 0, result.stderr.toString());
  const frames = [];
  let offset = 0;
  for (let frame = 0; frame < bytes[0] + bytes[1] * 256; frame++) {
    const width = result.stdout.readUInt16LE(offset), height = result.stdout.readUInt16LE(offset + 2);
    offset += 4;
    frames.push({ frame, width, height, sha256: digest(result.stdout.subarray(offset, offset + width * height)) });
    offset += width * height;
  }
  assert.equal(offset, result.stdout.length);
  writeFileSync(reference, JSON.stringify({ sourceCommit: '9103a8e5aa9189ac222b74b5e439d0ae2c4fc39a', mouseSHA256: digest(bytes), frames }, null, 2) + '\n');
  process.exit(0);
}
const { decodeCursor } = await import('../web/cursors.ts');
const expected = JSON.parse(readFileSync(reference, 'utf8'));
assert.equal(digest(bytes), expected.mouseSHA256);
for (const frame of expected.frames) {
  const decoded = decodeCursor(bytes, frame.frame);
  assert.equal(decoded.width, frame.width);
  assert.equal(decoded.height, frame.height);
  assert.equal(digest(decoded.pixels), frame.sha256);
}
for (const frame of [-1, 222, 9999]) assert.throws(() => decodeCursor(bytes, frame));
for (const length of [0, 1, 8, 1000]) assert.throws(() => decodeCursor(bytes.subarray(0, length), 35));
const bad = bytes.slice();
bad.fill(255, 2 + 35 * 4, 6 + 35 * 4);
assert.throws(() => decodeCursor(bad, 35));
writeFileSync(resolve(output, 'result.json'), JSON.stringify({ passed: true, frames: expected.frames.length, originalNativeLCW: true, normal: 0, repair: 35, sell: 68, invalidInputsRejected: true }, null, 2) + '\n');
