import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test, { after } from "node:test";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const output = path.join(root, ".local/runemaster/refinement/audio-tests");
const require = createRequire(new URL("../../../web/package.json", import.meta.url));
const { build } = require("esbuild");
const results = [];
const generated = [];
const sourceSHA256 = {};
const modules = new Map();
const defaults = { musicVolumeBasisPoints: 7000, effectVolumeBasisPoints: 9000 };
const state = { session: "one", lives: 3, phase: "playing" };
await mkdir(output, { recursive: true });

async function source(name) {
  if (modules.has(name)) return modules.get(name);
  const file = path.join(root, "games/runemaster/web", `${name}.ts`);
  const destination = path.join(output, `${name}.mjs`);
  sourceSHA256[path.relative(root, file)] = createHash("sha256").update(await readFile(file)).digest("hex");
  const compiled = await build({ entryPoints: [file], bundle: true, platform: "node", format: "esm", write: false, minify: true, logLevel: "silent", define: { "import.meta.env.VITE_CDN_ORIGIN": '"https://cdn.example"', "import.meta.env.PROD": "true", "import.meta.env.RUNEMASTER_LOCAL_VERIFICATION": "false" } });
  await writeFile(destination, compiled.outputFiles[0].contents);
  generated.push(destination);
  const loaded = await import(pathToFileURL(destination).href);
  modules.set(name, loaded);
  return loaded;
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

function fakeAudio() {
  const calls = [];
  return { calls, audio: { music: async (urls, options) => { calls.push({ type: "music", urls, options }); return true; }, stopMusic: () => calls.push({ type: "stop" }) } };
}

const flush = () => new Promise(resolve => setImmediate(resolve));

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((accepted, refused) => { resolve = accepted; reject = refused; });
  void promise.catch(() => {});
  return { promise, resolve, reject };
}

function queuedAudio(outcomes) {
  const calls = [];
  return { calls, audio: { music: (urls, options) => { calls.push({ type: "music", urls, options }); return outcomes.shift() ?? Promise.resolve(true); }, stopMusic: () => calls.push({ type: "stop" }) } };
}

after(async () => {
  const report = { passed: results.every(result => result.passed), scope: "RuneMaster local audio preference boundaries and public platform audio-call contract; actual media output is verified by browser E2E", sourceSHA256, scenarios: results };
  await writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2) + "\n");
  for (const file of generated) await rm(file, { force: true });
});

scenario("missing and unreadable audio preferences return original independent levels", async () => {
  const { readAudioPreferences } = await source("media-model");
  const keys = [];
  assert.deepEqual(readAudioPreferences({ getItem: key => { keys.push(key); return null; } }), defaults);
  assert.deepEqual(keys, ["runemaster-audio-v1"]);
  assert.deepEqual(readAudioPreferences({ getItem: () => { throw Error("Storage denied"); } }), defaults);
});

scenario("audio preferences accept integer zero and full-scale boundaries without fallback", async () => {
  const { readAudioPreferences } = await source("media-model");
  for (const pair of [[0, 10000], [10000, 0], [0, 0], [10000, 10000], [7000, 9000]]) {
    const preferences = { musicVolumeBasisPoints: pair[0], effectVolumeBasisPoints: pair[1] };
    assert.deepEqual(readAudioPreferences({ getItem: () => JSON.stringify(preferences) }), preferences);
  }
});

scenario("corrupt, incomplete, fractional and out-of-bounds stored settings reset both levels", async () => {
  const { readAudioPreferences } = await source("media-model");
  const invalid = ["", "{", "null", "[]", "{}", "true", "0", JSON.stringify({ musicVolumeBasisPoints: 7000 }), JSON.stringify({ musicVolumeBasisPoints: "7000", effectVolumeBasisPoints: 9000 })];
  for (const value of [-1, 10001, 1.5, null, false]) for (const key of Object.keys(defaults)) invalid.push(JSON.stringify({ ...defaults, [key]: value }));
  for (const stored of invalid) assert.deepEqual(readAudioPreferences({ getItem: () => stored }), defaults, stored);
});

scenario("saving valid preferences touches only its own key and preserves exact basis points", async () => {
  const { saveAudioPreferences } = await source("media-model");
  const writes = [];
  const preferences = { musicVolumeBasisPoints: 0, effectVolumeBasisPoints: 10000 };
  saveAudioPreferences({ setItem: (key, value) => writes.push({ key, value }) }, preferences);
  assert.equal(writes.length, 1);
  assert.equal(writes[0].key, "runemaster-audio-v1");
  assert.deepEqual(JSON.parse(writes[0].value), preferences);
  assert.deepEqual(preferences, { musicVolumeBasisPoints: 0, effectVolumeBasisPoints: 10000 });
});

scenario("invalid preferences are never persisted and write failures cannot interrupt play", async () => {
  const { saveAudioPreferences } = await source("media-model");
  const writes = [];
  for (const invalid of [-1, 10001, 1.5, NaN, Infinity]) for (const key of Object.keys(defaults)) saveAudioPreferences({ setItem: (name, value) => writes.push({ name, value }) }, { ...defaults, [key]: invalid });
  assert.equal(writes.length, 0);
  assert.doesNotThrow(() => saveAudioPreferences({ setItem: () => { throw Error("Storage full"); } }, defaults));
});

scenario("unchanged music snapshots never restart a track and volume changes retain its identity", async () => {
  const { OriginalMusic } = await source("media-model");
  const { calls, audio } = fakeAudio();
  const music = new OriginalMusic();
  music.update(state, audio, "original.ogg");
  music.update({ ...state }, audio, "original.ogg");
  assert.equal(calls.length, 1);
  assert.equal(Math.round(calls[0].options.volume * 10000), 7000);
  await flush();
  music.update(state, audio, "original.ogg", 4000);
  music.update({ ...state }, audio, "original.ogg", 4000);
  assert.equal(calls.length, 2);
  assert.equal(calls[1].options.playbackID, calls[0].options.playbackID);
  assert.deepEqual(calls[1].urls, calls[0].urls);
  assert.equal(calls[1].options.loop, true);
  assert.equal(Math.round(calls[1].options.volume * 10000), 4000);
  assert.equal(calls.filter(call => call.type === "stop").length, 0);
});

scenario("music volume zero and full scale change loudness without stopping or adding identities", async () => {
  const { OriginalMusic } = await source("media-model");
  const { calls, audio } = fakeAudio();
  const music = new OriginalMusic();
  music.update(state, audio, "original.ogg", 0);
  music.update(state, audio, "original.ogg", 0);
  await flush();
  music.update(state, audio, "original.ogg", 10000);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(call => Math.round(call.options.volume * 10000)), [0, 10000]);
  assert.equal(new Set(calls.map(call => call.options.playbackID)).size, 1);
});

scenario("malformed runtime music levels fall back to the sourced original volume", async () => {
  const { OriginalMusic } = await source("media-model");
  for (const volume of [-1, 10001, 1.5, NaN, Infinity]) {
    const { calls, audio } = fakeAudio();
    new OriginalMusic().update(state, audio, "original.ogg", volume);
    assert.equal(Math.round(calls[0].options.volume * 10000), 7000);
  }
});

scenario("retry, continued attempts and new sessions preserve the original music lifecycle", async () => {
  const { OriginalMusic } = await source("media-model");
  const { calls, audio } = fakeAudio();
  const music = new OriginalMusic();
  music.update(state, audio, "original.ogg", 2000);
  music.update({ ...state, phase: "retry" }, audio, "original.ogg", 4000);
  music.update({ ...state, phase: "retry" }, audio, "original.ogg", 6000);
  assert.equal(calls.filter(call => call.type === "stop").length, 1);
  music.update({ ...state, lives: 2 }, audio, "original.ogg", 6000);
  music.update({ ...state, lives: 2 }, audio, "original.ogg", 6000);
  const tracks = calls.filter(call => call.type === "music");
  assert.equal(tracks.length, 2);
  assert.notEqual(tracks[0].options.playbackID, tracks[1].options.playbackID);
  assert.equal(Math.round(tracks[1].options.volume * 10000), 6000);
  music.update({ ...state, lives: 2, phase: "won" }, audio, "original.ogg", 6000);
  music.update({ ...state, lives: 2, phase: "won" }, audio, "original.ogg", 6000);
  assert.equal(calls.filter(call => call.type === "stop").length, 2);
  music.update({ ...state, session: "two" }, audio, "original.ogg", 6000);
  assert.equal(calls.filter(call => call.type === "music").length, 3);
});

scenario("original sound effects use one explicit group and do not multiply the default level twice", async () => {
  const { playSound, mediaURL } = await source("media");
  const calls = [];
  const audio = { transient: async (key, urls, options) => { calls.push({ key, urls, options }); return true; } };
  for (const id of ["wavRuneSelect", "wavRuneChange", "wavRuneDrop", "wavMatched"]) playSound(audio, id, `test-${id}`);
  assert.equal(calls.length, 4);
  for (const [index, id] of ["wavRuneSelect", "wavRuneChange", "wavRuneDrop", "wavMatched"].entries()) {
    const call = calls[index];
    assert.equal(call.options.group, "runemaster-effects");
    assert.equal(call.options.playbackID, `test-${id}`);
    assert.deepEqual(call.urls, [mediaURL(id)]);
    assert.equal(call.options.volume, 1);
    assert.equal(Math.round(call.options.volume * 9000), 9000);
  }
  playSound(audio, "missing-original-sound", "missing");
  assert.equal(calls.length, 4);
});

scenario("autoplay refusal retries only on a later update and pending requests stay deduplicated", async () => {
  const { OriginalMusic } = await source("media-model");
  const { calls, audio } = queuedAudio([Promise.resolve(false), Promise.resolve(false), Promise.resolve(true)]);
  const music = new OriginalMusic();
  music.update(state, audio, "original.ogg");
  for (let index = 0; index < 10; index++) music.update(state, audio, "original.ogg");
  assert.equal(calls.length, 1);
  await flush();
  assert.equal(calls.length, 1);
  music.update(state, audio, "original.ogg");
  music.update(state, audio, "original.ogg");
  assert.equal(calls.length, 2);
  await flush();
  assert.equal(calls.length, 2);
  music.update(state, audio, "original.ogg");
  await flush();
  music.update(state, audio, "original.ogg");
  assert.equal(calls.length, 3);
  assert.equal(new Set(calls.map(call => call.options.playbackID)).size, 1);
});

scenario("a rejected native music promise is recoverable without an automatic retry loop", async () => {
  const { OriginalMusic } = await source("media-model");
  const denied = deferred();
  const { calls, audio } = queuedAudio([denied.promise, Promise.resolve(true)]);
  const music = new OriginalMusic();
  music.update(state, audio, "original.ogg");
  denied.reject(Error("Autoplay refused"));
  await flush();
  assert.equal(calls.length, 1);
  music.update(state, audio, "original.ogg");
  await flush();
  music.update(state, audio, "original.ogg");
  assert.equal(calls.length, 2);
});

scenario("one unresolved music request suppresses identical snapshots and gestures", async () => {
  const { OriginalMusic } = await source("media-model");
  const pending = deferred();
  const { calls, audio } = queuedAudio([pending.promise]);
  const music = new OriginalMusic();
  for (let index = 0; index < 20; index++) music.update({ ...state }, audio, "original.ogg");
  assert.equal(calls.length, 1);
  pending.resolve(true);
  await flush();
  music.update(state, audio, "original.ogg");
  assert.equal(calls.length, 1);
});

scenario("terminal phases invalidate pending success and failure before their promise settles", async () => {
  const { OriginalMusic } = await source("media-model");
  for (const result of [false, true]) {
    const pending = deferred();
    const { calls, audio } = queuedAudio([pending.promise]);
    const music = new OriginalMusic();
    music.update(state, audio, "original.ogg");
    music.update(state, audio, "original.ogg", 3000);
    music.update({ ...state, phase: "won" }, audio, "original.ogg", 3000);
    pending.resolve(result);
    await flush();
    music.update({ ...state, phase: "won" }, audio, "original.ogg", 3000);
    assert.equal(calls.filter(call => call.type === "music").length, 1);
    assert.equal(calls.filter(call => call.type === "stop").length, 1);
  }
});

scenario("a late refusal from an old session cannot mark the new successful track as failed", async () => {
  const { OriginalMusic } = await source("media-model");
  const old = deferred();
  const current = deferred();
  const { calls, audio } = queuedAudio([old.promise, current.promise]);
  const music = new OriginalMusic();
  music.update(state, audio, "original.ogg");
  music.update({ ...state, session: "two" }, audio, "original.ogg");
  current.resolve(true);
  await flush();
  old.resolve(false);
  await flush();
  music.update({ ...state, session: "two" }, audio, "original.ogg");
  assert.equal(calls.length, 2);
});

scenario("an old successful result cannot clear the current request or overwrite its refusal", async () => {
  const { OriginalMusic } = await source("media-model");
  const old = deferred();
  const current = deferred();
  const { calls, audio } = queuedAudio([old.promise, current.promise, Promise.resolve(true)]);
  const music = new OriginalMusic();
  music.update(state, audio, "original.ogg");
  music.update({ ...state, session: "two" }, audio, "original.ogg");
  old.resolve(true);
  await flush();
  music.update({ ...state, session: "two" }, audio, "original.ogg");
  assert.equal(calls.length, 2);
  current.resolve(false);
  await flush();
  music.update({ ...state, session: "two" }, audio, "original.ogg");
  assert.equal(calls.length, 3);
});

scenario("volume changes during startup coalesce to one same-identity adjustment after success", async () => {
  const { OriginalMusic } = await source("media-model");
  const pending = deferred();
  const { calls, audio } = queuedAudio([pending.promise, Promise.resolve(true)]);
  const music = new OriginalMusic();
  music.update(state, audio, "original.ogg", 7000);
  music.update(state, audio, "original.ogg", 4000);
  music.update(state, audio, "original.ogg", 3000);
  assert.equal(calls.length, 1);
  pending.resolve(true);
  await flush();
  music.update(state, audio, "original.ogg", 3000);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls.map(call => Math.round(call.options.volume * 10000)), [7000, 3000]);
  assert.equal(calls[0].options.playbackID, calls[1].options.playbackID);
});

scenario("synchronous native failures leave music eligible for a later explicit update", async () => {
  const { OriginalMusic } = await source("media-model");
  const music = new OriginalMusic();
  let attempts = 0;
  const audio = { music: () => { attempts++; throw Error("Native startup failed"); }, stopMusic: () => {} };
  assert.doesNotThrow(() => music.update(state, audio, "original.ogg"));
  assert.equal(attempts, 1);
  assert.doesNotThrow(() => music.update(state, audio, "original.ogg"));
  assert.equal(attempts, 2);
});
