import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildableDisabled, canPlaceFootprint, classifyWheel, dragGestureMode, edgeScroll, edgeScrollStep, placementCellClear, stepCursor, wheelZoomTarget } from '../web/input.ts';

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

writeFileSync(resolve(output, 'result.json'), JSON.stringify({ passed: true, wheelCases: 10, zoomCases: 5, edgeCases: 10, edgeSpeedCases: 3, holdDisabledCases: 5, dragCases: 5, placementCases: 5 }, null, 2) + '\n');
