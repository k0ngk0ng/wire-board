import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { DisplayCorrection } from '../web/presentation.ts';
import { MotionPrediction } from '../web/prediction.ts';
import { emptyInput } from '../web/input.ts';

const player = changes => ({ seat: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, yaw: 0, pitch: 0, alive: true, life: 1, crouch: false, receivedSeq: 0, appliedSeq: 0, ...changes });

test('authority, input replay and display correction produce a repeatable bounded trajectory', () => {
  const trace = [];
  const predictor = new MotionPrediction((state, input, frames) => ({ ...state, x: state.x + input.moveY * frames }), () => true);
  predictor.confirm(player({}), 100, 1000, 'room');
  predictor.input({ ...emptyInput(), moveY: 256, type: 'input', epoch: 'epoch', seq: 1, life: 1, viewFrame: 100 }, 1001);
  const before = predictor.present(predictor.sample(1001), 1001);
  predictor.confirm(player({ x: 128, appliedSeq: 1 }), 101, 1010, 'room');
  for (const at of [1010, 1030, 1050, 1070, 1090]) {
    const raw = predictor.sample(at);
    const displayed = predictor.present(raw, at);
    trace.push({ at, raw: raw.x, displayed: displayed.x, offset: displayed.x - raw.x });
    assert.equal(raw.y, displayed.y);
    assert.ok(Math.abs(displayed.x - raw.x) <= 8 * 256);
  }
  assert.ok(trace[0].offset > 0);
  assert.equal(trace.at(-1).offset, 0);
  assert.equal(before.x, 256);
  const output = fileURLToPath(new URL('../../../.local/cs16/verification/web', import.meta.url));
  fs.mkdirSync(output, { recursive: true });
  fs.writeFileSync(`${output}/correction-trajectory.json`, JSON.stringify({ passed: true, scope: 'authoritative projection, shared motion callback, queued input replay and display-only interpolation; real map trace is verified by production WASM tests', trace }, null, 2) + '\n');
});

test('small corrections finish within the first 80 ms window while new raw movement remains immediate', () => {
  const correction = new DisplayCorrection(() => true);
  correction.reconcile(player({ x: 512 }), player({ x: 0 }), 0);
  assert.equal(correction.sample(player({ x: 256 }), 40).x, 512);
  correction.reconcile(correction.sample(player({ x: 256 }), 40), player({ x: 384 }), 40);
  assert.equal(correction.sample(player({ x: 640 }), 80).x, 640);
  assert.equal(correction.sample(player({ x: 1000 }), 100).x, 1000);
});

test('wall or closing door, large error, posture and life transitions snap without changing rules', () => {
  let clear = true;
  const correction = new DisplayCorrection(() => clear);
  correction.reconcile(player({ x: 512 }), player({}), 0);
  clear = false;
  assert.equal(correction.sample(player({}), 10).x, 0);
  clear = true;
  for (const from of [player({ x: 9 * 256 }), player({ x: 256, crouch: true }), player({ x: 256, life: 2 }), player({ x: 256, alive: false })]) {
    correction.reconcile(from, player({}), 20);
    assert.equal(correction.sample(player({}), 20).x, 0);
  }
});

test('continuous walking at 60Hz and 120Hz stays smooth without heartbeat acceleration or redundant motion replays', () => {
  let motionCalls = 0;
  const speed = 640;
  const predictor = new MotionPrediction((state, input, frames) => {
    motionCalls++;
    return { ...state, x: state.x + (input.moveY > 0 ? speed * frames : 0) };
  }, () => true);
  predictor.confirm(player({}), 100, 1000, 'room');
  predictor.input({ ...emptyInput(), moveY: 1000, type: 'input', epoch: 'epoch', seq: 1, life: 1, viewFrame: 100 }, 1000);
  let seq = 1;
  let lastHeartbeat = 1000;
  let prevX = predictor.present(predictor.sample(1000), 1000).x;
  const deltas60 = [];
  for (let step = 1; step <= 18; step++) {
    const at = 1000 + Math.round(step * 1000 / 60);
    if (at - lastHeartbeat >= 40) {
      seq++;
      predictor.input({ ...emptyInput(step * 10, 0), moveY: 1000, type: 'input', epoch: 'epoch', seq, life: 1, viewFrame: 100 }, at);
      lastHeartbeat = at;
    }
    if (step % 2 === 0) {
      const serverFrame = 100 + Math.floor((at - 1000) / 10);
      predictor.confirm(player({ x: (serverFrame - 100) * speed, appliedSeq: Math.max(1, seq - 1), receivedSeq: seq }), serverFrame, at, 'room');
    }
    const displayed = predictor.present(predictor.sample(at), at);
    if (step >= 3) deltas60.push(displayed.x - prevX);
    prevX = displayed.x;
  }
  const minDelta60 = Math.min(...deltas60);
  const maxDelta60 = Math.max(...deltas60);
  assert.ok(minDelta60 > 800 && maxDelta60 < 1300, `60Hz walking jitter too wide: ${deltas60.join(',')}`);
  assert.ok(maxDelta60 - minDelta60 <= 256, `60Hz step spread exceeded 1 unit: ${deltas60.join(',')}`);
  assert.ok(predictor.predictedFrame <= 135, `heartbeat accelerated predictedFrame: ${predictor.predictedFrame}`);

  const callsBefore120 = motionCalls;
  predictor.confirm(player({ x: 0, appliedSeq: seq, receivedSeq: seq }), 200, 2000, 'room');
  predictor.input({ ...emptyInput(), moveY: 1000, type: 'input', epoch: 'epoch', seq: ++seq, life: 1, viewFrame: 200 }, 2000);
  let prev120 = predictor.present(predictor.sample(2000), 2000).x;
  const deltas120 = [];
  for (let step = 1; step <= 12; step++) {
    const at = 2000 + Math.round(step * 1000 / 120);
    const displayed = predictor.present(predictor.sample(at), at);
    if (step >= 2) deltas120.push(displayed.x - prev120);
    prev120 = displayed.x;
  }
  assert.ok(deltas120.every(delta => delta > 300), `120Hz walking stalled on a frame: ${deltas120.join(',')}`);
  assert.ok(motionCalls - callsBefore120 <= 18, `redundant WASM motion calls on 120Hz: ${motionCalls - callsBefore120}`);
});
