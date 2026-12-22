import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const output = path.join(root, ".local/runemaster/refinement/spirit-motion-tests");
const require = createRequire(new URL("../../../web/package.json", import.meta.url));
const ts = require("typescript");
const results = [];
await mkdir(output, { recursive: true });

async function source() {
  const file = path.join(root, "games/runemaster/web/spirit-motion.ts");
  const code = await readFile(file, "utf8");
  const compiled = ts.transpileModule(code, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    fileName: file,
  }).outputText;
  const destination = path.join(output, "spirit-motion.mjs");
  await writeFile(destination, compiled);
  return import(destination);
}

function scenario(name, action) {
  test(name, async () => {
    try {
      await action();
      results.push({ name, passed: true });
    } catch (error) {
      results.push({ name, passed: false, error: String(error) });
      throw error;
    }
  });
}

after(async () => {
  await writeFile(path.join(output, "result.json"), JSON.stringify({ passed: results.every(result => result.passed), scenarios: results }, null, 2) + "\n");
  await rm(path.join(output, "spirit-motion.mjs"), { force: true });
});

function scaleNano(frame) {
  assert.match(frame.transform, /^scale\(-?\d+(?:\.\d+)?(?:e[+-]?\d+)?\)$/);
  return Math.round(Number(frame.transform.slice(6, -1)) * 1000000000);
}

scenario("original birth layers retain independent delay and three hundred millisecond duration", async () => {
  const { spiritBirthMotion } = await source();
  for (const [layer, delayMs] of [["glyph", 0], ["halo", 350], ["body", 400]]) {
    const result = spiritBirthMotion(layer);
    assert.equal(result.delayMs, delayMs);
    assert.equal(result.durationMs, 300);
    assert.equal(result.keyframes.length, 61);
  }
});

scenario("glyph samples use native exponential shrink and linear opacity", async () => {
  const { spiritBirthMotion } = await source();
  const { keyframes } = spiritBirthMotion("glyph");
  for (const [index, expectedScaleNano, opacityBasisPoints] of [[0, 2500000000, 0], [15, 2493213592, 2500], [30, 2454625000, 5000], [45, 2236334957, 7500], [54, 1751500000, 9000], [60, 1001500000, 10000]]) {
    assert.equal(scaleNano(keyframes[index]), expectedScaleNano);
    assert.equal(Math.round(keyframes[index].opacity * 10000), opacityBasisPoints);
  }
});

scenario("halo samples use the native elastic period and quadratic opacity", async () => {
  const { spiritBirthMotion } = await source();
  const { keyframes } = spiritBirthMotion("halo");
  for (const [index, expectedScaleNano, opacityBasisPoints] of [[0, 800000000, 0], [15, 797790291, 625], [30, 793750000, 2500], [45, 835355339, 5625], [54, 700000000, 8100], [60, 1200000000, 10000]]) {
    assert.equal(scaleNano(keyframes[index]), expectedScaleNano);
    assert.equal(Math.round(keyframes[index].opacity * 10000), opacityBasisPoints);
  }
});

scenario("body keeps native elastic scaling and never alters stone opacity", async () => {
  const { spiritBirthMotion } = await source();
  const { keyframes } = spiritBirthMotion("body");
  for (const [index, expectedScaleNano] of [[0, 1000000000], [15, 998895146], [30, 996875000], [45, 1017677670], [54, 950000000], [60, 1200000000]]) assert.equal(scaleNano(keyframes[index]), expectedScaleNano);
  assert.ok(keyframes.every(frame => !Object.hasOwn(frame, "opacity")));
});

scenario("negative elastic anticipation and raw final scales remain for the caller completion reset", async () => {
  const { spiritBirthMotion } = await source();
  const halo = spiritBirthMotion("halo").keyframes;
  const body = spiritBirthMotion("body").keyframes;
  assert.ok(scaleNano(halo[30]) < 800000000);
  assert.ok(scaleNano(body[30]) < 1000000000);
  assert.equal(scaleNano(halo.at(-1)), 1200000000);
  assert.equal(scaleNano(body.at(-1)), 1200000000);
  assert.equal(scaleNano(spiritBirthMotion("glyph").keyframes.at(-1)), 1001500000);
});

scenario("all layer samples span sixty equal intervals with finite compositor scale values", async () => {
  const { spiritBirthMotion } = await source();
  for (const layer of ["glyph", "halo", "body"]) {
    const { keyframes } = spiritBirthMotion(layer);
    for (let index = 0; index < keyframes.length; index += 1) {
      const frame = keyframes[index];
      assert.equal(frame.offset, index / 60);
      assert.ok(Number.isSafeInteger(scaleNano(frame)));
      if (Object.hasOwn(frame, "opacity")) assert.ok(Math.round(frame.opacity * 10000) >= 0 && Math.round(frame.opacity * 10000) <= 10000);
    }
  }
});
