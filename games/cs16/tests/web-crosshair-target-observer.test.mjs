import test from 'node:test';
import assert from 'node:assert/strict';
import { DynamicCrosshair, crosshairProfile } from '../web/crosshair.ts';
import { TargetIdTracker, formatTargetId, pickTargetFromRay } from '../web/target-id.ts';
import { cycleObserverSeat } from '../web/presentation.ts';
import { grenadeLocalFeedback } from '../web/feedback.ts';

test('dynamic crosshair expands differently per weapon and reflects air, speed, crouch, and mode', () => {
  assert.deepEqual(crosshairProfile('mp5navy'), { distance: 6, delta: 2, flags: 1, speedThreshold: 0 });
  assert.deepEqual(crosshairProfile('m4a1'), { distance: 4, delta: 3, flags: 3, speedThreshold: 140 });
  assert.deepEqual(crosshairProfile('ak47'), { distance: 4, delta: 4, flags: 3, speedThreshold: 140 });
  assert.deepEqual(crosshairProfile('m3'), { distance: 8, delta: 6, flags: 0, speedThreshold: 0 });

  const mp5 = new DynamicCrosshair();
  const ak = new DynamicCrosshair();
  const m3 = new DynamicCrosshair();
  const standing = { grounded: true, crouch: false, speed: 0, silenced: false, burst: false };

  const mp5Rest = mp5.sample('mp5navy', standing, 1000);
  const akRest = ak.sample('ak47', standing, 1000);
  assert.equal(mp5Rest.gap, 6);
  assert.equal(akRest.gap, 4);

  mp5.shot('mp5navy', standing, 1000);
  mp5.shot('mp5navy', standing, 1080);
  ak.shot('ak47', standing, 1000);
  ak.shot('ak47', standing, 1080);
  m3.shot('m3', standing, 1000);

  const mp5Burst = mp5.sample('mp5navy', standing, 1080);
  const akBurst = ak.sample('ak47', standing, 1080);
  const m3Shot = m3.sample('m3', standing, 1000);
  const m3Decaying = m3.sample('m3', standing, 1080);

  assert.ok(akBurst.gap > mp5Burst.gap);
  assert.ok(m3Shot.gap >= 14);
  assert.ok(m3Decaying.gap < m3Shot.gap);
  assert.ok(akBurst.barLength > akRest.barLength);
  assert.ok(akBurst.alpha < 255);

  const akRecovered = ak.sample('ak47', standing, 2600);
  assert.equal(akRecovered.gap, 4);
  assert.equal(akRecovered.barLength, 5);
  assert.equal(akRecovered.alpha, 255);

  const akMoving = ak.sample('ak47', { ...standing, speed: 200 }, 2700);
  const akAir = ak.sample('ak47', { ...standing, grounded: false }, 2700);
  assert.equal(akMoving.gap, 6);
  assert.equal(akAir.gap, 8);

  const uspCrouch = new DynamicCrosshair().sample('usp', { ...standing, crouch: true }, 1000);
  const uspSilenced = new DynamicCrosshair().sample('usp', { ...standing, silenced: true }, 1000);
  assert.equal(uspCrouch.gap, 4);
  assert.equal(uspSilenced.gap, 11);

  const switched = ak.sample('aug', standing, 2710);
  assert.equal(switched.gap, 3);
});

test('cycleObserverSeat advances forward on left click and backward on right click from active target', () => {
  const candidates = [{ seat: 2 }, { seat: 5 }, { seat: 8 }];
  assert.equal(cycleObserverSeat(candidates, -1, 1), 5);
  assert.equal(cycleObserverSeat(candidates, -1, -1), 8);
  assert.equal(cycleObserverSeat(candidates, 2, 1), 5);
  assert.equal(cycleObserverSeat(candidates, 5, 1), 8);
  assert.equal(cycleObserverSeat(candidates, 8, 1), 2);
  assert.equal(cycleObserverSeat(candidates, 2, -1), 8);
  assert.equal(cycleObserverSeat(candidates, 99, 1), 5);
  assert.equal(cycleObserverSeat([{ seat: 4 }], 4, 1), 4);
  assert.equal(cycleObserverSeat([], 4, 1), -1);
});

test('crosshair target ID identifies teammate with health, enemy without health, respects smoke and hold delay', () => {
  const origin = { x: 0, y: 17, z: 0 };
  const dir = { x: 1, y: 0, z: 0 };
  const players = [
    { seat: 0, team: 'ct', alive: true, visible: true, x: 0, y: 0, z: 0, crouch: false, health: 100 },
    { seat: 1, team: 'ct', alive: true, visible: true, x: 200 * 256, y: 0, z: 0, crouch: false, health: 82 },
    { seat: 2, team: 't', alive: true, visible: true, x: 350 * 256, y: 0, z: 0, crouch: false },
  ];
  const hitFriend = pickTargetFromRay({ origin, dir, maxDistance: 2048, observerSeat: 0, players, hostages: [], smokes: [] });
  assert.deepEqual(hitFriend, { kind: 'player', seat: 1, distance: 184 });

  const occludedByWall = pickTargetFromRay({ origin, dir, maxDistance: 100, observerSeat: 0, players, hostages: [], smokes: [] });
  assert.equal(occludedByWall, undefined);

  const blockedBySmoke = pickTargetFromRay({ origin, dir, maxDistance: 2048, observerSeat: 0, players, hostages: [], smokes: [{ x: 100, y: 17, z: 0, radius: 40 }] });
  assert.equal(blockedBySmoke, undefined);

  const tracker = new TargetIdTracker();
  const seen = tracker.update(hitFriend, 1000, { blinded: false, aliveIds: new Set(['player:1', 'player:2']) });
  assert.deepEqual(seen, hitFriend);

  const held = tracker.update(undefined, 2500, { blinded: false, aliveIds: new Set(['player:1', 'player:2']) });
  assert.deepEqual(held, hitFriend);

  const expired = tracker.update(undefined, 3050, { blinded: false, aliveIds: new Set(['player:1', 'player:2']) });
  assert.equal(expired, undefined);

  tracker.update(hitFriend, 4000, { blinded: false, aliveIds: new Set(['player:1']) });
  assert.equal(tracker.update(undefined, 4100, { blinded: false, aliveIds: new Set() }), undefined);

  tracker.update(hitFriend, 5000, { blinded: false, aliveIds: new Set(['player:1']) });
  assert.equal(tracker.update(hitFriend, 5100, { blinded: true, aliveIds: new Set(['player:1']) }), undefined);

  const names = ['我方', '队友甲', '敌方乙'];
  assert.deepEqual(formatTargetId(hitFriend, players, [], 'ct', false, names), { text: '友方：队友甲  生命：82%', tone: 'ct' });
  assert.deepEqual(formatTargetId({ kind: 'player', seat: 2, distance: 300 }, players, [], 'ct', false, names), { text: '敌人：敌方乙', tone: 't' });
  assert.deepEqual(formatTargetId({ kind: 'hostage', id: 7, distance: 120 }, players, [{ id: 7, health: 90, rescued: false }], 'ct', false, names), { text: '人质  生命：90%', tone: 'hostage' });
});

test('grenade local feedback never throws when unprimed and never cuts off pullpin before 500ms', () => {
  assert.equal(grenadeLocalFeedback({ weapon: 'hegrenade', ammo: 1, fire: true, primed: false, blocked: true, pinElapsedMS: 0 }), undefined);
  assert.equal(grenadeLocalFeedback({ weapon: 'hegrenade', ammo: 1, fire: false, primed: false, blocked: false, pinElapsedMS: 0 }), undefined);
  assert.equal(grenadeLocalFeedback({ weapon: 'hegrenade', ammo: 1, fire: true, primed: false, blocked: false, pinElapsedMS: 0 }), 'pin');
  assert.equal(grenadeLocalFeedback({ weapon: 'hegrenade', ammo: 1, fire: false, primed: true, blocked: false, pinElapsedMS: 120 }), undefined);
  assert.equal(grenadeLocalFeedback({ weapon: 'hegrenade', ammo: 1, fire: false, primed: true, blocked: false, pinElapsedMS: 500 }), 'throw');
});
