import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { resolve, dirname } from 'node:path';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const root = resolve(import.meta.dirname, '../../..');
const output = resolve(root, '.local/redalert/verification/client-assets');
mkdirSync(output, { recursive: true });
const require = createRequire(resolve(root, 'web/package.json'));
const { buildSync } = require('esbuild');
const bundle = resolve(output, 'assets.mjs');
buildSync({ entryPoints: [resolve(root, 'games/redalert/web/assets.ts')], outfile: bundle, bundle: true, format: 'esm', platform: 'browser', target: 'es2022', alias: { fflate: resolve(dirname(require.resolve('fflate')), '../esm/browser.js') } });
const { loadGameAssets, indexedRGBA } = await import(pathToFileURL(bundle).href);
const manifest = JSON.parse(readFileSync(resolve(root, 'games/redalert/build/runtime-manifest.json'), 'utf8'));
const requests = [];
const server = createServer((request, response) => {
  const resource = Object.values(manifest.files).find((row) => '/' + row.file === request.url);
  if (!resource) { response.writeHead(404).end(); return; }
  const bytes = readFileSync(resolve(root, 'games/redalert/assets/public', resource.file));
  requests.push({ file: resource.file, bytes: bytes.length });
  response.writeHead(200, { 'Content-Type': resource.mime, 'Content-Length': bytes.length }).end(bytes);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
try {
  const progress = [];
  const base = `http://127.0.0.1:${server.address().port}`;
  const assets = await loadGameAssets(base, (value) => progress.push(value), new AbortController().signal);
  assert.equal(assets.shapes.size, 1002);
  assert.equal(assets.maps.size, 14);
  assert.equal(assets.snowPalette.length, 768);
  assert.equal(assets.snowRemaps.length, 2048);
  assert.ok(assets.shapes.has('SIDE1NA.SHP'));
  assert.ok(assets.fonts.has('12METFNT.FNT'));
  assert.equal(assets.sounds.size, 311);
  const font = assets.fonts.get('12METFNT.FNT');
  assert.equal(font.height, 16);
  assert.ok(font.glyphs.get(48).pixels.some(value => value > 0));
  assert.ok(font.glyphs.get(49).width > 0);
  const originalUI = {};
  for (const name of ['SIDE1NA.SHP', 'SIDE2NA.SHP', 'SIDE3NA.SHP', 'NATORADR.SHP', 'REPAIR.SHP', 'SELL.SHP', 'MAP.SHP', 'TABS.SHP']) {
    const image = assets.shapes.get(name);
    assert.ok(image, name);
    originalUI[name] = createHash('sha256').update(indexedRGBA(image, name === 'TABS.SHP' ? 2 : 0, assets.palette, assets.remaps)).digest('hex');
  }
  for (const clip of assets.sounds.values()) {
    assert.ok(clip.bytes.length > 0 && clip.durationMS <= 5000);
    assert.equal(new TextDecoder().decode(clip.bytes.subarray(0, 4)), 'fLaC');
  }
  assert.equal(assets.map.cells.length, assets.map.width * assets.map.height);
  const references = JSON.parse(readFileSync(resolve(root, 'games/redalert/tests/original-frames.json'), 'utf8'));
  for (const sample of references) {
    const shape = assets.shapes.get(sample.name);
    assert.ok(shape, sample.name);
    const offset = sample.frame * shape.width * shape.height;
    const pixels = shape.pixels.subarray(offset, offset + shape.width * shape.height);
    assert.equal(createHash('sha256').update(pixels).digest('hex'), sample.sha256, sample.name);
  }
  const shape = assets.shapes.get('MCV.SHP');
  const first = indexedRGBA(shape, 0, assets.palette, assets.remaps, 0);
  const second = indexedRGBA(shape, 0, assets.palette, assets.remaps, 1);
  assert.notDeepEqual(first, second);
  assert.ok(first.some((value, index) => index % 4 === 3 && value === 255));
  assert.ok(first.some((value, index) => index % 4 === 3 && value === 0));
  const shadowChecks = [];
  for (const [theater, palette, remaps, alpha, extension] of [['temperate', assets.palette, assets.remaps, 130, 'TEM'], ['snow', assets.snowPalette, assets.snowRemaps, 75, 'SNO']]) {
    for (const name of ['POWR.SHP', 'PROC.SHP', 'E1.SHP', 'MCV.SHP', '2TNK.SHP', 'T01.' + extension]) {
      const sprite = assets.shapes.get(name);
      const pixels = sprite.pixels.subarray(0, sprite.width * sprite.height);
      const marks = pixels.filter(pixel => pixel === 4).length;
      assert.ok(marks > 0);
      for (let color = -1; color < 8; color++) {
        const raw = indexedRGBA(sprite, 0, palette, remaps, color);
        const shaded = indexedRGBA(sprite, 0, palette, remaps, color, alpha);
        for (const [i, index] of pixels.entries()) {
          if (index === 4) {
            assert.deepEqual([...shaded.subarray(i * 4, i * 4 + 4)], [0, 0, 0, alpha], name + ' drew a green shadow');
            assert.equal(raw[i * 4 + 3], 255);
          } else {
            for (let c = 0; c < 4; c++) assert.equal(shaded[i * 4 + c], raw[i * 4 + c], name + ' changed non-shadow pixel');
          }
        }
      }
      shadowChecks.push({ theater, name, marks, alpha });
    }
  }
  const before = requests.length;
  await loadGameAssets(base, () => {}, new AbortController().signal);
  assert.equal(requests.length, before, 'prepared assets downloaded again');
  const total = Object.values(manifest.files).reduce((sum, row) => sum + row.bytes, 0);
  assert.equal(progress.at(-1).loaded, total);
  assert.equal(progress.at(-1).total, total);
  assert.equal(progress.at(-1).percent, 100);
  for (let index = 1; index < progress.length; index++) assert.ok(progress[index].loaded >= progress[index - 1].loaded);
  writeFileSync(resolve(output, 'result.json'), JSON.stringify({ passed: true, shapes: assets.shapes.size, frames: [...assets.shapes.values()].reduce((sum, shape) => sum + shape.frames, 0), fonts: assets.fonts.size, sounds: assets.sounds.size, originalUI, originalFramesCompared: references.length, coldRequests: before, repeatRequests: requests.length - before, loaded: total, total, playerRemaps: true, shadowChecks }, null, 2) + '\n');
} finally { await new Promise((resolve) => server.close(resolve)); }
