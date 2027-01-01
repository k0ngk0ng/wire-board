import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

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

test("source evidence must match its own current host and the paired logical frame", () => {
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
  rejected(actual, control);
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
    diagnosticKind: () => "fluency.input",
    recordDiagnostic,
    stageDiagnostic(stage, trail, actual, control) { recordDiagnostic(stage, trail, actual, control); },
    async control(path, value, method) {
      if (method === "DELETE") { deleted++; return; }
      if (path.endsWith("/release")) return;
      return { trial: "a".repeat(64), state: "b".repeat(64), controlState: "b".repeat(64), automated: [false, true], frame: 42, room: "actual-room", controlRoom: "control-room", sessions: [], controlSessions: [] };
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
