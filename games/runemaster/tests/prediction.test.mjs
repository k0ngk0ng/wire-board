import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const output = path.join(root, ".local/runemaster/refinement/prediction-tests");
const require = createRequire(new URL("../../../web/package.json", import.meta.url));
const ts = require("typescript");
const results = [];
await mkdir(output, { recursive: true });
let modulePromise;
async function source() {
  modulePromise ??= (async () => {
    const filename = path.join(root, "games/runemaster/web/prediction.ts");
    const code = await readFile(filename, "utf8");
    const compiled = ts.transpileModule(code, { fileName: filename, compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
    const destination = path.join(output, "prediction.mjs");
    await writeFile(destination, compiled);
    return import(destination);
  })();
  return modulePromise;
}
function scenario(name, action) {
  test(name, async () => {
    try { await action(); results.push({ name, passed: true }); }
    catch (error) { results.push({ name, passed: false, error: String(error) }); throw error; }
  });
}
after(async () => {
  await writeFile(path.join(output, "result.json"), JSON.stringify({ passed: results.every(result => result.passed), scenarios: results }, null, 2) + "\n");
  await rm(path.join(output, "prediction.mjs"), { force: true });
});
const board = Array.from({ length: 35 }, (_, index) => ({ id: index + 1, color: index % 5, spirit: false, aura: false, frozen: false, spiritLife: 0 }));
const view = { session: "native", revision: 4, columns: 5, rows: 7, board, phase: "playing" };
const action = { type: "swap", session: "native", revision: 4, a: 12, b: 18 };

scenario("local swap previews only the two known stones and leaves authority untouched", async () => {
  const { previewSwap } = await source();
  const before = JSON.stringify(view);
  const preview = previewSwap(view, action, 1000, false);
  assert.ok(preview);
  assert.equal(preview.startedAt, 1000);
  assert.equal(preview.durationMs, 160);
  assert.equal(preview.board[12].id, 19);
  assert.equal(preview.board[18].id, 13);
  assert.equal(preview.board[11].id, board[11].id);
  assert.equal(JSON.stringify(view), before);
  assert.equal(Object.hasOwn(preview, "score"), false);
  assert.equal(Object.hasOwn(preview, "spirit"), false);
});

scenario("invalid, stale, frozen and terminal actions cannot start local prediction", async () => {
  const { previewSwap } = await source();
  for (const bad of [{ ...action, session: "old" }, { ...action, revision: 3 }, { ...action, a: -1 }, { ...action, b: 12 }, { ...action, b: 14 }, { ...action, a: 4, b: 5 }]) assert.equal(previewSwap(view, bad, 1000, false), null);
  assert.equal(previewSwap({ ...view, phase: "won" }, action, 1000, false), null);
  assert.equal(previewSwap({ ...view, board: board.map((stone, index) => ({ ...stone, frozen: index === 18 })) }, action, 1000, false), null);
});

scenario("early acceptance finishes the original swap once before the first clear", async () => {
  const { previewSwap, reconcileSwap } = await source();
  const preview = previewSwap(view, action, 1000, false);
  const accepted = { ...view, revision: 5, board: preview.board, event: { id: 5, kind: "swap", a: 12, b: 18, frames: [{ board: preview.board }] } };
  assert.deepEqual(reconcileSwap(preview, accepted, 1040), { accepted: true, waitMs: 120 });
  assert.deepEqual(reconcileSwap(preview, accepted, 1160), { accepted: true, waitMs: 0 });
  assert.deepEqual(reconcileSwap(preview, accepted, 2000), { accepted: true, waitMs: 0 });
});

scenario("another event, session, revision or stone layout never acknowledges a preview", async () => {
  const { previewSwap, reconcileSwap } = await source();
  const preview = previewSwap(view, action, 1000, false);
  const accepted = { ...view, revision: 5, board: preview.board, event: { id: 5, kind: "swap", a: 12, b: 18, frames: [] } };
  for (const other of [{ ...accepted, session: "new" }, { ...accepted, revision: 6 }, { ...accepted, board }, { ...accepted, event: { ...accepted.event, kind: "hint" } }, { ...accepted, event: { ...accepted.event, a: 11 } }]) assert.deepEqual(reconcileSwap(preview, other, 1100), { accepted: false, waitMs: 0 });
  assert.deepEqual(reconcileSwap(null, accepted, 1100), { accepted: false, waitMs: 0 });
});

scenario("reduced motion preserves prediction and authoritative reconciliation without a full swap", async () => {
  const { previewSwap, reconcileSwap } = await source();
  const preview = previewSwap(view, action, 1000, true);
  assert.equal(preview.durationMs, 1);
  const accepted = { ...view, revision: 5, board: preview.board, event: { id: 5, kind: "swap", a: 12, b: 18, frames: [] } };
  assert.deepEqual(reconcileSwap(preview, accepted, 1001), { accepted: true, waitMs: 0 });
});

scenario("one bounded preview clock joins local motion with the platform result timeline", async () => {
  const { previewSwap, setSwapPreview, getSwapPreview } = await source();
  const first = previewSwap(view, action, 1000, false);
  setSwapPreview(first);
  assert.equal(getSwapPreview(), first);
  const next = previewSwap(view, action, 2000, false);
  setSwapPreview(next);
  assert.equal(getSwapPreview(), next);
  setSwapPreview(null);
  assert.equal(getSwapPreview(), null);
});
