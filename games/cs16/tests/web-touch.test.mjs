import test from 'node:test';
import assert from 'node:assert/strict';
import { TouchInput, isAutoFireWeapon, shouldTouchAutoFire } from '../web/touch-input.ts';

test('single-finger look press and drag aims purely without firing', () => {
  const input = new TouchInput();
  input.press(1, 'move', 50, 100, 1000);
  input.move(1, 50, 65, 1010);
  input.press(2, 'look', 220, 100, 1020);
  assert.equal(input.sample(1020).actions.has('fire'), false);
  const look = input.move(2, 270, 110, 1050);
  assert.deepEqual(look, { x: 50, y: 10 });
  assert.ok(input.sample(1050).moveY > 0);
  assert.equal(input.sample(1050).actions.has('fire'), false);
  input.release(2, false, 1100);
  assert.equal(input.sample(1100).actions.has('fire'), false);
  assert.equal(input.tapFireRemaining(1100), 0);
  assert.ok(input.sample(1100).moveY > 0);
});

test('quick single tap on look pulses fire for 90ms while slow press does not fire', () => {
  const input = new TouchInput();
  input.press(1, 'look', 200, 200, 1000);
  input.move(1, 206, 206, 1040);
  assert.equal(input.sample(1040).actions.has('fire'), false);
  input.release(1, false, 1120);
  assert.equal(input.sample(1120).actions.has('fire'), true);
  assert.equal(input.tapFireRemaining(1120), 90);
  assert.equal(input.sample(1209).actions.has('fire'), true);
  assert.equal(input.sample(1210).actions.has('fire'), false);
  assert.equal(input.tapFireRemaining(1210), 0);

  input.press(2, 'look', 200, 200, 2000);
  input.release(2, false, 2300);
  assert.equal(input.sample(2300).actions.has('fire'), false);
  assert.equal(input.tapFireRemaining(2300), 0);
});

test('double-tap and hold on look fires continuously while aiming and preserves independent left thumb', () => {
  const input = new TouchInput();
  input.press(1, 'move', 50, 100, 1000);
  input.move(1, 50, 65, 1010);
  input.press(2, 'look', 220, 100, 1020);
  input.release(2, false, 1100);
  assert.equal(input.sample(1100).actions.has('fire'), true);

  input.press(3, 'look', 225, 105, 1280);
  assert.equal(input.sample(1280).actions.has('fire'), true);
  assert.equal(input.tapFireRemaining(1280), 0);
  const look = input.move(3, 275, 115, 1320);
  assert.deepEqual(look, { x: 50, y: 10 });
  assert.ok(input.sample(1320).moveY > 0);
  assert.equal(input.sample(1320).actions.has('fire'), true);

  input.release(1, false, 1340);
  assert.equal(input.sample(1340).moveY, 0);
  assert.equal(input.sample(1340).actions.has('fire'), true);

  input.press(1, 'move', 50, 100, 1360);
  input.move(1, 70, 100, 1370);
  input.release(3, false, 1600);
  assert.ok(input.sample(1600).moveX > 0);
  assert.equal(input.sample(1600).actions.has('fire'), false);
  assert.equal(input.tapFireRemaining(1600), 0);
});

test('second look press after 320ms does not enter double-tap hold firing', () => {
  const input = new TouchInput();
  input.press(1, 'look', 200, 200, 1000);
  input.release(1, false, 1080);
  assert.equal(input.sample(1080).actions.has('fire'), true);
  input.press(2, 'look', 200, 200, 1450);
  assert.equal(input.sample(1450).actions.has('fire'), false);
});

test('touch crouch toggles, cancellation clears it, and cancelled double-tap hold reports fire interruption', () => {
  const input = new TouchInput();
  input.press(1, 'crouch', 0, 0, 1000);
  input.release(1, false, 1040);
  assert.equal(input.sample(1040).actions.has('crouch'), true);
  input.press(2, 'move', 0, 0, 1100);
  input.move(2, 0, -20, 1120);
  input.press(3, 'look', 200, 100, 1140);
  input.release(3, false, 1200);
  input.press(4, 'look', 200, 100, 1320);
  assert.equal(input.release(4, true, 1360), 'fire');
  assert.ok(input.sample(1360).moveY > 0);
  assert.equal(input.sample(1360).actions.has('fire'), false);
  assert.equal(input.release(4, true, 1370), undefined);
  input.clear();
  assert.equal(input.sample(1380).actions.has('crouch'), false);
  assert.equal(input.sample(1380).moveX, 0);
});

test('auto-fire weapon filter admits firearms only and excludes knife, grenades and C4', () => {
  for (const weapon of ['glock18', 'usp', 'deagle', 'm3', 'mp5navy', 'ak47', 'm4a1', 'awp', 'm249']) assert.equal(isAutoFireWeapon(weapon), true, weapon);
  for (const weapon of ['', 'knife', 'c4', 'hegrenade', 'flashbang', 'smokegrenade']) assert.equal(isAutoFireWeapon(weapon), false, weapon);
});

test('shouldTouchAutoFire enforces touch mode, live enemy visibility, phase, ammo, weapon type and semi-auto pulsing', () => {
  const base = { touchMode: true, enabled: true, blinded: false, enemyInCrosshair: true, phase: 'live', weapon: 'ak47', ammo: 30, reloading: false, automatic: true, readyToFire: true, previousAutoFire: false };
  assert.equal(shouldTouchAutoFire(base), true);
  assert.equal(shouldTouchAutoFire({ ...base, previousAutoFire: true }), true);
  assert.equal(shouldTouchAutoFire({ ...base, phase: 'round_end' }), true);
  assert.equal(shouldTouchAutoFire({ ...base, touchMode: false }), false);
  assert.equal(shouldTouchAutoFire({ ...base, enabled: false }), false);
  assert.equal(shouldTouchAutoFire({ ...base, blinded: true }), false);
  assert.equal(shouldTouchAutoFire({ ...base, enemyInCrosshair: false }), false);
  assert.equal(shouldTouchAutoFire({ ...base, phase: 'freeze' }), false);
  assert.equal(shouldTouchAutoFire({ ...base, weapon: 'knife' }), false);
  assert.equal(shouldTouchAutoFire({ ...base, weapon: 'hegrenade' }), false);
  assert.equal(shouldTouchAutoFire({ ...base, weapon: 'c4' }), false);
  assert.equal(shouldTouchAutoFire({ ...base, ammo: 0 }), false);
  assert.equal(shouldTouchAutoFire({ ...base, reloading: true }), false);

  const pistol = { ...base, weapon: 'glock18', automatic: false };
  assert.equal(shouldTouchAutoFire(pistol), true);
  assert.equal(shouldTouchAutoFire({ ...pistol, previousAutoFire: true }), false);
  assert.equal(shouldTouchAutoFire({ ...pistol, readyToFire: false }), false);
});
