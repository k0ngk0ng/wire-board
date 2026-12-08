import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildableDisabled, canPlaceFootprint, classifyWheel, dragGestureMode, edgeScroll, edgeScrollStep, placementCellClear, shouldCommandFriendly, stepCursor, wheelZoomTarget } from '../web/input.ts';

const root = resolve(import.meta.dirname, '../../..');
const output = resolve(root, '.local/redalert/verification/input');
mkdirSync(output, { recursive: true });

assert.equal(classifyWheel({ ctrlKey: false, deltaMode: 0, deltaX: 14, deltaY: 0, wheelDeltaY: 0 }, 0, 1000), 'pan');
assert.equal(classifyWheel({ ctrlKey: false, deltaMode: 0, deltaX: -5, deltaY: 9, wheelDeltaY: -27 }, 0, 1000), 'pan');
assert.equal(classifyWheel({ ctrlKey: false, deltaMode: 0, deltaX: 0, deltaY: 8, wheelDeltaY: -24 }, 0, 1000), 'pan');
assert.equal(classifyWheel({ ctrlKey: false, deltaMode: 0, deltaX: 0, deltaY: 40, wheelDeltaY: -120 }, 0, 1000), 'pan');
assert.equal(classifyWheel({ ctrlKey: false, deltaMode: 0, deltaX: 0, deltaY: 100, wheelDeltaY: -120 }, 1200, 1050), 'pan');
assert.equal(classifyWheel({ ctrlKey: true, deltaMode: 0, deltaX: 0, deltaY: -0.4, wheelDeltaY: 1 }, 1200, 1050), 'zoom');
assert.equal(classifyWheel({ ctrlKey: false, deltaMode: 0, deltaX: 0, deltaY: -100, wheelDeltaY: 120 }, 0, 1000), 'zoom');
assert.equal(classifyWheel({ ctrlKey: false, deltaMode: 0, deltaX: 0, deltaY: 4, wheelDeltaY: -120 }, 0, 1000), 'zoom');
assert.equal(classifyWheel({ ctrlKey: false, deltaMode: 1, deltaX: 0, deltaY: -3 }, 0, 1000), 'zoom');
assert.equal(classifyWheel({ ctrlKey: false, deltaMode: 0, deltaX: 0, deltaY: 120 }, 0, 1000), 'zoom');

assert.ok(wheelZoomTarget(1500, -0.4, true) > 1500);
assert.ok(wheelZoomTarget(1500, 0.4, true) < 1500);
assert.equal(wheelZoomTarget(1500, -100, false), 1600);
assert.equal(wheelZoomTarget(1500, 100, false), 1400);
assert.equal(wheelZoomTarget(1500, 0, false), 1500);

assert.deepEqual(stepCursor({ x: 100, y: 100 }, -150, 20, 640, 400), { x: 0, y: 120 });
assert.deepEqual(stepCursor({ x: 600, y: 390 }, 100, 50, 640, 400), { x: 639, y: 399 });

assert.deepEqual(edgeScroll(10, 80, 1280, 800), { dx: 0, dy: 0, frame: 0, blockedFrame: 0 });
assert.deepEqual(edgeScroll(5, 400, 1280, 800), { dx: 0, dy: 0, frame: 0, blockedFrame: 0 });
assert.deepEqual(edgeScroll(4, 400, 1280, 800), { dx: -1, dy: 0, frame: 7, blockedFrame: 130 });
assert.deepEqual(edgeScroll(1275, 400, 1280, 800), { dx: 1, dy: 0, frame: 3, blockedFrame: 126 });
assert.deepEqual(edgeScroll(640, 0, 1280, 800), { dx: 0, dy: -1, frame: 1, blockedFrame: 124 });
assert.deepEqual(edgeScroll(640, 799, 1280, 800), { dx: 0, dy: 1, frame: 5, blockedFrame: 128 });
assert.deepEqual(edgeScroll(0, 0, 1280, 800), { dx: -1, dy: -1, frame: 8, blockedFrame: 131 });
assert.deepEqual(edgeScroll(1279, 0, 1280, 800), { dx: 1, dy: -1, frame: 2, blockedFrame: 125 });
assert.deepEqual(edgeScroll(1279, 799, 1280, 800), { dx: 1, dy: 1, frame: 4, blockedFrame: 127 });
assert.deepEqual(edgeScroll(0, 799, 1280, 800), { dx: -1, dy: 1, frame: 6, blockedFrame: 129 });

assert.deepEqual(dragGestureMode(false, 0, false), { mode: 'box', thresholdSquared: 36 });
assert.deepEqual(dragGestureMode(false, 2, false), { mode: 'pan', thresholdSquared: 100 });
assert.deepEqual(dragGestureMode(false, 1, false), { mode: 'pan', thresholdSquared: 36 });
assert.deepEqual(dragGestureMode(true, 0, false), { mode: 'pan', thresholdSquared: 144 });
assert.deepEqual(dragGestureMode(true, 0, true), { mode: 'box', thresholdSquared: 144 });
assert.deepEqual(dragGestureMode(true, 0, false, true), { mode: 'box', thresholdSquared: 144 });
assert.deepEqual(dragGestureMode(false, 2, false, true), { mode: 'pan', thresholdSquared: 100 });

const tank = { type: 2, id: 10, name: '2TNK', strength: 200, maxStrength: 400 };
const harv = { type: 2, id: 11, name: 'HARV', strength: 600, maxStrength: 600 };
const rifle = { type: 1, id: 12, name: 'E1', strength: 50, maxStrength: 50 };
const woundedRifle = { type: 1, id: 13, name: 'E1', strength: 20, maxStrength: 50 };
const engineer = { type: 1, id: 14, name: 'E6', strength: 25, maxStrength: 25 };
const medic = { type: 1, id: 15, name: 'MEDI', strength: 80, maxStrength: 80 };
const mechanic = { type: 1, id: 16, name: 'MECH', strength: 60, maxStrength: 60 };
const heli = { type: 3, id: 17, name: 'HELI', strength: 225, maxStrength: 225 };
const ship = { type: 16, id: 18, name: 'DD', strength: 200, maxStrength: 400 };
const apc = { type: 2, id: 19, name: 'APC', strength: 200, maxStrength: 200 };
const lst = { type: 16, id: 20, name: 'LST', strength: 350, maxStrength: 350 };
const depot = { type: 4, id: 21, name: 'FIX', strength: 800, maxStrength: 800 };
const proc = { type: 4, id: 22, name: 'PROC', strength: 900, maxStrength: 900 };
const damagedFact = { type: 4, id: 23, name: 'FACT', strength: 500, maxStrength: 1000 };
const healthyFact = { type: 4, id: 24, name: 'FACT', strength: 1000, maxStrength: 1000 };
const hpad = { type: 4, id: 25, name: 'HPAD', strength: 800, maxStrength: 800 };
const syrd = { type: 4, id: 26, name: 'SYRD', strength: 1000, maxStrength: 1000 };

assert.equal(shouldCommandFriendly([], depot), false);
assert.equal(shouldCommandFriendly([tank], depot), true);
assert.equal(shouldCommandFriendly([rifle], depot), false);
assert.equal(shouldCommandFriendly([harv], proc), true);
assert.equal(shouldCommandFriendly([tank], proc), false);
assert.equal(shouldCommandFriendly([heli], hpad), true);
assert.equal(shouldCommandFriendly([ship], syrd), true);
assert.equal(shouldCommandFriendly([rifle], apc), true);
assert.equal(shouldCommandFriendly([tank], apc), false);
assert.equal(shouldCommandFriendly([apc], apc), false);
assert.equal(shouldCommandFriendly([tank], lst), true);
assert.equal(shouldCommandFriendly([rifle], lst), true);
assert.equal(shouldCommandFriendly([engineer], damagedFact), true);
assert.equal(shouldCommandFriendly([engineer], healthyFact), false);
assert.equal(shouldCommandFriendly([medic], woundedRifle), true);
assert.equal(shouldCommandFriendly([medic], rifle), false);
assert.equal(shouldCommandFriendly([mechanic], tank), true);
assert.equal(shouldCommandFriendly([mechanic], harv), false);
assert.equal(shouldCommandFriendly([tank], healthyFact), false);
assert.equal(shouldCommandFriendly([tank], harv), false);

const grid = Array(36).fill('1');
grid[7] = '3';
const view = { map: { x: 10, y: 20, width: 6, height: 6 }, placement: grid.join('') };
const refinery = { cells: [1, 128, 129, 130, 256, 384, 385, 386] };
assert.equal(canPlaceFootprint(view, refinery, 11, 21), true);
assert.equal(placementCellClear(view, 11, 21), false);
assert.equal(placementCellClear(view, 12, 21), true);
grid[8] = '0';
assert.equal(canPlaceFootprint({ ...view, placement: grid.join('') }, refinery, 11, 21), false);
grid[8] = '1';
grid[7] = '1';
assert.equal(canPlaceFootprint({ ...view, placement: grid.join('') }, refinery, 11, 21), false);

assert.ok(edgeScrollStep(16, 1500) >= 12, 'edge scroll at default zoom is too slow');
assert.ok(edgeScrollStep(16, 1000) >= 18, 'edge scroll when zoomed out is too slow');
assert.ok(edgeScrollStep(16, 3000) >= 6, 'edge scroll when zoomed in stalled');
assert.equal(buildableDisabled({ type: 12, busy: true, constructing: false, hold: true, completed: false }, true), false, 'held production must stay clickable to resume or cancel');
assert.equal(buildableDisabled({ type: 15, busy: true, constructing: false, hold: true, completed: false }, true), false, 'held building must stay clickable to resume or cancel');
assert.equal(buildableDisabled({ type: 12, busy: true, constructing: false, hold: false, completed: false }, true), true, 'other items in a busy column must stay disabled');
assert.equal(buildableDisabled({ type: 11, busy: false, constructing: true, hold: false, completed: false }, true), true, 'uncharged superweapon must stay disabled');
assert.equal(buildableDisabled({ type: 12, busy: true, constructing: false, hold: true, completed: false }, false), true, 'disabled board must disable all items');

writeFileSync(resolve(output, 'result.json'), JSON.stringify({ passed: true, wheelCases: 10, zoomCases: 5, edgeCases: 10, edgeSpeedCases: 3, holdDisabledCases: 5, dragCases: 7, friendlyCommandCases: 20, placementCases: 5 }, null, 2) + '\n');
