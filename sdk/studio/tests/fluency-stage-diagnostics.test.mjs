import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../build/fluency.mjs", import.meta.url), "utf8");
const observer = source.slice(source.indexOf("function observer(config) {"), source.indexOf("async function api("));

class EventTarget {
  listeners = new Map();
  addEventListener(type, callback) {
    const callbacks = this.listeners.get(type) ?? [];
    callbacks.push(callback);
    this.listeners.set(type, callbacks);
  }
  dispatchEvent(event) {
    for (const callback of this.listeners.get(event.type) ?? []) callback(event);
  }
}

function setup(config = {}, cryptoProvider = webcrypto) {
  const events = new EventTarget();
  const callbacks = [], timers = [];
  const parent = {};
  const right = { tagName: "BUTTON", disabled: false, matches() { return this.disabled; }, getAttribute() { return null; } };
  const canvas = { width: 16, height: 16, getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(16 * 16 * 4) }) }) };
  const state = { now: 20, focused: true };
  const document = {
    visibilityState: "visible",
    hidden: false,
    activeElement: right,
    hasFocus: () => state.focused,
    querySelector: selector => selector === "canvas" ? canvas : selector === "#right" ? right : undefined,
    querySelectorAll: () => [],
    addEventListener: events.addEventListener.bind(events),
  };
  const realm = {
    config: { diagnostics: true, epochMS: 1000, canvas: "canvas", region: { x: 0, y: 0, width: 10000, height: 10000 }, responseRegion: { x: 0, y: 0, width: 10000, height: 10000 }, inputSelectors: ["#right", "#left"], inputKeys: ["ArrowRight", "ArrowLeft"], ...config },
    performance: { timeOrigin: 1000, now: () => state.now },
    parent,
    document,
    crypto: cryptoProvider,
    EventTarget,
    HTMLCanvasElement: class { static [Symbol.hasInstance](value) { return value === canvas; } },
    MutationObserver: class { observe() {} },
    addEventListener: events.addEventListener.bind(events),
    requestAnimationFrame(callback) { callbacks.push(callback); return callbacks.length; },
    setTimeout(callback) { timers.push(callback); return timers.length; },
  };
  realm.window = realm;
  runInNewContext(observer + "observer(config);", realm);
  const dispatch = (type, properties = {}) => {
    const event = { type, isTrusted: true, target: right, defaultPrevented: false, preventDefault() { this.defaultPrevented = true; }, stopImmediatePropagation() {}, ...properties };
    events.dispatchEvent(event);
    return event;
  };
  return {
    capture: realm.__studioFluencyCapture,
    document,
    right,
    state,
    dispatch,
    message(packet, source = parent) { dispatch("message", { source, data: packet }); },
    step(now) { state.now = now; const callback = callbacks.shift(); assert.ok(callback); callback(); },
    timers() { while (timers.length) timers.shift()(); },
  };
}

function plain(value) {
  return JSON.parse(JSON.stringify(value));
}

function packet() {
  return { type: "room", inputWindow: 0, clock: { paused: false }, room: { you: 0, seats: [{ autoPlay: false }], spectating: false, status: "playing", game: { paused: false, data: { canInput: false } } } };
}

function hasPointer(snapshot, id) {
  return snapshot.pointers.some(value => value === id || value?.pointerId === id || value?.id === id);
}

test("observer omits unknown host values and absent control properties", () => {
  const runtime = setup();
  runtime.message(packet(), {});
  const snapshot = plain(runtime.capture.diagnostic());
  assert.equal(snapshot.atUS, 20000);
  assert.equal(snapshot.visibility, "visible");
  assert.equal(snapshot.hidden, false);
  assert.equal(snapshot.focused, true);
  assert.equal(snapshot.active, "BUTTON");
  assert.deepEqual(snapshot.controls, [{ present: true, disabled: false }, { present: false }]);
  assert.deepEqual(snapshot.pointers, []);
  assert.deepEqual(snapshot.keys, []);
  for (const field of ["atUS", "inputWindow", "clockPaused", "gamePaused", "canInput", "you", "autoPlay", "spectating", "status"]) assert.ok(!Object.hasOwn(snapshot.host ?? {}, field));
});

test("observer retains actual parent zero and false values without filling missing fields", () => {
  const runtime = setup();
  runtime.state.now = 30;
  runtime.message(packet());
  const snapshot = plain(runtime.capture.diagnostic());
  assert.deepEqual(snapshot.host, { atUS: 30000, inputWindow: 0, clockPaused: false, gamePaused: false, canInput: false, you: 0, autoPlay: false, spectating: false, status: "playing" });
  runtime.state.now = 31;
  runtime.message({ type: "room", room: { you: 0, seats: [{}] } });
  const partial = plain(runtime.capture.diagnostic()).host;
  assert.equal(partial.atUS, 31000);
  assert.equal(partial.you, 0);
  for (const field of ["inputWindow", "clockPaused", "gamePaused", "canInput", "autoPlay", "spectating", "status"]) assert.ok(!Object.hasOwn(partial, field));
});

test("native snapshot retains values read at the supplied trusted event before later release", async () => {
  const runtime = setup();
  runtime.capture.start(true);
  runtime.step(20);
  runtime.state.now = 30;
  runtime.message(packet());
  runtime.document.visibilityState = "hidden";
  runtime.document.hidden = true;
  runtime.state.focused = false;
  runtime.dispatch("keydown", { code: "ArrowRight", key: "ArrowRight", repeat: false, isComposing: false });
  runtime.state.now = 31;
  runtime.capture.arm(false);
  runtime.dispatch("pointerdown", { pointerId: 7, pointerType: "touch", buttons: 1, clientX: 12, clientY: 18 });
  runtime.timers();
  runtime.state.now = 32;
  runtime.dispatch("pointerup", { pointerId: 7, pointerType: "touch", buttons: 0 });
  runtime.dispatch("keyup", { code: "ArrowRight", key: "ArrowRight" });
  const released = plain(runtime.capture.diagnostic());
  assert.deepEqual(released.keys, []);
  assert.deepEqual(released.pointers, []);
  runtime.state.now = 33;
  runtime.message({ type: "room", inputWindow: 2, clock: { paused: true }, room: { you: 0, seats: [{ autoPlay: true }], spectating: true, game: { paused: true, data: { canInput: true } } } });
  runtime.document.visibilityState = "visible";
  runtime.document.hidden = false;
  runtime.state.focused = true;
  runtime.step(34);
  const result = plain(await runtime.capture.stop());
  const native = result.nativeDiagnostic;
  assert.ok(native);
  assert.equal(native.atUS, 31000);
  assert.equal(native.visibility, "hidden");
  assert.equal(native.hidden, true);
  assert.equal(native.focused, false);
  assert.equal(native.active, "BUTTON");
  assert.equal(native.host.atUS, 30000);
  assert.equal(native.host.inputWindow, 0);
  assert.equal(native.host.clockPaused, false);
  assert.equal(native.host.canInput, false);
  assert.ok(native.keys.includes("ArrowRight"));
  assert.ok(hasPointer(native, 7));
  assert.ok(Array.isArray(result.observations));
  assert.ok(result.observations.length > 0);
  assert.equal(result.events.length, 1);
  assert.equal(result.events[0].kind, "touch");
});

test("untrusted events neither add nor release tracked native input state", async () => {
  const runtime = setup();
  runtime.capture.start(true);
  runtime.capture.arm(false);
  runtime.dispatch("keydown", { isTrusted: false, code: "ArrowRight", key: "ArrowRight" });
  runtime.dispatch("pointerdown", { isTrusted: false, pointerId: 9, pointerType: "touch", buttons: 1 });
  const untrusted = plain(runtime.capture.diagnostic());
  assert.deepEqual(untrusted.keys, []);
  assert.deepEqual(untrusted.pointers, []);
  runtime.capture.release();
  runtime.dispatch("keydown", { code: "ArrowLeft", key: "ArrowLeft" });
  runtime.dispatch("pointerdown", { pointerId: 4, pointerType: "touch", buttons: 1 });
  runtime.dispatch("keyup", { isTrusted: false, code: "ArrowLeft", key: "ArrowLeft" });
  runtime.dispatch("pointerup", { isTrusted: false, pointerId: 4, pointerType: "touch", buttons: 0 });
  const held = plain(runtime.capture.diagnostic());
  assert.ok(held.keys.includes("ArrowLeft"));
  assert.ok(hasPointer(held, 4));
  runtime.dispatch("keyup", { code: "ArrowLeft", key: "ArrowLeft" });
  runtime.dispatch("pointerup", { pointerId: 4, pointerType: "touch", buttons: 0 });
  const result = plain(await runtime.capture.stop());
  assert.equal(result.events.length, 0);
  assert.equal(result.nativeDiagnostic, undefined);
});

test("trusted runner invokes diagnostic stages and enables isolated observer input auditing", () => {
  for (const stage of ["ready", "capture-start", "aligned-before-native", "native", "stop"]) {
    const call = new RegExp("\\b[A-Za-z_$][\\w$]*\\s*\\(\\s*[\"']" + stage + "[\"']");
    assert.match(source, call, "missing diagnostic stage call: " + stage);
  }
  const peer = source.slice(source.indexOf("async function peer("), source.indexOf("async function dispose("));
  assert.match(peer, /\bdiagnostics\s*:/);
  assert.match(peer, /\binputKeys\s*:/);
});

test("diagnostics do not change passing report fields, readiness, gestures or browser limits", async () => {
  const reportSource = source.slice(source.indexOf("const writeReport ="), source.indexOf("async function proxy("));
  const writes = [];
  const cases = [{ name: "normal", seat: 0, frames: [], events: [], negative: [], world: [], network: [] }];
  const write = runInNewContext(reportSource + ";writeReport;", {
    Buffer,
    cases,
    manifest: { source: "source", identity: "identity", toolchain: "image", scenarioDigest: "scenario" },
    spec: { seed: 42 },
    digest: () => "samples",
    outputPath: "report.json",
    async writeFile(path, value) { assert.equal(path, "report.json"); writes.push(value); },
  });
  await write();
  assert.equal(writes.length, 1);
  const passingReport = JSON.parse(writes[0]);
  assert.deepEqual(Object.keys(passingReport).sort(), ["cases", "identity", "revision", "samples", "scenario", "seed", "source", "toolchain"]);
  assert.deepEqual(passingReport.cases, cases);
  const trial = source.slice(source.indexOf("const result = {", source.indexOf("async function trialOnce(")), source.indexOf("    let failure;", source.indexOf("async function trialOnce(")));
  assert.doesNotMatch(trial, /nativeDiagnostic|observations|diagnostic/);
  const flags = source.match(/\bargs:\s*(\[[^\]]*\])/);
  assert.ok(flags);
  assert.deepEqual(JSON.parse(flags[1]), ["--disable-background-networking", "--disable-crash-reporter", "--mute-audio"]);
  assert.ok(source.includes("window.studioFluency?.ready && (held || window.studioFluency?.inputWindow > 0)"));
  const ready = source.slice(source.indexOf("async function inputReady("), source.indexOf("async function clonePeer("));
  assert.ok(ready.includes('node.matches(":disabled")'));
  assert.ok(ready.includes('node.getAttribute("aria-disabled")'));
  assert.ok(ready.includes('document.visibilityState === "visible"'));
  const gesture = source.slice(source.indexOf("async function gesture("), source.indexOf("async function inputReady("));
  assert.ok(gesture.includes('"Input.dispatchTouchEvent"'));
  assert.ok(gesture.includes("item.page.keyboard.down(key)"));
  assert.ok(gesture.includes("item.page.keyboard.up(key)"));
  assert.doesNotMatch(gesture, /dispatchEvent|\.click\(/);
  assert.ok(observer.includes("event.isTrusted"));
  assert.ok(reportSource.includes("Buffer.byteLength(encoded) > 8 << 20"));
  assert.ok(observer.includes("roi[2] > 256 || roi[3] > 256"));
  assert.ok(source.includes("watchUS: 300000"));
});

test("pixel source keeps its original parent receipt while hashing and host state advances", async () => {
  let release;
  let hashing = false;
  const gate = new Promise(resolve => { release = resolve; });
  const runtime = setup({ progress: "/game/data/view/frame", pairing: true }, {
    subtle: { digest(...args) { hashing = true; return gate.then(() => webcrypto.subtle.digest(...args)); } },
  });
  const initial = packet();
  initial.room.version = 7;
  initial.room.game.data = { frame: 48, canInput: true };
  runtime.state.now = 30;
  runtime.message(initial);
  runtime.capture.world(999);
  runtime.capture.start(true);
  runtime.step(31);
  assert.equal(hashing, true);
  const current = packet();
  current.room.version = 8;
  current.room.game.data = { frame: 51, canInput: true };
  runtime.state.now = 32;
  runtime.message(current);
  const stopped = runtime.capture.stop();
  release();
  const result = plain(await stopped);
  const peek = plain(runtime.capture.peek());
  assert.equal(peek.source.frame, 48);
  assert.equal(peek.source.version, 7);
  assert.equal(peek.source.packetAtUS, 30000);
  assert.equal(peek.source.atUS, 31000);
  assert.match(peek.source.pixel, /^[a-f0-9]{16}$/);
  assert.equal(peek.frame, 48);
  assert.equal(peek.host.frame, 51);
  assert.equal(peek.host.version, 8);
  assert.equal(peek.host.atUS, 32000);
  assert.equal(result.world[0].frame, 999);
  assert.deepEqual(result.sourceWorld, [{ atUS: 31000, frame: 48 }]);
  assert.deepEqual(Object.keys(result.frames[0]).sort(), ["atUS", "enabled", "pixel"]);
});

test("guard peek compares absent aria-disabled as false while diagnostics omit the unknown attribute", () => {
  const runtime = setup({ progress: "/game/data/view/frame", pairing: true });
  const peek = plain(runtime.capture.peek());
  const diagnostic = plain(runtime.capture.diagnostic());
  assert.deepEqual(peek.controls, [{ present: true, disabled: false, ariaDisabled: false }, { present: false }]);
  assert.deepEqual(diagnostic.controls, [{ present: true, disabled: false }, { present: false }]);
  assert.ok(!Object.hasOwn(diagnostic.controls[0], "ariaDisabled"));
  assert.ok(!Object.hasOwn(diagnostic.controls[1], "disabled"));
});

test("flattened StudioBoard author view stamps the declared API progress frame", async () => {
  const runtime = setup({ progress: "/game/data/view/frame", pairing: true });
  const room = packet();
  room.room.version = 7;
  room.room.game.data = { frame: 48, canInput: true };
  runtime.state.now = 30;
  runtime.message(room);
  runtime.capture.start(true);
  runtime.step(31);
  await runtime.capture.stop();
  const peek = plain(runtime.capture.peek());
  assert.equal(peek.host.frame, 48);
  assert.equal(peek.host.version, 7);
  assert.equal(peek.host.canInput, true);
  assert.equal(peek.source.frame, 48);
  assert.equal(peek.source.version, 7);
  assert.equal(peek.source.packetAtUS, 30000);
});

test("an author field named view is data and never a second platform wrapper", async () => {
  const runtime = setup({ progress: "/game/data/view/frame", pairing: true });
  const room = packet();
  room.room.version = 7;
  room.room.game.data = { frame: 48, canInput: true, view: { frame: 99, canInput: false } };
  runtime.state.now = 30;
  runtime.message(room);
  runtime.capture.start(true);
  runtime.step(31);
  await runtime.capture.stop();
  const peek = plain(runtime.capture.peek());
  assert.equal(peek.host.frame, 48);
  assert.equal(peek.host.version, 7);
  assert.equal(peek.host.canInput, true);
  assert.equal(peek.source.frame, 48);
  assert.equal(peek.source.version, 7);
  assert.equal(peek.source.packetAtUS, 30000);
});

for (const [label, canInput] of [["false", false], ["missing", undefined], ["null", null], ["string", "true"]]) {
  test("raw author canInput " + label + " is never replaced by nested true", () => {
    const runtime = setup({ progress: "/game/data/view/frame", pairing: true });
    const room = packet();
    room.room.version = 7;
    room.room.game.data = { frame: 48, view: { frame: 48, canInput: true } };
    if (canInput !== undefined) room.room.game.data.canInput = canInput;
    runtime.state.now = 30;
    runtime.message(room);
    const host = plain(runtime.capture.diagnostic()).host;
    assert.equal(host.frame, 48);
    assert.equal(host.version, 7);
    if (canInput === false) assert.equal(host.canInput, false);
    else assert.ok(!Object.hasOwn(host, "canInput"));
  });
}

test("missing or noninteger author progress remains unknown without nested or cached fallbacks", async () => {
  for (const frame of [undefined, null, "48", 48.5]) {
    const runtime = setup({ progress: "/game/data/view/frame", pairing: true });
    const room = packet();
    room.room.version = 7;
    room.room.game.data = { canInput: true, view: { frame: 99, canInput: false } };
    if (frame !== undefined) room.room.game.data.frame = frame;
    runtime.state.now = 30;
    runtime.message(room);
    runtime.capture.world(999);
    runtime.capture.start(true);
    runtime.step(31);
    await runtime.capture.stop();
    const peek = plain(runtime.capture.peek());
    assert.ok(!Object.hasOwn(peek.host, "frame"));
    assert.ok(!Object.hasOwn(peek.source, "frame"));
    assert.ok(!Object.hasOwn(peek, "frame"));
    assert.equal(peek.host.version, 7);
    assert.equal(peek.source.version, 7);
    assert.equal(peek.source.packetAtUS, 30000);
    assert.equal(peek.host.canInput, true);
  }
});

for (const raw of ["1","8","9","10","11","15"]) {
  test("observer reads author DOM recovery integer " + raw, () => {
    const runtime=setup();
    const canvas=runtime.document.querySelector("canvas");
    canvas.getAttribute=name=>name==="data-studio-sync-code"?raw:null;
    const value=plain(runtime.capture.diagnostic());
    assert.equal(value.authorSyncCode,Number(raw));
    assert.ok(!Object.hasOwn(value,"kernel"));
  });
}
for (const raw of [undefined,null,"0","-1","1.5","16","01","private-error",{}]) {
  test("observer omits invalid or absent author DOM recovery integer " + String(raw), () => {
    const runtime=setup();
    runtime.document.querySelector("canvas").getAttribute=()=>raw;
    assert.ok(!Object.hasOwn(plain(runtime.capture.diagnostic()),"authorSyncCode"));
  });
}

test("starter exposes author recovery code only as a nonvisible canvas attribute", () => {
  const module=readFileSync(new URL("../starters/realtime/web/module.tsx",import.meta.url),"utf8");
  assert.match(module,/data-studio-sync-code=\{sceneRef\.current\?\.syncCode \|\| undefined\}/);
  assert.equal((module.match(/data-studio-sync-code/g)??[]).length,1);
});

for (const variant of ["missing-host", "forged-parent", "invalid-frame"]) {
  test("source world never falls back to raw network telemetry: " + variant, async () => {
    const runtime=setup({progress:"/game/data/view/frame",pairing:true});
    const room=packet();room.room.version=7;room.room.game.data={frame:48,canInput:true};
    if(variant==="forged-parent") runtime.message(room,{});
    if(variant==="invalid-frame") {room.room.game.data.frame="48";runtime.message(room);}
    runtime.capture.world(999);
    runtime.capture.start(true);
    runtime.step(31);
    const result=plain(await runtime.capture.stop());
    assert.deepEqual(result.sourceWorld,[]);
    assert.deepEqual(result.world,[{atUS:31000,frame:999}]);
  });
}

test("same RAF source and raw world remain separate while asynchronous pixel hashing completes",async()=>{
  let release;const gate=new Promise(resolve=>{release=resolve;});
  const runtime=setup({progress:"/game/data/view/frame",pairing:true},{subtle:{digest(...args){return gate.then(()=>webcrypto.subtle.digest(...args));}}});
  const room=packet();room.room.version=7;room.room.game.data={frame:48,canInput:true};
  runtime.state.now=30;runtime.message(room);runtime.capture.world(999);runtime.capture.start(true);runtime.step(31);
  room.room.version=8;room.room.game.data={frame:51,canInput:true};runtime.state.now=32;runtime.message(room);runtime.capture.world(1001);runtime.step(33);
  const stopped=runtime.capture.stop();release();const result=plain(await stopped);
  assert.deepEqual(result.sourceWorld,[{atUS:31000,frame:48},{atUS:33000,frame:51}]);
  assert.deepEqual(result.world,[{atUS:31000,frame:999},{atUS:33000,frame:1001}]);
  assert.deepEqual(result.frames.map(row=>row.atUS),result.sourceWorld.map(row=>row.atUS));
  runtime.capture.start(true);const empty=plain(await runtime.capture.stop());
  assert.deepEqual(empty.sourceWorld,[]);assert.deepEqual(empty.world,[]);
});

test("continuous capture retains the independent raw network world channel",async()=>{
  const runtime=setup({progress:"/game/data/view/frame",pairing:true});
  const room=packet();room.room.version=7;room.room.game.data={frame:48,canInput:true};runtime.message(room);
  runtime.capture.world(999);runtime.capture.start(false);runtime.step(31);
  const result=plain(await runtime.capture.stop());
  assert.deepEqual(result.world,[{atUS:31000,frame:999}]);
  assert.deepEqual(result.sourceWorld,[{atUS:31000,frame:48}]);
  const start=source.indexOf("async function continuous(");const end=source.indexOf("async function trialPair(",start);
  assert.doesNotMatch(source.slice(start,end),/sourceWorld/);
  assert.match(source.slice(start,end),/\.world/);
});
