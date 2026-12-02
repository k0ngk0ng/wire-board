import assert from 'node:assert/strict';
import test from 'node:test';
import { DamageIndicator } from '../web/damage-indicator.ts';

test('maps directional damage sectors relative to player yaw across all four sides and diagonals', () => {
  const indicator = new DamageIndicator();
  indicator.hit(1, 0, 26, 1000);
  let sample = indicator.sample(1000);
  assert.ok(sample.front > 900 && sample.rear === 0 && sample.left === 0 && sample.right === 0, JSON.stringify(sample));

  indicator.reset();
  indicator.hit(5, 0, 26, 1000);
  sample = indicator.sample(1000);
  assert.ok(sample.left > 900 && sample.right === 0 && sample.front === 0 && sample.rear === 0, JSON.stringify(sample));

  indicator.reset();
  indicator.hit(13, 0, 26, 1000);
  sample = indicator.sample(1000);
  assert.ok(sample.right > 900 && sample.left === 0 && sample.front === 0 && sample.rear === 0, JSON.stringify(sample));

  indicator.reset();
  indicator.hit(9, 0, 26, 1000);
  sample = indicator.sample(1000);
  assert.ok(sample.rear > 900 && sample.front === 0 && sample.left === 0 && sample.right === 0, JSON.stringify(sample));

  indicator.reset();
  indicator.hit(3, 0, 26, 1000);
  sample = indicator.sample(1000);
  assert.ok(sample.front > 600 && sample.left > 600 && sample.rear === 0 && sample.right === 0, JSON.stringify(sample));

  indicator.reset();
  indicator.hit(1, 16384, 26, 1000);
  sample = indicator.sample(1000);
  assert.ok(sample.right > 900 && sample.left === 0 && sample.front === 0 && sample.rear === 0, JSON.stringify(sample));
});

test('lights all four edges for close-range damage, ignores zero dir, fades out, and resets cleanly', () => {
  const indicator = new DamageIndicator();
  indicator.hit(0, 0, 20, 1000);
  let sample = indicator.sample(1000);
  assert.equal(sample.front, 0);
  assert.equal(sample.rear, 0);
  assert.equal(sample.left, 0);
  assert.equal(sample.right, 0);
  assert.ok(sample.flash > 0);

  indicator.reset();
  indicator.hit(17, 12345, 36, 2000);
  sample = indicator.sample(2000);
  assert.equal(sample.front, 1000);
  assert.equal(sample.rear, 1000);
  assert.equal(sample.left, 1000);
  assert.equal(sample.right, 1000);

  const mid = indicator.sample(2500);
  assert.ok(mid.left > 0 && mid.left < 1000);
  const done = indicator.sample(3600);
  assert.equal(done.left, 0);
  assert.equal(done.flash, 0);

  indicator.hit(5, 0, 30, 4000);
  indicator.reset();
  const cleared = indicator.sample(4000);
  assert.equal(cleared.left, 0);
  assert.equal(cleared.flash, 0);
});
