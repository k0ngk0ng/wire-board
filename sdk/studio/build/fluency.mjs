import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { createServer, connect } from "node:net";
import { resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

const manifestPath = process.env.STUDIO_FLUENCY_MANIFEST;
const outputPath = resolve(process.env.STUDIO_FLUENCY_OUTPUT ?? "");
const scratch = resolve(process.env.TMPDIR ?? "");
assert.ok(manifestPath && outputPath.startsWith(scratch + sep));
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const target = new URL(process.env.STUDIO_FLUENCY_ORIGIN);
assert.equal(target.protocol, "http:");
assert.equal(target.hostname, "127.0.0.1");
assert.equal(target.pathname, "/");
assert.ok(!target.username && !target.password && !target.search && !target.hash);
const spec = manifest.scenario;
assert.ok(spec && spec.players >= 2 && spec.players <= 4);
const { chromium } = await import(process.env.STUDIO_FLUENCY_PLAYWRIGHT ?? "/kit/node_modules/playwright-core/index.mjs");
const epochMS = Date.now();
const startedNS = process.hrtime.bigint();
const nowUS = () => Number((process.hrtime.bigint() - startedNS) / 1000n);
const digest = value => createHash("sha256").update(value).digest("hex");
const nonce = () => randomBytes(16).toString("hex");
const diagnosticNonce = process.env.STUDIO_FLUENCY_DIAGNOSTIC_NONCE;
const diagnosticsEnabled = typeof diagnosticNonce === "string" && /^[a-f0-9]{32}$/.test(diagnosticNonce);
const diagnosticFailures = new WeakMap();
const inputReadyFailures = new WeakMap();
const diagnosticKind = error => String(error).match(/\bfluency\.(browser|ready|capture|clone|platform|canvas|causal|input|readiness|samples)\b/)?.[0] ?? "unknown";
function emitDiagnostic(value) {
  if (diagnosticsEnabled) console.error("studio.fluency.diagnostic " + JSON.stringify({ ...value, revision: 1, nonce: diagnosticNonce }));
}
const pointerValue = (object, pointer) => {
  let current = object;
  for (const part of pointer.slice(1).split("/")) current = current?.[part.replaceAll("~1", "/").replaceAll("~0", "~")];
  return current;
};
const worldValue = object => {
  const current = pointerValue(object, spec.progress);
  return Number.isSafeInteger(current) && current >= 0 ? current : undefined;
};
const launched = await Promise.allSettled(Array.from({ length: 2 }, () => chromium.launch({ headless: true, executablePath: process.env.STUDIO_FLUENCY_CHROME, args: ["--disable-background-networking", "--disable-crash-reporter", "--mute-audio"] })));
const browsers = launched.filter(value => value.status === "fulfilled").map(value => value.value);
if (launched.some(value => value.status === "rejected")) {
  await Promise.allSettled(browsers.map(browser => browser.close()));
  emitDiagnostic({ stage: "failure", scenario: "normal", source: manifest.source, identity: manifest.identity, kind: "fluency.browser" });
  throw Error("fluency.browser independent browser processes could not initialize: " + String(launched.find(value => value.status === "rejected").reason).slice(0, 1024));
}
const allPeers = new Set();
const cases = [];
const selectedCase=process.env.STUDIO_FLUENCY_CASE;
if(selectedCase&&!(["normal","delayed","mixed"].includes(selectedCase)))throw Error("fluency.coverage unknown requested fixed case");
let activeCase = "normal";
const writeReport = async () => {
  const report = { revision: 1, source: manifest.source, identity: manifest.identity, toolchain: manifest.toolchain, scenario: manifest.scenarioDigest, seed: spec.seed, samples: digest(JSON.stringify(cases)), cases };
  const encoded = JSON.stringify(report);
  if (Buffer.byteLength(encoded) > 8 << 20) throw Error("fluency.samples report exceeds8MiB");
  await writeFile(outputPath, encoded);
};

async function diagnosticSnapshot(item, supplied) {
  if (!diagnosticsEnabled || !item) return undefined;
  const [child, top] = await Promise.allSettled([
    supplied ? Promise.resolve(supplied) : inspect(item, "globalThis.__studioFluencyCapture.diagnostic()"),
    item.page.evaluate(epoch => {
      const value = window.studioFluency;
      const out = { atUS: Math.round((performance.timeOrigin + performance.now() - epoch) * 1000) };
      if (value) {
        for (const key of ["ready", "busy", "paused", "connected", "loading"]) if (typeof value[key] === "boolean") out[key] = value[key];
        if (Number.isSafeInteger(value.inputWindow)) out.inputWindow = value.inputWindow;
        const socket = value.socket;
        if (socket && typeof socket === "object" && !Array.isArray(socket)) {
          out.socket = {};
          for (const key of ["opened", "closed"]) if (Number.isSafeInteger(socket[key]) && socket[key] >= 0 && socket[key] <= 2147483647) out.socket[key] = socket[key];
          if (Number.isSafeInteger(socket.atMS) && socket.atMS >= 0) out.socket.atUS = Math.round((performance.timeOrigin + socket.atMS - epoch) * 1000);
          if (Number.isSafeInteger(socket.code) && socket.code >= 0 && socket.code <= 4999) out.socket.code = socket.code;
          if (["message", "onerror", "remote-close"].includes(socket.reason)) out.socket.reason = socket.reason;
          if (socket.reason === "message" && ["state", "game", "network", "ack", "unknown"].includes(socket.packet)) out.socket.packet = socket.packet;
        }
      }
      return out;
    }, epochMS),
  ]);
  const state = child.status === "fulfilled" && child.value ? child.value : {};
  if (top.status === "fulfilled") { state.top = top.value; item.diagnosticTops ??= []; item.diagnosticTops.push(top.value); if (item.diagnosticTops.length > 8) item.diagnosticTops.shift(); }
  state.role = { seat: item.seat, counter: item.counter, mobile: item.mobile };
  state.browser = item.seat % browsers.length;
  state.world = item.world;
  state.transportTouchActive = item.touchActive;
  state.proxy = item.proxy;
  if (item.pairProbe) state.probe = item.pairProbe;
  state.sampledAtUS = nowUS();
  state.host = { ...state.host, queueAtUS: state.sampledAtUS, pendingSync: item.syncPending.size, syncStarted: item.syncStarted, syncCompleted: item.syncCompleted, syncFailed: item.syncFailed, inFlight: item.sent.size };
  return state;
}
function recordDiagnostic(stage, trail, actual, control) {
  const row = { stage, scenario: trail.scenario, seat: trail.seat, trial: trail.trial, index: trail.index, negative: trail.negative, source: manifest.source, identity: manifest.identity };
  if (actual) row.actual = actual;
  if (control) row.control = control;
  trail.rows.push(row);
  return row;
}
function stageDiagnostic(stage, trail, actual, counter, supplied) {
  if (!diagnosticsEnabled) return;
  const row = recordDiagnostic(stage, trail);
  trail.pending.push(Promise.allSettled([
    stage === "ready" ? actual?.readyDiagnostic : diagnosticSnapshot(actual, supplied?.[0]),
    stage === "ready" ? counter?.readyDiagnostic : diagnosticSnapshot(counter, supplied?.[1]),
  ]).then(values => {
    for (const [index, side] of ["actual", "control"].entries()) if (values[index].status === "fulfilled" && values[index].value) row[side] = values[index].value;
  }));
}

async function proxy(seed) {
  let delay = 0, jitter = 0, serial = Number(seed) >>> 0;
  const sockets = new Set();
  const server = createServer(client => {
    const remote = connect({ host: target.hostname, port: Number(target.port) });
    sockets.add(client); sockets.add(remote);
    client.setNoDelay(true); remote.setNoDelay(true);
    const channel = (from, to) => {
      let last = 0, queued = 0;
      from.on("data", data => {
        if (!delay) { if (!to.destroyed) to.write(data); return; }
        serial = (Math.imul(serial, 1664525) + 1013904223) >>> 0;
        const extra = jitter ? serial % (2 * jitter + 1) - jitter : 0;
        const at = Math.max(nowUS() + (delay + extra) * 1000, last + 1);
        last = at; queued += data.length;
        if (queued > 4 << 20) { client.destroy(); remote.destroy(); return; }
        setTimeout(() => { queued -= data.length; if (!to.destroyed) to.write(data); }, Math.max(0, Math.ceil((at - nowUS()) / 1000)));
      });
      from.on("end", () => setTimeout(() => { if (!to.destroyed) to.end(); }, delay + jitter));
      from.on("error", () => to.destroy());
      from.on("close", () => sockets.delete(from));
    };
    channel(client, remote); channel(remote, client);
  });
  await new Promise((accept, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", accept); });
  return {
    origin: "http://127.0.0.1:" + server.address().port,
    set(rtt, spread) { delay = Math.floor(rtt / 2); jitter = Math.floor(spread / 2); },
    reset(nextSeed) { delay = 0; jitter = 0; if (nextSeed !== undefined) serial = Number(nextSeed) >>> 0; for (const socket of sockets) socket.destroy(); sockets.clear(); },
    close() { for (const socket of sockets) socket.destroy(); sockets.clear(); return new Promise(accept => server.close(accept)); },
  };
}

function observer(config) {
  if (typeof window !== "undefined" && window === window.top) return;
  const clock = () => Math.round((performance.timeOrigin + performance.now() - config.epochMS) * 1000);
  const rows = { frames: [], world: [], sourceWorld: [], events: [], alerts: [], messages: [], error: "", active: false, trial: false, armed: false, swallow: false, worldFrame: -1, pending: [], bytes: new Map(), sources: new Map(), host: {}, keys: new Set(), pointers: new Map(), observations: [], nativeDiagnostic: undefined };
  const region = (canvas, value) => [Math.floor(canvas.width * value.x / 10000), Math.floor(canvas.height * value.y / 10000), Math.max(1, Math.floor(canvas.width * value.width / 10000)), Math.max(1, Math.floor(canvas.height * value.height / 10000))];
  const hex = bytes => Array.from(bytes, n => n.toString(16).padStart(2, "0")).join("");
  const authorSync = () => {
    const raw = document.querySelector(config.canvas)?.getAttribute?.("data-studio-sync-code");
    const code = Number(raw);
    return typeof raw === "string" && /^[1-9][0-9]?$/.test(raw) && Number.isSafeInteger(code) && code <= 15 ? { authorSyncCode: code } : {};
  };
  const diagnostic = () => ({
    ...authorSync(),
    atUS: clock(), visibility: document.visibilityState, hidden: document.hidden, focused: document.hasFocus(), active: document.activeElement?.tagName,
    controls: config.inputSelectors.map(selector => {
      const node = document.querySelector(selector);
      if (!node) return { present: false };
      const value = { present: true, disabled: node.matches(":disabled") };
      const aria = node.getAttribute("aria-disabled");
      if (aria === "true" || aria === "false") value.ariaDisabled = aria === "true";
      return value;
    }),
    host: { ...rows.host }, pointers: [...rows.pointers.values()].map(value => ({ ...value })), keys: [...rows.keys],
  });
  const pointer = event => {
    if (!config.diagnostics || !event.isTrusted) return;
    if (event.type === "pointerup" || event.type === "pointercancel") rows.pointers.delete(event.pointerId);
    else rows.pointers.set(event.pointerId, { id: event.pointerId, type: event.pointerType, buttons: event.buttons, primary: event.isPrimary });
  };
  for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"]) addEventListener(type, pointer, true);
  new MutationObserver(() => {
    for (const node of document.querySelectorAll('[role="alert"]')) {
      const text = node.textContent?.slice(0, 512);
      if (text && rows.alerts.at(-1)?.text !== text) rows.alerts.push({ atUS: clock(), text });
    }
  }).observe(document, { subtree: true, childList: true, characterData: true });
  addEventListener("message", event => {
    if (event.source !== parent || event.data?.type !== "room") return;
    const packet = event.data, room = packet.room, view = room?.game?.data;
    if (config.diagnostics || config.pairing) {
      const host = { atUS: clock() }, projected = view, seat = room?.seats?.[room.you];
      let frame = { ...room, game: { ...room?.game, data: { view } } };
      if (typeof config.progress === "string") {
        for (const part of config.progress.slice(1).split("/")) frame = frame?.[part.replaceAll("~1", "/").replaceAll("~0", "~")];
        if (Number.isSafeInteger(frame) && frame >= 0) host.frame = frame;
      }
      if (Number.isSafeInteger(room?.version)) host.version = room.version;
      if (Number.isSafeInteger(packet.inputWindow)) host.inputWindow = packet.inputWindow;
      if (Number.isSafeInteger(room?.you)) host.you = room.you;
      for (const [key, value] of [["clockPaused", packet.clock?.paused], ["gamePaused", room?.game?.paused], ["canInput", projected?.canInput], ["autoPlay", seat?.autoPlay], ["spectating", room?.spectating], ["bot", seat?.bot], ["left", seat?.left]]) if (typeof value === "boolean") host[key] = value;
      if (typeof room?.status === "string") host.status = room.status;
      if (room && Object.hasOwn(room, "loading")) host.loading = !!room.loading;
      rows.host = host;
    }
    rows.messages.push({ atUS: clock(), frame: view?.frame, canInput: view?.canInput, inputWindow: packet.inputWindow, paused: packet.clock?.paused, loading: !!room?.loading });
    if (rows.messages.length > 32) rows.messages.shift();
  }, true);
  const native = event => {
    if (!event.isTrusted || event.type === "pointerdown" && event.pointerType !== "touch") return;
    if (config.diagnostics && event.type === "keydown" && config.inputKeys.includes(event.code)) rows.keys.add(event.code);
    if (rows.armed) { const row = { atUS: clock(), kind: event.type === "keydown" ? "keyboard" : "touch", trusted: event.isTrusted, code: event.code, key: event.key, repeat: event.repeat, composing: event.isComposing, target: event.target?.tagName, active: document.activeElement?.tagName, visibility: document.visibilityState, focused: document.hasFocus(), disabled: config.inputSelectors.map(selector => document.querySelector(selector)?.matches(":disabled")), prevented: event.defaultPrevented }; rows.events.push(row); if (config.diagnostics) rows.nativeDiagnostic = { ...diagnostic(), native: { atUS: row.atUS, kind: row.kind, trusted: row.trusted, code: row.code, target: row.target, repeat: row.repeat, composing: row.composing, prevented: row.prevented } }; setTimeout(() => { row.preventedAfter = event.defaultPrevented; }, 0); rows.armed = false; }
    if (rows.swallow) { event.preventDefault(); event.stopImmediatePropagation(); }
  };
  addEventListener("keydown", native, true);
  addEventListener("keyup", event => { if (config.diagnostics && event.isTrusted) rows.keys.delete(event.code); if (rows.swallow) { event.preventDefault(); event.stopImmediatePropagation(); } }, true);
  addEventListener("pointerdown", native, true);
  for (const kind of ["pointermove", "pointerup", "pointercancel", "touchstart", "touchmove", "touchend"]) addEventListener(kind, event => { if (rows.swallow) { event.preventDefault(); event.stopImmediatePropagation(); } }, { capture: true, passive: false });
  let captureEpoch = 0, prevHash = "", prevBytes, prevWidth = 0, prevHeight = 0, cachedCanvas, cachedCtx;
  const cachedInputs = [];
  const samePixels = (a, b) => {
    if (!b || a.byteLength !== b.byteLength) return false;
    const len = a.byteLength;
    const words = len >>> 2;
    if (words > 0 && (a.byteOffset & 3) === 0 && (b.byteOffset & 3) === 0) {
      const ua = new Uint32Array(a.buffer, a.byteOffset, words);
      const ub = new Uint32Array(b.buffer, b.byteOffset, words);
      for (let i = 0; i < words; i++) if (ua[i] !== ub[i]) return false;
      for (let i = words << 2; i < len; i++) if (a[i] !== b[i]) return false;
      return true;
    }
    for (let i = 0; i < len; i++) if (a[i] !== b[i]) return false;
    return true;
  };
  const tick = () => {
    if (rows.active) {
      try {
        let canvas = cachedCanvas;
        if (!canvas || canvas.isConnected !== true) {
          canvas = document.querySelector(config.canvas);
          cachedCanvas = canvas && canvas.isConnected === true ? canvas : undefined;
          cachedCtx = undefined;
        }
        if (canvas instanceof HTMLCanvasElement) {
          const roi = region(canvas, rows.trial ? config.responseRegion : config.region);
          if (rows.trial && (roi[2] > 256 || roi[3] > 256)) throw Error("fluency.causal response ROI exceeds 256 pixels");
          const ctx = cachedCtx ?? canvas.getContext("2d");
          if (cachedCanvas) cachedCtx = ctx;
          const pixels = ctx.getImageData(...roi);
          const atUS = clock();
          let enabled = true;
          for (let i = 0; i < config.inputSelectors.length; i++) {
            let node = cachedInputs[i];
            if (!node || node.isConnected !== true) {
              node = document.querySelector(config.inputSelectors[i]);
              cachedInputs[i] = node && node.isConnected === true ? node : undefined;
            }
            if (!node || node.matches(":disabled") || node.getAttribute("aria-disabled") === "true") { enabled = false; break; }
          }
          const source = { atUS, frame: rows.host.frame, version: rows.host.version, packetAtUS: rows.host.atUS };
          if (config.diagnostics && rows.trial) { rows.observations.push(diagnostic()); if (rows.observations.length > 40) rows.observations.shift(); }
          if (prevHash && prevBytes && roi[2] === prevWidth && roi[3] === prevHeight && samePixels(pixels.data, prevBytes)) {
            rows.frames.push({ atUS, pixel: prevHash, enabled });
            if (rows.trial) rows.sources.set(atUS, { ...source, pixel: prevHash });
            if (rows.trial) rows.bytes.set(atUS, { width: roi[2], height: roi[3], data: prevBytes });
          } else {
            const epoch = captureEpoch;
            const width = roi[2], height = roi[3], data = pixels.data;
            const task = crypto.subtle.digest("SHA-256", data).then(hash => {
              const pixel = hex(new Uint8Array(hash).slice(0, 8));
              if (epoch === captureEpoch) { prevHash = pixel; prevBytes = data; prevWidth = width; prevHeight = height; }
              rows.frames.push({ atUS, pixel, enabled });
              if (rows.trial) rows.sources.set(atUS, { ...source, pixel });
              if (rows.trial) rows.bytes.set(atUS, { width, height, data });
            });
            rows.pending.push(task);
          }
          if (Number.isSafeInteger(rows.worldFrame) && rows.worldFrame >= 0) rows.world.push({ atUS, frame: rows.worldFrame });
          if (Number.isSafeInteger(source.frame) && source.frame >= 0) rows.sourceWorld.push({ atUS, frame: source.frame });
        }
      } catch (error) { rows.error = String(error); }
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
  globalThis.__studioFluencyCapture = {
    start(trial) { captureEpoch++; prevHash = ""; prevBytes = undefined; prevWidth = 0; prevHeight = 0; rows.frames = []; rows.world = []; rows.sourceWorld = []; rows.events = []; rows.pending = []; rows.bytes.clear(); rows.sources.clear(); rows.error = ""; rows.alerts = []; rows.trial = trial; rows.active = true; rows.observations = []; rows.nativeDiagnostic = undefined; return config.diagnostics ? diagnostic() : undefined; },
    diagnostic,
    world(frame) { rows.worldFrame = frame; },
    peek() {
      const frame = rows.frames.reduce((latest, value) => !latest || value.atUS > latest.atUS ? value : latest, undefined);
      const source = frame ? rows.sources.get(frame.atUS) : undefined;
      return { ...diagnostic(), frame: source?.frame, pixel: frame?.pixel, source, controls: config.inputSelectors.map(selector => {
        const node = document.querySelector(selector);
        return node ? { present: true, disabled: node.matches(":disabled"), ariaDisabled: node.getAttribute("aria-disabled") === "true" } : { present: false };
      }) };
    },
    arm(swallow) { rows.armed = true; rows.swallow = swallow; return config.diagnostics ? diagnostic() : undefined; },
    release() { rows.swallow = false; rows.armed = false; },
    async stop() { rows.active = false; const state = config.diagnostics ? diagnostic() : undefined; await Promise.all(rows.pending); rows.frames.sort((a, b) => a.atUS - b.atUS); if (rows.error) throw Error(rows.error); return { frames: rows.frames, world: rows.world, sourceWorld: rows.sourceWorld, events: rows.events, alerts: rows.alerts, messages: rows.messages, diagnostic: state, nativeDiagnostic: rows.nativeDiagnostic, observations: rows.observations }; },
    png(atUS) { const raw = rows.bytes.get(atUS); if (!raw) throw Error("fluency.causal missing original ROI pixels"); const canvas = document.createElement("canvas"); canvas.width = raw.width; canvas.height = raw.height; canvas.getContext("2d").putImageData(new ImageData(raw.data, raw.width, raw.height), 0, 0); return canvas.toDataURL("image/png").slice("data:image/png;base64,".length); },
  };
}

async function api(peer, path, data, expected = 200) {
  const headers = { Origin: peer.transport.origin };
  if (peer.revision) headers["X-Game-Revision"] = peer.revision;
  const response = await peer.context.request.fetch(peer.transport.origin + "/api/" + path, { method: data === undefined ? "GET" : "POST", headers, data, maxRedirects: 0 });
  if (response.status() !== expected) throw Error("fluency.platform " + path + " HTTP " + response.status());
  return response.status() === 204 ? undefined : response.json();
}
async function control(path, data, method = "POST") {
  const url = new URL(path, target.origin);
  assert.equal(url.origin, target.origin);
  const response = await fetch(url, { method, headers: { Authorization: "Bearer " + manifest.controlToken, "Content-Type": "application/json" }, body: data === undefined ? undefined : JSON.stringify(data) });
  if (!response.ok) throw Error("fluency.clone HTTP " + response.status());
  return response.status === 204 ? undefined : response.json();
}
async function command(peers, seat, room, type, extra = {}) {
  const current = (await api(peers[0], "state")).room;
  return api(peers[seat], "rooms/" + room, { type, version: current.version, nonce: nonce(), ...extra });
}
function conditions(name, seat) {
  const slow = name === "delayed" || name === "mixed" && seat === 1;
  return { rttMS: slow ? 150 : 0, jitterMS: slow ? 40 : 0, cpuRate: name === "mixed" && seat === 1 ? 3 : 1 };
}
class PeerContextPool {
  constructor(browsers, createProxy) { this.browsers = browsers; this.createProxy = createProxy; this.entries = new Map(); this.closed = false; this.failure = undefined; }
  assertHealthy() { if (this.failure) throw this.failure; if (this.closed) throw Error("fluency.browser context pool closed"); }
  async acquire(seat, counter, seed = 0) {
    this.assertHealthy();
    if ((seat !== 0 && seat !== 1) || typeof counter !== "boolean") throw Error("fluency.browser invalid context role");
    const key = seat + ":" + Number(counter);
    let entry = this.entries.get(key);
    if (entry && entry.state !== "idle") throw Error("fluency.browser context role already leased");
    if (!entry) {
      entry = { key, state: "opening", context: undefined, transport: undefined, lease: undefined, origins: new Set() };
      this.entries.set(key, entry);
      try {
        entry.context = await this.browsers[seat].newContext({ viewport: seat === 1 ? { width: 844, height: 390 } : { width: 1280, height: 830 }, isMobile: seat === 1, hasTouch: seat === 1, deviceScaleFactor: 1, serviceWorkers: "block" });
        if (this.createProxy) entry.transport = await this.createProxy(seed);
      } catch (error) {
        this.failure ??= error;
        await Promise.allSettled([entry.context?.close(), entry.transport?.close()]);
        this.entries.delete(key);
        throw error;
      }
    } else if (entry.transport) {
      entry.transport.reset(seed);
    }
    const lease = { context: entry.context, transport: entry.transport, entry, origins: new Set(), page: undefined, cdp: undefined };
    entry.state = "preparing"; entry.lease = lease;
    try {
      if (entry.context.pages().length || entry.context.serviceWorkers().length) throw Error("fluency.browser old author world remains active");
      lease.page = await entry.context.newPage();
      if (entry.origins.size) {
        lease.cdp = await entry.context.newCDPSession(lease.page);
        for (const origin of entry.origins) await lease.cdp.send("Storage.clearDataForOrigin", { origin, storageTypes: "appcache,file_systems,indexeddb,local_storage,websql,service_workers,cache_storage,interest_groups,shared_storage,storage_buckets" });
      }
      if (entry.context.pages().length !== 1 || entry.context.serviceWorkers().length) throw Error("fluency.browser unexpected author world during preparation");
      entry.origins.clear(); entry.state = "leased";
      return lease;
    } catch (error) { await this.discard(lease, error).catch(() => {}); throw error; }
  }
  async discard(lease, error) {
    const entry = lease.entry;
    if (this.entries.get(entry.key) !== entry || entry.lease !== lease) throw Error("fluency.browser retired context lease");
    this.failure ??= error ?? Error("fluency.browser context discarded");
    entry.state = "broken";
    try {
      await entry.context.close();
    } finally {
      await entry.transport?.close().catch(() => {});
      this.entries.delete(entry.key);
    }
  }
  async release(lease) {
    const entry = lease.entry;
    if (this.closed || this.entries.get(entry.key) !== entry || entry.lease !== lease || entry.state !== "leased") throw Error("fluency.browser retired context lease");
    entry.state = "cleaning";
    try {
      entry.transport?.reset();
      if (entry.context.pages().length !== 0) throw Error("fluency.browser old author page is still active");
      for (const origin of lease.origins) {
        const url = new URL(origin);
        if (url.origin !== origin || url.protocol !== "http:" || url.hostname !== "127.0.0.1") throw Error("fluency.browser invalid cleanup origin");
      }
      await entry.context.clearCookies();
      await entry.context.clearPermissions();
      if (entry.context.pages().length || entry.context.serviceWorkers().length) throw Error("fluency.browser retired browser state remains active");
      entry.origins = new Set(lease.origins); lease.origins.clear(); entry.lease = undefined; entry.state = "idle";
    } catch (error) { await this.discard(lease, error).catch(() => {}); throw error; }
  }
  async drain() {
    const results = await Promise.allSettled([...this.entries.values()].map(async entry => {
      try {
        await entry.context.close();
      } finally {
        await entry.transport?.close().catch(() => {});
        this.entries.delete(entry.key);
      }
    }));
    const failed = results.find(value => value.status === "rejected");
    if (failed) { this.failure ??= failed.reason; throw failed.reason; }
  }
  async reset() {
    this.assertHealthy();
    if ([...this.entries.values()].some(entry => entry.state !== "idle")) throw Error("fluency.browser context reset while leased");
    await this.drain();
  }
  async close() { this.closed = true; await this.drain(); }
}
const peerContexts = new PeerContextPool(browsers, proxy);
let prepareGate = Promise.resolve();
function serializePrepare(task) {
  const next = prepareGate.then(task, task);
  prepareGate = next.catch(() => {});
  return next;
}
let bootGate = Promise.resolve();
function acquireBoot() {
  let release;
  const current = new Promise(resolve => { release = resolve; });
  const prior = bootGate;
  bootGate = prior.then(() => current, () => current);
  let released = false;
  return prior.then(() => () => {
    if (!released) {
      released = true;
      release();
    }
  });
}

async function peer(seat, seed, counter = false, reusable = false) {
  const mobile = seat === 1;
  let lease, context, transport;
  try {
  if (reusable) {
    lease = await peerContexts.acquire(seat, counter, seed);
    context = lease.context;
    transport = lease.transport;
  } else {
    transport = await proxy(seed);
    context = await browsers[seat % browsers.length].newContext({ viewport: mobile ? { width: 844, height: 390 } : { width: 1280, height: 830 }, isMobile: mobile, hasTouch: mobile, deviceScaleFactor: 1 });
  }
  lease?.origins.add(transport.origin);
  const page = lease ? lease.page : await context.newPage();
  const cdp = lease?.cdp ?? await context.newCDPSession(page);
  const worldName = "studio-fluency-" + nonce();
  await Promise.all([
    page.addInitScript(() => { if (window !== window.top) return; window.__studioFluencyMessages = []; addEventListener("message", event => { if (event.source !== document.querySelector("iframe[data-studio-frame]")?.contentWindow) return; window.__studioFluencyMessages.push({ type: event.data?.type, sequence: event.data?.action?.sequence, request: event.data?.request }); }); }),
    cdp.send("Page.enable"),
    cdp.send("Page.addScriptToEvaluateOnNewDocument", { source: "(" + observer.toString() + ")(" + JSON.stringify({ canvas: spec.canvas, region: spec.region, responseRegion: spec.responseRegions?.length ? spec.responseRegions[seat] : spec.responseRegion, epochMS, inputSelectors: spec.inputs.map(input=>input.touch), inputKeys: spec.inputs.map(input=>input.key), diagnostics: diagnosticsEnabled, pairing: true, progress: spec.progress }) + ")", worldName }),
  ]);
  const item = { seat, mobile, counter, transport, context, page, cdp, lease, worldName, errors: [], syncPending: new Set(), syncStarted: 0, syncTimes: [], syncCompleted: 0, syncFailed: 0, syncBaseline: 0, contextID: undefined, frame: undefined, world: -1, trackWorld: false, sent: new Map(), ack: [], wireBytes: 0, network: [], touchActive: false, disposed: false };
  page.on("request", request => { if (item.disposed) return; const url = new URL(request.url()); if (url.protocol === "http:" || url.protocol === "https:") assert.equal(url.origin, transport.origin, "fluency.network external game request"); const path = url.pathname; if (path.startsWith("/api/rooms/") && path.endsWith("/sync")) { item.syncPending.add(request); item.syncStarted++; item.syncTimes.push(nowUS()); } });
  page.on("requestfinished", request => { if (item.disposed) return; if (item.syncPending.delete(request)) item.syncCompleted++; });
  page.on("requestfailed", request => { if (item.disposed) return; if (item.syncPending.delete(request)) item.syncFailed++; });
  page.on("pageerror", error => { if (!item.disposed) item.errors.push(error.message.slice(0, 240)); });
  page.on("websocket", socket => {
    if (item.disposed) return;
    if (new URL(socket.url()).pathname !== "/api/ws") return;
    socket.on("framesent", ({ payload }) => { if (item.disposed) return; const raw = String(payload); item.wireBytes += Buffer.byteLength(raw); let message; try { message = JSON.parse(raw); } catch { return; } if (message.type === "input") item.sent.set(message.nonce, nowUS()); });
    socket.on("framereceived", ({ payload }) => {
      if (item.disposed) return;
      const raw = String(payload); item.wireBytes += Buffer.byteLength(raw);
      let message; try { message = JSON.parse(raw); } catch { return; }
      if (message.type === "ack" && item.sent.has(message.nonce)) { item.ack.push({ atUS: nowUS(), ackUS: nowUS() - item.sent.get(message.nonce) }); item.sent.delete(message.nonce); }
      const room = message.type === "state" ? message.state?.room : message.type === "game" ? { game: message.game } : undefined;
      if (!room) return;
      const value = worldValue(room);
      if (value === undefined) return;
      item.world = value;
      if (item.trackWorld && item.contextID) item.cdp.send("Runtime.evaluate", { contextId: item.contextID, expression: "globalThis.__studioFluencyCapture?.world(" + value + ")" }).catch(() => {});
    });
  });
  allPeers.add(item);
  return item;
  } catch (error) {
    if (lease) await peerContexts.discard(lease, error).catch(() => {});
    else {
      if (context) await context.close().catch(() => {});
      if (transport) await transport.close().catch(() => {});
    }
    throw error;
  }
}
async function dispose(item) {
  if (item.disposed) return;
  item.disposed = true; allPeers.delete(item);
  if (item.lease) {
    try { await item.page.close(); } catch (error) { await peerContexts.discard(item.lease, error).catch(() => {}); throw error; }
    if (item.failure) await peerContexts.discard(item.lease, item.failure);
    else await peerContexts.release(item.lease);
    return;
  }
  try { await item.context.close(); } finally { await item.transport.close(); }
}
async function inspect(item, expression) {
  const result = await item.cdp.send("Runtime.evaluate", { contextId: item.contextID, expression, returnByValue: true, awaitPromise: true });
  if (result.exceptionDetails) throw Error("fluency.capture isolated observer failed");
  return result.result.value;
}
async function open(item, held = false) {
  await item.page.goto(item.transport.origin, { waitUntil: "domcontentloaded" });
  await item.page.waitForFunction(() => {
    const frame = document.querySelector("iframe[data-studio-frame]");
    const rect = frame?.getBoundingClientRect();
    return !!rect && rect.width > 0 && rect.height > 0;
  }, undefined, { timeout: 15000, polling: "raf" });
  item.frame = undefined;
  const deadline = Date.now() + 8000;
  let frames = item.page.frames().slice(1);
  while (!frames.length && Date.now() < deadline) {
    await sleep(10);
    frames = item.page.frames().slice(1);
  }
  if (frames.length === 1) {
    const visible = await frames[0].locator(spec.canvas).waitFor({ state: "visible", timeout: Math.max(50, deadline - Date.now()) }).then(() => true, () => false);
    if (visible) item.frame = frames[0];
  }
  if (!item.frame) {
    while (Date.now() < deadline) {
      for (const frame of item.page.frames().slice(1)) if (await frame.locator(spec.canvas).isVisible().catch(() => false)) { item.frame = frame; break; }
      if (item.frame) break;
      await sleep(10);
    }
  }
  if (!item.frame) throw Error("fluency.canvas actual StudioFrame canvas not ready");
  await item.page.waitForFunction(held => window.studioFluency?.ready && (held || window.studioFluency?.inputWindow > 0), held, { timeout: 15000, polling: "raf" }).catch(() => { throw Error("fluency.ready actual StudioFrame never enabled input: " + item.errors.slice(0, 2).join(" | ")); });
  const tree = await item.cdp.send("Page.getFrameTree");
  const select = node => node.frame.url === item.frame.url() && node.frame.parentId ? node.frame.id : node.childFrames?.map(select).find(Boolean);
  const frameId = select(tree.frameTree);
  if (!frameId) throw Error("fluency.capture actual game frame missing from isolated world");
  const world = await item.cdp.send("Page.createIsolatedWorld", { frameId, worldName: item.worldName });
  item.contextID = world.executionContextId;
  await inspect(item, "globalThis.__studioFluencyCapture.world(" + item.world + ")");
}
async function mode(item, name, seat) { const value = conditions(name, seat); item.transport.set(value.rttMS, value.jitterMS); await item.cdp.send("Emulation.setCPUThrottlingRate", { rate: value.cpuRate }); item.proxy = value; }
async function gesture(item, input, down, beforeDispatch) {
  if (down) await item.page.bringToFront();
  if (item.mobile) {
    if (!down && !item.touchActive) return;
    if (down && item.touchActive) throw Error("fluency.input overlapping native touch gesture");
    const points = [];
    if (down) { await item.frame.locator(input.touch).scrollIntoViewIfNeeded(); const rect = await item.frame.locator(input.touch).boundingBox(); if (!rect) throw Error("fluency.input native touch target missing"); points.push({ id: 1, x: Math.round(rect.x + rect.width / 2), y: Math.round(rect.y + rect.height / 2) }); }
    if (down && beforeDispatch) await beforeDispatch();
    await item.cdp.send("Input.dispatchTouchEvent", { type: down ? "touchStart" : "touchEnd", touchPoints: points });
    item.touchActive=down;
  } else {
    if (down) { await item.page.locator("iframe[data-studio-frame]").focus(); await item.frame.locator(spec.canvas).focus(); }
    const key = /^Key[A-Z]$/.test(input.key) ? input.key.slice(3).toLowerCase() : input.key;
    if (down) { if (beforeDispatch) await beforeDispatch(); await item.page.keyboard.down(key); } else await item.page.keyboard.up(key);
  }
}
function pairPermit(actual, control, nowUS) {
  const integer = value => Number.isSafeInteger(value) && value >= 0;
  const fresh = value => integer(value) && value <= nowUS && nowUS - value <= 250000;
  if (!integer(nowUS)) return "unknown";
  for (const state of [actual, control]) {
    if (!state) return "unknown";
    if (!fresh(state.atUS) || state.visibility !== "visible" || state.hidden !== false || state.focused !== true) return "dom";
    if (!Array.isArray(state.controls) || !state.controls.length || state.controls.some(value => value.present !== true || value.disabled !== false || value.ariaDisabled !== false)) return "dom";
    if (!state.top || !fresh(state.top.atUS) || state.top.ready !== true || state.top.connected !== true || state.top.loading !== false || !integer(state.top.inputWindow) || state.top.inputWindow === 0) return "top";
    if (!state.host || !fresh(state.host.atUS) || state.host.clockPaused !== false || !integer(state.host.inputWindow) || state.host.inputWindow === 0 || !integer(state.host.frame) || !integer(state.host.version)) return "host";
    if (!integer(state.pendingSync) || state.pendingSync !== 0 || !integer(state.syncFailed) || state.syncFailed !== 0 || !integer(state.recoveryCount) || !integer(state.allowedRecoveries) || state.recoveryCount > state.allowedRecoveries) return "recovery";
    if (!state.source || !fresh(state.source.atUS) || !fresh(state.source.packetAtUS) || !integer(state.source.frame) || !integer(state.source.version) || typeof state.source.pixel !== "string" || !/^[a-f0-9]{16}$/.test(state.source.pixel)) return "source";
    if (state.source.packetAtUS !== state.host.atUS || state.source.frame !== state.host.frame || state.source.version !== state.host.version) return "source";
  }
  if (actual.source.pixel !== control.source.pixel) return "pixel";
}
function pairClock() {
  return Math.max(
    Math.round((performance.timeOrigin + performance.now() - epochMS) * 1000),
    (Date.now() - epochMS + 1) * 1000,
  );
}
function pairInitialization(reason, states) {
  const error = Error("fluency.ready pair initialization failed: " + reason);
  error.pairInitialization = true;
  error.nativeAttempted = false;
  error.pairReason = reason;
  error.pairStates = states;
  return error;
}
async function pairState(item) {
  const [child, top] = await Promise.allSettled([
    inspect(item, "globalThis.__studioFluencyCapture.peek()"),
    item.page.evaluate(({ epoch, room }) => {
      const value = window.studioFluency;
      if (!value || typeof value.roomID !== "string" || value.roomID !== room) return undefined;
      return { atUS: Math.round((performance.timeOrigin + performance.now() - epoch) * 1000), ready: value.ready, connected: value.connected, loading: value.loading, inputWindow: value.inputWindow };
    }, { epoch: epochMS, room: item.expectedRoom }),
  ]);
  if (child.status !== "fulfilled" || top.status !== "fulfilled" || !child.value || !top.value) return undefined;
  return { ...child.value, top: top.value, pendingSync: item.syncPending.size, syncFailed: item.syncFailed, recoveryCount: item.syncStarted, allowedRecoveries: item.syncBaseline + 1 };
}
async function pairProbe(item) {
  if (!item) return;
  const began = nowUS();
  const pending = api(item, "state").then(state => {
    const room = state.room, probe = { atUS: pairClock(), roundTripUS: nowUS() - began };
    if (!room) return probe;
    if (typeof room.id === "string") probe.roomMatches = room.id === item.expectedRoom;
    for (const [key, value] of [["serverNowMS", state.serverNow], ["clockOffsetMS", room.clockOffsetMs], ["version", room.version], ["frame", worldValue(room)]]) if (Number.isSafeInteger(value)) probe[key] = value;
    if (Object.hasOwn(room, "loading")) probe.loading = room.loading !== null && room.loading !== undefined;
    if (typeof room.game?.paused === "boolean") probe.paused = room.game.paused;
    return probe;
  }).catch(() => ({ failed: true }));
  item.pairProbe = await Promise.race([pending, sleep(500).then(() => ({ timedOut: true }))]);
}
function inputReadyFailure(code, side, message, initialFrame, observedFrame) {
  const error = Error(message);
  if (["sync-failed", "sync-repeated", "disabled-after-two-RAF", "timeout"].includes(code) && ["actual", "control"].includes(side)) {
    const metadata = { code, side };
    for (const [key, value] of [["initialFrame", initialFrame], ["observedFrame", observedFrame]]) if (Number.isSafeInteger(value) && value >= 0) metadata[key] = value;
    inputReadyFailures.set(error, metadata);
  }
  return error;
}
async function inputReady(item, input, initialFrame, side) {
  await item.page.bringToFront();
  await item.frame.locator(input.touch).scrollIntoViewIfNeeded();
  for (let attempt=0;attempt<120;attempt++) {
    const ready = await item.frame.locator(input.touch).evaluate(node => !node.matches(":disabled") && node.getAttribute("aria-disabled") !== "true" && document.visibilityState === "visible");
    if (item.syncFailed) throw inputReadyFailure("sync-failed", side, "fluency.ready repeated or failed initial recovery", initialFrame, item.world);
    if (item.syncStarted > item.syncBaseline + 1) throw inputReadyFailure("sync-repeated", side, "fluency.ready repeated or failed initial recovery", initialFrame, item.world);
    if (ready && item.world >= initialFrame + 6 && item.syncPending.size === 0) {
      await item.frame.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      if (item.syncPending.size) { await sleep(10); continue; }
      if (!(await item.frame.locator(input.touch).evaluate(node=>!node.matches(":disabled")&&node.getAttribute("aria-disabled")!=="true"))) {
        await sleep(0);
        if (item.syncPending.size && item.syncStarted === item.syncBaseline + 1) continue;
        throw inputReadyFailure("disabled-after-two-RAF", side, "fluency.ready control became unavailable during initialization", initialFrame, item.world);
      }
      if (diagnosticsEnabled) item.readyDiagnostic = diagnosticSnapshot(item);
      return;
    }
    await sleep(10);
  }
  throw inputReadyFailure("timeout", side, "fluency.ready actual declared control did not finish recovery", initialFrame, item.world);
}
async function clonePeer(seat, sessions, seed, counter = false) {
  const session = sessions.find(value => value.seat === seat);
  if (!session?.token) throw Error("fluency.clone independent seat session missing");
  const releaseBoot = await acquireBoot();
  let item;
  try {
    try {
      item = await peer(seat, seed, counter, true);
      await item.context.addCookies([{ name: "wb_session", value: session.token, url: item.transport.origin, httpOnly: true, sameSite: "Lax" }]);
    } finally {
      releaseBoot();
    }
    await open(item, true);
    return item;
  } catch (error) {
    if (item) {
      item.failure = error;
      await Promise.allSettled([dispose(item)]);
    }
    throw error;
  }
}
async function trialOnce(sourceRoom, name, seat, index, negative = false, phaseUS = 0, prepared) {
  const staged = prepared && !prepared.claimed ? prepared : undefined;
  if (staged && (staged.room !== sourceRoom || staged.name !== name || staged.seat !== seat || staged.index !== index || staged.negative !== negative || staged.phaseUS !== phaseUS)) throw Error("fluency.clone prepared scope mismatch");
  const receipt = staged ? staged.receipt : await control(manifest.cloneURL, { room: sourceRoom, seat, otherAutomated: true });
  assert.match(receipt.trial, /^[a-f0-9]{64}$/);
  assert.equal(receipt.state, receipt.controlState);
  assert.ok(Number.isSafeInteger(receipt.frame) && receipt.frame >= 0);
  assert.ok(Number.isSafeInteger(receipt.controlFrame) && receipt.controlFrame >= 0);
  assert.equal(receipt.frame, receipt.controlFrame);
  assert.deepEqual(receipt.automated, Array.from({ length: spec.players }, (_, actor) => actor !== seat));
  let actual, counter;
  let nativeAttempted = false;
  const trail = { scenario: name, seat, trial: receipt.trial, index, negative, rows: [], pending: [] };
  if (staged) staged.claimed = true;
  try {
    const runPrepare = typeof serializePrepare === "function" ? serializePrepare : task => task();
    [actual, counter] = staged ? [staged.actual, staged.counter] : await runPrepare(async () => {
      const peers = await Promise.allSettled([clonePeer(seat, receipt.sessions, spec.seed + index), clonePeer(seat, receipt.controlSessions, spec.seed + index, true)]);
      const opened = peers.map(value => value.status === "fulfilled" ? value.value : undefined);
      const failure = peers.find(value => value.status === "rejected");
      if (failure) {
        await Promise.allSettled(opened.map(value => value && dispose(value)));
        throw failure.reason;
      }
      await Promise.all([mode(opened[0], name, seat), mode(opened[1], name, seat)]);
      return opened;
    });
    actual.expectedRoom = receipt.room;
    counter.expectedRoom = receipt.controlRoom;
    actual.syncBaseline=actual.syncStarted;counter.syncBaseline=counter.syncStarted;
    await control(manifest.cloneURL + "/" + receipt.trial + "/release");
    const input = spec.inputs[index % spec.inputs.length];
    await Promise.all([inputReady(actual,input,receipt.frame,"actual"),inputReady(counter,input,receipt.frame,"control")]);
    stageDiagnostic("ready", trail, actual, counter);
    const started = await Promise.all([inspect(actual, "globalThis.__studioFluencyCapture.start(true)"), inspect(counter, "globalThis.__studioFluencyCapture.start(true)")]);
    stageDiagnostic("capture-start", trail, actual, counter, started);
    await sleep(20);
    let aligned = false;
    let pairStates;
    let pairReason = "unknown";
    const alignmentStarted = pairClock();
    for (let attempt = 0; attempt < 40; attempt++) {
      pairStates = await Promise.all([pairState(actual), pairState(counter)]);
      pairReason = pairPermit(pairStates[0], pairStates[1], pairClock());
      if (!pairReason && pairStates.every(state => state.source.frame >= receipt.frame + 6) && pairClock() - alignmentStarted <= 200000) { aligned = true; break; }
      if (!pairReason) pairReason = "source";
      if (pairClock() - alignmentStarted > 200000) break;
      await sleep(5);
    }
    if (!aligned) throw pairInitialization(pairReason, pairStates);
    if (phaseUS) await sleep(Math.ceil(phaseUS / 1000));
    await inspect(actual, "globalThis.__studioFluencyCapture.arm(" + negative + ")");
    await gesture(actual, input, true, async () => {
      let states, reason = "unknown", permitted = false;
      for (let attempt = 0; attempt < 40; attempt++) {
        states = await Promise.all([pairState(actual), pairState(counter)]);
        reason = pairPermit(states[0], states[1], pairClock());
        if (!reason && states.every(state => state.source.frame >= receipt.frame + 6) && pairClock() - alignmentStarted <= 200000) { permitted = true; break; }
        if (!reason) reason = "source";
        if (pairClock() - alignmentStarted > 200000) break;
        await sleep(5);
      }
      if (!permitted) throw pairInitialization(reason, states);
      if (diagnosticsEnabled) {
        const row = recordDiagnostic("aligned-before-native", trail, states[0], states[1]);
        row.pair = [states[0].source.frame, states[1].source.frame, states[0].source.version, states[1].source.version, states[0].source.packetAtUS, states[1].source.packetAtUS];
      }
      nativeAttempted = true;
    });
    await sleep(120);
    await gesture(actual, input, false);
    await sleep(230);
    const [a, b] = await Promise.all([inspect(actual, "globalThis.__studioFluencyCapture.stop()"), inspect(counter, "globalThis.__studioFluencyCapture.stop()")]);
    if (diagnosticsEnabled) {
      const at = a.nativeDiagnostic?.native?.atUS;
      const controlState = Number.isSafeInteger(at) ? b.observations?.filter(state => state.atUS <= at).at(-1) : undefined;
      const priorTop = item => item.diagnosticTops?.filter(value => value.atUS <= at).sort((left, right) => left.atUS - right.atUS).at(-1);
      recordDiagnostic("native", trail,
        a.nativeDiagnostic ? { ...a.nativeDiagnostic, top: priorTop(actual), role: { seat, mobile: actual.mobile, counter: false }, browser: seat % browsers.length, proxy: actual.proxy } : undefined,
        controlState ? { ...controlState, top: priorTop(counter), role: { seat, mobile: counter.mobile, counter: true }, browser: seat % browsers.length, proxy: counter.proxy } : undefined);
    }
    stageDiagnostic("stop", trail, actual, counter, [a.diagnostic, b.diagnostic]);
    const event = a.events[0];
    if (!event?.trusted) throw Error("fluency.input native gesture not observed");
    const at = event.atUS;
    const before = a.frames.filter(frame => frame.atUS <= at).at(-1);
    const controlBefore = b.frames.filter(frame => frame.atUS <= at).at(-1);
    if (!before || !controlBefore || before.pixel !== controlBefore.pixel) throw Error("fluency.causal cloned before ROI pixels differ");
    const crop = rows => { const first = rows.filter(row => row.atUS <= at).at(-1); const after = rows.filter(row => row.atUS > at && row.atUS < at + 300000); const end = rows.find(row => row.atUS >= at + 300000); if (!first || !end) throw Error("fluency.causal missing complete300ms window"); return [first, ...after, end]; };
    const frames = crop(a.frames), controls = crop(b.frames);
    const changed = frames.find(row => row.atUS >= at && row.pixel !== before.pixel);
    const invalidResponse = negative && changed || !negative && !changed;
    if (invalidResponse) {
      const top = await actual.page.evaluate(() => { const d = window.studioFluency; return { connected: d?.connected, inputWindow: d?.inputWindow, ready: d?.ready, loading: d?.loading, error: d?.error, messages: window.__studioFluencyMessages?.slice(-12) }; });
      const child = await actual.frame.evaluate(selector => ({ visibility: document.visibilityState, focused: document.hasFocus(), active: document.activeElement?.tagName, text: document.body.innerText.slice(0, 300), canvas: document.querySelector(selector)?.getAttribute("aria-label"), disabled: Array.from(document.querySelectorAll("button"), node => node.disabled) }), spec.canvas);
      const current = await api(actual, "state");
      const view = current.room?.game?.data?.view ?? current.room?.game?.data;
      console.log(JSON.stringify({ scenario: name, seat, index, negative, phaseUS, native: event, alerts: a.alerts, authorityMessages: a.messages, top, child, world: [a.world[0], a.world.at(-1)], controlWorld: [b.world[0], b.world.at(-1)], actualPixels: [...new Set(frames.map(row => row.pixel))], controlPixels: [...new Set(controls.map(row => row.pixel))], ack: actual.ack.slice(-3), visibleState: { frame: view?.frame, sequence: view?.sequence, applied: view?.applied, canInput: view?.canInput, finished: view?.finished } }));

    }
    const worlds = [crop(a.sourceWorld), crop(b.sourceWorld)];
    const png = async (item, frame) => inspect(item, "globalThis.__studioFluencyCapture.png(" + frame.atUS + ")");
    const [beforePNG, controlPNG, afterPNG, controlAfterPNG] = await Promise.all([png(actual, before), png(counter, controlBefore), png(actual, changed ?? before), png(counter, controls.at(-1))]);
    const trialFrames = rows => rows.map(row => ({ atUS: row.atUS, pixel: row.pixel, enabled: row.enabled }));
    const trialWorld = rows => rows.map(row => ({ atUS: row.atUS, frame: row.frame }));
    const recoveryAudit = (item, raw, cropped) => {
      const times = item.syncTimes.slice(item.syncBaseline);
      return { initial: times.filter(time => time < raw[0].atUS), active: times.filter(time => time >= raw[0].atUS && time <= cropped.at(-1).atUS) };
    };
    const actualAudit = recoveryAudit(actual, a.frames, frames), controlAudit = recoveryAudit(counter, b.frames, controls);
    const result = {
      atUS: at, pixelUS: changed ? changed.atUS : -1, before: before.pixel, kind: event.kind, trusted: event.trusted, phaseUS,
      trial: { id: receipt.trial, state: receipt.state, controlState: receipt.controlState, initialFrame: receipt.frame, controlInitialFrame: receipt.controlFrame, automated: receipt.automated, watchUS: 300000, before: beforePNG, controlBefore: controlPNG, after: afterPNG, controlAfter: controlAfterPNG, frames: trialFrames(frames), control: trialFrames(controls), world: trialWorld(worlds[0]), controlWorld: trialWorld(worlds[1]), initialRecoveries: actualAudit.initial, recoveries: actualAudit.active, controlInitialRecoveries: controlAudit.initial, controlRecoveries: controlAudit.active },
    };
    let failure;
    if (frames.some(row => row.enabled !== true) || controls.some(row => row.enabled !== true)) failure = "fluency.readiness native trial control became unavailable";
    else if (actualAudit.active.length || controlAudit.active.length) failure = "fluency.readiness native trial recovered during observation";
    else if (controls.some(row => row.pixel !== before.pixel)) failure = "fluency.causal control ROI changed without local input";
    else if (invalidResponse) failure = negative ? "fluency.causal swallowed gesture falsely appeared responsive" : "fluency.input local input produced no attributable response";
    else if (worlds.some(rows => rows[0].frame < receipt.frame || rows.at(-1).frame <= rows[0].frame)) failure = "fluency.causal cloned world did not advance from its bound origin";
    if (failure) {
      const error = Error(failure), condition = conditions(name, seat);
      error.partialCase = { name, seat, touch: actual.mobile, rttMS: condition.rttMS, jitterMS: condition.jitterMS, cpuRate: condition.cpuRate, width: actual.mobile ? 844 : 1280, height: actual.mobile ? 390 : 830, startUS: result.trial.frames[0].atUS, endUS: result.trial.frames.at(-1).atUS, frames: result.trial.frames, events: negative ? [] : [result], negative: negative ? [result] : [], world: result.trial.world, network: [], initialRecoveries: [], recoveries: [] };
      throw error;
    }
    return result;
  } catch (error) {
    const readiness = inputReadyFailures.get(error);
    if (error && typeof error === "object") {
      try { error.nativeAttempted = nativeAttempted; } catch {}
      if (error.nativeAttempted !== nativeAttempted) {
        const original = error;
        error = Error(typeof original.message === "string" ? original.message : String(original), { cause: original });
        for (const key of ["pairInitialization", "pairReason", "pairStates", "partialCase"]) if (Object.hasOwn(original, key)) error[key] = original[key];
        error.nativeAttempted = nativeAttempted;
        if (readiness) inputReadyFailures.set(error, readiness);
      }
    }
    if (readiness) await Promise.allSettled([pairProbe(actual), pairProbe(counter)]);
    if (error?.pairInitialization === true && !nativeAttempted) {
      await Promise.allSettled([actual && inspect(actual, "globalThis.__studioFluencyCapture.stop()"), counter && inspect(counter, "globalThis.__studioFluencyCapture.stop()")]);
      await Promise.allSettled([pairProbe(actual), pairProbe(counter)]);
      if (diagnosticsEnabled) {
        const row = recordDiagnostic("failure", trail,
          { ...error.pairStates?.[0], probe: actual?.pairProbe },
          { ...error.pairStates?.[1], probe: counter?.pairProbe });
        row.initialization = true;
        row.reason = error.pairReason;
      }
    } else stageDiagnostic("failure", trail, actual, counter);
    if (diagnosticsEnabled && readiness) {
      const row = trail.rows.at(-1);
      row.readyCode = readiness.code;
      row.readySide = readiness.side;
      for (const [key, field] of [["initialFrame", "readyInitialFrame"], ["observedFrame", "readyObservedFrame"]]) if (Object.hasOwn(readiness, key)) row[field] = readiness[key];
    }
    await Promise.race([Promise.allSettled(trail.pending), sleep(100)]);
    for (const row of trail.rows) row.kind = diagnosticKind(error);
    if (error && typeof error === "object") diagnosticFailures.set(error, trail.rows);
    throw error;
  } finally {
    await Promise.allSettled([actual && dispose(actual), counter && dispose(counter)]);
    await control(manifest.cloneURL + "/" + receipt.trial, undefined, "DELETE");
  }
}
async function trial(...args) {
  for (let attempt = 0; attempt < 3; attempt++) {
    try { return await trialOnce(...args); } catch (error) {
      const retryable = error && typeof error === "object" && error.pairInitialization === true && error.nativeAttempted === false && !error.partialCase;
      if (!retryable || attempt === 2) throw error;
      console.log(JSON.stringify({ trialRetry: attempt + 1, reason: "paired observation alignment" }));
    }
  }
}
async function setup(name) {
  await peerContexts.reset();
  const peers = [];
  let room;
  for (let seat = 0; seat < spec.players; seat++) {
    const item = await peer(seat, spec.seed + seat);
    peers.push(item);
    await api(item, "register", { name: "Fluency" + nonce().slice(0, 10), password: nonce(), invite: manifest.invite });
    await api(item, "library/purchase", { games: [manifest.gameId] });
    const content = await api(item, "games/" + manifest.gameId + "/content");
    assert.equal(content.build, manifest.source);
    item.revision = content.revision;
    if (seat === 0) room = (await api(item, "rooms", { name: "可信流畅度", kind: manifest.gameId, capacity: spec.players, options: spec.options ?? {} }, 201)).id;
    else await command(peers, seat, room, "join");
  }
  for (const step of spec.setup ?? []) await command(peers, step.seat, room, step.type, { action: step.value });
  for (const item of peers) await command(peers, item.seat, room, "ready");
  await command(peers, 0, room, "start");
  await Promise.all(peers.map(open));
  await Promise.all(peers.map(item => mode(item, name, item.seat)));
  for (let attempt = 0; attempt < 60; attempt++) {
    const state = await api(peers[0], "state");
    const view = state.room?.game?.data?.view ?? state.room?.game?.data;
    if (spec.readyPath ? pointerValue(state.room, spec.readyPath) === true : view?.canInput !== false) break;
    if (attempt === 59) throw Error("fluency.setup game never enabled real input");
    await sleep(50);
  }
  await control(manifest.baseURL, { room });
  await command(peers, 0, room, "close");
  await Promise.all(peers.map(item => dispose(item)));
  return { peers, room };
}
async function continuous(sourceRoom, name, positive, negative) {
  const receipt = await control(manifest.cloneURL, { room: sourceRoom });
  const measured = await Promise.all([clonePeer(0, receipt.sessions, spec.seed + 1000), clonePeer(1, receipt.sessions, spec.seed + 1001)]);
  let polling=false,probes=[],failure,logs;
  try {
    await Promise.all(measured.map(item=>mode(item,name,item.seat)));
    for(const item of measured)item.syncBaseline=item.syncStarted;
    await control(manifest.cloneURL+"/"+receipt.trial+"/release",{control:false});
    await Promise.all(measured.map(item=>inputReady(item,spec.inputs[0],receipt.frame,"actual")));
    for(const item of measured){item.network=[];item.ack=[];item.wireBytes=0;item.trackWorld=true;await inspect(item,"globalThis.__studioFluencyCapture.world("+item.world+")");await inspect(item,"globalThis.__studioFluencyCapture.start(false)")}
    polling=true;
    probes=measured.map(async item=>{
      while(polling){
        const at=nowUS();
        const response=await item.context.request.get(item.transport.origin+"/healthz?fluency="+nonce());
        if(!response.ok())throw Error("fluency.network independent roundtrip probe failed");
        const end=nowUS();
        item.network.push({atUS:end,rttUS:end-at,ackUS:item.ack.at(-1)?.ackUS??0,bytes:Math.max(1,item.wireBytes)});item.wireBytes=0;
        await sleep(600);
      }
    }).map(promise=>promise.catch(error=>{failure??=error;polling=false}));
    const began=nowUS();let index=0;
    try {
      while(nowUS()-began<10300000){
        if(failure)throw failure;
        const input=spec.inputs[index++%spec.inputs.length];
        await Promise.all(measured.map(item=>gesture(item,input,true)));
        await sleep(310);
        await Promise.all(measured.map(item=>gesture(item,input,false)));
        await sleep(15);
      }
    }catch(error){failure??=error}
    finally{
      polling=false;await Promise.allSettled(probes);
      await Promise.allSettled(measured.map(item=>gesture(item,spec.inputs[0],false)));
      logs=await Promise.all(measured.map(item=>inspect(item,"globalThis.__studioFluencyCapture.stop()")));
    }
    for(let seat=0;seat<2;seat++){
      const item=measured[seat],log=logs[seat],condition=conditions(name,seat);
      const startUS=log.frames[0]?.atUS??0,endUS=log.frames.at(-1)?.atUS??0;
      const inside=row=>row.atUS>=startUS&&row.atUS<=endUS;
      cases.push({name,seat,touch:item.mobile,rttMS:condition.rttMS,jitterMS:condition.jitterMS,cpuRate:condition.cpuRate,width:item.mobile?844:1280,height:item.mobile?390:830,startUS,endUS,frames:log.frames,events:positive[seat],negative:negative[seat],world:log.world.filter(inside),network:item.network.filter(inside),initialRecoveries:item.syncTimes.slice(item.syncBaseline).filter(at=>at<startUS),recoveries:item.syncTimes.filter(at=>at>=startUS&&at<=endUS)});
    }
    if(failure)throw failure;
  }finally{
    polling=false;await Promise.allSettled(probes);
    await Promise.allSettled(measured.map(dispose));
    await control(manifest.cloneURL+"/"+receipt.trial,undefined,"DELETE");
  }
}

async function discardPrepared(item) {
  if (!item || item.claimed || item.finished) return;
  item.finished = true;
  await Promise.allSettled([item.actual && dispose(item.actual), item.counter && dispose(item.counter)]);
  if (item.receipt) await control(manifest.cloneURL + "/" + item.receipt.trial, undefined, "DELETE");
}
async function prepareTrial(room, name, seat, index, negative = false, phaseUS = 0) {
  const item = { room, name, seat, index, negative, phaseUS, claimed: false };
  try {
    item.receipt = await control(manifest.cloneURL, { room, seat, otherAutomated: true });
    const peers = await Promise.allSettled([clonePeer(seat, item.receipt.sessions, spec.seed + index), clonePeer(seat, item.receipt.controlSessions, spec.seed + index, true)]);
    [item.actual, item.counter] = peers.map(value => value.status === "fulfilled" ? value.value : undefined);
    const failure = peers.find(value => value.status === "rejected");
    if (failure) throw failure.reason;
    await Promise.all([mode(item.actual, name, seat), mode(item.counter, name, seat)]);
    return item;
  } catch (error) {
    await Promise.allSettled([discardPrepared(item)]);
    throw error;
  }
}
async function trialPair(room, name, positive, negative) {
  let failed = false;
  const completed = Array(30).fill(0);
  const execute = async (seat, index, isNegative, phaseUS) => {
    if (failed) return;
    let prepared;
    try {
      prepared = await serializePrepare(() => failed ? undefined : prepareTrial(room, name, seat, index, isNegative, phaseUS));
      if (!prepared || failed) return;
      return await trial(room, name, seat, index, isNegative, phaseUS, prepared);
    } catch (error) {
      failed = true;
      throw error;
    } finally {
      if (prepared) await discardPrepared(prepared);
    }
  };
  const runSeat = async (seat) => {
    for (let index = 0; index < 30; index++) {
      const result = await execute(seat, index, false, 0);
      if (failed) return;
      positive[seat].push(result);
      completed[index]++;
      if (completed[index] === 2 && (index + 1) % 5 === 0) console.log(JSON.stringify({ scenario: name, completedPairs: index + 1 }));
    }
    for (const phase of [0, 5000, 10000]) {
      const result = await execute(seat, phase / 5000, true, phase);
      if (failed) return;
      negative[seat].push(result);
    }
  };
  return await Promise.allSettled([0, 1].map(runSeat));
}
try {
  for (const name of selectedCase?[selectedCase]:["normal", "delayed", "mixed"]) {
    activeCase = name;
    const { peers, room } = await setup(name);
    console.log(JSON.stringify({ scenario: name, stage: "held-base-ready" }));
    try {
      const positive = [[], []], negative = [[], []];
      const outcomes = await trialPair(room, name, positive, negative);
      const failures = outcomes.filter(value => value.status === "rejected");
      if (failures.length) throw (failures.find(value => value.reason.partialCase) ?? failures[0]).reason;
      await continuous(room, name, positive, negative);
      peerContexts.assertHealthy();
      console.log(JSON.stringify({ scenario: name, trials: positive[0].length + positive[1].length, guardTrials: negative[0].length + negative[1].length, complete: true }));
      await writeReport();
    } finally {
      if (!peers[0]?.disposed) await command(peers, 0, room, "close").catch(() => {});
      await Promise.allSettled(peers.map(dispose));
    }
  }
  await writeReport();
} catch (error) {
  const readiness = inputReadyFailures.get(error);
  for (const row of diagnosticFailures.get(error) ?? [{ stage: "failure", scenario: activeCase, source: manifest.source, identity: manifest.identity, kind: diagnosticKind(error), ...(readiness ? { readyCode: readiness.code, readySide: readiness.side, ...(Number.isSafeInteger(readiness.initialFrame) && readiness.initialFrame >= 0 ? { readyInitialFrame: readiness.initialFrame } : {}), ...(Number.isSafeInteger(readiness.observedFrame) && readiness.observedFrame >= 0 ? { readyObservedFrame: readiness.observedFrame } : {}) } : {}) }]) emitDiagnostic(row);
  if (error.partialCase) cases.push(error.partialCase);
  await writeReport();
  console.error(JSON.stringify({ scenario: activeCase, failure: String(error), completedRows: cases.length }));
  process.exitCode = 1;
} finally {
  await Promise.allSettled([...allPeers].map(item => dispose(item)));
  try { await peerContexts.close(); } catch {
    console.error(JSON.stringify({ scenario: activeCase, failure: "fluency.browser context shutdown failed", completedRows: cases.length }));
    process.exitCode = 1;
  }
  await Promise.allSettled(browsers.map(browser => browser.close()));
}
