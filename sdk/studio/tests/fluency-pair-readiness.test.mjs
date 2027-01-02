import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const plain = value => JSON.parse(JSON.stringify(value));

const source = readFileSync(new URL("../build/fluency.mjs", import.meta.url), "utf8");
const start = source.indexOf("function pairPermit(");
assert.ok(start >= 0, "runner requires the joint pairPermit helper");
const ends = [source.indexOf("\nfunction ", start + 1), source.indexOf("\nasync function ", start + 1)].filter(value => value >= 0);
const helper = source.slice(start, ends.length ? Math.min(...ends) : source.length);
const pairPermit = runInNewContext(helper + ";pairPermit;", {});
const nowUS = 8101400;

function states() {
  const snapshot = counter => {
    const atUS = counter ? 8101350 : 8101300;
    const packetAtUS = counter ? 8101050 : 8101000;
    const version = counter ? 11 : 7;
    return {
      atUS,
      visibility: "visible",
      hidden: false,
      focused: true,
      controls: [{ present: true, disabled: false, ariaDisabled: false }],
      top: { atUS: atUS - 100, ready: true, connected: true, loading: false, inputWindow: 8 },
      host: { atUS: packetAtUS, frame: 48, version, clockPaused: false, inputWindow: 8 },
      source: { pixel: "a".repeat(16), atUS: atUS - 50, frame: 48, packetAtUS, version },
      pendingSync: 0,
      syncFailed: 0,
      recoveryCount: 1,
      allowedRecoveries: 1,
    };
  };
  return [snapshot(false), snapshot(true)];
}

function change(state, path, value) {
  const parts = path.split(".");
  const key = parts.pop();
  let target = state;
  for (const part of parts) target = target[part];
  if (value === undefined) delete target[key];
  else target[key] = value;
}

function rejected(actual, control, now = nowUS) {
  const reason = pairPermit(actual, control, now);
  assert.equal(typeof reason, "string", "invalid joint state must return a reason");
  assert.ok(reason.length > 0);
}

test("previously ready control cannot permit disabled capture or native state", () => {
  for (const stage of ["capture", "native"]) {
    const [actual, control] = states();
    assert.equal(pairPermit(actual, control, nowUS), undefined);
    control.atUS = stage === "capture" ? 8101360 : 8101390;
    control.controls[0].disabled = true;
    rejected(actual, control);
  }
  for (const variant of ["missing-control", "aria-disabled", "pending-sync", "failed-sync", "extra-recovery"]) {
    const [actual, control] = states();
    if (variant === "missing-control") control.controls[0].present = false;
    if (variant === "aria-disabled") control.controls[0].ariaDisabled = true;
    if (variant === "pending-sync") control.pendingSync = 1;
    if (variant === "failed-sync") control.syncFailed = 1;
    if (variant === "extra-recovery") control.recoveryCount = 2;
    rejected(actual, control);
  }
});

test("old source packets and missing required DOM, frame or receipt fields are rejected", () => {
  for (const side of [0, 1]) {
    for (const path of ["atUS", "visibility", "hidden", "focused", "controls", "controls.0.present", "controls.0.disabled", "controls.0.ariaDisabled", "top", "top.atUS", "top.ready", "top.connected", "top.loading", "top.inputWindow", "host", "host.atUS", "host.frame", "host.version", "host.clockPaused", "host.inputWindow", "source", "source.pixel", "source.atUS", "source.frame", "source.packetAtUS", "source.version", "pendingSync", "syncFailed", "recoveryCount", "allowedRecoveries"]) {
      const pair = states();
      change(pair[side], path, undefined);
      rejected(...pair);
    }
    const pair = states();
    pair[side].source.packetAtUS = pair[side].host.atUS - 1;
    rejected(...pair);
  }
});

test("source evidence matches its own current host while independent arrival phases are allowed", () => {
  for (const side of [0, 1]) {
    for (const path of ["source.frame", "source.version"]) {
      const pair = states();
      change(pair[side], path, path === "source.frame" ? 49 : pair[side].host.version + 1);
      rejected(...pair);
    }
  }
  const [actual, control] = states();
  control.host.frame = 49;
  control.source.frame = 49;
  assert.equal(pairPermit(actual, control, nowUS), undefined);
  const pixelPair = states();
  pixelPair[1].source.pixel = "b".repeat(16);
  rejected(...pixelPair);
});

test("fresh matched source frames permit independent room versions", () => {
  const [actual, control] = states();
  assert.notEqual(actual.host.version, control.host.version);
  assert.equal(actual.source.version, actual.host.version);
  assert.equal(control.source.version, control.host.version);
  assert.equal(pairPermit(actual, control, nowUS), undefined);
  control.host.version = 900;
  control.source.version = 900;
  assert.equal(pairPermit(actual, control, nowUS), undefined);
});

test("joint freshness accepts 250000 microseconds exactly and rejects adjacent stale or unknown values", () => {
  for (const side of [0, 1]) {
    for (const path of ["atUS", "top.atUS", "host.atUS", "source.atUS"]) {
      for (const age of [249999, 250000, 250001, 251000, -1]) {
        const pair = states();
        change(pair[side], path, nowUS - age);
        if (path === "host.atUS") pair[side].source.packetAtUS = pair[side].host.atUS;
        if (path === "source.atUS" && pair[side].source.atUS < pair[side].host.atUS) {
          pair[side].host.atUS = pair[side].source.atUS;
          pair[side].source.packetAtUS = pair[side].host.atUS;
        }
        if (age >= 0 && age <= 250000) assert.equal(pairPermit(...pair, nowUS), undefined, path + " age=" + age);
        else rejected(...pair);
      }
    }
    for (const [path, value] of [["hidden", "false"], ["focused", "true"], ["visibility", "unknown"], ["controls.0.disabled", 0], ["controls.0.present", 1], ["controls.0.ariaDisabled", "false"], ["top.ready", 1], ["top.connected", "true"], ["top.loading", 0], ["top.inputWindow", "8"], ["host.clockPaused", 0], ["host.inputWindow", "8"], ["source.frame", "48"], ["source.version", "7"]]) {
      const pair = states();
      change(pair[side], path, value);
      rejected(...pair);
    }
  }
});

function trialReplay(outcomes) {
  const start = source.indexOf("async function trial(");
  const end = source.indexOf("async function setup(", start);
  assert.ok(start >= 0 && end > start, "runner requires the original trial orchestrator");
  const calls = [], logs = [];
  const trial = runInNewContext(source.slice(start, end) + ";trial;", {
    async trialOnce(...args) {
      calls.push(args);
      if (calls.length > outcomes.length) throw Error("unexpected additional initialization attempt");
      const outcome = outcomes[calls.length - 1];
      if (outcome instanceof Error) throw outcome;
      return outcome;
    },
    console: { log(value) { logs.push(value); } },
  });
  return { invoke: () => trial("fixture-room", "normal", 0, 0), calls, logs };
}

function initializationFailure(message = "fluency.ready joint pair is not initialized") {
  const error = new Error(message);
  error.pairInitialization = true;
  error.nativeAttempted = false;
  return error;
}

test("trial orchestrator retries its own pre-native initialization at most three times", async () => {
  const failures = [initializationFailure(), initializationFailure(), initializationFailure()];
  const replay = trialReplay(failures);
  await assert.rejects(replay.invoke, error => error === failures[2]);
  assert.equal(replay.calls.length, 3);
});

test("trial orchestrator can finish the third bounded initialization preparation", async () => {
  const result = { initialized: true };
  const replay = trialReplay([initializationFailure(), initializationFailure(), result]);
  assert.equal(await replay.invoke(), result);
  assert.equal(replay.calls.length, 3);
  for (const args of replay.calls) assert.deepEqual([...args], ["fixture-room", "normal", 0, 0]);
});

test("native attempts and partial original reports hard-fail even with the old retry messages", async () => {
  for (const message of ["fluency.causal cloned before ROI pixels differ", "fluency.causal cloned initial logical frames differ"]) {
    for (const variant of ["native-attempted", "partial-case"]) {
      const error = initializationFailure(message);
      if (variant === "native-attempted") error.nativeAttempted = true;
      else error.partialCase = { events: [{ trusted: true }] };
      const replay = trialReplay([error, { retried: true }]);
      await assert.rejects(replay.invoke, failure => failure === error);
      assert.equal(replay.calls.length, 1);
    }
  }
});

test("ordinary readiness, synchronization, host timeouts and unmarked causal errors never reprepare", async () => {
  for (const message of [
    "fluency.ready control became unavailable during initialization",
    "fluency.ready repeated or failed initial recovery",
    "fluency.host isolated browser helper timed out",
    "fluency.causal cloned before ROI pixels differ",
    "fluency.causal cloned initial logical frames differ",
    "fluency.anything is not an initialization permit",
  ]) {
    const error = new Error(message);
    const replay = trialReplay([error, { retried: true }]);
    await assert.rejects(replay.invoke, failure => failure === error);
    assert.equal(replay.calls.length, 1);
  }
  for (const variant of ["unknown-native-attempt", "nonboolean-initialization"]) {
    const error = initializationFailure();
    if (variant === "unknown-native-attempt") delete error.nativeAttempted;
    else error.pairInitialization = "true";
    const replay = trialReplay([error, { retried: true }]);
    await assert.rejects(replay.invoke, failure => failure === error);
    assert.equal(replay.calls.length, 1);
  }
});

test("actual gesture and trial path never retry a lying pre-native marker after keyboard dispatch", async () => {
  const gestureStart = source.indexOf("async function gesture(");
  const gestureEnd = source.indexOf("function pairPermit(", gestureStart);
  const onceStart = source.indexOf("async function trialOnce(");
  const trialStart = source.indexOf("async function trial(", onceStart);
  const trialEnd = source.indexOf("async function setup(", trialStart);
  assert.ok(gestureStart >= 0 && gestureEnd > gestureStart && onceStart >= 0 && trialStart > onceStart && trialEnd > trialStart);
  const trace = [], created = [], cleaned = [];
  let down = 0, deleted = 0, pairReads = 0;
  const failure = initializationFailure("fluency.input keyboard dispatch rejected after pair permission");
  const createPeer = counter => {
    const item = {
      counter,
      mobile: false,
      syncStarted: 1,
      syncPending: new Set(),
      page: {
        async bringToFront() { trace.push("front"); },
        locator() { return { async focus() { trace.push("iframe-focus"); } }; },
        keyboard: {
          async down(key) { assert.equal(key, "ArrowRight"); down++; trace.push("down"); throw failure; },
          async up() { trace.push("up"); },
        },
      },
      frame: { locator() { return { async focus() { trace.push("canvas-focus"); } }; } },
    };
    created.push(item);
    return item;
  };
  const recordDiagnostic = (stage, trail, actual, control) => {
    const row = { stage, actual, control };
    trail.rows.push(row);
    trace.push(stage);
    return row;
  };
  const realm = {
    Array,
    assert,
    manifest: { cloneURL: "/pair-fixture" },
    spec: { players: 2, seed: 1, canvas: "canvas", inputs: [{ key: "ArrowRight", touch: "#right" }] },
    diagnosticsEnabled: true,
    diagnosticFailures: new WeakMap(),
    inputReadyFailures: new WeakMap(),
    diagnosticKind: () => "fluency.input",
    recordDiagnostic,
    stageDiagnostic(stage, trail, actual, control) { recordDiagnostic(stage, trail, actual, control); },
    async control(path, value, method) {
      if (method === "DELETE") { deleted++; return; }
      if (path.endsWith("/release")) return;
      return { trial: "a".repeat(64), state: "b".repeat(64), controlState: "b".repeat(64), automated: [false, true], frame: 42, controlFrame: 42, room: "actual-room", controlRoom: "control-room", sessions: [], controlSessions: [] };
    },
    async clonePeer(seat, sessions, seed, counter = false) { return createPeer(counter); },
    async mode() {},
    async inputReady() {},
    async inspect(item, expression) {
      if (expression.includes(".arm(")) trace.push("armed");
      return {};
    },
    async pairState(item) { pairReads++; return states()[item.counter ? 1 : 0]; },
    pairClock: () => nowUS,
    pairInitialization: reason => initializationFailure(reason),
    async pairProbe() {},
    async dispose(item) { cleaned.push(item.counter ? "control" : "actual"); },
    async sleep() {},
    console: { log() { trace.push("retry"); } },
  };
  const code = helper + source.slice(gestureStart, gestureEnd) + source.slice(onceStart, trialStart) + source.slice(trialStart, trialEnd) + ";trial;";
  const trial = runInNewContext(code, realm);
  await assert.rejects(() => trial("fixture-room", "normal", 0, 0), error => error === failure);
  assert.equal(down, 1);
  assert.equal(created.length, 2);
  assert.deepEqual(cleaned.sort(), ["actual", "control"]);
  assert.equal(deleted, 1);
  assert.equal(pairReads, 4);
  const order = ["front", "iframe-focus", "canvas-focus", "aligned-before-native", "down"].map(stage => trace.indexOf(stage));
  assert.ok(order.every(index => index >= 0));
  for (let index = 1; index < order.length; index++) assert.ok(order[index] > order[index - 1]);
});

function focusedPairReplay(stalePolls, focusUS = 0) {
  const onceStart = source.indexOf("async function trialOnce(");
  const trialStart = source.indexOf("async function trial(", onceStart);
  const trialEnd = source.indexOf("async function setup(", trialStart);
  const trace = { created: 0, disposed: 0, native: 0, attempts: 0, focusedPolls: 0 };
  const sent = Error("controlled-native-stop");
  let clock = nowUS, focused = false;
  const realm = {
    assert, Array, manifest: { cloneURL: "/clone" }, spec: { players: 2, seed: 1, inputs: [{ key: "ArrowRight", touch: "#right" }] },
    diagnosticsEnabled: false, diagnosticFailures: new WeakMap(), inputReadyFailures: new WeakMap(), diagnosticKind: () => "fluency.ready",
    async control(path, body, method) {
      if (method === "DELETE" || path.endsWith("/release")) return;
      focused = false; trace.focusedPolls = 0; trace.attempts++;
      return { trial: "a".repeat(64), state: "b".repeat(64), controlState: "b".repeat(64), automated: [false,true], frame: 42, controlFrame: 42, sessions: [], controlSessions: [] };
    },
    async clonePeer(seat, sessions, seed, counter = false) { trace.created++; return { counter, syncStarted: 1, syncPending: new Set(), syncTimes: [] }; },
    async mode() {}, async inputReady() {}, async inspect() { return {}; }, stageDiagnostic() {},
    async pairState(item) {
      const state = states()[Number(item.counter)];
      const shift = clock - nowUS;
      state.atUS += shift; state.top.atUS += shift; state.host.atUS += shift; state.source.atUS += shift; state.source.packetAtUS += shift;
      if (focused && !item.counter && trace.focusedPolls++ < stalePolls) state.source.frame--;
      return state;
    },
    pairPermit, pairClock: () => clock, pairInitialization: reason => initializationFailure(reason),
    async gesture(item, input, down, beforeDispatch) {
      if (!down) return;
      focused = true; clock += focusUS;
      await beforeDispatch();
      trace.native++; throw sent;
    },
    async sleep(ms) { clock += ms * 1000; }, async pairProbe() {}, async dispose() { trace.disposed++; }, console: { log() {} },
  };
  const trial = runInNewContext(source.slice(onceStart, trialEnd) + ";trial;", realm);
  return { trace, sent, invoke: () => trial("room", "normal", 0, 0) };
}

for (const polls of [1, 3, 10]) {
  test("focus waits for matching painted source within the original alignment deadline: " + polls, async () => {
    const state = focusedPairReplay(polls);
    await assert.rejects(state.invoke, error => error === state.sent);
    assert.equal(state.trace.native, 1); assert.equal(state.trace.attempts, 1);
    assert.equal(state.trace.created, 2); assert.equal(state.trace.disposed, 2);
    assert.equal(state.trace.focusedPolls, polls + 1);
  });
}

test("focus keeps the original 200000 microsecond total deadline and rejects its adjacent overrun", async () => {
  for (const elapsed of [200000, 200001]) {
    const state = focusedPairReplay(0, elapsed);
    if (elapsed === 200000) await assert.rejects(state.invoke, error => error === state.sent);
    else await assert.rejects(state.invoke, error => error.pairInitialization === true && error.nativeAttempted === false);
    assert.equal(state.trace.native, Number(elapsed === 200000));
    assert.equal(state.trace.attempts, elapsed === 200000 ? 1 : 3);
  }
});

test("persistent painted source mismatch never permits a native input or extends initialization retries", async () => {
  const state = focusedPairReplay(1000);
  await assert.rejects(state.invoke, error => error.pairInitialization === true && error.nativeAttempted === false);
  assert.equal(state.trace.native, 0); assert.equal(state.trace.attempts, 3);
  assert.equal(state.trace.created, 6); assert.equal(state.trace.disposed, 6);
});

test("pairClock stays aligned when wall-clock time slews ahead of initial process timeOrigin", () => {
  const clockStart = source.indexOf("function pairClock(");
  const clockEnd = source.indexOf("function pairInitialization(", clockStart);
  assert.ok(clockStart >= 0 && clockEnd > clockStart);
  const clockFn = runInNewContext(source.slice(clockStart, clockEnd) + ";pairClock;", {
    Math,
    epochMS: 1000000,
    performance: { timeOrigin: 1000000, now: () => 5000.2 },
    Date: { now: () => 1005002 },
  });
  const browserAtUS = Math.round((1000002 + 5000.2 - 1000000) * 1000);
  const now = clockFn();
  assert.ok(now >= browserAtUS, "pairClock must not lag behind newly opened document timeOrigin after wall-clock slew");
  assert.ok(now - browserAtUS <= 2000);
});

function readyEnvironment() {
  const start = source.indexOf("async function inputReady(");
  const end = source.indexOf("async function clonePeer(", start);
  const producer = source.indexOf("function inputReadyFailure(");
  assert.ok(start >= 0 && end > start);
  const metadata = new WeakMap();
  const counts = { raf: 0, sleeps: [] };
  const realm = {
    inputReadyFailures: metadata,
    diagnosticsEnabled: true,
    diagnosticSnapshot: () => ({}),
    document: { visibilityState: "visible" },
    requestAnimationFrame(callback) { counts.raf++; callback(); },
    async sleep(milliseconds) { counts.sleeps.push(milliseconds); },
  };
  const declaration = producer >= 0 && producer < start ? source.slice(producer, start) : "";
  const inputReady = runInNewContext(declaration + source.slice(start, end) + ";inputReady;", realm);
  return { inputReady, producer: realm.inputReadyFailure, metadata, counts };
}

function readyItem(code, side, raised) {
  const counts = { front: 0, scroll: 0, evaluate: 0, down: 0 };
  const node = { matches: () => code === "disabled-after-two-RAF" && counts.evaluate > 1, getAttribute: () => null };
  const item = {
    counter: side === "actual",
    fixtureSide: side,
    mobile: false,
    syncStarted: 1,
    syncBaseline: 0,
    syncFailed: 0,
    syncPending: new Set(),
    world: code === "timeout" ? 47 : 48,
    page: {
      async bringToFront() {
        counts.front++;
        if (raised) throw raised;
        if (code === "sync-failed") item.syncFailed = 1;
        if (code === "sync-failed" || code === "sync-repeated") item.syncStarted = item.syncBaseline + 2;
      },
      locator() { return { async focus() {} }; },
      keyboard: { async down() { counts.down++; throw Error("unexpected native dispatch after readiness failure"); }, async up() {} },
    },
    frame: {
      locator() {
        return {
          async scrollIntoViewIfNeeded() { counts.scroll++; },
          async evaluate(callback) { counts.evaluate++; return callback(node); },
          async focus() {},
        };
      },
      async evaluate(callback) { return callback(); },
    },
  };
  return { item, counts };
}

const readyMessages = {
  "sync-failed": "fluency.ready repeated or failed initial recovery",
  "sync-repeated": "fluency.ready repeated or failed initial recovery",
  "disabled-after-two-RAF": "fluency.ready control became unavailable during initialization",
  timeout: "fluency.ready actual declared control did not finish recovery",
};

for (const code of Object.keys(readyMessages)) {
  for (const side of ["actual", "control"]) {
    test("A8 input readiness real branch " + code + "/" + side, async () => {
      const environment = readyEnvironment();
      const runtime = readyItem(code, side);
      let thrown;
      await assert.rejects(() => environment.inputReady(runtime.item, { touch: "#right" }, 42, side), error => { thrown = error; return true; });
      assert.equal(thrown.message, readyMessages[code]);
      assert.equal(runtime.counts.front, 1);
      assert.equal(runtime.counts.scroll, 1);
      if (code === "timeout") {
        assert.equal(runtime.counts.evaluate, 120);
        assert.deepEqual(environment.counts.sleeps, Array(120).fill(10));
        assert.equal(environment.counts.raf, 0);
      } else if (code === "disabled-after-two-RAF") {
        assert.equal(runtime.counts.evaluate, 2);
        assert.equal(environment.counts.raf, 2);
        assert.deepEqual(environment.counts.sleeps, [0]);
      } else {
        assert.equal(runtime.counts.evaluate, 1);
        assert.equal(environment.counts.raf, 0);
        assert.deepEqual(environment.counts.sleeps, []);
      }
      assert.deepEqual(JSON.parse(JSON.stringify(environment.metadata.get(thrown) ?? null)), { code, side, initialFrame: 42, observedFrame: code === "timeout" ? 47 : 48 });
    });
  }
}

test("A8 input readiness never guesses an unknown side from the item role", async () => {
  for (const side of [undefined, "unknown"]) {
    const environment = readyEnvironment();
    const runtime = readyItem("sync-failed", "actual");
    let thrown;
    await assert.rejects(() => environment.inputReady(runtime.item, { touch: "#right" }, 42, side), error => { thrown = error; return true; });
    assert.equal(thrown.message, readyMessages["sync-failed"]);
    assert.equal(environment.metadata.get(thrown), undefined);
  }
});

function readyTrialReplay(code, side, raised, environment = readyEnvironment(), cleanupError) {
  const gestureStart = source.indexOf("async function gesture(");
  const gestureEnd = source.indexOf("function pairPermit(", gestureStart);
  const onceStart = source.indexOf("async function trialOnce(");
  const trialStart = source.indexOf("async function trial(", onceStart);
  const end = source.indexOf("async function setup(", trialStart);
  const rows = [], created = [], disposed = [], retries = [], probes = [];
  let deleted = 0;
  const recordDiagnostic = (stage, trail, actual, control) => {
    const row = { stage, actual, control };
    rows.push(row);
    trail.rows.push(row);
    return row;
  };
  const realm = {
    Array,
    assert,
    manifest: { cloneURL: "/pair-fixture" },
    spec: { players: 2, seed: 1, canvas: "canvas", inputs: [{ key: "ArrowRight", touch: "#right" }] },
    diagnosticsEnabled: true,
    diagnosticFailures: new WeakMap(),
    inputReadyFailures: environment.metadata,
    diagnosticKind: () => "fluency.ready",
    recordDiagnostic,
    stageDiagnostic(stage, trail, actual, control) { return recordDiagnostic(stage, trail, actual, control); },
    async control(path, value, method) {
      if (method === "DELETE") { deleted++; if (cleanupError) throw cleanupError; return; }
      if (path.endsWith("/release")) return;
      return { trial: "a".repeat(64), state: "b".repeat(64), controlState: "b".repeat(64), automated: [false, true], frame: 42, controlFrame: 42, room: "actual-room", controlRoom: "control-room", sessions: [], controlSessions: [] };
    },
    async clonePeer(seat, sessions, seed, counter = false) {
      const currentSide = counter ? "control" : "actual";
      const runtime = readyItem(currentSide === side ? code : "ready", currentSide, currentSide === side ? raised : undefined);
      created.push(runtime);
      return runtime.item;
    },
    async mode() {},
    inputReady: environment.inputReady,
    async inspect() { return {}; },
    async pairState(item) { return states()[item.fixtureSide === "control" ? 1 : 0]; },
    pairPermit,
    pairClock: () => nowUS,
    pairInitialization: reason => initializationFailure(reason),
    async pairProbe(item) { probes.push(item.fixtureSide); item.pairProbe = { frame: item.fixtureSide === "actual" ? 48 : 49, paused: false }; },
    async dispose(item) { disposed.push(item.fixtureSide); },
    async sleep() {},
    console: { log(value) { retries.push(value); } },
  };
  const trial = runInNewContext(source.slice(gestureStart, gestureEnd) + source.slice(onceStart, trialStart) + source.slice(trialStart, end) + ";trial;", realm);
  return { invoke: () => trial("fixture-room", "normal", 0, 0), rows, created, disposed, retries, probes, deleted: () => deleted, environment, diagnosticFailures: realm.diagnosticFailures };
}

for (const code of Object.keys(readyMessages)) {
  for (const side of ["actual", "control"]) {
    test("A8 input readiness real trial provenance " + code + "/" + side, async () => {
      const replay = readyTrialReplay(code, side);
      let thrown;
      await assert.rejects(replay.invoke, error => { thrown = error; return true; });
      assert.equal(thrown.message, readyMessages[code]);
      assert.equal(thrown.nativeAttempted, false);
      assert.equal(replay.created.length, 2);
      assert.deepEqual(replay.disposed.sort(), ["actual", "control"]);
      assert.equal(replay.deleted(), 1);
      assert.deepEqual(replay.retries, []);
      assert.deepEqual(replay.probes.sort(), ["actual", "control"]);
      assert.ok(replay.created.every(runtime => runtime.item.pairProbe?.paused === false));
      assert.ok(replay.created.every(runtime => runtime.counts.down === 0));
      const failures = replay.rows.filter(row => row.stage === "failure");
      assert.equal(failures.length, 1);
      assert.equal(failures[0].readyCode, code);
      assert.equal(failures[0].readySide, side);
      assert.equal(failures[0].readyInitialFrame, 42);
      assert.equal(failures[0].readyObservedFrame, code === "timeout" ? 47 : 48);
      assert.ok(replay.rows.filter(row => row.stage !== "failure").every(row => !Object.hasOwn(row, "readyCode") && !Object.hasOwn(row, "readySide")));
    });
  }
}

test("A8 input readiness ignores ordinary and forged error properties in the real trial catch", async () => {
  for (const forged of [false, true]) {
    const error = new Error(readyMessages.timeout);
    if (forged) Object.assign(error, { readyCode: "timeout", readySide: "control", code: "timeout", side: "control" });
    const replay = readyTrialReplay("ready", "actual", error);
    await assert.rejects(replay.invoke);
    const failure = replay.rows.find(row => row.stage === "failure");
    assert.ok(failure);
    assert.ok(!Object.hasOwn(failure, "readyCode"));
    assert.ok(!Object.hasOwn(failure, "readySide"));
    assert.deepEqual(replay.retries, []);
  }
});

test("A8 input readiness continuous peers explicitly use actual provenance", () => {
  const start = source.indexOf("async function continuous(");
  assert.match(source.slice(start), /inputReady\(\s*item\s*,\s*spec\.inputs\[0\]\s*,\s*receipt\.frame\s*,\s*["']actual["']\s*\)/);
});

test("A8 input readiness producer leaves invalid code and side pairs unassociated without changing messages", () => {
  const environment = readyEnvironment();
  assert.equal(typeof environment.producer, "function");
  for (const [code, side] of [["unknown", "actual"], ["timeout", "unknown"], [undefined, "control"], ["sync-failed", undefined], ["timeout", null]]) {
    const error = environment.producer(code, side, "unchanged readiness message");
    assert.equal(error.message, "unchanged readiness message");
    assert.equal(environment.metadata.get(error), undefined);
  }
});

async function readyGlobalFallback(error, environment, diagnosticFailures = new WeakMap()) {
  const start = source.lastIndexOf("} catch (error) {");
  const bodyStart = start + "} catch (error) {".length;
  const end = source.indexOf("} finally {", bodyStart);
  assert.ok(start >= 0 && end > bodyStart);
  const rows = [];
  const process = { exitCode: 0 };
  let reports = 0;
  await runInNewContext("(async () => { try { throw injectedError; } catch (error) {" + source.slice(bodyStart, end) + "} })()", {
    injectedError: error,
    inputReadyFailures: environment.metadata,
    diagnosticFailures,
    manifest: { source: "a".repeat(64), identity: "b".repeat(64) },
    activeCase: "normal",
    diagnosticKind: () => "fluency.ready",
    emitDiagnostic(row) { rows.push(row); },
    cases: [],
    async writeReport() { reports++; },
    console: { error() {} },
    process,
  });
  assert.equal(process.exitCode, 1);
  assert.equal(reports, 1);
  return rows;
}

test("A8 input readiness actual global fallback emits only its own trusted registry association", async () => {
  const environment = readyEnvironment();
  assert.equal(typeof environment.producer, "function");
  const error = environment.producer("sync-failed", "control", readyMessages["sync-failed"]);
  const rows = await readyGlobalFallback(error, environment);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].stage, "failure");
  assert.equal(rows[0].readyCode, "sync-failed");
  assert.equal(rows[0].readySide, "control");
});

test("A8 input readiness global fallback rejects forged properties, unknown codes and trusted causes", async () => {
  const environment = readyEnvironment();
  assert.equal(typeof environment.producer, "function");
  const trusted = environment.producer("timeout", "actual", readyMessages.timeout);
  const forged = Object.assign(new Error(readyMessages.timeout), { readyCode: "timeout", readySide: "actual", code: "timeout", side: "actual" });
  const causeOnly = new Error("unrelated error with a trusted cause", { cause: trusted });
  const unknown = environment.producer("unknown", "control", "unchanged unknown error");
  const ordinary = new Error(readyMessages.timeout);
  for (const error of [forged, causeOnly, unknown, ordinary]) {
    const rows = await readyGlobalFallback(error, environment);
    assert.equal(rows.length, 1);
    assert.ok(!Object.hasOwn(rows[0], "readyCode"));
    assert.ok(!Object.hasOwn(rows[0], "readySide"));
  }
});

test("A8 input readiness frozen trusted errors preserve provenance through the real trial wrapper", async () => {
  const environment = readyEnvironment();
  assert.equal(typeof environment.producer, "function");
  const original = environment.producer("timeout", "control", readyMessages.timeout);
  Object.freeze(original);
  const replay = readyTrialReplay("ready", "control", original, environment);
  let thrown;
  await assert.rejects(replay.invoke, error => { thrown = error; return true; });
  assert.notEqual(thrown, original);
  assert.equal(thrown.cause, original);
  assert.equal(thrown.nativeAttempted, false);
  assert.deepEqual(JSON.parse(JSON.stringify(environment.metadata.get(thrown) ?? null)), { code: "timeout", side: "control" });
  const failure = replay.rows.find(row => row.stage === "failure");
  assert.ok(failure);
  assert.equal(failure.readyCode, "timeout");
  assert.equal(failure.readySide, "control");
  assert.equal(replay.created.length, 2);
  assert.deepEqual(replay.retries, []);
  assert.ok(replay.created.every(runtime => runtime.counts.down === 0));
  const fallback = await readyGlobalFallback(thrown, environment);
  assert.equal(fallback[0].readyCode, "timeout");
  assert.equal(fallback[0].readySide, "control");
});

test("A8 input readiness cleanup replacement does not inherit the original trusted reason", async () => {
  const cleanup = new Error("cleanup delete replaced the readiness failure");
  const replay = readyTrialReplay("timeout", "actual", undefined, readyEnvironment(), cleanup);
  await assert.rejects(replay.invoke, error => error === cleanup);
  const failure = replay.rows.find(row => row.stage === "failure");
  assert.ok(failure);
  assert.equal(failure.readyCode, "timeout");
  assert.equal(failure.readySide, "actual");
  assert.equal(replay.environment.metadata.get(cleanup), undefined);
  const fallback = await readyGlobalFallback(cleanup, replay.environment, replay.diagnosticFailures);
  assert.equal(fallback.length, 1);
  assert.ok(!Object.hasOwn(fallback[0], "readyCode"));
  assert.ok(!Object.hasOwn(fallback[0], "readySide"));
  assert.deepEqual(replay.retries, []);
});


test("trusted readiness frames freeze the failure-time values rather than later world progress", async () => {
  const environment = readyEnvironment(), runtime = readyItem("timeout", "actual");
  let error;
  await assert.rejects(() => environment.inputReady(runtime.item, { touch: "#right" }, 42, "actual"), value => { error = value; return true; });
  const before = plain(environment.metadata.get(error));
  runtime.item.world = 999;
  assert.deepEqual(plain(environment.metadata.get(error)), before);
  assert.equal(before.initialFrame, 42);
  assert.equal(before.observedFrame, 47);
  const rows = await readyGlobalFallback(error, environment);
  assert.equal(rows[0].readyInitialFrame, 42);
  assert.equal(rows[0].readyObservedFrame, 47);
});

for (const value of [undefined, -1, 1.5, Infinity, "42", true]) {
  test("trusted readiness registry omits invalid frames without guessing: " + String(value), () => {
    const environment = readyEnvironment();
    const error = environment.producer("timeout", "actual", "unchanged", value, value);
    assert.deepEqual(plain(environment.metadata.get(error)), { code: "timeout", side: "actual" });
  });
}

test("trusted readiness registry and global fallback retain real zero frames", async () => {
  const environment = readyEnvironment();
  const error = environment.producer("timeout", "actual", "unchanged", 0, 0);
  Object.assign(error, { readyInitialFrame: 123, readyObservedFrame: 456 });
  const rows = await readyGlobalFallback(error, environment);
  assert.equal(rows[0].readyInitialFrame, 0);
  assert.equal(rows[0].readyObservedFrame, 0);
});

function sourceWorldTrialReplay(variant="matched") {
  const onceStart=source.indexOf("async function trialOnce(");const trialStart=source.indexOf("async function trial(",onceStart);const end=source.indexOf("async function setup(",trialStart);
  const trace={native:0,retries:0,created:0,deleted:0};
  const times=[999000,1010000,1300000];
  const log=counter=>({frames:times.map((atUS,index)=>({atUS,pixel:counter||index===0?"a".repeat(16):"b".repeat(16),enabled:true})),events:counter?[]:[{atUS:1000000,trusted:true,kind:"keyboard"}],world:times.map(atUS=>({atUS,frame:counter?999:777})),sourceWorld:variant==="missing"?[]:times.map((atUS,index)=>({atUS,frame:variant==="stopped"?12:index===0?variant==="before-origin"?5:counter&&variant==="diverged"?15:12:30})),messages:[],alerts:[],diagnostic:{}});
  const realm={Array,assert,conditions:()=>({rttMS:0,jitterMS:0,cpuRate:1}),diagnosticsEnabled:false,diagnosticFailures:new WeakMap(),inputReadyFailures:new WeakMap(),manifest:{cloneURL:"/pair-fixture"},spec:{players:2,seed:1,inputs:[{key:"ArrowRight",touch:"#right"}]},
    async control(path,value,method){if(method==="DELETE"){trace.deleted++;return;}if(path.endsWith("/release"))return;return{trial:"a".repeat(64),state:"b".repeat(64),controlState:"b".repeat(64),automated:[false,true],frame:variant==="negative-origin"?-1:variant==="fractional-origin"?6.5:6,controlFrame:variant==="missing-origin"?undefined:variant==="mismatched-origin"?7:variant==="negative-origin"?-1:variant==="fractional-origin"?6.5:6,sessions:[],controlSessions:[]};},
    async clonePeer(seat,sessions,seed,counter=false){trace.created++;return{counter,syncStarted:1,syncTimes:[],syncPending:new Set()};},
    async mode(){},async inputReady(){if(variant==="prepared-retry"&&!trace.preparationRetried){trace.preparationRetried=true;const error=Error("controlled-pre-native");error.pairInitialization=true;error.nativeAttempted=false;throw error;}},stageDiagnostic(){},async sleep(){},async dispose(){},
    async inspect(item,expression){if(expression.includes(".stop()"))return log(item.counter);if(expression.includes(".png("))return"original-png";return{};},
    async pairState(){return{source:{frame:12}};},async pairProbe(){},pairPermit(){},pairClock(){return 1000;},
    async gesture(item,input,down,before){if(before)await before();if(down)trace.native++;},
    console:{log(){trace.retries++;}},
  };
  const trial=runInNewContext(source.slice(onceStart,trialStart)+source.slice(trialStart,end)+";trial;",realm);
  const prepared={room:variant==="prepared-wrong-scope"?"wrong-room":"fixture-room",name:"normal",seat:0,index:0,negative:false,phaseUS:0,claimed:false,receipt:{trial:"a".repeat(64),state:"b".repeat(64),controlState:"b".repeat(64),automated:[false,true],frame:6,controlFrame:6},actual:{counter:false,syncStarted:1,syncTimes:[],syncPending:new Set()},counter:{counter:true,syncStarted:1,syncTimes:[],syncPending:new Set()}};
  return{trace,prepared,invoke:()=>variant.startsWith("prepared")?trial("fixture-room","normal",0,0,false,0,prepared):trial("fixture-room","normal",0,0)};
}

test("real trial selects same-RAF source worlds while preserving unequal raw network telemetry",async()=>{
  const replay=sourceWorldTrialReplay();const result=plain(await replay.invoke());
  assert.equal(result.trial.world[0].frame,12);assert.equal(result.trial.controlWorld[0].frame,12);
  assert.deepEqual(result.trial.world.map(row=>row.atUS),result.trial.frames.map(row=>row.atUS));
  assert.equal(replay.trace.native,1);assert.equal(replay.trace.retries,0);assert.equal(replay.trace.created,2);
});

test("independent source arrival phases retain their raw samples and bind equal actual clone origins",async()=>{
  const replay=sourceWorldTrialReplay("diverged");const result=plain(await replay.invoke());
  assert.equal(result.trial.initialFrame,6);assert.equal(result.trial.controlInitialFrame,6);
  assert.equal(result.trial.world[0].frame,12);assert.equal(result.trial.controlWorld[0].frame,15);
  assert.equal(replay.trace.native,1);assert.equal(replay.trace.created,2);assert.equal(replay.trace.retries,0);assert.equal(replay.trace.deleted,1);
});

for(const variant of ["missing-origin","mismatched-origin","negative-origin","fractional-origin"]){
  test("invalid trusted clone origin stops before native input: "+variant,async()=>{
    const replay=sourceWorldTrialReplay(variant);await assert.rejects(replay.invoke);
    assert.equal(replay.trace.native,0);assert.equal(replay.trace.created,0);assert.equal(replay.trace.retries,0);
  });
}

for(const variant of ["stopped","before-origin"]){
  test("source world must advance from its bound clone origin without a post-native retry: "+variant,async()=>{
    const replay=sourceWorldTrialReplay(variant);await assert.rejects(replay.invoke,error=>error.message==="fluency.causal cloned world did not advance from its bound origin"&&error.nativeAttempted===true&&!!error.partialCase);
    assert.equal(replay.trace.native,1);assert.equal(replay.trace.created,2);assert.equal(replay.trace.retries,0);assert.equal(replay.trace.deleted,1);
  });
}

test("missing same-RAF source series cannot fall back to raw worlds or trigger a post-native retry",async()=>{
  const replay=sourceWorldTrialReplay("missing");
  await assert.rejects(replay.invoke,error=>error.message==="fluency.causal missing complete300ms window"&&error.nativeAttempted===true);
  assert.equal(replay.trace.native,1);assert.equal(replay.trace.created,2);assert.equal(replay.trace.retries,0);
});

test("prepared peers are consumed once without recreating contexts or changing native observation",async()=>{
  const state=sourceWorldTrialReplay("prepared");const result=plain(await state.invoke());
  assert.equal(state.prepared.claimed,true);assert.equal(state.trace.created,0);assert.equal(state.trace.native,1);assert.equal(state.trace.deleted,1);
  assert.equal(result.trial.initialFrame,6);assert.equal(result.trial.watchUS,300000);
});

test("prepared resources cannot cross the source room or be silently substituted",async()=>{
  const state=sourceWorldTrialReplay("prepared-wrong-scope");await assert.rejects(state.invoke,/fluency.clone prepared scope mismatch/);
  assert.equal(state.prepared.claimed,false);assert.equal(state.trace.native,0);assert.equal(state.trace.created,0);assert.equal(state.trace.retries,0);
});

test("bounded pre-native retries create fresh peers after the prepared attempt is consumed",async()=>{
  const state=sourceWorldTrialReplay("prepared-retry");await state.invoke();
  assert.equal(state.prepared.claimed,true);assert.equal(state.trace.created,2);assert.equal(state.trace.native,1);assert.equal(state.trace.deleted,2);assert.equal(state.trace.retries,1);
});
