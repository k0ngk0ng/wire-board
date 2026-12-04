import assert from "node:assert/strict";
import test from "node:test";
import { mergeFootballStreamData } from "../web/stream-delta.ts";

function makeBaseView() {
  return {
    schema: 1,
    epoch: "0123456789abcdef01234567",
    serverAt: 1700000000000,
    startAt: 1700000000000,
    frame: 10,
    matchClockFrame: 0,
    half: 1,
    halfFrames: 2700,
    overtimeEndFrame: 0,
    phase: "play",
    phaseUntil: 0,
    kickoffSide: 0,
    setPieceSide: 0,
    setPieceX: 0,
    setPieceY: 0,
    setPieceTaker: -1,
    setPieceReady: true,
    foulActor: -1,
    attackDir: [1, -1],
    options: {
      format: "11v11",
      matchSeconds: 180,
      gameSpeed: 50,
      stadium: "day",
      difficulty: "normal",
      overtime: "draw",
    },
    players: [
      { id: 0, side: 0, role: "forward", x: -5000, y: 0, vx: 0, vy: 0, facingX: 1000, facingY: 0, action: "idle", actionTick: 0, charge: 0, stamina: 1000, exhausted: false, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 0 },
      { id: 1, side: 1, role: "forward", x: 5000, y: 1000, vx: 0, vy: 0, facingX: -1000, facingY: 0, action: "idle", actionTick: 0, charge: 0, stamina: 1000, exhausted: false, diveDir: 0, yellowCards: 0, sentOff: false, keeperHold: 0 },
    ],
    referee: { x: 0, y: -9000, vx: 0, vy: 0, facingX: 0, facingY: 1000, action: "idle", card: "" },
    ball: { x: -4520, y: 0, z: 110, vx: 0, vy: 0, vz: 0, owner: 0, lastTouch: 0, lastTouchSide: 0, controlLockPlayer: -1, controlLockUntil: 0, passTarget: -1, passFrom: -1 },
    controlled: [0, 1],
    score: [0, 0],
    stats: [
      { shots: 0, shotsOnTarget: 0, passes: 0, tackles: 0, saves: 0, possessionTicks: 0, fouls: 0, yellowCards: 0, redCards: 0 },
      { shots: 0, shotsOnTarget: 0, passes: 0, tackles: 0, saves: 0, possessionTicks: 0, fouls: 0, yellowCards: 0, redCards: 0 },
    ],
    receivedSeq: [0, 0],
    appliedSeq: [0, 0],
    events: [],
    eventId: 2,
    lastScorer: -1,
    finished: false,
    you: 0,
    canAct: true,
  };
}

test("mergeFootballStreamData passes full schema 1 snapshots and patches sparse schema 2 deltas losslessly", () => {
  const base = makeBaseView();
  const initial = mergeFootballStreamData(undefined, base);
  assert.equal(initial, base);

  const delta = {
    schema: 2,
    epoch: base.epoch,
    bf: 10,
    be: 2,
    f: 11,
    sa: 1700000000033,
    ei: 3,
    mc: 1,
    ph: 8,
    pu: 149,
    fl: [1, 3, 1],
    st: [[0, 32, 1], [1, 192, 1, 1]],
    rs: [4, 2],
    as: [4, 2],
    b: [3, 120, -40],
    r: [195, 60, 20, 3, 1],
    p: [[0, 591, 120, -40, 120, -40, 1, 995], [1, 5120, 3, 2]],
    ev: [[3, 11, 12, 1, 1, 5000, 1000]],
  };

  const next = mergeFootballStreamData(base, delta);
  assert.equal(next.schema, 1);
  assert.equal(next.frame, 11);
  assert.equal(next.matchClockFrame, 1);
  assert.equal(next.phase, "foul");
  assert.equal(next.phaseUntil, 149);
  assert.equal(next.foulActor, 1);
  assert.equal(next.foulCard, "second_yellow");
  assert.equal(next.foulIsPenalty, true);
  assert.equal(next.ball.x, -4400);
  assert.equal(next.ball.y, -40);
  assert.equal(next.referee.x, 60);
  assert.equal(next.referee.y, -8980);
  assert.equal(next.referee.action, "card");
  assert.equal(next.referee.card, "yellow");
  assert.equal(next.players[0].x, -4880);
  assert.equal(next.players[0].y, -40);
  assert.equal(next.players[0].vx, 120);
  assert.equal(next.players[0].vy, -40);
  assert.equal(next.players[0].action, "run");
  assert.equal(next.players[0].stamina, 995);
  assert.equal(next.players[1].exhausted, true);
  assert.equal(next.players[1].sentOff, true);
  assert.equal(next.players[1].yellowCards, 2);
  assert.equal(next.stats[0].possessionTicks, 1);
  assert.equal(next.stats[1].fouls, 1);
  assert.equal(next.stats[1].yellowCards, 1);
  assert.deepEqual(next.receivedSeq, [4, 2]);
  assert.deepEqual(next.appliedSeq, [4, 2]);
  assert.equal(next.eventId, 3);
  assert.deepEqual(next.events, [{ id: 3, frame: 11, kind: "yellow_card", actor: 1, side: 1, x: 5000, y: 1000 }]);
  assert.equal(next.recover, false);

  const quietDelta = {
    schema: 2,
    epoch: base.epoch,
    bf: 11,
    be: 3,
    f: 12,
    sa: 1700000000066,
    p: [[0, 1, 10]],
  };
  const next2 = mergeFootballStreamData(next, quietDelta);
  assert.equal(next2.players[0].x, -4870);
  assert.equal(next2.players[1], next.players[1]);
  assert.deepEqual(next2.events, []);

  const headerOffsideDelta = {
    schema: 2,
    epoch: base.epoch,
    bf: 12,
    be: 3,
    f: 13,
    sa: 1700000000099,
    ei: 5,
    ph: 15,
    p: [[0, 64, 10]],
    ev: [
      [4, 13, 22, 0, 0, 12000, 0],
      [5, 13, 23, 0, 1, 12000, 0],
    ],
  };
  const next3 = mergeFootballStreamData(next2, headerOffsideDelta);
  assert.equal(next3.phase, "offside");
  assert.equal(next3.players[0].action, "header");
  assert.deepEqual(next3.events.map(e => e.kind), ["header", "offside"]);

  const backpassDelta = {
    schema: 2,
    epoch: base.epoch,
    bf: 13,
    be: 5,
    f: 14,
    sa: 1700000000132,
    ei: 6,
    ph: 16,
    ev: [[6, 14, 24, 10, 1, -48000, 0]],
  };
  const next4 = mergeFootballStreamData(next3, backpassDelta);
  assert.equal(next4.phase, "backpass");
  assert.deepEqual(next4.events.map(e => e.kind), ["backpass"]);
});

test("mergeFootballStreamData rejects mismatched baseline, invalid schema, unknown fields, and prototype pollution", () => {
  const base = makeBaseView();
  assert.throws(() => mergeFootballStreamData(undefined, { schema: 2, epoch: base.epoch, bf: 10, be: 2, f: 11, sa: 1700000000033 }));
  assert.throws(() => mergeFootballStreamData(base, { schema: 2, epoch: "wrong", bf: 10, be: 2, f: 11, sa: 1700000000033 }));
  assert.throws(() => mergeFootballStreamData(base, { schema: 2, epoch: base.epoch, bf: 9, be: 2, f: 11, sa: 1700000000033 }));
  assert.throws(() => mergeFootballStreamData(base, { schema: 2, epoch: base.epoch, bf: 10, be: 1, f: 11, sa: 1700000000033 }));
  assert.throws(() => mergeFootballStreamData(base, { schema: 2, epoch: base.epoch, bf: 10, be: 2, f: 9, sa: 1700000000033 }));
  assert.throws(() => mergeFootballStreamData(base, { schema: 2, epoch: base.epoch, bf: 10, be: 2, f: 11, sa: 1700000000033, extra: 1 }));
  assert.throws(() => mergeFootballStreamData(base, { schema: 2, epoch: base.epoch, bf: 10, be: 2, f: 11, sa: 1700000000033, p: [[99, 1, 5]] }));
  assert.throws(() => mergeFootballStreamData(base, { schema: 99, epoch: base.epoch }));
});
