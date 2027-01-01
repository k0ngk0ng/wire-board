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
