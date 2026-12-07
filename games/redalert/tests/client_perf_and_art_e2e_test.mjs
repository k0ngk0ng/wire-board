import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { NativeWorld } from '../web/runtime.ts';
import { LocalClient } from '../web/client.ts';

const root = resolve(import.meta.dirname, '../../..');
const output = resolve(root, '.local/redalert/verification/client-perf');
mkdirSync(output, { recursive: true });
const require = createRequire(resolve(root, 'web/package.json'));
const { unzipSync } = require('fflate');
const { buildSync } = require('esbuild');

const program = new Uint8Array(readFileSync(resolve(root, '.local/redalert/verification/world-build/core/world.wasm')));
const files = new Map(Object.entries(unzipSync(new Uint8Array(readFileSync(resolve(root, '.local/redalert/verification/rules-data/resources/rules.zip'))))));
const initial = new Uint8Array(readFileSync(resolve(root, '.local/redalert/verification/lockstep/initial-browser.bin')));

const world = await NativeWorld.create(program, files, initial);
const reference = await NativeWorld.create(program, files, initial);
let saves = 0, restores = 0, advances = 0, crcs = 0, views = 0, changes = 0;
const originalSave = world.saveMemory.bind(world);
const originalRestore = world.restoreMemory.bind(world);
const originalAdvance = world.advance.bind(world);
const originalCrc = world.crc.bind(world);
const originalView = world.view.bind(world);
world.saveMemory = reuse => { saves++; return originalSave(reuse); };
world.restoreMemory = snapshot => { restores++; return originalRestore(snapshot); };
world.advance = () => { advances++; return originalAdvance(); };
world.crc = () => { crcs++; return originalCrc(); };
world.view = (seat, controls) => { views++; return originalView(seat, controls); };

const sent = [];
const client = new LocalClient(world, 0, '0123456789abcdef', () => { changes++; }, async input => { sent.push(input); }, 0);
client.accept({ e: '0123456789abcdef', a: 0, f: 0, r: 0, s: 0, l: 255, t: 60 }, 0);
const mcv0 = originalView(0).objects.find(object => object.name === 'MCV' && object.owner === 12);
const mcv1 = originalView(1).objects.find(object => object.name === 'MCV' && object.owner === 13);
assert.ok(mcv0 && mcv1);

const refActions = new Map();
let refFrame = 0;
const advanceRef = target => {
  while (refFrame < target) {
    refFrame++;
    for (const command of refActions.get(refFrame) ?? []) reference.action(command.actor, command.action);
    reference.advance();
  }
};

let seq1 = 0;
let savesAfterWarmup = 0, restoresAfterWarmup = 0, advancesAfterWarmup = 0, crcsAfterWarmup = 0, rollbacksAfterWarmup = 0, changesAfterWarmup = 0;
let warmed = false;
let lastObservedFrame = 0, maxFrameJump = 0;
const refChecksums = new Map();
for (let ms = 16; ms <= 5400; ms += 16) {
  client.step(ms);
  if (warmed) {
    const jump = world.frame - lastObservedFrame;
    if (jump > maxFrameJump) maxFrameJump = jump;
    lastObservedFrame = world.frame;
  }
  const frame = Math.floor(ms * 60 / 1000);
  if (frame >= client.confirmedFrame + 12) {
    const confirmed = client.confirmedFrame + 12;
    const actionFrame = confirmed - 5;
    seq1++;
    const remoteAction = { kind: 'guard', units: [[mcv1.type, mcv1.id]], objectType: 0, id: 0, x: 0, y: 0, x2: 0, y2: 0 };
    refActions.set(actionFrame, [...(refActions.get(actionFrame) ?? []), { actor: 1, action: remoteAction }]);
    advanceRef(confirmed);
    if (confirmed % 60 === 0) refChecksums.set(confirmed, reference.crc());
    const packet = { e: '0123456789abcdef', a: 0, f: confirmed, r: 0, s: 0, l: 255, c: [[actionFrame, 1, seq1, 11, 0, 0, 0, 0, 0, 0, 1, mcv1.type, mcv1.id]] };
    const digestFrame = confirmed - 12;
    if (digestFrame > 0 && refChecksums.has(digestFrame)) {
      packet.h = refChecksums.get(digestFrame).toString(16).padStart(8, '0');
      packet.hf = digestFrame;
    }
    client.accept(packet, ms);
    if (digestFrame > 0 && refChecksums.has(digestFrame)) {
      assert.equal(client.authoritativeCRC, refChecksums.get(digestFrame), `digest mismatch at frame ${digestFrame}`);
    }
    if (!warmed && confirmed >= 24) {
      warmed = true;
      savesAfterWarmup = saves;
      restoresAfterWarmup = restores;
      advancesAfterWarmup = advances;
      crcsAfterWarmup = crcs;
      rollbacksAfterWarmup = client.rollbackCount;
      changesAfterWarmup = changes;
      lastObservedFrame = world.frame;
    }
  }
}

const steadyMetrics = {
  rollbacks: client.rollbackCount - rollbacksAfterWarmup,
  saves: saves - savesAfterWarmup,
  restores: restores - restoresAfterWarmup,
  advances: advances - advancesAfterWarmup,
  crcs: crcs - crcsAfterWarmup,
  visibleUpdates: changes - changesAfterWarmup,
  maxFrameJump,
  views,
};
assert.equal(steadyMetrics.rollbacks, 0, `remote bot commands triggered ${steadyMetrics.rollbacks} rollbacks`);
assert.equal(steadyMetrics.restores, 0, `remote bot commands restored 64 MiB memory ${steadyMetrics.restores} times`);
assert.equal(steadyMetrics.saves, 0, `remote bot commands saved 64 MiB memory ${steadyMetrics.saves} times`);
assert.ok(steadyMetrics.advances >= 270 && steadyMetrics.advances <= 312, `unexpected advance count ${steadyMetrics.advances}`);
assert.ok(steadyMetrics.visibleUpdates >= 250, `visible playback stuttered (${steadyMetrics.visibleUpdates} updates in 5s)`);
assert.ok(steadyMetrics.maxFrameJump <= 3, `visible playback jumped ${steadyMetrics.maxFrameJump} frames at once`);
assert.ok(steadyMetrics.crcs <= 10, `computed ${steadyMetrics.crcs} CRCs in 5s`);

const confirmedBeforeClick = client.confirmedFrame;
const nextConfirmed = confirmedBeforeClick + 12;
const queuedRemoteFrame = confirmedBeforeClick + 6;
seq1++;
const queuedRemoteAction = { kind: 'guard', units: [[mcv1.type, mcv1.id]], objectType: 0, id: 0, x: 0, y: 0, x2: 0, y2: 0 };
refActions.set(queuedRemoteFrame, [...(refActions.get(queuedRemoteFrame) ?? []), { actor: 1, action: queuedRemoteAction }]);
advanceRef(nextConfirmed);
client.accept({ e: '0123456789abcdef', a: 0, f: nextConfirmed, r: 0, s: 0, l: 255, c: [[queuedRemoteFrame, 1, seq1, 11, 0, 0, 0, 0, 0, 0, 1, mcv1.type, mcv1.id]] }, 5200);

const changesBeforeSubmit = changes;
client.select([[mcv0.type, mcv0.id]]);
const localMove = { kind: 'command', units: [[mcv0.type, mcv0.id]], x: mcv0.centerX + 48, y: mcv0.centerY };
const localSeq = client.submit(localMove, 5216);
assert.ok(changes > changesBeforeSubmit, 'local submit did not render immediately');
assert.equal(world.frame, nextConfirmed + 1, 'local submit did not predict ahead of confirmed frame');
assert.equal(client.pendingCount, 1);

const intermediateConfirmed = nextConfirmed + 4;
advanceRef(intermediateConfirmed);
client.accept({ e: '0123456789abcdef', a: 0, f: intermediateConfirmed, r: 0, s: 0, l: 255, c: [] }, 5250);
assert.equal(client.pendingCount, 1);
assert.ok(world.frame >= intermediateConfirmed + 1, 'pending local input disappeared when confirmedFrame overtook displayed frame');

const confirmFrame = intermediateConfirmed + 4;
refActions.set(intermediateConfirmed + 2, [...(refActions.get(intermediateConfirmed + 2) ?? []), { actor: 0, action: localMove }]);
advanceRef(confirmFrame);
client.accept({
  e: '0123456789abcdef',
  a: 0,
  f: confirmFrame,
  r: localSeq,
  s: localSeq,
  l: 255,
  c: [[intermediateConfirmed + 2, 0, localSeq, 1, 0, 0, mcv0.centerX + 48, mcv0.centerY, 0, 0, 1, mcv0.type, mcv0.id]],
  h: reference.crc().toString(16).padStart(8, '0'),
  hf: confirmFrame,
}, 5280);
assert.equal(client.pendingCount, 0);
assert.equal(client.authoritativeCRC, reference.crc(), 'CRC diverged after buffered click confirmation');

const sceneBundle = resolve(output, 'scene.mjs');
buildSync({
  entryPoints: [resolve(root, 'games/redalert/web/scene.ts')],
  outfile: sceneBundle,
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  alias: { fflate: resolve(dirname(require.resolve('fflate')), '../esm/browser.js') },
});
const { Scene } = await import(pathToFileURL(sceneBundle).href);

let putImageDataCalls = 0;
let mapDrawCalls = [];
let minimapRedraws = 0;
globalThis.devicePixelRatio = 1;
globalThis.ImageData = class FakeImageData {
  constructor(data, width, height) { this.data = data; this.width = width; this.height = height; }
};
const makeContext = (owner) => ({
  imageSmoothingEnabled: false,
  fillStyle: '',
  strokeStyle: '',
  lineWidth: 1,
  setTransform() {},
  fillRect() {},
  strokeRect() {},
  beginPath() {},
  rect() {},
  clip() {},
  arc() {},
  moveTo() {},
  lineTo() {},
  stroke() {},
  save() {},
  restore() {},
  putImageData() { putImageDataCalls++; },
  drawImage(...args) {
    if (args[0] === owner.scene?.map && owner.role === 'stage') mapDrawCalls.push(args);
    if (owner.role === 'minimap-offscreen') minimapRedraws++;
  },
});
class FakeOffscreenCanvas {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.owner = { role: 'sprite' };
    this.ctx = makeContext(this.owner);
  }
  getContext() { return this.ctx; }
}
globalThis.OffscreenCanvas = FakeOffscreenCanvas;

const manifest = JSON.parse(readFileSync(resolve(root, 'games/redalert/build/runtime-manifest.json'), 'utf8'));
const artArchive = unzipSync(new Uint8Array(readFileSync(resolve(root, 'games/redalert/assets/public', manifest.files.art.file))));
const metadata = JSON.parse(new TextDecoder().decode(artArchive['metadata.json']));
const shapes = new Map();
for (const [name, info] of Object.entries(metadata)) {
  shapes.set(name, { width: info.width, height: info.height, frames: info.frames, pixels: new Uint8Array(info.width * info.height * info.frames) });
}
const openwarLayout = JSON.parse(new TextDecoder().decode(artArchive['maps/OPENWAR.json']));
const assets = {
  core: new Uint8Array(),
  rules: new Map(),
  shapes,
  cursors: new Uint8Array(),
  fonts: new Map(),
  sounds: new Map(),
  palette: new Uint8Array(768),
  remaps: new Uint8Array(2048),
  snowPalette: new Uint8Array(768),
  snowRemaps: new Uint8Array(2048),
  map: openwarLayout,
  maps: new Map([['OPENWAR', openwarLayout]]),
};

const scene = new Scene(assets, 'OPENWAR');
const stage = new FakeOffscreenCanvas(800, 600);
stage.owner.role = 'stage';
stage.owner.scene = scene;
stage.getBoundingClientRect = () => ({ width: 800, height: 600 });
stage.dataset = {};
const mini = new FakeOffscreenCanvas(146, 130);
mini.owner.role = 'minimap-screen';
mini.dataset = {};
scene.minimap.owner.role = 'minimap-offscreen';

putImageDataCalls = 0;
mapDrawCalls = [];
const aliasedNames = ['C3', 'C4', 'C5', 'C6', 'C7', 'C8', 'C9', 'C10', 'FACF', 'WEAF', 'DOMF', 'SYRF', 'SPEF', 'AAMISSILE', 'BALLISTIC', 'CANNON', 'CATAPULT', 'FIREBALL', 'FROG', 'GPSSATELLITE', 'HEATSEEKER', 'LASERGUIDED', 'LEAPDOG', 'LOBBED', 'NUKEDOWN', 'NUKEUP', 'TORPEDO', 'ACK', 'INVISIBLE'];
const objects = aliasedNames.map((asset, index) => ({
  id: index + 1, type: 1, name: asset, asset, owner: 12, color: 0,
  x: 100 + index * 10, y: 100, centerX: 100 + index * 10, centerY: 100, cellX: 4, cellY: 4,
  width: 24, height: 24, frame: 0, flags: 32, strength: 25, maxStrength: 25, sort: index,
  selected: false, selectable: true, deployable: false, sub: 0,
}));
for (let index = 0; index < 800; index++) {
  const frame = index % 32;
  const color = index % 8;
  objects.push({
    id: 1000 + index, type: 2, name: '2TNK', asset: index % 2 === 0 ? '2TNK' : '3TNK', owner: 12 + color, color,
    x: 2400 + (index % 20) * 24, y: 2400 + Math.floor(index / 20) * 24,
    centerX: 2400, centerY: 2400, cellX: 100, cellY: 100,
    width: 24, height: 24, frame, flags: 32, strength: 400, maxStrength: 400, sort: 1000 + index,
    selected: false, selectable: true, deployable: false, sub: 0,
  });
}
const mockView = {
  chronoTarget: false, faction: 0, frame: 100, starts: [], credits: 1000, power: 100, demand: 50, allies: 4096,
  map: { x: openwarLayout.x, y: openwarLayout.y, width: openwarLayout.width, height: openwarLayout.height },
  fog: '2'.repeat(openwarLayout.width * openwarLayout.height),
  objects, buildables: [], placement: '',
};

const warning = scene.draw(stage, mockView, { x: 0, y: 0, zoom: 1000 }, 1000);
assert.equal(warning, undefined, `expected zero missing-art warnings for RULES.INI aliases, got: ${warning}`);
assert.ok(putImageDataCalls <= 40, `off-screen objects triggered ${putImageDataCalls} sprite decodes`);
assert.equal(mapDrawCalls.length, 1);
assert.equal(mapDrawCalls[0].length, 9, `stage map blit did not crop viewport (args=${mapDrawCalls[0].length})`);
assert.ok(mapDrawCalls[0][3] <= 860 && mapDrawCalls[0][4] <= 660, `stage map blit source rect too large: ${mapDrawCalls[0][3]}x${mapDrawCalls[0][4]}`);

const denseVisible = [];
for (let index = 0; index < 600; index++) {
  const color = index % 8;
  const frame = Math.floor(index / 8) % 32;
  const asset = ['1TNK', '2TNK', '3TNK', '4TNK', 'JEEP', 'APC', 'HARV', 'MCV'][Math.floor(index / 256) % 8];
  denseVisible.push({
    id: 5000 + index, type: 2, name: asset, asset, owner: 12 + color, color,
    x: 40 + (index % 30) * 20, y: 40 + Math.floor(index / 30) * 20,
    centerX: 40, centerY: 40, cellX: 2, cellY: 2,
    width: 24, height: 24, frame, flags: 32, strength: 400, maxStrength: 400, sort: index,
    selected: false, selectable: true, deployable: false, sub: 0,
  });
}
const denseView = { ...mockView, frame: 101, objects: denseVisible };
scene.draw(stage, denseView, { x: 0, y: 0, zoom: 1000 }, 1016);
const afterWarmup = putImageDataCalls;
scene.draw(stage, { ...denseView, frame: 102 }, { x: 0, y: 0, zoom: 1000 }, 1032);
assert.equal(putImageDataCalls - afterWarmup, 0, `600 visible sprites thrashed sprite cache (${putImageDataCalls - afterWarmup} re-decodes)`);

minimapRedraws = 0;
for (let frame = 200; frame < 206; frame++) {
  scene.drawMinimap(mini, { ...mockView, frame }, { x: 0, y: 0, zoom: 1000 }, 800, 600, 1);
}
assert.ok(minimapRedraws <= 2, `minimap rebuilt offscreen layer ${minimapRedraws} times across 6 frames`);

writeFileSync(resolve(output, 'result.json'), JSON.stringify({
  passed: true,
  steadyMetrics,
  visiblePutImageData: putImageDataCalls,
  minimapRedrawsAcross6Frames: minimapRedraws,
  aliasedChecked: aliasedNames.length,
}, null, 2) + '\n');
