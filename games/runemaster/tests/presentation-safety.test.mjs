import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after, afterEach } from "node:test";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const output = path.join(root, ".local/runemaster/refinement/presentation-safety");
const require = createRequire(new URL("../../../web/package.json", import.meta.url));
const ts = require("typescript");
const results = [];
const compiledFiles = new Set();
const modules = new Map();
const clocks = [];
await mkdir(output, { recursive: true });

async function source(name) {
  if (modules.has(name)) return modules.get(name);
  const loading = (async () => {
    const file = path.join(root, "games/runemaster/web", `${name}.ts`);
    const code = await readFile(file, "utf8");
    for (const match of code.matchAll(/import\s+(?!type\b)[^;]+?from\s+["']\.\/([a-z][a-z0-9-]*)["']/g)) await source(match[1]);
    const compiled = ts.transpileModule(code, {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
      fileName: file,
    }).outputText.replace(/from (["'])\.\/([a-z][a-z0-9-]*)\1/g, (value, quote, dependency) => `from ${quote}./${dependency}.mjs${quote}`);
    const destination = path.join(output, `${name}.mjs`);
    compiledFiles.add(destination);
    await writeFile(destination, compiled);
    return import(destination);
  })();
  modules.set(name, loading);
  return loading;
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

afterEach(async () => {
  const model = await source("prediction");
  model.setSwapPreview(null);
  for (const clock of clocks.splice(0)) model.clearPresentationClock?.(clock);
});

after(async () => {
  await writeFile(path.join(output, "result.json"), JSON.stringify({ passed: results.every(result => result.passed), scenarios: results }, null, 2) + "\n");
  for (const file of compiledFiles) await rm(file, { force: true });
});

const board = Array.from({ length: 35 }, (_, index) => ({ id: index + 1, color: index % 5, spirit: false, aura: false, frozen: false, spiritLife: 0 }));
const view = { session: "safe", revision: 4, columns: 5, rows: 7, board, phase: "playing", event: { id: 4, kind: "hint", a: 0, b: 0, frames: [], frozen: [], storm: false } };
const room = { id: "room", name: "test", kind: "runemaster", host: "user", capacity: 1, status: "playing", version: 4, you: 0, spectating: false, seats: [{ id: "user", name: "user", ready: true, autoPlay: false, bot: false }], game: { finished: false, paused: false, data: view, winners: [], log: [] } };
const clock = { serverNow: 1000, receivedAt: 1000, epoch: 0 };
const finalRoom = (revision = 5) => ({ ...room, status: "finished", version: revision, game: { ...room.game, finished: true, data: { ...view, revision, phase: "won", event: { ...view.event, id: revision, kind: "swap" } } } });

scenario("all ownership boundaries change scope while an ordinary duplicate snapshot preserves it", async () => {
  const { presentationScopeKey, OperationScope } = await source("prediction");
  const initial = presentationScopeKey(room, view, clock);
  assert.equal(presentationScopeKey({ ...room, version: 9 }, { ...view, revision: 9 }, { ...clock, receivedAt: 2000 }), initial);
  const variants = [
    [{ ...room, id: "another" }, view, clock],
    [room, { ...view, session: "another" }, clock],
    [room, view, { ...clock, epoch: 1 }],
    [{ ...room, you: -1 }, view, clock],
    [{ ...room, spectating: true }, view, clock],
    [{ ...room, seats: [{ ...room.seats[0], autoPlay: true }] }, view, clock],
    [{ ...room, seats: [{ ...room.seats[0], bot: true }] }, view, clock],
    [{ ...room, game: { ...room.game, paused: true } }, view, clock],
  ];
  for (const variant of variants) {
    const owner = new OperationScope(initial);
    const token = owner.begin();
    assert.equal(owner.sync(presentationScopeKey(...variant)), true);
    assert.equal(owner.owns(token), false);
  }
  const owner = new OperationScope(initial);
  const token = owner.begin();
  assert.equal(owner.sync(initial), false);
  assert.equal(owner.owns(token), true);
});

scenario("an old request finally cannot finish the new scope operation token", async () => {
  const { OperationScope } = await source("prediction");
  const owner = new OperationScope("first");
  const oldToken = owner.begin();
  let release;
  const response = new Promise(resolve => { release = resolve; });
  const completion = response.then(() => owner.owns(oldToken)).finally(() => owner.finish(oldToken));
  owner.sync("second");
  const newToken = owner.begin();
  release();
  assert.equal(await completion, false);
  assert.equal(owner.finish(oldToken), false);
  assert.equal(owner.owns(newToken), true);
  assert.equal(owner.finish(newToken), true);
  assert.equal(owner.owns(newToken), false);
});

scenario("explicit invalidation revokes old callbacks and timer generations", async () => {
  const { OperationScope } = await source("prediction");
  const owner = new OperationScope("one");
  const generation = owner.generation;
  const token = owner.begin();
  owner.invalidate();
  assert.notEqual(owner.generation, generation);
  assert.equal(owner.owns(token), false);
  assert.equal(owner.finish(token), false);
});

scenario("settled authority cancels position animation even at the same index while rollback swap remains animated", async () => {
  const { resetSettledMotion } = await source("prediction");
  let cancelled = 0;
  const animation = { cancel: () => { cancelled += 1; } };
  const dataset = { runeMotion: "swap", unrelated: "kept" };
  assert.equal(resetSettledMotion("swap", animation, dataset), false);
  assert.equal(cancelled, 0);
  assert.equal(resetSettledMotion("settled", animation, dataset), true);
  assert.equal(cancelled, 1);
  assert.equal(Object.hasOwn(dataset, "runeMotion"), false);
  assert.equal(dataset.unrelated, "kept");
  assert.equal(resetSettledMotion("settled", null, dataset), true);
});

scenario("the shared actual presentation clock is bounded and stale owners cannot erase its replacement", async () => {
  const { beginPresentationClock, extendPresentationClock, readPresentationClock, clearPresentationClock } = await source("prediction");
  const first = beginPresentationClock("old", 1500);
  clocks.push(first);
  assert.equal(readPresentationClock("old"), 1500);
  const next = beginPresentationClock("new", 1600);
  clocks.push(next);
  assert.equal(readPresentationClock("old"), 0);
  assert.equal(extendPresentationClock(first, 9999), false);
  assert.equal(clearPresentationClock(first), false);
  assert.equal(readPresentationClock("new"), 1600);
  assert.equal(extendPresentationClock(next, 1800), true);
  assert.equal(extendPresentationClock(next, 1700), true);
  assert.equal(readPresentationClock("new"), 1800);
});

scenario("a two hundred millisecond late stage still reserves a full actual seven hundred millisecond birth", async () => {
  const { PresentationTiming } = await source("prediction");
  const timing = new PresentationTiming(660, 700, false);
  assert.equal(timing.beginStage(1000, 160), 2360);
  assert.equal(timing.stageEndAt, 1160);
  timing.beginStage(1160, 350);
  timing.beginStage(1710, 150);
  assert.equal(timing.beginStage(1860, 0), 2560);
  assert.equal(timing.deadline, 2560);
  assert.equal(timing.deadline - 1860, 700);
  assert.equal(1860 + 650, 2510);
});

scenario("terminal feedback ends at its actual start and nonterminal feedback does not add a lock", async () => {
  const { PresentationTiming } = await source("prediction");
  const terminal = new PresentationTiming(660, 700, true);
  terminal.beginStage(1000, 160);
  terminal.beginStage(1360, 350, 1300);
  terminal.beginStage(1710, 150);
  terminal.beginStage(1860, 0);
  assert.equal(terminal.deadline, 2660);
  const continuing = new PresentationTiming(350, 0, false);
  continuing.beginStage(1000, 350, 1300);
  assert.equal(continuing.beginStage(1350, 0), 1350);
});

scenario("platform adapter reads actual extensions dynamically before showing a terminal snapshot", async () => {
  const model = await source("prediction");
  const { createRoomPresentation } = await source("presentation");
  const adapter = createRoomPresentation(false);
  adapter.update({ room, clock }, 1000, true);
  const result = adapter.update({ room: finalRoom(), clock }, 1040, false);
  assert.equal(result.blocked, true);
  const actual = model.beginPresentationClock(model.presentationScopeKey(room, view, clock), 1800);
  clocks.push(actual);
  assert.equal(adapter.sample(1250).wakeAt, 1800);
  model.extendPresentationClock(actual, 2100);
  const extended = adapter.sample(1800);
  assert.equal(extended.blocked, true);
  assert.equal(extended.room.game.finished, false);
  assert.equal(extended.wakeAt, 2100);
  assert.equal(adapter.sample(2100).room.game.finished, true);
});

scenario("an ended reconnect baseline at the same revision never replays a stale actual clock", async () => {
  const model = await source("prediction");
  const { createRoomPresentation } = await source("presentation");
  const completed = finalRoom();
  const owner = model.presentationScopeKey(completed, completed.game.data, clock);
  clocks.push(model.beginPresentationClock(owner, 9000));
  const adapter = createRoomPresentation(false);
  const reset = adapter.update({ room: completed, clock }, 1000, true);
  assert.equal(reset.blocked, false);
  assert.equal(reset.room.game.finished, true);
  assert.equal(model.readPresentationClock(owner), 0);
});

scenario("epoch or ownership changes discard the old animation barrier without a new event", async () => {
  const model = await source("prediction");
  const { createRoomPresentation } = await source("presentation");
  for (const [nextRoom, nextClock] of [[room, { ...clock, epoch: 1 }], [{ ...room, seats: [{ ...room.seats[0], autoPlay: true }] }, clock], [{ ...room, spectating: true, you: -1 }, clock]]) {
    const adapter = createRoomPresentation(false);
    adapter.update({ room, clock }, 1000, true);
    clocks.push(model.beginPresentationClock(model.presentationScopeKey(room, view, clock), 9000));
    assert.equal(adapter.sample(1100).blocked, true);
    const next = adapter.update({ room: nextRoom, clock: nextClock }, 1200, false);
    assert.equal(next.blocked, false);
    assert.equal(model.readPresentationClock(model.presentationScopeKey(room, view, clock)), 0);
  }
});

scenario("accepted previews still subtract elapsed native swap time and duplicate snapshots retain their deadline", async () => {
  const model = await source("prediction");
  const { createRoomPresentation } = await source("presentation");
  const adapter = createRoomPresentation(false);
  adapter.update({ room, clock }, 1000, true);
  const preview = model.previewSwap(view, { type: "swap", session: "safe", revision: 4, a: 12, b: 18 }, 1000, false);
  model.setSwapPreview(preview);
  const accepted = { ...finalRoom(), game: { ...finalRoom().game, data: { ...finalRoom().game.data, board: preview.board, event: { ...finalRoom().game.data.event, a: 12, b: 18 } } } };
  assert.equal(adapter.update({ room: accepted, clock }, 1040, false).wakeAt, 1160);
  assert.equal(adapter.update({ room: { ...accepted, version: 6 }, clock: { ...clock, receivedAt: 1050 } }, 1050, false).wakeAt, 1160);
  assert.equal(adapter.sample(1159).blocked, true);
  assert.equal(adapter.sample(1160).room.game.finished, true);
});

scenario("a skipped terminal event establishes authority without retaining the old event clock", async () => {
  const model = await source("prediction");
  const { createRoomPresentation } = await source("presentation");
  const adapter = createRoomPresentation(false);
  adapter.update({ room, clock }, 1000, true);
  clocks.push(model.beginPresentationClock(model.presentationScopeKey(room, view, clock), 9000));
  const next = adapter.update({ room: finalRoom(7), clock }, 1200, false);
  assert.equal(next.blocked, false);
  assert.equal(next.room.game.finished, true);
});
