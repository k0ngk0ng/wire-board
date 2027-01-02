import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../build/fluency.mjs", import.meta.url), "utf8");
const observer = source.slice(source.indexOf("function observer(config) {"), source.indexOf("async function api("));

for (const condition of ["enabled", "disabled", "aria-disabled", "missing"]) {
  test("isolated trial observer retains actual control state: " + condition, async () => {
    const callbacks = [];
    const canvas = { width: 16, height: 16, getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(16 * 16 * 4) }) }) };
    const input = condition === "missing" ? undefined : { matches: () => condition === "disabled", getAttribute: () => condition === "aria-disabled" ? "true" : null };
    const realm = {
      config: { epochMS: 0, canvas: "canvas", region: { x: 0, y: 0, width: 10000, height: 10000 }, responseRegion: { x: 0, y: 0, width: 10000, height: 10000 }, inputSelectors: ["button"] },
      performance: { timeOrigin: 0, now: () => 20 },
      crypto: webcrypto,
      HTMLCanvasElement: class { static [Symbol.hasInstance](value) { return value === canvas; } },
      MutationObserver: class { observe() {} },
      document: { querySelector: selector => selector === "canvas" ? canvas : input, querySelectorAll: () => [] },
      addEventListener: () => {},
      requestAnimationFrame: callback => callbacks.push(callback),
      setTimeout,
    };
    runInNewContext(observer + "observer(config);", realm);
    realm.__studioFluencyCapture.start(true);
    callbacks.shift()();
    const measured = await realm.__studioFluencyCapture.stop();
    assert.equal(measured.frames.length, 1);
    assert.equal(measured.frames[0].enabled, condition === "enabled");
  });
}

test("observer skips top-level host window while staying active inside child iframe", () => {
  let rafCount = 0;
  let listenerCount = 0;
  const topRealm = {
    config: { epochMS: 0, canvas: "canvas", region: { x: 0, y: 0, width: 10000, height: 10000 }, responseRegion: { x: 0, y: 0, width: 10000, height: 10000 }, inputSelectors: ["button"] },
    addEventListener: () => { listenerCount++; },
    requestAnimationFrame: () => { rafCount++; },
    MutationObserver: class { observe() { rafCount += 100; } },
  };
  topRealm.window = topRealm;
  topRealm.top = topRealm;
  runInNewContext(observer + "observer(config);", topRealm);
  assert.equal(topRealm.__studioFluencyCapture, undefined);
  assert.equal(rafCount, 0);
  assert.equal(listenerCount, 0);

  const childRealm = {
    config: topRealm.config,
    performance: { timeOrigin: 0, now: () => 20 },
    crypto: webcrypto,
    HTMLCanvasElement: class {},
    MutationObserver: class { observe() {} },
    document: { querySelector: () => undefined, querySelectorAll: () => [] },
    addEventListener: () => { listenerCount++; },
    requestAnimationFrame: () => { rafCount++; },
    setTimeout,
  };
  childRealm.window = childRealm;
  childRealm.top = {};
  runInNewContext(observer + "observer(config);", childRealm);
  assert.equal(typeof childRealm.__studioFluencyCapture?.start, "function");
  assert.equal(rafCount, 1);
});

test("observer caches verified SHA-256 for identical ROI bytes, recomputes on any byte or size change, and resets on restart", async () => {
  const callbacks = [];
  let digestCalls = 0;
  let roiBytes = new Uint8ClampedArray(16 * 16 * 4);
  let canvasWidth = 16;
  let now = 20;
  const canvas = {
    get width() { return canvasWidth; },
    height: 16,
    isConnected: true,
    getContext: () => ({ getImageData: (_x, _y, w, h) => ({ data: roiBytes.slice(0, w * h * 4) }) }),
  };
  const input = { isConnected: true, matches: () => false, getAttribute: () => null };
  const realm = {
    config: { epochMS: 0, canvas: "canvas", region: { x: 0, y: 0, width: 10000, height: 10000 }, responseRegion: { x: 0, y: 0, width: 10000, height: 10000 }, inputSelectors: ["button"] },
    performance: { timeOrigin: 0, now: () => now },
    crypto: { subtle: { digest: (...args) => { digestCalls++; return webcrypto.subtle.digest(...args); } } },
    HTMLCanvasElement: class { static [Symbol.hasInstance](value) { return value === canvas; } },
    MutationObserver: class { observe() {} },
    document: { querySelector: selector => selector === "canvas" ? canvas : input, querySelectorAll: () => [] },
    addEventListener: () => {},
    requestAnimationFrame: callback => callbacks.push(callback),
    setTimeout,
  };
  runInNewContext(observer + "observer(config);", realm);
  realm.__studioFluencyCapture.start(true);
  callbacks.shift()();
  await Promise.resolve();
  await Promise.resolve();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(digestCalls, 1);
  now = 36;
  callbacks.shift()();
  now = 52;
  callbacks.shift()();
  assert.equal(digestCalls, 1);
  roiBytes[roiBytes.length - 1] = 255;
  now = 68;
  callbacks.shift()();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(digestCalls, 2);
  roiBytes[0] = 7;
  now = 84;
  callbacks.shift()();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(digestCalls, 3);
  canvasWidth = 8;
  roiBytes = new Uint8ClampedArray(8 * 16 * 4);
  now = 100;
  callbacks.shift()();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(digestCalls, 4);
  const measured = await realm.__studioFluencyCapture.stop();
  assert.equal(measured.frames.length, 6);
  assert.equal(measured.frames[0].pixel, measured.frames[1].pixel);
  assert.equal(measured.frames[1].pixel, measured.frames[2].pixel);
  assert.notEqual(measured.frames[2].pixel, measured.frames[3].pixel);
  assert.notEqual(measured.frames[3].pixel, measured.frames[4].pixel);
  assert.notEqual(measured.frames[4].pixel, measured.frames[5].pixel);
  realm.__studioFluencyCapture.start(true);
  now = 116;
  callbacks.shift()();
  await new Promise(resolve => setTimeout(resolve, 10));
  assert.equal(digestCalls, 5);
  await realm.__studioFluencyCapture.stop();
});

test("starter updates canvas aria-label imperatively on position ticks without unnecessary setPicture rerenders", () => {
  const mod = readFileSync(new URL("../starters/realtime/web/module.tsx", import.meta.url), "utf8");
  assert.ok(mod.includes('setAttribute("aria-label"'), "module.tsx should update canvas aria-label directly when only position changes");
  assert.equal(mod.split("scene?.input(buttons(), now());").length, 2);
  assert.equal(mod.split("paintRace(canvas.current, view, seat);").length, 2);
  assert.equal(mod.split("    if (scene?.view) setPicture(scene.view);").length, 2);
  assert.equal(mod.split("setEnabled(running && active() && scene.predicting && !view?.finished);").length, 2);
  assert.equal(mod.split("  const canvas = useRef").length, 2);
});

test("open avoids top-frame Playwright locator injection before iframe readiness", () => {
  const openStart = source.indexOf("async function open(");
  const openEnd = source.indexOf("async function mode(", openStart);
  assert.ok(openStart >= 0 && openEnd > openStart);
  const openSource = source.slice(openStart, openEnd);
  assert.ok(!openSource.includes('item.page.locator("iframe[data-studio-frame]")'), "open() should check iframe visibility via waitForFunction without top-frame locator injection");
  assert.ok(openSource.includes("window.studioFluency?.ready && (held || window.studioFluency?.inputWindow > 0)"));
});
