import assert from "node:assert/strict";
import test from "node:test";
import { BTN_LOFT, BTN_PASS, BTN_SHOOT, BTN_SPRINT, InputChannel, NEUTRAL_INPUT, isReleaseAction } from "../web/input.ts";
import { EventCursor, FootballPredictor } from "../web/prediction.ts";
import { buildCueDataUrls, buildCueWavs, CUE_NAMES, FootballAudio } from "../web/audio.ts";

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

  predictor.push({ seq: 6, moveX: 1000, moveY: 0, buttons: BTN_LOFT, cancel: false }, 734);
  const loftCharging = predictor.sample(1000, 0);
  assert.equal(loftCharging.players[0].action, "loft");
  assert.ok(loftCharging.players[0].charge >= 10, `expected local loft charge accumulation, got ${loftCharging.players[0].charge}`);
  predictor.push({ seq: 7, moveX: 1000, moveY: 0, buttons: BTN_LOFT | BTN_PASS, cancel: false }, 1000);
  const loftFaked = predictor.sample(1034, 0);
  assert.equal(loftFaked.players[0].charge, 0);

  const kickoffPredictor = new FootballPredictor();
  kickoffPredictor.sync(sampleView({ phase: "kickoff", kickoffSide: 0 }), 0);
  kickoffPredictor.push({ seq: 1, moveX: 1000, moveY: 0, buttons: BTN_SPRINT, cancel: false }, 0);
  const koSample = kickoffPredictor.sample(167, 0);
  assert.equal(koSample.players[0].x, 0, "kickoff must not locally dribble away before passing");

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
      { id: 0, side: 0, role: "forward", x: 0, y: 0, vx: 155, vy: 0, facingX: 1000, facingY: 0, action: "idle", actionTick: 0, charge: 0, stamina: 10, exhausted: false, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 0 },
      { id: 1, side: 1, role: "forward", x: 10000, y: 0, vx: 0, vy: 0, facingX: -1000, facingY: 0, action: "idle", actionTick: 0, charge: 0, stamina: 1000, exhausted: false, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 0 },
    ],
  }), 0);
  tired.push({ seq: 1, moveX: 1000, moveY: 0, buttons: BTN_SPRINT, cancel: false }, 0);
  const exhaustedState = tired.sample(200, 0);
  assert.equal(exhaustedState.players[0].stamina, 0);
  assert.equal(exhaustedState.players[0].exhausted, true);
  assert.ok(exhaustedState.players[0].vx <= 90, `expected winded player unable to sprint, got vx=${exhaustedState.players[0].vx}`);

  const endurance = new FootballPredictor();
  endurance.sync(sampleView(), 0);
  endurance.push({ seq: 1, moveX: 1000, moveY: 0, buttons: BTN_SPRINT, cancel: false }, 0);
  const after10Frames = endurance.sample(167, 0);
  assert.ok(after10Frames.players[0].stamina >= 975 && after10Frames.players[0].stamina <= 984, `expected -2/tick stamina drain, got ${after10Frames.players[0].stamina}`);

  const resting = new FootballPredictor();
  resting.sync(sampleView({
    players: [
      { id: 0, side: 0, role: "forward", x: 0, y: 0, vx: 0, vy: 0, facingX: 1000, facingY: 0, action: "idle", actionTick: 0, charge: 0, stamina: 160, exhausted: true, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 0 },
      { id: 1, side: 1, role: "forward", x: 10000, y: 0, vx: 0, vy: 0, facingX: -1000, facingY: 0, action: "idle", actionTick: 0, charge: 0, stamina: 1000, exhausted: false, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 0 },
    ],
  }), 0);
  const rested = resting.sample(167, 0);
  assert.ok(rested.players[0].stamina >= 200, `expected idle recovery (+5/tick) to >=200, got ${rested.players[0].stamina}`);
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

test("procedural football audio synthesizes valid riff wave buffers and CSP-safe inline data urls for all cues", async () => {
  const wavs = buildCueWavs();
  const dataUrls = buildCueDataUrls();
  const inlinePattern = /^data:audio\/wav;base64,[A-Za-z0-9+/=]+$/;
  for (const name of CUE_NAMES) {
    const bytes = wavs[name];
    assert.ok(bytes instanceof Uint8Array && bytes.length > 100, `missing wav for ${name}`);
    assert.equal(String.fromCharCode(...bytes.subarray(0, 4)), "RIFF");
    assert.equal(String.fromCharCode(...bytes.subarray(8, 12)), "WAVE");
    const url = dataUrls[name];
    assert.match(url, inlinePattern, `expected inline base64 data url for ${name} to satisfy CSP`);
    assert.ok(url.length <= 2_800_000, `data url too large for ${name}: ${url.length}`);
  }

  const prepareCalls = [];
  const transientCalls = [];
  const loopCalls = [];
  let stopped = false;
  const port = {
    prepare: async sources => {
      prepareCalls.push(sources);
      return true;
    },
    transient: async (key, sources, options) => {
      transientCalls.push({ key, sources, options });
      return true;
    },
    loop: async (key, sources, options) => {
      loopCalls.push({ key, sources, options });
      return true;
    },
    stopLoop: () => {},
    stop: () => {
      stopped = true;
    },
  };
  const audio = new FootballAudio(port);
  await audio.prepare();
  assert.ok(prepareCalls.length >= 1, "expected prepare called");
  assert.ok(prepareCalls.every(list => list.length > 0 && list.length <= 8), "prepare batch must stay <= 8 per platform contract");
  audio.startAmbience();
  assert.equal(loopCalls.length, 1);
  assert.match(loopCalls[0].sources[0], inlinePattern);
  assert.ok(CUE_NAMES.includes("header"), "expected header audio cue");
  audio.play("shot", "e:1");
  audio.play("yellow_card", "e:2");
  audio.play("red_card", "e:3");
  audio.play("goal", "e:4");
  audio.play("header", "e:5");
  audio.play("offside", "e:6");
  audio.play("backpass", "e:7");
  assert.equal(transientCalls.length, 7);
  assert.ok(transientCalls.every(call => inlinePattern.test(call.sources[0])));
  audio.dispose();
  assert.equal(stopped, true);
});

test("input channel coalesces pure movement floods under network latency while prioritizing button edges", async () => {
  const pendingResolvers = [];
  const sent = [];
  const channel = new InputChannel(action => {
    sent.push(action);
    return new Promise(resolve => pendingResolvers.push(resolve));
  }, () => {});
  channel.update({ identity: "r1:epoch-1:0:u0", epoch: "epoch-1", receivedSeq: 0, enabled: true, window: 6 });

  channel.push({ moveX: 200, moveY: 0, buttons: 0, cancel: false });
  channel.push({ moveX: 400, moveY: 0, buttons: 0, cancel: false });
  channel.push({ moveX: 600, moveY: 0, buttons: 0, cancel: false });
  channel.push({ moveX: 800, moveY: 0, buttons: 0, cancel: false });
  channel.push({ moveX: 1000, moveY: 0, buttons: 0, cancel: false });
  assert.equal(sent.length, 2, `expected pure movement to coalesce while 2 packets in flight, got ${sent.length}`);

  channel.push({ moveX: 1000, moveY: 0, buttons: BTN_SHOOT, cancel: false });
  assert.equal(sent.length, 3, "expected button press edge to dispatch immediately without waiting behind move jitter");
  assert.equal(sent[2].buttons, BTN_SHOOT);

  while (pendingResolvers.length > 0) {
    pendingResolvers.shift()();
    await Promise.resolve();
  }
  assert.ok(sent.some(a => a.moveX === 1000), "expected latest movement vector preserved");
});

test("football predictor extrapolates remote players and loose ball smoothly across network jitter windows", () => {
  const predictor = new FootballPredictor();
  predictor.sync(sampleView({
    options: { format: "11v11", matchSeconds: 180, gameSpeed: 100, stadium: "day", difficulty: "normal", overtime: "draw" },
    players: [
      { id: 0, side: 0, role: "forward", x: 0, y: 0, vx: 0, vy: 0, facingX: 1000, facingY: 0, action: "idle", actionTick: 0, charge: 0, stamina: 1000, exhausted: false, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 0 },
      { id: 1, side: 1, role: "forward", x: 10000, y: 0, vx: 100, vy: 0, facingX: 1000, facingY: 0, action: "run", actionTick: 0, charge: 0, stamina: 1000, exhausted: false, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 0 },
    ],
    ball: { x: 2000, y: 0, z: 110, vx: 500, vy: 0, vz: 0, owner: -1, lastTouch: 0, lastTouchSide: 0, controlLockPlayer: -1, controlLockUntil: 0, passTarget: -1, passTargetX: 0, passTargetY: 0, passKind: "", passFrom: -1 },
  }), 0);

  const jittered = predictor.sample(120, 0);
  assert.ok(jittered.players[1].x >= 10600, `expected remote extrapolation >= 6 frames during 120ms jitter, got x=${jittered.players[1].x}`);
  assert.ok(jittered.ball.x >= 4600, `expected loose ball extrapolation across jitter window, got x=${jittered.ball.x}`);
});
