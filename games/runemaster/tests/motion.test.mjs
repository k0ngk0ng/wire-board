import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const output = path.join(root, ".local/runemaster/refinement/motion-tests");
const require = createRequire(new URL("../../../web/package.json", import.meta.url));
const ts = require("typescript");
const results = [];
await mkdir(output, { recursive: true });

async function source(name) {
  const file = path.join(root, "games/runemaster/web", `${name}.ts`);
  const code = await readFile(file, "utf8");
  const compiled = ts.transpileModule(code, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    fileName: file,
  }).outputText;
  const destination = path.join(output, `${name}.mjs`);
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
  for (const name of ["input", "motion"]) await rm(path.join(output, `${name}.mjs`), { force: true });
});

const snapshot = { session: "motion", revision: 7, columns: 5, rows: 7, playable: true };
const bounds = { x: 0, y: 0, width: 260, height: 371 };
const center = index => ({ x: index % 5 * 52 + 26, y: Math.floor(index / 5) * 53 + 26.5 });
const expected = (a, b) => ({ type: "swap", session: "motion", revision: 7, a, b });
const makeStone = id => ({ id, color: id % 5, spirit: false, aura: false, frozen: false, spiritLife: 0 });

scenario("native quintic swap samples preserve the shipped 40 80 and 120 millisecond positions", async () => {
  const { swapProgress } = await source("motion");
  assert.equal(swapProgress(0), 0);
  assert.equal(swapProgress(2500), 0.015625);
  assert.equal(swapProgress(5000), 0.5);
  assert.equal(swapProgress(7500), 0.984375);
  assert.equal(swapProgress(10000), 1);
  assert.equal(swapProgress(-1), 0);
  assert.equal(swapProgress(10001), 1);
});

scenario("all sixty one swap keyframes retain native endpoints and bidirectional symmetry", async () => {
  const { swapKeyframes } = await source("motion");
  const forward = swapKeyframes(2, 3, 3, 2);
  const reverse = swapKeyframes(3, 2, 2, 3);
  assert.equal(forward.length, 61);
  assert.equal(reverse.length, 61);
  assert.deepEqual(forward[0], { offset: 0, transform: "translate(200%, 300%)" });
  assert.deepEqual(forward.at(-1), { offset: 1, transform: "translate(300%, 200%)" });
  assert.deepEqual(forward[15], { offset: 0.25, transform: "translate(201.5625%, 298.4375%)" });
  assert.deepEqual(forward[30], { offset: 0.5, transform: "translate(250%, 250%)" });
  assert.deepEqual(forward[45], { offset: 0.75, transform: "translate(298.4375%, 201.5625%)" });
  for (let index = 0; index < forward.length; index += 1) {
    assert.equal(forward[index].offset, index / 60);
    const values = frame => frame.transform.match(/-?\d+(?:\.\d+)?/g).map(Number);
    const current = values(forward[index]);
    const opposite = values(reverse[index]);
    assert.equal(Math.round((current[0] + opposite[0]) * 1000000), 500000000);
    assert.equal(Math.round((current[1] + opposite[1]) * 1000000), 500000000);
    if (index) {
      const previous = values(forward[index - 1]);
      assert.ok(current[0] >= previous[0] && current[1] <= previous[1]);
    }
  }
});

scenario("native falling durations keep the exact per-distance lookup and long-fall branch", async () => {
  const { dropDuration } = await source("motion");
  assert.deepEqual(Array.from({ length: 11 }, (_, distance) => dropDuration(distance)), [0, 150, 180, 210, 240, 270, 300, 330, 360, 390, 180]);
});

scenario("surviving stones fall from their own rows and retain different native durations", async () => {
  const { fallMoves } = await source("motion");
  const before = Array.from({ length: 12 }, (_, index) => makeStone(index));
  const after = [makeStone(20), makeStone(21), makeStone(22), before[0], makeStone(23), before[5], before[3], before[1], before[8], before[9], before[4], before[11]];
  const moves = fallMoves(before, after, 3);
  assert.equal(moves.size, after.length);
  assert.deepEqual(moves.get(0), { fromRow: 0, durationMs: 150 });
  assert.deepEqual(moves.get(1), { fromRow: 0, durationMs: 180 });
  assert.deepEqual(moves.get(4), { fromRow: 1, durationMs: 180 });
  assert.deepEqual(moves.get(5), { fromRow: 1, durationMs: 0 });
  assert.deepEqual(moves.get(11), { fromRow: 3, durationMs: 0 });
});

scenario("each new column keeps distinct entry rows and its actual falling distance", async () => {
  const { fallMoves } = await source("motion");
  const before = Array.from({ length: 12 }, (_, index) => makeStone(index));
  const after = [makeStone(30), makeStone(31), before[2], makeStone(32), before[1], before[5], makeStone(33), before[4], before[8], before[0], before[7], before[11]];
  const moves = fallMoves(before, after, 3);
  assert.deepEqual(moves.get(30), { fromRow: -3, durationMs: 210 });
  assert.deepEqual(moves.get(32), { fromRow: -2, durationMs: 210 });
  assert.deepEqual(moves.get(33), { fromRow: -1, durationMs: 210 });
  assert.deepEqual(moves.get(31), { fromRow: -1, durationMs: 150 });
  assert.deepEqual(moves.get(0), { fromRow: 0, durationMs: 210 });
});

scenario("all eight drag directions trigger before release and release never duplicates", async () => {
  const { RuneInput } = await source("input");
  for (const target of [11, 12, 13, 16, 18, 21, 22, 23]) {
    const input = new RuneInput();
    input.sync(snapshot);
    const start = center(17);
    const finish = center(target);
    assert.equal(input.begin(9, 17, start.x, start.y), true);
    assert.deepEqual(input.move(9, finish.x, finish.y, bounds), expected(17, target));
    assert.equal(input.move(9, finish.x, finish.y, bounds), null);
    assert.equal(input.end(9, finish.x, finish.y, bounds), null);
  }
});

scenario("the strict native circle rejects the radius and the adjacent outside fixed-point value", async () => {
  const { RuneInput } = await source("input");
  for (const [x, result] of [[157.999, null], [158, null], [158.001, expected(17, 18)]]) {
    const input = new RuneInput();
    input.sync(snapshot);
    input.begin(1, 17, 130, 185.5);
    assert.deepEqual(input.move(1, x, 185.5, bounds), result);
  }
});

scenario("circle corner and three four five boundary are not replaced by a square hit area", async () => {
  const { RuneInput } = await source("input");
  for (const [x, y, accepted] of [[159, 162.5, false], [167.6, 166.3, false], [167.601, 166.3, true]]) {
    const input = new RuneInput();
    input.sync(snapshot);
    input.begin(1, 17, 130, 185.5);
    assert.deepEqual(input.move(1, x, y, bounds), accepted ? expected(17, 18) : null);
  }
});

scenario("fractional origins and different viewport scales preserve the logical circle", async () => {
  const { RuneInput } = await source("input");
  const scaled = { x: 13.125, y: 27.375, width: 520, height: 742 };
  for (const [logicalX, accepted] of [[158, false], [158.001, true]]) {
    const input = new RuneInput();
    input.sync(snapshot);
    input.begin(1, 17, scaled.x + 260, scaled.y + 371);
    assert.deepEqual(input.move(1, scaled.x + logicalX * 2, scaled.y + 371, scaled), accepted ? expected(17, 18) : null);
  }
});

scenario("outside nonadjacent frozen and zero-sized targets never submit", async () => {
  const { RuneInput } = await source("input");
  const input = new RuneInput();
  input.sync({ ...snapshot, frozen: [18] });
  input.begin(1, 17, 130, 185.5);
  for (const [x, y, area] of [[-0.001, 185.5, bounds], [260, 185.5, bounds], [234, 185.5, bounds], [182, 185.5, bounds], [182, 185.5, { ...bounds, width: 0 }], [182, 185.5, { ...bounds, height: 0 }]]) assert.equal(input.move(1, x, y, area), null);
  assert.deepEqual(input.move(1, 130, 238.5, bounds), expected(17, 22));
  const edge = new RuneInput();
  edge.sync(snapshot);
  edge.begin(1, 4, 234, 26.5);
  assert.equal(edge.move(1, 26, 79.5, bounds), null);
});

scenario("only the gesture owner can submit and secondary cancellation preserves it", async () => {
  const { RuneInput } = await source("input");
  const input = new RuneInput();
  input.sync(snapshot);
  input.begin(1, 17, 130, 185.5);
  assert.equal(input.begin(2, 18, 182, 185.5), false);
  assert.equal(input.move(2, 182, 185.5, bounds), null);
  assert.equal(input.cancelPointer(2), false);
  assert.deepEqual(input.move(1, 182, 185.5, bounds), expected(17, 18));
});

scenario("primary cancellation stale revisions and unplayable snapshots clear move ownership", async () => {
  const { RuneInput } = await source("input");
  for (const cancel of [input => input.cancelPointer(1), input => input.cancel(), input => input.sync({ ...snapshot, revision: 8 }), input => input.sync({ ...snapshot, playable: false })]) {
    const input = new RuneInput();
    input.sync(snapshot);
    input.begin(1, 17, 130, 185.5);
    cancel(input);
    assert.equal(input.move(1, 182, 185.5, bounds), null);
    assert.equal(input.end(1, 182, 185.5, bounds), null);
  }
});

scenario("tap selection and release-only exchanges remain available", async () => {
  const { RuneInput } = await source("input");
  const input = new RuneInput();
  input.sync(snapshot);
  input.begin(1, 17, 130, 185.5);
  assert.equal(input.move(1, 131, 186, bounds), null);
  assert.equal(input.end(1, 131, 186, bounds), null);
  assert.equal(input.selected, 17);
  input.begin(1, 18, 182, 185.5);
  assert.deepEqual(input.end(1, 182, 185.5, bounds), expected(17, 18));
  input.begin(1, 17, 130, 185.5);
  assert.deepEqual(input.end(1, 182, 185.5, bounds), expected(17, 18));
});
