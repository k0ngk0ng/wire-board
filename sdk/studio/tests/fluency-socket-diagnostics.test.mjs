import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "../../../web/node_modules/typescript/lib/typescript.js";

const entry = readFileSync(new URL("../build/fluency-entry.tsx", import.meta.url), "utf8");
const runner = readFileSync(new URL("../build/fluency.mjs", import.meta.url), "utf8");
const plain = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));

function mount() {
  const effects = [], sockets = [], timers = [];
  let hook = 0, now = 20;
  class Socket {
    constructor() { this.closeCalls = 0; sockets.push(this); }
    close() { this.closeCalls++; }
  }
  class Inputs {
    connected = false;
    attach() { this.connected = true; }
    close() { this.connected = false; }
  }
  const react = {
    useCallback: value => value,
    useEffect: value => effects.push(value),
    useRef: current => ({ current }),
    useState: value => [hook++ === 0 ? { user: { id: "fixture-user" } } : value, () => {}],
  };
  const streams = {
    StreamInputs: Inputs,
    prepareStreamState: (before, next) => next,
    mergeStreamState: (before, next) => next,
    decodeStreamGamePacket() { throw Error("credential-bait https://private.invalid"); },
  };
  const realm = {
    exports: {},
    require(name) {
      if (name === "react") return react;
      if (name === "react/jsx-runtime") return { jsx() {} };
      if (name === "react-dom/client") return { createRoot: () => ({ render() {} }) };
      if (name.endsWith("/audio")) return { GameAudio: class { setEnabled() {} channel() { return {}; } } };
      if (name.endsWith("/board-host")) return { api: () => new Promise(() => {}) };
      if (name.endsWith("/realtime-stream")) return streams;
      return {};
    },
    location: { search: "", protocol: "http:", host: "fixture.invalid" },
    performance: { timeOrigin: 1000, now: () => now },
    URLSearchParams,
    WebSocket: Socket,
    setTimeout(callback, delay) { timers.push({ callback, delay }); return timers.length; },
    clearTimeout() {},
    document: { getElementById: () => ({}), documentElement: { style: { setProperty() {} } }, body: { style: {} } },
  };
  realm.window = realm;
  const compiled = ts.transpileModule(entry, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS, jsx: ts.JsxEmit.ReactJSX } }).outputText;
  runInNewContext(compiled + ";FluencyEntry();", realm);
  const cleanup = effects[1]();
  return { sockets, timers, cleanup, setNow(value) { now = value; }, snapshot: () => realm.studioFluency.socket };
}

test("trusted getter snapshots observe open and remote close without retaining close reason text", () => {
  const runtime = mount();
  const before = runtime.snapshot();
  assert.deepEqual(plain(before), { opened: 0, closed: 0 });
  runtime.sockets[0].onopen();
  const opened = runtime.snapshot();
  assert.deepEqual(plain(opened), { opened: 1, closed: 0 });
  runtime.setNow(35);
  runtime.sockets[0].onclose({ code: 1006, reason: "credential-bait", wasClean: false });
  const closed = runtime.snapshot();
  assert.deepEqual(plain(closed), { opened: 1, closed: 1, atMS: 35, code: 1006, reason: "remote-close" });
  assert.ok(Object.isFrozen(before) && Object.isFrozen(opened) && Object.isFrozen(closed));
  assert.deepEqual(plain(before), { opened: 0, closed: 0 });
  assert.equal(runtime.timers[0].delay, 250);
});

for (const packet of [undefined, "game"]) {
  test("message failure records only its known packet enum after actual close: " + packet, () => {
    const runtime = mount(), socket = runtime.sockets[0];
    socket.onopen();
    const before = runtime.snapshot();
    socket.onmessage({ data: packet ? JSON.stringify({ type: packet, token: "credential-bait" }) : "credential-bait" });
    assert.equal(socket.closeCalls, 1);
    assert.deepEqual(plain(runtime.snapshot()), plain(before));
    socket.onclose({ code: 1000, reason: "credential-bait" });
    assert.deepEqual(plain(runtime.snapshot()), { opened: 1, closed: 1, atMS: 20, code: 1000, reason: "message", packet: packet ?? "unknown" });
    assert.ok(!JSON.stringify(runtime.snapshot()).includes("credential-bait"));
  });
}

test("onerror reconnects keep bounded immutable counters and ignore stale or cleanup closes", () => {
  const runtime = mount();
  let socket = runtime.sockets[0];
  for (let index = 0; index < 20; index++) {
    socket.onopen();
    socket.onerror({ message: "credential-bait" });
    socket.onclose({ code: index ? 1006 : -1, reason: "credential-bait" });
    const snapshot = runtime.snapshot();
    assert.equal(snapshot.reason, "onerror");
    assert.equal(snapshot.opened, index + 1);
    assert.equal(snapshot.closed, index + 1);
    assert.equal(Object.hasOwn(snapshot, "code"), index !== 0);
    runtime.timers[index].callback();
    const stale = socket;
    socket = runtime.sockets.at(-1);
    stale.onclose({ code: 4000 });
    assert.deepEqual(plain(runtime.snapshot()), plain(snapshot));
  }
  const before = runtime.snapshot();
  runtime.cleanup();
  socket.onclose({ code: 1000 });
  assert.deepEqual(plain(runtime.snapshot()), plain(before));
  assert.ok(Object.keys(before).length <= 6);
});

test("diagnostic snapshots carry only immutable socket integers and enums before and after close", async () => {
  const start = runner.indexOf("async function diagnosticSnapshot(");
  const end = runner.indexOf("function recordDiagnostic(", start);
  let socket = { opened: 1, closed: 0 };
  const item = { page: { async evaluate(fn, epoch) { return runInNewContext("(" + fn + ")(" + epoch + ")", { window: { studioFluency: { connected: true, socket } }, performance: { timeOrigin: 1000, now: () => 30 } }); } }, syncPending: new Set(), sent: new Map() };
  const snapshot = runInNewContext(runner.slice(start, end) + ";diagnosticSnapshot;", { diagnosticsEnabled: true, browsers: [{}, {}], epochMS: 1000, nowUS: () => 30000, inspect: async () => ({}), Promise });
  const before = plain(await snapshot(item));
  assert.deepEqual(before.top.socket, { opened: 1, closed: 0 });
  socket = { opened: 1, closed: 1, atMS: 25, code: 1006, reason: "remote-close", packet: "credential-bait", secret: "credential-bait" };
  const after = plain(await snapshot(item));
  assert.deepEqual(after.top.socket, { opened: 1, closed: 1, atUS: 25000, code: 1006, reason: "remote-close" });
  assert.deepEqual(before.top.socket, { opened: 1, closed: 0 });
});
