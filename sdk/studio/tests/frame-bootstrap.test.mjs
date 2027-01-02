import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtempSync, readdirSync, rmSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "../../../web/node_modules/typescript/lib/typescript.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const frameSource = readFileSync(new URL("../build/frame.tsx", import.meta.url), "utf8");
const studioFrameSource = readFileSync(new URL("../../../web/src/game-api/studio-frame.tsx", import.meta.url), "utf8");
const frameHostSource = readFileSync(new URL("../../../web/src/studio/frame-host.ts", import.meta.url), "utf8");
const builderSource = readFileSync(new URL("../../../internal/studio/builder.go", import.meta.url), "utf8");

function loadDecoder() {
  const start = frameSource.indexOf("function decodeRuntimeProgram(");
  const end = frameSource.indexOf("const ruleReady =", start);
  assert.ok(start >= 0 && end > start, "frame.tsx must expose decodeRuntimeProgram");
  const compiled = ts.transpileModule(frameSource.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  return runInNewContext(compiled + ";decodeRuntimeProgram;", { Uint8Array, Error, atob });
}

test("frame runtime decoder accepts zero-copy Uint8Array and base64 strings while rejecting invalid payloads", () => {
  const decode = loadDecoder();
  assert.equal(decode(null), null);
  assert.equal(decode(undefined), null);
  const direct = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
  assert.equal(decode({ program: direct }), direct);
  const fromBase64 = decode({ program: Buffer.from(direct).toString("base64") });
  assert.ok(fromBase64 instanceof Uint8Array);
  assert.deepEqual([...fromBase64], [...direct]);
  for (const invalid of [
    "bad",
    {},
    { program: new Uint8Array(0) },
    { program: new Uint8Array((16 << 20) + 1) },
    { program: "" },
    { program: "AA ==\n" },
    { program: "A".repeat(22369625) },
    { program: 123 },
  ]) {
    assert.throws(() => decode(invalid), /浏览器规则内容无效/);
  }
});

test("Shell passes runtime via one-shot global without DOM JSON serialization and advertises binary handoff", () => {
  const match = builderSource.match(/boot := `([^`]+)`/);
  assert.ok(match);
  const boot = match[1];
  assert.ok(boot.includes("__studioRuntime"));
  assert.ok(boot.includes("binary:true"));
  assert.ok(!boot.includes('getElementById("runtime").textContent=JSON.stringify'));
  assert.ok(frameSource.includes("__studioRuntime"));
  assert.ok(frameSource.includes("delete "));
  assert.ok(frameHostSource.includes("data.binary === true"));
  assert.ok(studioFrameSource.includes("attachStudioFrame"));
});

test("materialize-fluency emits hashed immutable js/css assets with gzip siblings", () => {
  const parent = join(root, ".local/kakutou/latency/tmp");
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, "materialize-test-"));
  try {
    const run = spawnSync("node", [join(root, "sdk/studio/materialize-fluency.mjs"), dir], {
      cwd: root,
      encoding: "utf8",
      timeout: 30000,
    });
    assert.equal(run.status, 0, run.stderr);
    const html = readFileSync(join(dir, "index.html"), "utf8");
    const assetDir = join(dir, "assets");
    const files = readdirSync(assetDir).sort();
    const js = files.find((name) => /^fluency-entry-[A-Za-z0-9_-]{8,}\.js$/.test(name));
    const css = files.find((name) => /^fluency-entry-[A-Za-z0-9_-]{8,}\.css$/.test(name));
    assert.ok(js, "expected hashed js asset in " + JSON.stringify(files));
    assert.ok(files.includes(js + ".gz"), "expected gzipped js asset");
    assert.ok(html.includes('src="/assets/' + js + '"'));
    if (css) {
      assert.ok(files.includes(css + ".gz"), "expected gzipped css asset");
      assert.ok(html.includes('href="/assets/' + css + '"'));
    } else {
      assert.ok(!html.includes("fluency-entry.css"));
    }
    assert.match(html, /name="joyverse-fluency-build" content="[a-f0-9]{64}"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("desktop-store readObject skips creating an empty IndexedDB when the library database does not exist", async () => {
  const storeSource = readFileSync(new URL("../../../web/src/game-api/desktop-store.ts", import.meta.url), "utf8");
  const start = storeSource.indexOf("let database:");
  const end = storeSource.indexOf("export function storeObject(", start);
  assert.ok(start >= 0 && end > start);
  const compiled = ts.transpileModule(
    storeSource.slice(start, end).replaceAll("export ", ""),
    { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None } },
  ).outputText;
  let openCalls = 0;
  let present = false;
  const mockDB = {
    transaction() {
      const tx = {
        oncomplete: null,
        onabort: null,
        objectStore() {
          return {
            get(key) {
              const req = { result: "stored:" + key };
              queueMicrotask(() => tx.oncomplete?.());
              return req;
            },
          };
        },
      };
      return tx;
    },
  };
  const indexedDB = {
    async databases() {
      return present ? [{ name: "joyverse-game-library" }] : [];
    },
    open() {
      openCalls++;
      const req = { result: mockDB, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => req.onsuccess?.());
      return req;
    },
  };
  const readObject = runInNewContext(compiled + ";readObject;", { indexedDB, Promise, Error, queueMicrotask });
  assert.equal(await readObject("missing"), undefined);
  assert.equal(openCalls, 0);
  present = true;
  assert.equal(await readObject("found"), "stored:found");
  assert.equal(openCalls, 1);
});

test("readPublication defers background caching and cancels it on abort without blocking load", async () => {
  const start = frameHostSource.indexOf("export async function readPublication(");
  const end = frameHostSource.indexOf("export function canPlayFrame(", start);
  assert.ok(start >= 0 && end > start);
  const compiled = ts.transpileModule(frameHostSource.slice(start, end).replace("export ", ""), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  const payload = JSON.stringify({ assets: {}, style: "", board: "ok" });
  const bytes = Buffer.from(payload, "utf8");
  const digest = "a".repeat(64);
  const hashBuffer = await crypto.subtle.digest("SHA-256", bytes);
  const sha256 = Array.from(new Uint8Array(hashBuffer), (b) => b.toString(16).padStart(2, "0")).join("");
  let stored = 0;
  const timers = [];
  const readPublication = runInNewContext(compiled + ";readPublication;", {
    Error,
    Number,
    Array,
    Uint8Array,
    JSON,
    TextDecoder,
    Blob,
    crypto,
    requiresLibrary: () => false,
    objectKey: (file) => file.path,
    readObject: async () => undefined,
    storeObject: async () => { stored++; },
    setTimeout(fn, delay) {
      const entry = { fn, delay, cleared: false };
      timers.push(entry);
      return entry;
    },
    clearTimeout(entry) {
      if (entry) entry.cleared = true;
    },
    fetch: async () => ({
      ok: true,
      headers: { get: (name) => (name === "Content-Type" ? "application/json" : null) },
      arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    }),
  });
  const firstController = new AbortController();
  const parsed = await readPublication(digest, sha256, bytes.byteLength, firstController.signal);
  assert.equal(parsed.board, "ok");
  assert.equal(stored, 0);
  assert.equal(timers.length, 1);
  assert.ok(timers[0].delay >= 1000);
  firstController.abort();
  assert.equal(timers[0].cleared, true);
  if (!timers[0].cleared) timers[0].fn();
  assert.equal(stored, 0);
  const secondController = new AbortController();
  await readPublication(digest, sha256, bytes.byteLength, secondController.signal);
  assert.equal(timers.length, 2);
  assert.equal(timers[1].cleared, false);
  timers[1].fn();
  assert.equal(stored, 1);
});

test("StudioFrame starts readPublication in parallel with iframe shell load and FluencyEntry opens WebSocket in parallel with /state", () => {
  const attachStart = frameHostSource.indexOf("export function attachStudioFrame(");
  assert.ok(attachStart >= 0);
  const attachBody = frameHostSource.slice(attachStart);
  const prefetchAt = attachBody.indexOf("readPublication(");
  const receiveAt = attachBody.indexOf('data.type === "receive-project"');
  assert.ok(prefetchAt >= 0 && receiveAt > prefetchAt, "readPublication must begin in attachStudioFrame before receive-project");
  assert.ok(studioFrameSource.includes("attachStudioFrame(frame, latest.current)"));
  const entrySource = readFileSync(new URL("../build/fluency-entry.tsx", import.meta.url), "utf8");
  assert.ok(!entrySource.includes("if (!state?.user.id) return;"), "WebSocket should connect in parallel with /state");
  assert.ok(entrySource.includes('new URLSearchParams(location.search).has("room")'));
});

test("decodeRuntimeProgram and decodeBase64Program use fast Uint8Array.fromBase64 without regex and reject whitespace", () => {
  const fromBase64 = (value, opts) => {
    assert.equal(opts?.alphabet, "base64");
    assert.equal(opts?.lastChunkHandling, "strict");
    const cleaned = value.replace(/[ \t\n\r\f]/g, "");
    if (!cleaned || cleaned.length % 4 !== 0 || /[^A-Za-z0-9+/=]/.test(cleaned) || /=[^=]/.test(cleaned)) {
      throw new SyntaxError("invalid base64");
    }
    return new Uint8Array(Buffer.from(cleaned, "base64"));
  };
  const MockUint8Array = class extends Uint8Array {
    static fromBase64 = fromBase64;
  };
  const loadFast = (src, startTok, endTok, fnName) => {
    const start = src.indexOf(startTok);
    const end = src.indexOf(endTok, start);
    assert.ok(start >= 0 && end > start);
    const compiled = ts.transpileModule(src.slice(start, end), {
      compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
    }).outputText;
    return runInNewContext(compiled + ";" + fnName + ";", {
      Uint8Array: MockUint8Array,
      Error,
      atob() { throw Error("atob should not run when fromBase64 is available"); },
    });
  };
  const decodeFrame = loadFast(frameSource, "function decodeRuntimeProgram(", "const ruleReady =", "decodeRuntimeProgram");
  const decodeHost = loadFast(frameHostSource.replace("export function decodeBase64Program(", "function decodeBase64Program("), "function decodeBase64Program(", "export async function readPublication(", "decodeBase64Program");
  const sample = Buffer.from([0, 97, 115, 109, 1, 0, 0, 0]).toString("base64");
  assert.deepEqual([...decodeFrame({ program: sample })], [0, 97, 115, 109, 1, 0, 0, 0]);
  assert.deepEqual([...decodeHost(sample)], [0, 97, 115, 109, 1, 0, 0, 0]);
  for (const bad of ["", "AA ==\n", "AA\t==", "AA\r==", "AA\f==", "AA ==", "A===", "AQ!D", "A".repeat(22369625)]) {
    assert.throws(() => decodeFrame({ program: bad }), /浏览器规则内容无效/);
    assert.equal(decodeHost(bad), undefined);
  }
  const hostBody = frameHostSource.slice(frameHostSource.indexOf("export function decodeBase64Program("), frameHostSource.indexOf("export async function readPublication("));
  const frameBody = frameSource.slice(frameSource.indexOf("function decodeRuntimeProgram("), frameSource.indexOf("const ruleReady ="));
  assert.ok(hostBody.indexOf("fromBase64") < hostBody.indexOf("/^[A-Za-z0-9+/]+={0,2}$/"));
  assert.ok(frameBody.indexOf("fromBase64") < frameBody.indexOf("/^[A-Za-z0-9+/]+={0,2}$/"));
});

test("fluency-entry omits GameAudio bundle bloat and frame.tsx lazily instantiates GameAudio", () => {
  const entrySource = readFileSync(new URL("../build/fluency-entry.tsx", import.meta.url), "utf8");
  assert.ok(!entrySource.includes("web/src/audio"), "fluency-entry must not import GameAudio");
  const parent = join(root, ".local/kakutou/latency/tmp");
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, "materialize-size-"));
  try {
    const run = spawnSync("node", [join(root, "sdk/studio/materialize-fluency.mjs"), dir], {
      cwd: root,
      encoding: "utf8",
      timeout: 30000,
    });
    assert.equal(run.status, 0, run.stderr);
    const assetDir = join(dir, "assets");
    const js = readdirSync(assetDir).find((name) => /^fluency-entry-[A-Za-z0-9_-]{8,}\.js$/.test(name));
    const code = readFileSync(join(assetDir, js), "utf8");
    assert.ok(Buffer.byteLength(code) < 260000, "fluency-entry bundle too large: " + Buffer.byteLength(code));
    assert.ok(!code.includes("createMediaStreamDestination"), "audio engine leaked into fluency-entry bundle");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  assert.ok(!frameSource.includes("const engine = new GameAudio("), "frame.tsx must lazily construct GameAudio only when sound is enabled");
});

test("frame.tsx uses slim studio audio without unused streaming engines and clears bridge globals", () => {
  assert.ok(frameSource.includes("./web/src/studio/audio"), "frame.tsx should import slim studio audio");
  assert.ok(!frameSource.includes("./web/src/audio\""), "frame.tsx must not bundle full web/src/audio");
  assert.ok(frameSource.includes("delete hostGlobal.studioClientBuf") || frameSource.includes("delete browser.studioClientBuf"), "frame.tsx must remove fast buffer global after capture");
  assert.ok(!frameSource.includes("const engine = new StudioAudio("), "frame.tsx must lazily construct StudioAudio");
});

test("fluency-entry uses shared frame host without bundling React and Shell supports binary board transfer", () => {
  const entrySource = readFileSync(new URL("../build/fluency-entry.tsx", import.meta.url), "utf8");
  assert.ok(!entrySource.includes('from "react"'), "fluency-entry must not bundle React");
  assert.ok(!entrySource.includes('from "react-dom/client"'), "fluency-entry must not bundle react-dom");
  const parent = join(root, ".local/kakutou/latency/tmp");
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, "materialize-slim-"));
  try {
    const run = spawnSync("node", [join(root, "sdk/studio/materialize-fluency.mjs"), dir], {
      cwd: root,
      encoding: "utf8",
      timeout: 30000,
    });
    assert.equal(run.status, 0, run.stderr);
    const assetDir = join(dir, "assets");
    const js = readdirSync(assetDir).find((name) => /^fluency-entry-[A-Za-z0-9_-]{8,}\.js$/.test(name));
    const code = readFileSync(join(assetDir, js), "utf8");
    assert.ok(Buffer.byteLength(code) < 60000, "fluency-entry bundle should stay under 60KB without React, got " + Buffer.byteLength(code));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  const match = builderSource.match(/boot := `([^`]+)`/);
  assert.ok(match);
  const boot = match[1];
  assert.ok(boot.includes("Uint8Array") && boot.includes("TextDecoder"), "Shell boot script must decode transferred Uint8Array board bytes");
  const hostSource = readFileSync(new URL("../../../web/src/studio/frame-host.ts", import.meta.url), "utf8");
  assert.ok(hostSource.includes("TextEncoder") && hostSource.includes("data.binary === true"), "frame-host must transfer encoded board bytes when shell advertises binary");
  assert.ok(frameSource.includes("onLiveRoom"), "frame.tsx must expose onLiveRoom fast path to avoid 20Hz root.render reconciliation");
});
