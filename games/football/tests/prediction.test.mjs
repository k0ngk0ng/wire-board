import assert from "node:assert/strict";
import test from "node:test";
import { BTN_PASS, BTN_SHOOT, BTN_SPRINT, InputChannel, NEUTRAL_INPUT, isReleaseAction } from "../web/input.ts";
import { EventCursor, FootballPredictor } from "../web/prediction.ts";
import { buildCueWavs, CUE_NAMES } from "../web/audio.ts";

function sampleView(overrides = {}) {
  return {
    schema: 1,
    epoch: "epoch-1",
    serverAt: 1000,
    startAt: 0,
    frame: 120,
    matchClockFrame: 0,
    half: 1,
    halfFrames: 5400,
    overtimeEndFrame: 0,
    phase: "play",
    phaseUntil: 0,
    kickoffSide: 0,
    setPieceSide: 0,
    setPieceX: 0,
    setPieceY: 0,
    setPieceTaker: -1,
    setPieceReady: true,
    attackDir: [1, -1],
    options: { format: "11v11", matchSeconds: 180, gameSpeed: 100, stadium: "day", difficulty: "normal", overtime: "draw" },
    players: [
      { id: 0, side: 0, role: "forward", x: 0, y: 0, vx: 0, vy: 0, facingX: 1000, facingY: 0, action: "idle", actionTick: 0, charge: 0, stamina: 1000, exhausted: false, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 0 },
      { id: 1, side: 1, role: "forward", x: 10000, y: 0, vx: 0, vy: 0, facingX: -1000, facingY: 0, action: "idle", actionTick: 0, charge: 0, stamina: 1000, exhausted: false, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 0 },
    ],
    ball: { x: 480, y: 0, z: 110, vx: 0, vy: 0, vz: 0, owner: 0, lastTouch: 0, lastTouchSide: 0, controlLockPlayer: -1, controlLockUntil: 0, passTarget: -1, passTargetX: 0, passTargetY: 0, passKind: "", passFrom: -1 },
    referee: { x: 0, y: -9000, vx: 0, vy: 0, facingX: 0, facingY: 1000, action: "idle", card: "" },
    controlled: [0, 1],
    score: [0, 0],
    stats: [
      { shots: 0, shotsOnTarget: 0, passes: 0, tackles: 0, saves: 0, possessionTicks: 0, fouls: 0, yellowCards: 0, redCards: 0 },
      { shots: 0, shotsOnTarget: 0, passes: 0, tackles: 0, saves: 0, possessionTicks: 0, fouls: 0, yellowCards: 0, redCards: 0 },
    ],
    receivedSeq: [0, 0],
    appliedSeq: [0, 0],
    events: [],
    eventId: 0,
    lastScorer: -1,
    finished: false,
    you: 0,
    canAct: true,
    ...overrides,
  };
}

test("input channel preserves short press edges, enforces release shape, and cancels charge cleanly", () => {
  const sent = [];
  const channel = new InputChannel(action => {
    sent.push(action);
    return Promise.resolve();
  }, () => {});
  channel.update({ identity: "r1:epoch-1:0:u0", epoch: "epoch-1", receivedSeq: 0, enabled: true, window: 4 });
  const a1 = channel.push({ moveX: 1000, moveY: 0, buttons: BTN_SHOOT, cancel: false });
  assert.ok(a1);
  assert.equal(a1.seq, 1);
  const a2 = channel.push({ moveX: 1000, moveY: 0, buttons: BTN_SHOOT | BTN_PASS, cancel: false });
  assert.ok(a2);
  assert.equal(a2.seq, 2);
  const rel = channel.release();
  assert.ok(rel);
  assert.equal(rel.cancel, true);
  assert.equal(isReleaseAction(rel), true);
  assert.equal(isReleaseAction(a1), false);
  assert.deepEqual(NEUTRAL_INPUT, { moveX: 0, moveY: 0, buttons: 0, cancel: false });
  assert.equal(sent.length, 3);
});

test("football predictor responds immediately to local move, sprint, charge, keeper box clamping, and fallen lockout", () => {
  const predictor = new FootballPredictor();
  const base = sampleView();
  predictor.sync(base, 0);
  predictor.push({ seq: 1, moveX: 1000, moveY: 0, buttons: BTN_SPRINT, cancel: false }, 0);
  const after10 = predictor.sample(167, 0);
  const p0 = after10.players[0];
  assert.ok(p0.x > 500, `expected immediate local movement, got x=${p0.x}`);
  assert.equal(p0.vx, 155);
  assert.equal(after10.ball.x, p0.x + 480);

  predictor.push({ seq: 2, moveX: 1000, moveY: 0, buttons: BTN_SHOOT, cancel: false }, 167);
  const charging = predictor.sample(500, 0);
  assert.ok(charging.players[0].charge >= 15, `expected local charge accumulation, got ${charging.players[0].charge}`);

  predictor.push({ seq: 3, moveX: 0, moveY: 0, buttons: 0, cancel: true }, 500);
  const cancelled = predictor.sample(534, 0);
  assert.equal(cancelled.players[0].charge, 0);

  predictor.push({ seq: 4, moveX: 1000, moveY: 0, buttons: BTN_SHOOT, cancel: false }, 534);
  const recharged = predictor.sample(700, 0);
  assert.ok(recharged.players[0].charge >= 5, `expected recharge before fake shot, got ${recharged.players[0].charge}`);
  predictor.push({ seq: 5, moveX: 1000, moveY: 0, buttons: BTN_SHOOT | BTN_PASS, cancel: false }, 700);
  const faked = predictor.sample(734, 0);
  assert.equal(faked.players[0].charge, 0);

  const defPredictor = new FootballPredictor();
  defPredictor.sync(sampleView({ ball: { x: 10000, y: 0, z: 110, vx: 0, vy: 0, vz: 0, owner: 1, lastTouch: 1, lastTouchSide: 1, controlLockPlayer: -1, controlLockUntil: 0, passTarget: -1, passTargetX: 0, passTargetY: 0, passKind: "", passFrom: -1 } }), 0);
  defPredictor.push({ seq: 1, moveX: 0, moveY: 0, buttons: BTN_PASS, cancel: false }, 0);
  const pressing = defPredictor.sample(167, 0);
  assert.ok(pressing.players[0].x > 400, `expected local PES defense press toward ball, got x=${pressing.players[0].x}`);

  const keeperPredictor = new FootballPredictor();
  keeperPredictor.sync(sampleView({
    players: [
      { id: 0, side: 0, role: "keeper", x: -37000, y: 0, vx: 0, vy: 0, facingX: 1000, facingY: 0, action: "idle", actionTick: 0, charge: 0, stamina: 1000, exhausted: false, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 10 },
      { id: 1, side: 1, role: "forward", x: 10000, y: 0, vx: 0, vy: 0, facingX: -1000, facingY: 0, action: "idle", actionTick: 0, charge: 0, stamina: 1000, exhausted: false, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 0 },
    ],
    ball: { x: -36520, y: 0, z: 110, vx: 0, vy: 0, vz: 0, owner: 0, lastTouch: 0, lastTouchSide: 0, controlLockPlayer: -1, controlLockUntil: 0, passTarget: -1, passTargetX: 0, passTargetY: 0, passKind: "", passFrom: -1 },
  }), 0);
  keeperPredictor.push({ seq: 1, moveX: 1000, moveY: 0, buttons: 0, cancel: false }, 0);
  const keeperMoved = keeperPredictor.sample(280, 0);
  assert.ok(keeperMoved.players[0].x <= -36000, `expected keeper holding ball to stay inside penalty box (<= -36000), got ${keeperMoved.players[0].x}`);

  const fallenPredictor = new FootballPredictor();
  fallenPredictor.sync(sampleView({
    players: [
      { id: 0, side: 0, role: "forward", x: 0, y: 0, vx: 0, vy: 0, facingX: 1000, facingY: 0, action: "fallen", actionTick: 5, charge: 0, stamina: 1000, exhausted: false, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 0 },
      { id: 1, side: 1, role: "forward", x: 10000, y: 0, vx: 0, vy: 0, facingX: -1000, facingY: 0, action: "idle", actionTick: 0, charge: 0, stamina: 1000, exhausted: false, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 0 },
    ],
    ball: { x: 10000, y: 0, z: 110, vx: 0, vy: 0, vz: 0, owner: 1, lastTouch: 1, lastTouchSide: 1, controlLockPlayer: -1, controlLockUntil: 0, passTarget: -1, passTargetX: 0, passTargetY: 0, passKind: "", passFrom: -1 },
  }), 0);
  fallenPredictor.push({ seq: 1, moveX: 1000, moveY: 0, buttons: BTN_SPRINT, cancel: false }, 0);
  const fallenSample = fallenPredictor.sample(167, 0);
  assert.equal(fallenSample.players[0].x, 0);
});

test("football predictor scales tick rate by gameSpeed and enforces realistic stamina exhaustion", () => {
  const slow = new FootballPredictor();
  slow.sync(sampleView({ options: { format: "11v11", matchSeconds: 180, gameSpeed: 50, stadium: "day", difficulty: "normal", overtime: "draw" } }), 0);
  slow.push({ seq: 1, moveX: 1000, moveY: 0, buttons: 0, cancel: false }, 0);
  const fast = new FootballPredictor();
  fast.sync(sampleView({ options: { format: "11v11", matchSeconds: 180, gameSpeed: 100, stadium: "day", difficulty: "normal", overtime: "draw" } }), 0);
  fast.push({ seq: 1, moveX: 1000, moveY: 0, buttons: 0, cancel: false }, 0);
  const slowSample = slow.sample(200, 0);
  const fastSample = fast.sample(200, 0);
  assert.ok(slowSample.players[0].x > 0 && slowSample.players[0].x < fastSample.players[0].x, `expected 0.5x speed x (${slowSample.players[0].x}) < 1.0x speed x (${fastSample.players[0].x})`);

  const tired = new FootballPredictor();
  tired.sync(sampleView({
    players: [
      { id: 0, side: 0, role: "forward", x: 0, y: 0, vx: 155, vy: 0, facingX: 1000, facingY: 0, action: "idle", actionTick: 0, charge: 0, stamina: 15, exhausted: false, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 0 },
      { id: 1, side: 1, role: "forward", x: 10000, y: 0, vx: 0, vy: 0, facingX: -1000, facingY: 0, action: "idle", actionTick: 0, charge: 0, stamina: 1000, exhausted: false, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 0 },
    ],
  }), 0);
  tired.push({ seq: 1, moveX: 1000, moveY: 0, buttons: BTN_SPRINT, cancel: false }, 0);
  const exhaustedState = tired.sample(200, 0);
  assert.equal(exhaustedState.players[0].stamina, 0);
  assert.equal(exhaustedState.players[0].exhausted, true);
  assert.ok(exhaustedState.players[0].vx <= 90, `expected winded player unable to sprint, got vx=${exhaustedState.players[0].vx}`);

  const resting = new FootballPredictor();
  resting.sync(sampleView({
    players: [
      { id: 0, side: 0, role: "forward", x: 0, y: 0, vx: 0, vy: 0, facingX: 1000, facingY: 0, action: "idle", actionTick: 0, charge: 0, stamina: 180, exhausted: true, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 0 },
      { id: 1, side: 1, role: "forward", x: 10000, y: 0, vx: 0, vy: 0, facingX: -1000, facingY: 0, action: "idle", actionTick: 0, charge: 0, stamina: 1000, exhausted: false, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 0 },
    ],
  }), 0);
  const rested = resting.sample(167, 0);
  assert.ok(rested.players[0].stamina >= 200, `expected idle recovery to >=200, got ${rested.players[0].stamina}`);
  assert.equal(rested.players[0].exhausted, false);
});

test("event cursor deduplicates replayed snapshots and resets on epoch change", () => {
  const cursor = new EventCursor();
  const batch1 = cursor.consume("e1", [
    { id: 1, frame: 10, kind: "pass", actor: 0, side: 0, x: 0, y: 0 },
    { id: 2, frame: 20, kind: "shot", actor: 0, side: 0, x: 1000, y: 0 },
  ], false);
  assert.equal(batch1.length, 2);
  const dup = cursor.consume("e1", [
    { id: 2, frame: 20, kind: "shot", actor: 0, side: 0, x: 1000, y: 0 },
    { id: 3, frame: 30, kind: "goal", actor: 0, side: 0, x: 52600, y: 0 },
  ], false);
  assert.deepEqual(dup.map(e => e.id), [3]);
  const recovered = cursor.consume("e1", [
    { id: 4, frame: 40, kind: "whistle", actor: -1, side: -1, x: 0, y: 0 },
  ], true);
  assert.equal(recovered.length, 0);
});

test("procedural football audio synthesizes valid riff wave buffers for all cues", () => {
  const wavs = buildCueWavs();
  for (const name of CUE_NAMES) {
    const bytes = wavs[name];
    assert.ok(bytes instanceof Uint8Array && bytes.length > 100, `missing wav for ${name}`);
    assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), "RIFF");
    assert.equal(String.fromCharCode(...bytes.subarray(8, 12)), "WAVE");
  }
});
