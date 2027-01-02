import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../build/fluency.mjs", import.meta.url), "utf8");
const extract = (start, end) => {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert.ok(first >= 0 && last > first);
  return source.slice(first, last);
};
const launch = extract("const launched =", "const allPeers =");
const diagnostic = extract("const diagnosticNonce =", "const pointerValue =");
const api = extract("async function api(", "async function control(");
const command = extract("async function command(", "function conditions(");
const peers = extract("function conditions(", "async function inspect(");
const modes = extract("async function mode(", "async function gesture(");
const clones = extract("async function clonePeer(", "async function trialOnce(");
const setup = extract("async function setup(", "async function continuous(");
const plain = (value) => JSON.parse(JSON.stringify(value));

async function bootstrap(rejectAt = -1, diagnosticNonce) {
  const calls = [];
  const closed = [];
  const diagnostics = [];
  let result, failure;
  try {
    result = await runInNewContext("(async () => {" + diagnostic + launch + ";return browsers;})()", {
      process: { env: { STUDIO_FLUENCY_DIAGNOSTIC_NONCE: diagnosticNonce } },
      manifest: { source: "fixture-source", identity: "fixture-identity" },
      console: { error(value) { diagnostics.push(String(value)); } },
      chromium: {
        async launch(options) {
          const id = calls.length;
          calls.push(plain(options));
          if (id === rejectAt) throw Error("controlled-browser-start-failure:" + "x".repeat(1600));
          return { id, async close() { closed.push(id); } };
        },
      },
    });
  } catch (error) { failure = error; }
  return { calls, closed, result, failure, diagnostics };
}

function environment(players = 2, diagnosticNonce, settings = {}) {
  let serial = 0;
  const next = () => ++serial;
  const trace = { contexts: [], proxies: [], cdp: [], events: [], api: [], diagnostics: [] };
  const allPeers = new Set();
  const manifest = { gameId: "fixture", source: "fixture-source", invite: "fixture-invite", baseURL: "http://127.0.0.1/base" };
  const browsers = [0, 1].map((browserID) => ({
    browserID,
    async newContext(options) {
      const context = {
        id: next(), browserID, options: plain(options), closed: false,
        cookieJar: new Map(), permissions: new Set(options.permissions ?? []), pageList: [], listeners: new Map(),
        pages() { return [...context.pageList]; },
        serviceWorkers() { return []; },
        async clearCookies() { context.cookieJar.clear(); },
        async clearPermissions() { context.permissions.clear(); },
        async newPage() {
          if (settings.pageCreateError) throw settings.pageCreateError;
          const page = {
            id: next(), context, closed: false, listeners: new Map(), scripts: [],
            async addInitScript(script) { if (settings.pageScriptError) throw settings.pageScriptError; page.scripts.push(String(script)); },
            on(name, callback) { page.listeners.set(name, callback); },
            async close() {
              if (page.closed) return;
              page.closed = true;
              context.pageList = context.pageList.filter((current) => current !== page);
              trace.events.push({ type: "page-close", context: context.id, page: page.id });
            },
          };
          context.pageList.push(page);
          trace.events.push({ type: "page-create", context: context.id, page: page.id });
          return page;
        },
        async newCDPSession(page) {
          const session = {
            id: next(), contextID: context.id, browserID, page,
            async send(method, params) {
              assert.equal(context.closed, false);
              assert.equal(page.closed, false);
              trace.cdp.push({ browserID, contextID: context.id, sessionID: session.id, method, params: params === undefined ? undefined : plain(params) });
              return {};
            },
          };
          session.detach = async () => {};
          return session;
        },
        on(name, callback) { context.listeners.set(name, callback); },
        async addCookies(values) { for (const cookie of values) context.cookieJar.set(cookie.name, plain(cookie)); },
        async cookies() { return Array.from(context.cookieJar.values()); },
        async grantPermissions(values) { for (const permission of values) context.permissions.add(permission); },
        async close() {
          if (context.closed) return;
          for (const page of [...context.pageList]) await page.close();
          context.closed = true;
          trace.events.push({ type: "context-close", context: context.id });
          if (settings.contextCloseError) throw settings.contextCloseError;
        },
        request: {
          async fetch(url, options) {
            assert.equal(context.closed, false);
            const path = new URL(url).pathname.replace(/^\/api\//, "");
            trace.api.push({ context: context.id, path, options: plain(options) });
            if (path.startsWith("rooms/") && options.data?.type === "close") {
              trace.events.push({ type: "source-close", openPages: trace.contexts.reduce((count, item) => count + item.pageList.length, 0) });
              if (settings.closeGate) await settings.closeGate;
              if (settings.closeError) throw settings.closeError;
            }
            let value = {};
            let status = 200;
            if (path === "state") value = { room: { id: "source-room", version: 8, game: { data: { canInput: true, frame: 10 } } } };
            if (path === "games/fixture/content") value = { build: manifest.source, revision: "fixture-revision" };
            if (path === "rooms") { status = 201; value = { id: "source-room" }; }
            return { status: () => status, async json() { return value; } };
          },
        },
      };
      trace.contexts.push(context);
      return context;
    },
  }));
  const realm = {
    assert, URL, Buffer, manifest, browsers, allPeers, epochMS: 0,
    process: { env: { STUDIO_FLUENCY_DIAGNOSTIC_NONCE: diagnosticNonce } },
    console: { error(value) { trace.diagnostics.push(String(value)); } },
    spec: { players, seed: 42, canvas: "canvas", region: {}, responseRegion: {}, inputs: [{ key: "ArrowRight", touch: "button" }] },
    nonce: () => String(next()).padStart(32, "0"), nowUS: () => next(),
    observer() {}, worldValue: () => 0, pointerValue: () => true,
    async sleep() {},
    async proxy(seed) {
      const transport = {
        id: next(), seed, origin: "http://127.0.0.1:" + (40000 + next()), closed: false, modes: [], resets: [],
        set(rttMS, jitterMS) { transport.modes.push({ rttMS, jitterMS }); },
        reset(nextSeed) { transport.resets.push(nextSeed); },
        async close() { transport.closed = true; trace.events.push({ type: "proxy-close", proxy: transport.id }); },
      };
      trace.proxies.push(transport);
      return transport;
    },
    async open(item, held) { assert.equal(item.page.closed, false); trace.events.push({ type: "open", context: item.context.id, held: !!held }); },
    async control(path, data) {
      trace.events.push({ type: "freeze", path, data: plain(data), openPages: trace.contexts.reduce((count, context) => count + context.pageList.length, 0) });
      if (settings.baseGate) await settings.baseGate;
      if (settings.baseError) throw settings.baseError;
    },
  };
  const runtime = runInNewContext(diagnostic + api + command + peers + modes + clones + setup + ";({peer,clonePeer,conditions,mode,dispose,setup,api,command,closeContexts:()=>peerContexts.close()})", realm);
  return { runtime, trace, allPeers };
}

test("the two human seats launch exactly two independent Chrome processes", async () => {
  const measured = await bootstrap();
  assert.equal(measured.failure, undefined);
  assert.equal(measured.calls.length, 2);
  assert.equal(measured.result.length, 2);
  assert.notEqual(measured.result[0], measured.result[1]);
  for (const options of measured.calls) assert.deepEqual(options.args, ["--disable-background-networking", "--disable-crash-reporter", "--mute-audio"]);
});

test("a partial Chrome launch retains its bounded controlled cause and closes successful launches", async () => {
  const measured = await bootstrap(1);
  assert.ok(measured.failure);
  assert.match(measured.failure.message, /controlled-browser-start-failure/);
  assert.ok(measured.failure.message.length <= 1200);
  assert.deepEqual(measured.closed.sort(), measured.calls.map((_, index) => index).filter((index) => index !== 1));
});

test("authenticated bootstrap diagnostics preserve the real controlled failure record", async () => {
  const diagnosticNonce = "a".repeat(32);
  const measured = await bootstrap(1, diagnosticNonce);
  assert.match(measured.failure.message, /controlled-browser-start-failure/);
  assert.equal(measured.diagnostics.length, 1);
  const prefix = "studio.fluency.diagnostic ";
  assert.ok(measured.diagnostics[0].startsWith(prefix));
  const record = JSON.parse(measured.diagnostics[0].slice(prefix.length));
  assert.deepEqual(record, { stage: "failure", scenario: "normal", source: "fixture-source", identity: "fixture-identity", kind: "fluency.browser", revision: 1, nonce: diagnosticNonce });
});

test("peer observer diagnostics use real authenticated environment values", async () => {
  for (const diagnosticNonce of [undefined, "author-chosen-nonce", "b".repeat(32)]) {
    const state = environment(2, diagnosticNonce);
    const item = await state.runtime.peer(0, 42);
    try {
      const script = state.trace.cdp.find(row => row.method === "Page.addScriptToEvaluateOnNewDocument").params.source;
      assert.ok(script.includes('"diagnostics":' + (diagnosticNonce === "b".repeat(32))));
    } finally { await state.runtime.dispose(item); }
    assert.equal(state.allPeers.size, 0);
  }
});

test("actual and control use fresh isolated contexts on the Chrome fixed to their seat", async () => {
  const state = environment();
  const items = [];
  try {
    for (const seat of [0, 1]) {
      const actual = await state.runtime.peer(seat, 42 + seat);
      const counter = await state.runtime.peer(seat, 42 + seat, true);
      items.push(actual, counter);
      assert.equal(actual.context.browserID, seat);
      assert.equal(counter.context.browserID, seat);
      assert.notEqual(actual.context, counter.context);
      assert.notEqual(actual.page, counter.page);
      assert.notEqual(actual.transport, counter.transport);
      assert.notEqual(actual.transport.origin, counter.transport.origin);
      assert.notEqual(actual.cdp, counter.cdp);
      assert.notEqual(actual.worldName, counter.worldName);
      await actual.context.addCookies([{ name: "wb_session", value: "actual-seat-" + seat }]);
      await actual.context.grantPermissions(["geolocation"]);
      assert.deepEqual(await counter.context.cookies(), []);
      assert.equal(counter.context.permissions.has("geolocation"), false);
      assert.equal(actual.context.options.isMobile, seat === 1);
      assert.equal(counter.context.options.hasTouch, seat === 1);
      assert.equal(actual.context.pageList.length, 1);
      assert.equal(counter.context.pageList.length, 1);
    }
    assert.notEqual(items[0].context.browserID, items[2].context.browserID);
  } finally { await Promise.all(items.map((item) => state.runtime.dispose(item))); }
  assert.equal(state.allPeers.size, 0);
});

for (const name of ["normal", "delayed", "mixed"]) {
  test(name + " assigns matching actual/control CPU and network modes without crossing seat Chrome processes", async () => {
    const state = environment();
    const items = [];
    try {
      for (const seat of [0, 1]) {
        const actual = await state.runtime.peer(seat, 42 + seat);
        const counter = await state.runtime.peer(seat, 42 + seat, true);
        items.push(actual, counter);
        await Promise.all([state.runtime.mode(actual, name, seat), state.runtime.mode(counter, name, seat)]);
        const slow = name === "delayed" || name === "mixed" && seat === 1;
        const network = { rttMS: slow ? 150 : 0, jitterMS: slow ? 40 : 0 };
        assert.deepEqual(actual.transport.modes, [network]);
        assert.deepEqual(counter.transport.modes, [network]);
        const requests = state.trace.cdp.filter((entry) => entry.method === "Emulation.setCPUThrottlingRate" && [actual.context.id, counter.context.id].includes(entry.contextID));
        assert.equal(requests.length, 2);
        assert.ok(requests.every((entry) => entry.browserID === seat && entry.params.rate === (name === "mixed" && seat === 1 ? 3 : 1)));
      }
    } finally { await Promise.all(items.map((item) => state.runtime.dispose(item))); }
  });
}

test("clone trials reuse only their role context and fixed proxy while pages, observer worlds and session cookies stay fresh", async () => {
  const state = environment();
  const contexts = [], pages = [], worlds = [], transports = [];
  for (const trial of [1, 2]) {
    const actual = await state.runtime.clonePeer(1, [{ seat: 1, token: "actual-" + trial }], 42 + trial);
    const counter = await state.runtime.clonePeer(1, [{ seat: 1, token: "control-" + trial }], 42 + trial, true);
    contexts.push(actual.context, counter.context); pages.push(actual.page, counter.page); worlds.push(actual.worldName, counter.worldName); transports.push(actual.transport, counter.transport);
    assert.notEqual(actual.transport, counter.transport);
    assert.notEqual(actual.transport.origin, counter.transport.origin);
    assert.equal((await actual.context.cookies())[0].value, "actual-" + trial);
    assert.equal((await counter.context.cookies())[0].value, "control-" + trial);
    assert.equal(actual.context.browserID, 1);
    assert.equal(counter.context.browserID, 1);
    await Promise.all([state.runtime.dispose(actual), state.runtime.dispose(counter)]);
  }
  assert.equal(new Set(contexts).size, 2);
  assert.equal(new Set(transports).size, 2);
  assert.equal(new Set(pages).size, 4);
  assert.equal(new Set(worlds).size, 4);
  assert.ok(pages.every(page => page.closed));
  assert.ok(contexts.every(context => context.cookieJar.size === 0 && context.pageList.length === 0));
  assert.ok(transports.every(transport => transport.closed === false && transport.resets.length >= 2));
  await state.runtime.closeContexts();
  assert.ok(contexts.every((context) => context.closed));
  assert.ok(state.trace.proxies.every((transport) => transport.closed));
  assert.equal(state.allPeers.size, 0);
});

for (const players of [2, 3, 4]) {
  test("setup retains all " + players + " seats and closes source contexts after freezing the base", async () => {
    const state = environment(players);
    const result = await state.runtime.setup("normal");
    assert.equal(result.peers.length, players);
    assert.deepEqual(Array.from(result.peers, (item) => item.seat), Array.from({ length: players }, (_, seat) => seat));
    assert.deepEqual(Array.from(result.peers, (item) => item.context.browserID), Array.from({ length: players }, (_, seat) => seat % 2));
    assert.equal(state.trace.api.find((entry) => entry.path === "rooms").options.data.capacity, players);
    const frozen = state.trace.events.findIndex((entry) => entry.type === "freeze");
    assert.ok(frozen >= 0);
    assert.equal(state.trace.events[frozen].openPages, players);
    const closed = state.trace.events.findIndex(entry => entry.type === "source-close");
    assert.ok(closed > frozen);
    assert.equal(state.trace.events[closed].openPages, players);
    assert.ok(state.trace.events.every((entry, index) => entry.type !== "page-close" || index > closed));
    assert.ok(state.trace.events.every((entry, index) => entry.type !== "page-close" || index > frozen));
    for (const item of result.peers) {
      assert.equal(item.page.closed, true);
      assert.equal(item.context.closed, true);
      assert.equal(item.context.pageList.length, 0);
      assert.equal(item.transport.closed, true);
    }
    const pagesBefore = state.trace.events.filter((entry) => entry.type === "page-create").length;
    await assert.rejects(state.runtime.api(result.peers[0], "state"));
    assert.equal(state.trace.events.filter((entry) => entry.type === "page-create").length, pagesBefore);
    await Promise.all(result.peers.map((item) => state.runtime.dispose(item)));
    assert.ok(result.peers.every((item) => item.context.closed && item.transport.closed));
    assert.equal(state.allPeers.size, 0);
  });
}

async function scheduleReplay(failures = new Map(), selectedCase, options = {}) {
  const loopStart = source.indexOf('\ntry {\n  for (const name of selectedCase?');
  const loopEnd = source.indexOf('\n} catch (error) {', loopStart);
  assert.ok(loopStart >= 0 && loopEnd > loopStart);
  const helperStart = source.indexOf("async function trialPair(");
  const gateStart = source.indexOf("let prepareGate =");
  const gateEnd = source.indexOf("\nasync function peer(", gateStart);
  assert.ok(gateStart >= 0 && gateEnd > gateStart);
  const helper = (helperStart >= 0 ? source.slice(gateStart, gateEnd) + "\n" + source.slice(helperStart, loopStart) : "");
  const events = [], calls = [], continuous = [], closed = [], preparation = [], discarded = [], checkpoints = [], progress = [];
  let active = 0, maximum = 0, prepareActive = 0, maxPrepareActive = 0, failure;
  const invoke = async (...args) => {
    const [, name, seat, index, negative = false, phase = 0] = args;
    const call = { name, seat, index, negative, phase };
    calls.push(call);
    if (args[6]) args[6].claimed = true;
    events.push({ type: "begin", ...call });
    active++;
    maximum = Math.max(maximum, active);
    try {
      if (options.onTrial) await options.onTrial(call);
      else await new Promise((resolve) => setImmediate(resolve));
      const error = failures.get([name, seat, index, negative, phase].join(":"));
      if (error) throw error;
      return { accepted: true, ...call };
    } finally {
      active--;
      events.push({ type: "end", ...call });
    }
  };
  const realm = {
    selectedCase, activeCase: "normal", trial: invoke, peerContexts: { assertHealthy() {} },
    async prepareTrial(room, name, seat, index, negative = false, phaseUS = 0) {
      prepareActive++;
      maxPrepareActive = Math.max(maxPrepareActive, prepareActive);
      const entry = { room, name, seat, index, negative, phaseUS, claimed: false };
      preparation.push({ room, name, seat, index, negative, phaseUS });
      try {
        await Promise.resolve();
        const error = failures.get(["prepare", name, seat, index, negative, phaseUS].join(":"));
        if (error) throw error;
        return entry;
      } finally {
        prepareActive--;
      }
    },
    async discardPrepared(item) { if (item && !item.claimed) discarded.push(item); },
    async setup(name) { return { peers: [{ name, seat: 0 }, { name, seat: 1 }], room: name + "-room" }; },
    async command(peers, seat, room, type) { closed.push({ room, type }); },
    async dispose() {},
    async continuous(room, name, positive, negative) { continuous.push(plain({ room, name, positive, negative })); },
    console: { log(value) { progress.push(JSON.parse(value)); } },
    async writeReport() { checkpoints.push(realm.activeCase); },
  };
  try {
    await runInNewContext("(async () => {" + helper + source.slice(loopStart + "\ntry {".length, loopEnd) + "})()", realm);
  } catch (error) { failure = error; }
  return { events, calls, continuous, closed, preparation, discarded, checkpoints, progress, maximum, maxPrepareActive, failure, invoke, helper };
}

test("causal seat trials serialize preparation while measuring both seats concurrently across all fixed inputs", async () => {
  const replay = await scheduleReplay(new Map(), undefined);
  assert.equal(replay.failure, undefined);
  assert.equal(replay.maxPrepareActive, 1);
  assert.equal(replay.maximum, 2);
  assert.equal(replay.calls.length, 3 * (30 + 3) * 2);
  assert.equal(replay.continuous.length, 3);
  assert.equal(replay.preparation.length, replay.calls.length);
  assert.equal(replay.discarded.length, 0);
  assert.deepEqual(replay.checkpoints, ["normal", "delayed", "mixed", "mixed"]);
  for (const name of ["normal", "delayed", "mixed"]) {
    for (const seat of [0, 1]) {
      const expected = [];
      for (let index = 0; index < 30; index++) expected.push({ name, seat, index, negative: false, phase: 0 });
      for (const phase of [0, 5000, 10000]) expected.push({ name, seat, index: phase / 5000, negative: true, phase });
      assert.deepEqual(replay.calls.filter(row => row.name === name && row.seat === seat), expected);
    }
    const continuous = replay.continuous.find(row => row.name === name);
    assert.deepEqual(continuous.positive.map(row => row.length), [30, 30]);
    assert.deepEqual(continuous.negative.map(row => row.length), [3, 3]);
    assert.deepEqual(replay.progress.filter(row => row.scenario === name && row.completedPairs !== undefined).map(row => row.completedPairs), [5, 10, 15, 20, 25, 30]);
  }
});

test("pipelined seat loops advance a fast seat without waiting on a slow seat while keeping preparation serialized", async () => {
  let releaseSlow;
  const slowGate = new Promise(resolve => { releaseSlow = resolve; });
  let fastSecondStarted = false;
  const replay = await scheduleReplay(new Map(), "mixed", {
    async onTrial(call) {
      if (call.seat === 1 && call.index === 0 && !call.negative) {
        await slowGate;
        return;
      }
      if (call.seat === 0 && call.index === 1 && !call.negative) {
        fastSecondStarted = true;
        releaseSlow();
      }
      await Promise.resolve();
    },
  });
  assert.equal(replay.failure, undefined);
  assert.equal(fastSecondStarted, true);
  assert.equal(replay.maxPrepareActive, 1);
  assert.equal(replay.maximum, 2);
});

for (const mode of ["first", "second", "both", "second-partial", "first-partial", "prepare-first"]) {
  test("failed seat scheduling retains both outcomes and original partial priority: " + mode, async () => {
    const first = Error("controlled-first"), second = Error("controlled-second");
    if (mode === "first-partial") first.partialCase = { seat: 0 };
    if (mode === "second-partial") second.partialCase = { seat: 1 };
    const failures = new Map();
    if (mode === "prepare-first") failures.set("prepare:normal:0:0:false:0", first);
    else {
      if (mode !== "second") failures.set("normal:0:0:false:0", first);
      if (mode !== "first") failures.set("normal:1:0:false:0", second);
    }
    const replay = await scheduleReplay(failures, "normal");
    assert.equal(replay.maxPrepareActive, 1);
    assert.equal(replay.failure, mode === "second" || mode === "second-partial" ? second : first);
    assert.equal(replay.continuous.length, 0);
    assert.deepEqual(replay.closed, [{ room: "normal-room", type: "close" }]);
    assert.ok(replay.calls.length <= 3);
    assert.ok(replay.calls.every(row => row.index <= 1));
  });
}

test("parallel measured seats return both original rejection objects without added retries", async () => {
  const first = Error("first-native-failure"), second = Error("second-native-failure");
  first.nativeAttempted = true;
  second.partialCase = { original: true };
  const replay = await scheduleReplay();
  assert.ok(replay.helper, "bounded pair helper is required");
  const calls = [];
  const pair = runInNewContext(replay.helper + ";trialPair;", {
    async prepareTrial(room, name, seat, index, negative, phaseUS) { return { room, name, seat, index, negative, phaseUS, claimed: false }; },
    async discardPrepared() {},
    console: { log() {} },
    async trial(...args) {
      args[6].claimed = true;
      calls.push(args);
      await new Promise(resolve => setImmediate(resolve));
      throw args[2] ? second : first;
    },
  });
  const outcomes = await pair("room", "mixed", [[], []], [[], []]);
  assert.equal(outcomes.length, 2);
  assert.deepEqual(Array.from(outcomes, row => row.status), ["rejected", "rejected"]);
  assert.equal(outcomes[0].reason, first);
  assert.equal(outcomes[1].reason, second);
  assert.deepEqual(calls.map(args => args.slice(1, 6)), [["mixed", 0, 0, false, 0], ["mixed", 1, 0, false, 0]]);
});


test("source cleanup waits for successful base capture and close acknowledgement before closing pages", async () => {
  let releaseBase, releaseClose;
  const baseGate = new Promise(resolve => { releaseBase = resolve; });
  const closeGate = new Promise(resolve => { releaseClose = resolve; });
  const state = environment(2, undefined, { baseGate, closeGate });
  const setup = state.runtime.setup("normal");
  for (let turn = 0; turn < 250 && !state.trace.events.some(row => row.type === "freeze"); turn++) await Promise.resolve();
  assert.ok(state.trace.events.some(row => row.type === "freeze"));
  assert.ok(!state.trace.events.some(row => ["source-close", "page-close"].includes(row.type)));
  releaseBase();
  for (let turn = 0; turn < 250 && !state.trace.events.some(row => row.type === "source-close"); turn++) await Promise.resolve();
  assert.ok(state.trace.events.some(row => row.type === "source-close"));
  assert.ok(!state.trace.events.some(row => row.type === "page-close"));
  releaseClose();
  const result = await setup;
  const kinds = state.trace.events.map(row => row.type);
  assert.ok(kinds.indexOf("freeze") < kinds.indexOf("source-close"));
  assert.ok(kinds.indexOf("source-close") < kinds.indexOf("page-close"));
  await Promise.all(result.peers.map(item => state.runtime.dispose(item)));
});

test("failed base capture preserves the source and does not prematurely close pages", async () => {
  const failure = Error("controlled-base-capture-failure");
  const state = environment(2, undefined, { baseError: failure });
  await assert.rejects(() => state.runtime.setup("normal"), error => error === failure);
  assert.ok(!state.trace.events.some(row => ["source-close", "page-close"].includes(row.type)));
  assert.equal(state.trace.api.filter(row => row.path.startsWith("rooms/") && row.options.data?.type === "close").length, 0);
  await Promise.all([...state.allPeers].map(item => state.runtime.dispose(item)));
});

test("source close failure is preserved and cannot proceed into trials", async () => {
  const failure = Error("controlled-source-close-failure");
  const state = environment(2, undefined, { closeError: failure });
  await assert.rejects(() => state.runtime.setup("normal"), error => error === failure);
  assert.ok(state.trace.events.some(row => row.type === "freeze"));
  assert.equal(state.trace.events.filter(row => row.type === "source-close").length, 1);
  assert.ok(!state.trace.events.some(row => row.type === "page-close"));
  await Promise.all([...state.allPeers].map(item => state.runtime.dispose(item)));
});

function pausedPreparation(failure) {
  const start = source.indexOf("async function discardPrepared(");
  const end = source.indexOf("async function trialPair(", start);
  assert.ok(start >= 0 && end > start);
  const trace = [], leases = [];
  let next = 0;
  const error = Error("controlled-paused-preparation");
  const realm = {
    manifest: { cloneURL: "/clone" }, spec: { seed: 42 },
    async control(path, body, method) { trace.push({ type: "control", path, method }); return { trial: "trial-" + ++next, sessions: [{ seat: 0 }], controlSessions: [{ seat: 0 }] }; },
    async clonePeer(seat, sessions, seed, counter = false) {
      trace.push({ type: "clone", counter, seed });
      if (failure === "peer" && counter) throw error;
      const peer = { id: ++next, counter, disposed: false }; leases.push(peer); return peer;
    },
    async mode(peer) { trace.push({ type: "mode", id: peer.id }); if (failure === "mode" && peer.counter) throw error; },
    async dispose(peer) { peer.disposed = true; trace.push({ type: "dispose", id: peer.id }); },
  };
  const runtime = runInNewContext(source.slice(start, end) + ";({prepareTrial,discardPrepared});", realm);
  return { runtime, trace, leases, error };
}

test("paired preparation keeps fresh sessions and never releases or advances the held worlds", async () => {
  const state = pausedPreparation();
  const first = await state.runtime.prepareTrial("room", "mixed", 0, 2, true, 5000);
  const second = await state.runtime.prepareTrial("room", "mixed", 0, 3, false, 0);
  assert.notEqual(first.actual, second.actual);
  assert.notEqual(first.counter, second.counter);
  assert.notEqual(first.receipt.trial, second.receipt.trial);
  assert.deepEqual(plain([first.room, first.name, first.seat, first.index, first.negative, first.phaseUS, first.claimed]), ["room", "mixed", 0, 2, true, 5000, false]);
  assert.ok(state.trace.every(row => row.type !== "control" || !row.path.endsWith("/release")));
  await state.runtime.discardPrepared(first);
  await state.runtime.discardPrepared(first);
  await state.runtime.discardPrepared(second);
  assert.ok(state.leases.every(peer => peer.disposed));
  assert.equal(state.trace.filter(row => row.type === "dispose").length, 4);
  assert.equal(state.trace.filter(row => row.method === "DELETE").length, 2);
});

for (const failure of ["peer", "mode"]) {
  test("failed paused preparation retains the original error and closes all created peers: " + failure, async () => {
    const state = pausedPreparation(failure);
    await assert.rejects(state.runtime.prepareTrial("room", "normal", 0, 0, false, 0), error => error === state.error);
    assert.ok(state.leases.every(peer => peer.disposed));
    assert.equal(state.trace.filter(row => row.method === "DELETE").length, 1);
    assert.ok(state.trace.every(row => !row.path?.endsWith("/release")));
  });
}

test("missing clone authentication cannot leak its fresh context or proxy", async () => {
  const state = environment();
  await assert.rejects(state.runtime.clonePeer(0, [], 42));
  assert.equal(state.allPeers.size, 0);
  assert.ok(state.trace.contexts.every(context => context.closed));
  assert.ok(state.trace.proxies.every(transport => transport.closed));
});

test("context shutdown failure still closes its private transport", async () => {
  const error=Error("controlled-context-close");const state=environment(2,undefined,{contextCloseError:error});
  const item=await state.runtime.peer(0,42);
  await assert.rejects(state.runtime.dispose(item),reason=>reason===error);
  assert.equal(state.allPeers.size,0);assert.equal(item.transport.closed,true);
});


test("a concurrent duplicate lease closes only its new proxy and preserves the active role", async () => {
 const state=environment();
 const first=await state.runtime.clonePeer(0,[{seat:0,token:"first"}],42);
 await assert.rejects(state.runtime.clonePeer(0,[{seat:0,token:"second"}],43));
 assert.equal(first.page.closed,false);
 assert.ok(state.trace.proxies.filter(value=>value!==first.transport).every(value=>value.closed));
 await state.runtime.dispose(first);await state.runtime.closeContexts();
});

for(const phase of ["pageCreateError","pageScriptError"]) {
 test("construction failure closes context and transport before a peer can escape: "+phase,async()=>{
  const error=Error("controlled-"+phase);const state=environment(2,undefined,{[phase]:error});
  await assert.rejects(state.runtime.clonePeer(0,[{seat:0,token:"first"}],42),value=>value===error);
  assert.equal(state.allPeers.size,0);
  assert.ok(state.trace.contexts.every(value=>value.closed));
  assert.ok(state.trace.proxies.every(value=>value.closed));
  await state.runtime.closeContexts();
 });
}

test("retired page and socket callbacks cannot alter the reused role or retired telemetry",async()=>{
 const state=environment();const first=await state.runtime.clonePeer(0,[{seat:0,token:"first"}],42);
 const handlers=new Map();const socket={url:()=>first.transport.origin+"/api/ws",on:(name,callback)=>handlers.set(name,callback)};
 first.page.listeners.get("websocket")(socket);
 const lateError=first.page.listeners.get("pageerror"),lateRequest=first.page.listeners.get("request");
 await state.runtime.dispose(first);
 const second=await state.runtime.clonePeer(0,[{seat:0,token:"second"}],43);
 const before=JSON.stringify({errors:first.errors,world:first.world,bytes:first.wireBytes,sync:first.syncStarted});
 lateError({message:"retired error"});
 lateRequest({url:()=>first.transport.origin+"/api/rooms/old/sync"});
 handlers.get("framesent")({payload:JSON.stringify({type:"input",nonce:"old"})});
 handlers.get("framereceived")({payload:JSON.stringify({type:"state",state:{room:{game:{data:{frame:9}}}}})});
 assert.equal(JSON.stringify({errors:first.errors,world:first.world,bytes:first.wireBytes,sync:first.syncStarted}),before);
 assert.equal(second.world,-1);assert.equal(second.sent.size,0);assert.equal(second.syncStarted,0);assert.equal(second.errors.length,0);
 await state.runtime.dispose(second);await state.runtime.closeContexts();
});

test("websocket world updates push via CDP only when world tracking is enabled", async () => {
 const state = environment();
 const item = await state.runtime.peer(0, 42);
 try {
  item.contextID = 77;
  const handlers = new Map();
  item.page.listeners.get("websocket")({ url: () => item.transport.origin + "/api/ws", on: (name, callback) => handlers.set(name, callback) });
  handlers.get("framereceived")({ payload: JSON.stringify({ type: "game", game: { data: { frame: 10 } } }) });
  assert.equal(item.world, 0);
  assert.equal(state.trace.cdp.filter(row => row.method === "Runtime.evaluate").length, 0);
  item.trackWorld = true;
  handlers.get("framereceived")({ payload: JSON.stringify({ type: "game", game: { data: { frame: 11 } } }) });
  assert.equal(state.trace.cdp.filter(row => row.method === "Runtime.evaluate").length, 1);
 } finally { await state.runtime.dispose(item); }
});

test("concurrent clonePeer calls serialize initial page creation and release gate on failure", async () => {
  let activeCreates = 0, maxCreates = 0;
  const createOrder = [];
  const state = environment();
  const baseOpen = state.trace;
  let releaseFirst;
  const firstGate = new Promise(resolve => { releaseFirst = resolve; });
  const orig = extract("function conditions(", "async function inspect(") + extract("async function mode(", "async function gesture(") + extract("async function clonePeer(", "async function trialOnce(");
  let serial = 0;
  const next = () => ++serial;
  const allPeers = new Set();
  let shouldFail = false;
  const browsers = [0, 1].map(browserID => ({
    browserID,
    async newContext() {
      const pages = [];
      return {
        browserID, pages: () => [...pages], serviceWorkers: () => [],
        async clearCookies() {}, async clearPermissions() {},
        async addCookies(cookies) {
          activeCreates++;
          maxCreates = Math.max(maxCreates, activeCreates);
          createOrder.push({ token: cookies[0].value, event: "start", activeCreates });
          try {
            if (shouldFail) throw Error("controlled-boot-failure");
            if (cookies[0].value === "a") await firstGate;
          } finally {
            activeCreates--;
            createOrder.push({ token: cookies[0].value, event: "end", activeCreates });
          }
        },
        async newPage() {
          const page = { id: next(), closed: false, async addInitScript() {}, on() {}, async close() { page.closed = true; const i = pages.indexOf(page); if (i >= 0) pages.splice(i, 1); } };
          pages.push(page);
          return page;
        },
        async newCDPSession() { return { async send() { return {}; } }; },
        async close() {},
      };
    },
  }));
  const realm = {
    assert, URL, Buffer, manifest: { source: "s", identity: "i" }, browsers, allPeers, epochMS: 0,
    process: { env: {} }, console: { error() {} },
    spec: { players: 2, seed: 42, canvas: "canvas", region: {}, responseRegion: {}, inputs: [{ key: "ArrowRight", touch: "button" }] },
    nonce: () => String(next()).padStart(32, "0"), nowUS: () => next(), observer() {}, worldValue: () => 0,
    async proxy() { return { origin: "http://127.0.0.1:" + (41000 + next()), set() {}, reset() {}, async close() {} }; },
    async open() {},
  };
  const runtime = runInNewContext(diagnostic + orig + ";({clonePeer,dispose,acquireBoot,closeContexts:()=>peerContexts.close()})", realm);
  const p1 = runtime.clonePeer(0, [{ seat: 0, token: "a" }], 1, false);
  const p2 = runtime.clonePeer(0, [{ seat: 0, token: "b" }], 1, true);
  for (let i = 0; i < 40 && createOrder.length === 0; i++) await new Promise(resolve => setImmediate(resolve));
  assert.equal(createOrder.length, 1);
  assert.equal(maxCreates, 1);
  releaseFirst();
  const [a, b] = await Promise.all([p1, p2]);
  assert.equal(maxCreates, 1);
  assert.equal(createOrder.length, 4);
  await Promise.all([runtime.dispose(a), runtime.dispose(b)]);
  shouldFail = true;
  await assert.rejects(() => runtime.clonePeer(0, [{ seat: 0, token: "c" }], 2, false), /controlled-boot-failure/);
  const releaseAfterError = await runtime.acquireBoot();
  releaseAfterError();
  await runtime.closeContexts();
  assert.ok(baseOpen);
});
