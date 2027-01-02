import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../build/fluency-host.mjs", import.meta.url), "utf8").replace(/^import[^\n]*\n/gm, "");
const prefix = "studio.fluency.diagnostic ";
const report = " \n{\"revision\":1,\"cases\":[]}\noriginal report \u2603\n";

function sample(nonce, stage = "native") {
  return {
    nonce,
    revision: 1,
    stage,
    scenario: "normal",
    seat: 0,
    trial: "a".repeat(64),
    actual: {
      atUS: 120,
      visibility: "hidden",
      hidden: true,
      focused: false,
      controls: [{ present: true, disabled: true, secret: "credential-bait" }],
      host: { inputWindow: 0, clockPaused: false, secret: "credential-bait" },
      pointers: [],
      secret: "credential-bait",
      url: "https://credential-bait.invalid",
      html: "<password>credential-bait</password>",
    },
    control: { atUS: 121, visibility: "visible", focused: true },
    secret: "credential-bait",
    url: "https://credential-bait.invalid",
    html: "<password>credential-bait</password>",
  };
}

function diagnostic(value) {
  return prefix + JSON.stringify(value) + "\n";
}

function execute(stderr, succeeded = false, inherited = {}) {
  const state = { stdout: "", stderr: "", exitCode: 0, calls: [], entropy: [] };
  const parentEnvironment = { STUDIO_FLUENCY_DIAGNOSTIC_NONCE: "author-chosen-nonce", KEEP_VALUE: "unchanged", ...inherited };
  const process = {
    env: parentEnvironment,
    stdout: { write(value) { state.stdout += Buffer.isBuffer(value) ? value.toString("utf8") : String(value); } },
    stderr: { write(value) { state.stderr += Buffer.isBuffer(value) ? value.toString("utf8") : String(value); } },
    get exitCode() { return state.exitCode; },
    set exitCode(value) { state.exitCode = value; },
  };
  runInNewContext(source, {
    Buffer,
    process,
    randomBytes(size) {
      state.entropy.push(size);
      return randomBytes(size);
    },
    execFileSync(command, args, options) {
      state.calls.push({ command, args: [...args], options, nonce: options.env.STUDIO_FLUENCY_DIAGNOSTIC_NONCE });
      if (succeeded) return report;
      const error = new Error("credential-bait in untrusted error message");
      error.status = 1;
      error.stdout = Buffer.from(report);
      error.stderr = Buffer.from(typeof stderr === "function" ? stderr(options.env.STUDIO_FLUENCY_DIAGNOSTIC_NONCE) : stderr);
      throw error;
    },
  });
  return { ...state, parentEnvironment };
}

function messages(stderr) {
  const aliases = { H: "hidden", R: "counter", O: "role", X: "proxy", A: "autoPlay", Q: "clockPaused", S: "syncStarted", C: "syncCompleted", F: "syncFailed", P: "pendingSync", j: "authorSyncCode", pb: "probe", fl: "failed", to: "timedOut", rr: "roundTripUS", sn: "serverNowMS", of: "clockOffsetMS", ve: "version", fr: "frame", rm: "roomMatches", pa: "paused", hd: "hidden", lf: "left", h: "host", tp: "top", k: "kind", tr: "trusted", tg: "target", gp: "gamePaused", ap: "autoPlay", rl: "role", px: "proxy", rt: "rttMS", jt: "jitterMS", ct: "cpuRate", yo: "you", wd: "world", se: "seat", rs: "reason", sk: "socket", op: "opened", cl: "closed", cd: "code", pk: "packet", t: "atUS", s: "sampledAtUS", q: "queueAtUS", w: "inputWindow", u: "transportTouchActive", ss: "syncStarted", sc: "syncCompleted", sf: "syncFailed", sp: "pendingSync", i: "inFlight", c: "controls", d: "disabled", p: "present", cp: "clockPaused", ci: "canInput", f: "focused", v: "visibility", cr: "counter", cn: "connected", l: "loading", m: "mobile", b: "browser", a: "active", ne: "native", st: "spectating", re: "repeat", co: "composing", pr: "prevented", r: "ready", z: "status", ks: "keys", ps: "pointers" };
  const expand = value => {
    if (Array.isArray(value)) return value.map(expand);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [aliases[key] ?? key, key === "unset" && Array.isArray(item) ? item.map(field => aliases[field] ?? field) : expand(item)]));
  };
  const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const restore = (before, patch) => {
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) return clone(patch);
    const value = before && typeof before === "object" && !Array.isArray(before) ? clone(before) : {};
    for (const key of patch.unset ?? []) delete value[key];
    for (const [key, item] of Object.entries(patch)) {
      if (key === "unset" || key === "delta" || key === "base" || key === "controlBase" || key === "compact") continue;
      value[key] = item && typeof item === "object" && !Array.isArray(item) ? restore(value[key], item) : clone(item);
    }
    return value;
  };
  const history = new Map();
  let previous;
  return stderr.split("\n").filter(line => line.startsWith(prefix)).map(line => {
    const row = JSON.parse(line.slice(prefix.length));
    if (row.cb === 1) { row.controlBase = "actual"; delete row.cb; }
    if (row.cm === 1) { row.compact = true; delete row.cm; }
    if (row.dt === 1) { row.delta = true; delete row.dt; }
    if (row.compact === true) for (const side of ["actual", "control"]) if (Object.hasOwn(row, side)) row[side] = expand(row[side]);
    const temporal = { ...row };
    if (row.controlBase === "actual") delete temporal.control;
    const baseline = row.base === undefined ? previous : history.get(row.base);
    const current = restore(row.delta === true ? baseline : undefined, temporal);
    if (row.controlBase === "actual") current.control = restore(current.actual, row.control ?? {});
    history.set(current.stage, current);
    previous = current;
    return current;
  });
}

function safeOutput(state) {
  assert.equal(state.stdout, report);
  assert.equal(state.exitCode, 1);
  assert.match(state.stderr, /isolated browser helper failed/);
  assert.ok(Buffer.byteLength(state.stderr) <= 3200);
  for (const secret of ["credential-bait", "https://", "<password>", "author-chosen-nonce", state.calls[0]?.nonce]) {
    if (secret) assert.ok(!state.stderr.includes(secret), "untrusted or private material reached stderr");
  }
}

test("failed host keeps the exact report and exposes only nonce-bound whitelisted diagnostics", () => {
  const state = execute(nonce => diagnostic(sample(nonce)));
  safeOutput(state);
  assert.equal(state.calls.length, 1);
  assert.match(state.calls[0].nonce, /^[a-f0-9]{32}$/);
  assert.notEqual(state.calls[0].nonce, "author-chosen-nonce");
  assert.deepEqual(state.entropy, [16]);
  const rows = messages(state.stderr);
  assert.equal(rows.length, 1);
  const row = rows[0];
  assert.equal(row.revision, 1);
  assert.equal(row.stage, "native");
  assert.equal(row.scenario, "normal");
  assert.equal(row.seat, 0);
  assert.equal(row.trial, "a".repeat(64));
  assert.equal(row.actual.atUS, 120);
  assert.equal(row.actual.visibility, "hidden");
  assert.equal(row.actual.hidden, true);
  assert.equal(row.actual.focused, false);
  assert.deepEqual(row.actual.controls, [{ present: true, disabled: true }]);
  assert.deepEqual(row.actual.host, { inputWindow: 0, clockPaused: false });
  assert.deepEqual(row.actual.pointers, []);
  assert.deepEqual(row.control, { atUS: 121, visibility: "visible", focused: true });
  assert.deepEqual(Object.keys(row).sort(), ["actual", "control", "revision", "scenario", "seat", "stage", "trial"]);
  assert.deepEqual(Object.keys(row.actual).sort(), ["atUS", "controls", "focused", "hidden", "host", "pointers", "visibility"]);
});

test("host subprocess parameters, pipes, encoding and output limits remain fixed", () => {
  const state = execute("");
  const call = state.calls[0];
  assert.equal(call.command, "/kit/fluency-host");
  assert.deepEqual(call.args, ["--fluency-host"]);
  assert.deepEqual([...call.options.stdio], ["ignore", "pipe", "pipe"]);
  assert.equal(call.options.encoding, "utf8");
  assert.equal(call.options.maxBuffer, 8 << 20);
  assert.notEqual(call.options.shell, true);
  assert.equal(call.options.env.KEEP_VALUE, "unchanged");
  assert.match(call.nonce, /^[a-f0-9]{32}$/);
});

for (const [name, inherited] of [
  ["absent", {}],
  ["equal", { GOMEMLIMIT: "512MiB" }],
  ["larger", { GOMEMLIMIT: "8GiB" }],
  ["smaller", { GOMEMLIMIT: "128MiB" }],
  ["off", { GOMEMLIMIT: "off" }],
  ["zero", { GOMEMLIMIT: "0" }],
  ["invalid", { GOMEMLIMIT: "author-chosen-limit" }],
]) {
  test("trusted GoHost soft memory share overrides " + name + " parent setting", () => {
    for (const succeeded of [false, true]) {
      const state = execute("", succeeded, inherited);
      const call = state.calls[0];
      assert.equal(call.options.env.GOMEMLIMIT, "512MiB");
      assert.notEqual(call.options.env, state.parentEnvironment);
      assert.deepEqual(state.parentEnvironment, { STUDIO_FLUENCY_DIAGNOSTIC_NONCE: "author-chosen-nonce", KEEP_VALUE: "unchanged", ...inherited });
      assert.equal(call.options.env.KEEP_VALUE, "unchanged");
      assert.match(call.nonce, /^[a-f0-9]{32}$/);
      assert.equal(state.stdout, report);
      assert.equal(state.exitCode, succeeded ? 0 : 1);
      if (succeeded) assert.equal(state.stderr, "");
      else safeOutput(state);
    }
  });
}

test("Go soft memory sharing preserves hard sandbox, timeout and sampling contracts", () => {
  const inputs = {
    sandbox: readFileSync(new URL("../../../internal/studio/builder.go", import.meta.url), "utf8"),
    host: readFileSync(new URL("../../../internal/server/studio_fluency_runner.go", import.meta.url), "utf8"),
    fixture: readFileSync(new URL("../../../internal/studio/fluency_e2e_test.go", import.meta.url), "utf8"),
    runner: readFileSync(new URL("../build/fluency.mjs", import.meta.url), "utf8"),
  };
  const unchanged = value => {
    const argumentsLine = value.sandbox.match(/args := \[\]string\{([^\n]+)\}/)?.[1];
    const literals = Array.from(argumentsLine?.matchAll(/"(?:[^"\\]|\\.)*"/g) ?? [], item => JSON.parse(item[0]));
    for (const expected of ["--cpus=2", "--memory=2048m", "--memory-swap=2048m", "--pids-limit=192"]) {
      const flag = expected.slice(0, expected.indexOf("=") + 1);
      if (literals.filter(item => item.startsWith(flag)).join() !== expected) return false;
    }
    return literals.includes("--read-only") && literals.includes("--network=none") &&
      /context\.WithTimeout\(ctx,\s*150\s*\*\s*time\.Second\)/.test(value.sandbox) &&
      /context\.WithTimeout\(ctx,\s*135\s*\*\s*time\.Second\)/.test(value.host) &&
      /case "normal":\s*return 150 \* time\.Second/.test(value.fixture) &&
      /for \(let index = 0; index < 30; index\+\+\)/.test(value.runner) &&
      /for \(const phase of \[0, 5000, 10000\]\)/.test(value.runner) &&
      value.runner.includes("watchUS: 300000");
  };
  assert.equal(unchanged(inputs), true);
  for (const [key, before, after] of [
    ["sandbox", "--cpus=2", "--cpus=3"],
    ["sandbox", "--memory=2048m", "--memory=3072m"],
    ["sandbox", "--memory-swap=2048m", "--memory-swap=4096m"],
    ["sandbox", "--pids-limit=192", "--pids-limit=256"],
    ["sandbox", "150*time.Second", "180*time.Second"],
    ["host", "135*time.Second", "180*time.Second"],
    ["fixture", "return 150 * time.Second", "return 180 * time.Second"],
    ["runner", "index < 30", "index < 10"],
    ["runner", "[0, 5000, 10000]", "[0]"],
    ["runner", "watchUS: 300000", "watchUS: 100000"],
  ]) {
    assert.ok(inputs[key].includes(before));
    assert.equal(unchanged({ ...inputs, [key]: inputs[key].replace(before, after) }), false, key + ": " + before);
  }
});

test("successful host preserves stdout and emits no diagnostics", () => {
  const state = execute(nonce => diagnostic(sample(nonce)), true);
  assert.equal(state.stdout, report);
  assert.equal(state.stderr, "");
  assert.equal(state.exitCode, 0);
  assert.equal(state.calls.length, 1);
});

for (const stage of ["ready", "capture-start", "aligned-before-native", "native", "stop", "failure"]) {
  test("authenticated stage is accepted: " + stage, () => {
    const state = execute(nonce => diagnostic(sample(nonce, stage)));
    safeOutput(state);
    assert.equal(messages(state.stderr)[0]?.stage, stage);
  });
}

for (const variant of ["wrong-nonce", "no-nonce", "unknown-stage", "malformed-json", "author-console"]) {
  test("untrusted stderr is discarded: " + variant, () => {
    const state = execute(nonce => {
      const value = sample(nonce);
      if (variant === "wrong-nonce") value.nonce = (nonce?.[0] === "a" ? "b" : "a") + "b".repeat(31);
      if (variant === "no-nonce") delete value.nonce;
      if (variant === "unknown-stage") value.stage = "credential-bait";
      if (variant === "malformed-json") return prefix + "{credential-bait malformed JSON}\n";
      if (variant === "author-console") return "credential-bait author console\n" + JSON.stringify(value) + "\n";
      return diagnostic(value);
    });
    safeOutput(state);
    assert.deepEqual(messages(state.stderr), []);
  });
}

test("absent snapshot fields remain absent and explicit false remains real", () => {
  const state = execute(nonce => {
    const value = sample(nonce);
    value.actual = { atUS: 120, controls: [{ present: false, secret: "credential-bait" }], host: { clockPaused: false, secret: "credential-bait" }, secret: "credential-bait" };
    value.control = { atUS: 121 };
    return diagnostic(value);
  });
  safeOutput(state);
  const row = messages(state.stderr)[0];
  assert.ok(row);
  assert.deepEqual(row.actual.controls, [{ present: false }]);
  assert.deepEqual(row.actual.host, { clockPaused: false });
  for (const field of ["visibility", "hidden", "focused", "pointers", "secret"]) assert.ok(!Object.hasOwn(row.actual, field));
  assert.ok(!Object.hasOwn(row.actual.controls[0], "disabled"));
  assert.ok(!Object.hasOwn(row.actual.host, "inputWindow"));
  assert.ok(!Object.hasOwn(row.control, "focused"));
});

test("large stderr and repeated stages remain bounded without forwarding raw author output", () => {
  const state = execute(nonce => {
    const stages = ["ready", "capture-start", "aligned-before-native", "native", "stop", "failure"];
    const rows = ["credential-bait".repeat(8192) + "\n"];
    for (let index = 0; index < 96; index++) rows.push(diagnostic(sample(nonce, stages[index % stages.length])));
    return rows.join("");
  });
  safeOutput(state);
  assert.ok(messages(state.stderr).length > 0);
});

test("six complete stages fit the diagnostic budget and reconstruct native and final snapshots", () => {
  const stages = ["ready", "capture-start", "aligned-before-native", "native", "stop", "failure"];
  const expected = [];
  const state = execute(nonce => stages.map((stage, index) => {
    const atUS = 10000 + index * 100;
    const inputWindow = index >= 4 ? 0 : 1;
    const snapshot = counter => ({
      atUS,
      visibility: "visible",
      hidden: false,
      focused: true,
      active: "CANVAS",
      controls: [{ present: true, disabled: false }, { present: true, disabled: false }],
      host: { atUS, inputWindow, clockPaused: false, gamePaused: false, canInput: inputWindow === 1, you: 0, autoPlay: false, spectating: false, status: "playing" },
      top: { atUS, ready: true, connected: true, inputWindow, loading: false },
      role: { seat: 0, counter, mobile: false },
      proxy: { rttMS: 0, jitterMS: 0, cpuRate: 1 },
      pointers: [],
      keys: !counter && stage === "native" ? ["ArrowRight"] : [],
    });
    const row = { nonce, revision: 1, stage, scenario: "normal", seat: 0, trial: "a".repeat(64), source: "b".repeat(64), identity: "c".repeat(64), actual: snapshot(false), control: snapshot(true) };
    expected.push(row);
    return diagnostic(row);
  }).join(""));
  safeOutput(state);
  const rows = messages(state.stderr);
  assert.deepEqual(rows.map(row => row.stage), stages);
  assert.equal(rows.length, 6);
  assert.ok(rows.every(row => row.truncated !== true));
  const clone = value => value === undefined ? undefined : JSON.parse(JSON.stringify(value));
  const restore = (before, patch) => {
    if (!patch || typeof patch !== "object" || Array.isArray(patch)) return clone(patch);
    const value = before && typeof before === "object" && !Array.isArray(before) ? clone(before) : {};
    for (const key of patch.unset ?? []) delete value[key];
    for (const [key, item] of Object.entries(patch)) {
      if (key === "unset" || key === "delta") continue;
      value[key] = item && typeof item === "object" && !Array.isArray(item) ? restore(value[key], item) : clone(item);
    }
    return value;
  };
  let previous;
  const rebuilt = [];
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    const current = row.delta === true ? restore(previous, row) : restore(undefined, row);
    for (const field of ["trial", "source", "identity"]) assert.equal(current[field], expected[index][field]);
    assert.deepEqual(current.actual, expected[index].actual);
    assert.deepEqual(current.control, expected[index].control);
    rebuilt.push(current);
    previous = current;
  }
  assert.deepEqual(rebuilt[3].actual.keys, ["ArrowRight"]);
  assert.deepEqual(rebuilt[4].actual.keys, []);
  assert.deepEqual(rebuilt.at(-1).actual.host, expected.at(-1).actual.host);
  assert.deepEqual(rebuilt.at(-1).control.top, expected.at(-1).control.top);
});

test("DOM and native target tags use a small allowlist and reject arbitrary uppercase secrets", () => {
  const state = execute(nonce => {
    const value = sample(nonce);
    value.error = "credential-bait";
    value.token = "credential-bait";
    value.actual.active = "PASSWORDSECRET";
    value.actual.visibility = "credential-bait";
    value.actual.host.status = "credential-bait";
    value.actual.native = { atUS: 120, kind: "keyboard", trusted: true, code: "credential-bait", target: "PASSWORDSECRET", error: "credential-bait", token: "credential-bait", html: "<password>credential-bait</password>" };
    value.control.active = "BUTTON";
    value.control.native = { atUS: 121, kind: "keyboard", trusted: true, code: "ArrowRight", target: "CANVAS" };
    return diagnostic(value);
  });
  safeOutput(state);
  assert.ok(!state.stderr.includes("PASSWORDSECRET"));
  const row = messages(state.stderr)[0];
  assert.ok(row);
  assert.ok(!Object.hasOwn(row.actual, "active"));
  assert.ok(!Object.hasOwn(row.actual, "visibility"));
  assert.ok(!Object.hasOwn(row.actual.host, "status"));
  assert.ok(!Object.hasOwn(row.actual.native, "code"));
  assert.ok(!Object.hasOwn(row.actual.native, "target"));
  assert.equal(row.control.active, "BUTTON");
  assert.equal(row.control.native.target, "CANVAS");
  assert.equal(row.control.native.code, "ArrowRight");
});

test("actual Node and observer stage shapes retain both native snapshots within the budget", context => {
  const stages = ["ready", "capture-start", "aligned-before-native", "native", "stop", "failure"];
  const expected = [];
  const state = execute(nonce => stages.map((stage, index) => {
    const snapshot = counter => {
      const atUS = 470000000 + index * 20000 + (counter ? 413 : 0);
      const value = {
        atUS,
        authorSyncCode: stage === "failure" ? counter ? 14 : 15 : counter ? 9 : 1,
        sampledAtUS: atUS + 34,
        visibility: "visible",
        hidden: false,
        focused: true,
        active: "CANVAS",
        controls: [{ present: true, disabled: false }, { present: true, disabled: counter && stage === "capture-start" }],
        host: { atUS: atUS - 1200, queueAtUS: atUS + 33, inputWindow: 8, clockPaused: false, gamePaused: false, canInput: true, you: 0, autoPlay: false, spectating: false, status: "playing", pendingSync: 0, syncStarted: 1, syncCompleted: 1, syncFailed: 0, inFlight: 0 },
        top: { atUS: atUS - 50, ready: true, connected: true, inputWindow: 8, loading: false, socket: { opened: 1, closed: stage === "failure" && !counter ? 1 : 0, ...(stage === "failure" && !counter ? { atUS: atUS - 100, code: 1006, reason: "remote-close" } : {}) } },
        role: { seat: 0, counter, mobile: false },
        proxy: { rttMS: 0, jitterMS: 0, cpuRate: 1 },
        world: 900 + index,
        browser: counter ? 1 : 0,
        transportTouchActive: false,
        pointers: [],
        keys: [],
      };
      if (stage === "native") {
        for (const field of ["sampledAtUS", "world", "transportTouchActive"]) delete value[field];
        for (const field of ["queueAtUS", "pendingSync", "syncStarted", "syncCompleted", "syncFailed", "inFlight"]) delete value.host[field];
        if (!counter) {
          value.keys = ["ArrowRight"];
          value.native = { atUS, kind: "keyboard", trusted: true, repeat: false, composing: false, prevented: false, code: "ArrowRight", target: "CANVAS" };
        }
      }
      return value;
    };
    const row = { nonce, revision: 1, stage, scenario: "normal", seat: 0, index: 0, negative: false, kind: "fluency.readiness", trial: "a".repeat(64), source: "b".repeat(64), identity: "c".repeat(64), actual: snapshot(false), control: snapshot(true) };
    if (stage === "failure") {
      row.kind = "fluency.ready";
      row.readyCode = "disabled-after-two-RAF";
      row.readySide = "control";
      row.readyInitialFrame = 123456789;
      row.readyObservedFrame = 123456790;
    }
    expected.push(row);
    return diagnostic(row);
  }).join("") + runtimeLine(nonce, [1000000000000000,1000000000000000,1000000000000000,1000000000000000,1000000000000000,67108864]));
  safeOutput(state);
  const rows = messages(state.stderr);
  assert.deepEqual(rows.map(row => row.stage), stages);
  assert.equal(rows.length, 6);
  assert.deepEqual(rows.at(-1).kernel, [1000000000000000,1000000000000000,1000000000000000,1000000000000000,1000000000000000,67108864]);
  assert.ok(rows.every(row => row.truncated !== true));
  for (let index = 0; index < rows.length; index++) {
    const row = rows[index];
    for (const field of ["trial", "source", "identity", "index", "negative", "kind", "readyCode", "readySide", "readyInitialFrame", "readyObservedFrame"]) assert.equal(row[field], expected[index][field]);
    assert.deepEqual(row.actual, expected[index].actual);
    assert.deepEqual(row.control, expected[index].control);
    assert.ok(!Object.hasOwn(row, "controlBase"));
  }
  assert.notEqual(rows[0].actual.host.atUS, rows[0].control.host.atUS);
  assert.equal(rows[1].control.controls[1].disabled, true);
  const native = rows[3];
  assert.deepEqual(native.actual.keys, ["ArrowRight"]);
  assert.equal(native.actual.native.code, "ArrowRight");
  assert.deepEqual(native.control.keys, []);
  const diagnosticBytes = Buffer.byteLength(state.stderr.split("\n").filter(line => line.startsWith(prefix)).map(line => line + "\n").join(""));
  assert.ok(diagnosticBytes <= 2950);
  context.diagnostic(JSON.stringify({ fixture: "six-complete-stages-nine-digit-with-longest-ready-failure", diagnosticBytes, stderrBytes: Buffer.byteLength(state.stderr) }));
  for (const side of ["actual", "control"]) {
    for (const field of ["sampledAtUS", "world", "transportTouchActive"]) assert.ok(!Object.hasOwn(native[side], field));
    for (const field of ["queueAtUS", "pendingSync", "syncStarted", "syncCompleted", "syncFailed", "inFlight"]) assert.ok(!Object.hasOwn(native[side].host, field));
    assert.ok(Object.hasOwn(rows[4][side], "sampledAtUS"));
    assert.ok(Object.hasOwn(rows[4][side].host, "queueAtUS"));
  }
});


for (const code of ["sync-failed", "sync-repeated", "disabled-after-two-RAF", "timeout"]) {
  for (const side of ["actual", "control"]) {
    test("ready failure code and side survive: " + code + "/" + side, () => {
      const state = execute(nonce => diagnostic({ ...sample(nonce, "failure"), kind: "fluency.ready", readyCode: code, readySide: side, rawError: "credential-bait" }));
      safeOutput(state);
      const rows = messages(state.stderr);
      assert.equal(rows.length, 1);
      assert.equal(rows[0].readyCode, code);
      assert.equal(rows[0].readySide, side);
      assert.ok(!Object.hasOwn(rows[0], "rawError"));
    });
  }
}

for (const [name, patch] of [
  ["missing-code", { readyCode: undefined }],
  ["missing-side", { readySide: undefined }],
  ["unknown-code", { readyCode: "credential-bait" }],
  ["unknown-side", { readySide: "credential-bait" }],
  ["uppercase-code", { readyCode: "SYNC-FAILED" }],
  ["uppercase-side", { readySide: "ACTUAL" }],
  ["numeric-code", { readyCode: 1 }],
  ["numeric-side", { readySide: 0 }],
  ["null-code", { readyCode: null }],
  ["null-side", { readySide: null }],
  ["array-code", { readyCode: ["sync-failed"] }],
  ["array-side", { readySide: ["actual"] }],
  ["object-code", { readyCode: { code: "sync-failed" } }],
  ["object-side", { readySide: { side: "actual" } }],
  ...["ready", "capture-start", "aligned-before-native", "native", "stop"].map(stage => ["stage-" + stage, { stage }]),
  ...[undefined, "unknown", "fluency.readiness", "fluency.browser"].map(kind => ["kind-" + kind, { kind }]),
]) {
  test("invalid ready failure metadata is omitted as a pair: " + name, () => {
    const state = execute(nonce => diagnostic({ ...sample(nonce, "failure"), kind: "fluency.ready", readyCode: "sync-failed", readySide: "actual", ...patch }));
    safeOutput(state);
    const row = messages(state.stderr)[0];
    assert.ok(row);
    assert.ok(!Object.hasOwn(row, "readyCode"));
    assert.ok(!Object.hasOwn(row, "readySide"));
  });
}

test("longest ready failure metadata preserves both nine-digit snapshots within fixed budgets", context => {
  const snapshot = counter => {
    const atUS = 470000000 + (counter ? 413 : 0);
    return {
      atUS,
      sampledAtUS: atUS + 34,
      visibility: "visible",
      hidden: false,
      focused: true,
      active: "CANVAS",
      controls: [{ present: true, disabled: true }, { present: true, disabled: true }],
      host: { atUS: atUS - 1200, queueAtUS: atUS + 33, inputWindow: 8, clockPaused: false, gamePaused: false, canInput: true, you: 0, autoPlay: false, spectating: false, status: "playing", pendingSync: 0, syncStarted: 1, syncCompleted: 1, syncFailed: 0, inFlight: 0 },
      top: { atUS: atUS - 50, ready: true, connected: true, inputWindow: 8, loading: false },
      role: { seat: 0, counter, mobile: false },
      proxy: { rttMS: 0, jitterMS: 0, cpuRate: 1 },
      world: 900,
      browser: counter ? 1 : 0,
      transportTouchActive: false,
      pointers: [],
      keys: [],
    };
  };
  const expected = { revision: 1, stage: "failure", scenario: "normal", seat: 0, index: 0, negative: false, kind: "fluency.ready", trial: "a".repeat(64), source: "b".repeat(64), identity: "c".repeat(64), readyCode: "disabled-after-two-RAF", readySide: "control", actual: snapshot(false), control: snapshot(true) };
  const state = execute(nonce => diagnostic({ ...expected, nonce, rawError: "credential-bait" }));
  safeOutput(state);
  const rows = messages(state.stderr);
  assert.equal(rows.length, 1);
  assert.ok(rows.every(row => row.truncated !== true));
  assert.deepEqual(rows[0], expected);
  const diagnosticBytes = Buffer.byteLength(state.stderr.split("\n").filter(line => line.startsWith(prefix)).map(line => line + "\n").join(""));
  assert.ok(diagnosticBytes <= 2950);
  context.diagnostic(JSON.stringify({ fixture: "single-ready-failure-nine-digit", diagnosticBytes, stderrBytes: Buffer.byteLength(state.stderr) }));
});


test("host preserves only socket close integers and known enums across real snapshots", () => {
  const state = execute(nonce => {
    const before = sample(nonce, "ready"), after = sample(nonce, "failure");
    before.actual.top = { socket: { opened: 1, closed: 0 } };
    after.actual.top = { socket: { opened: 2, closed: 1, atUS: 470000000, code: 1006, reason: "message", packet: "game", secret: "credential-bait", url: "https://credential-bait.invalid" } };
    return diagnostic(before) + diagnostic(after);
  });
  safeOutput(state);
  const rows = messages(state.stderr);
  assert.deepEqual(rows[0].actual.top.socket, { opened: 1, closed: 0 });
  assert.deepEqual(rows[1].actual.top.socket, { opened: 2, closed: 1, atUS: 470000000, code: 1006, reason: "message", packet: "game" });
});

for (const socket of [
  { opened: -1, closed: 1.5, atUS: -1, code: 5000, reason: "credential-bait", packet: "credential-bait" },
  { opened: "1", closed: "0", atUS: "12", code: "1006", reason: "https://credential-bait.invalid", packet: {} },
]) {
  test("host socket whitelist rejects malformed metadata " + typeof socket.code, () => {
    const state = execute(nonce => diagnostic({ ...sample(nonce, "failure"), actual: { top: { socket } } }));
    safeOutput(state);
    assert.deepEqual(messages(state.stderr)[0].actual.top.socket, {});
  });
}

test("readiness socket causes and both HTTP probes fit the unchanged hard diagnostic budgets", context => {
  const state = execute(nonce => {
    const row = sample(nonce, "failure");
    Object.assign(row, { kind: "fluency.ready", readyCode: "disabled-after-two-RAF", readySide: "actual", source: "b".repeat(64), identity: "c".repeat(64), index: 0, negative: false });
    for (const [index, side] of ["actual", "control"].entries()) Object.assign(row[side], {
      top: { atUS: 470000000 + index, connected: false, ready: true, loading: false, inputWindow: 0, socket: { opened: 12 + index, closed: 11 + index, atUS: 469999000 + index, code: 1006, reason: "remote-close" } },
      probe: { atUS: 470000003 + index, roundTripUS: 12000, serverNowMS: 1798797600000, clockOffsetMS: 1234567, version: 12345, frame: 34567, paused: false, loading: false, roomMatches: true },
    });
    return diagnostic(row);
  });
  safeOutput(state);
  const rows = messages(state.stderr);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].actual.top.socket.reason, "remote-close");
  assert.equal(rows[0].control.probe.roomMatches, true);
  const diagnosticBytes = Buffer.byteLength(state.stderr.split("\n").filter(line => line.startsWith(prefix)).map(line => line + "\n").join(""));
  assert.ok(diagnosticBytes <= 2950);
  context.diagnostic(JSON.stringify({ fixture: "readiness-disconnect-with-paired-probes", diagnosticBytes, stderrBytes: Buffer.byteLength(state.stderr) }));
});


test("host carries exact trusted readiness frame integers and preserves zero", () => {
  for (const [initial, observed] of [[0, 0], [12, 17], [123456789, 123456790]]) {
    const state = execute(nonce => diagnostic({ ...sample(nonce, "failure"), kind: "fluency.ready", readyCode: "timeout", readySide: "actual", readyInitialFrame: initial, readyObservedFrame: observed }));
    safeOutput(state);
    const row = messages(state.stderr)[0];
    assert.equal(row.readyInitialFrame, initial);
    assert.equal(row.readyObservedFrame, observed);
  }
});

for (const value of [undefined, -1, 1.5, "12", true, null]) {
  test("host does not convert invalid readiness frame values: " + String(value), () => {
    const state = execute(nonce => diagnostic({ ...sample(nonce, "failure"), kind: "fluency.ready", readyCode: "timeout", readySide: "actual", readyInitialFrame: value, readyObservedFrame: value }));
    safeOutput(state);
    const row = messages(state.stderr)[0];
    assert.ok(!Object.hasOwn(row, "readyInitialFrame"));
    assert.ok(!Object.hasOwn(row, "readyObservedFrame"));
  });
}

test("host refuses readiness frames outside the trusted failure code and side", () => {
  for (const patch of [{ stage: "ready" }, { kind: "unknown" }, { readyCode: "unknown" }, { readySide: "unknown" }]) {
    const state = execute(nonce => diagnostic({ ...sample(nonce, "failure"), kind: "fluency.ready", readyCode: "timeout", readySide: "actual", readyInitialFrame: 12, readyObservedFrame: 17, ...patch }));
    safeOutput(state);
    const row = messages(state.stderr)[0];
    assert.ok(!Object.hasOwn(row, "readyInitialFrame"));
    assert.ok(!Object.hasOwn(row, "readyObservedFrame"));
  }
});

function runtimeLine(nonce, kernel, patch = {}) {
  return "studio.fluency.runtime " + JSON.stringify({ revision: 1, nonce, kernel, ...patch }) + "\n";
}

test("separate authenticated runtime kernel attaches only to the existing failure row", () => {
  const kernel = [800001, 12, 23, 34, 45, 10485760];
  const state = execute(nonce => diagnostic(sample(nonce, "ready")) + diagnostic(sample(nonce, "failure")) + runtimeLine(nonce, kernel, { error: "credential-bait", path: "https://credential-bait.invalid" }));
  safeOutput(state);
  const rows = messages(state.stderr);
  assert.ok(!Object.hasOwn(rows[0], "kernel"));
  assert.deepEqual(rows[1].kernel, kernel);
  assert.ok(!state.stderr.includes("studio.fluency.runtime "));
});

for (const variant of ["wrong-nonce", "wrong-version", "short", "long", "negative", "fraction", "string", "capacity", "object"]) {
  test("runtime kernel rejects unauthenticated or invalid six integers: " + variant, () => {
    const state = execute(nonce => {
      let kernel = [1, 2, 3, 4, 5, 10485760], patch = {};
      if (variant === "wrong-nonce") patch.nonce = "a".repeat(32);
      if (variant === "wrong-version") patch.revision = 2;
      if (variant === "short") kernel.pop();
      if (variant === "long") kernel.push(1);
      if (variant === "negative") kernel[0] = -1;
      if (variant === "fraction") kernel[0] = 1.5;
      if (variant === "string") kernel[0] = "1";
      if (variant === "capacity") kernel[5] = (64 << 20) + 1;
      if (variant === "object") kernel = {};
      return diagnostic({ ...sample(nonce, "failure"), kernel: [123] }) + runtimeLine(nonce, kernel, patch);
    });
    safeOutput(state);
    assert.ok(!Object.hasOwn(messages(state.stderr)[0], "kernel"));
  });
}

test("runtime kernel alone cannot invent a failure or change a successful report", () => {
  const failed = execute(nonce => runtimeLine(nonce, [1, 2, 3, 4, 5, 0]));
  safeOutput(failed);
  assert.deepEqual(messages(failed.stderr), []);
  const succeeded = execute(nonce => diagnostic(sample(nonce, "failure")) + runtimeLine(nonce, [1, 2, 3, 4, 5, 0]), true);
  assert.equal(succeeded.stdout, report);
  assert.equal(succeeded.stderr, "");
});

for (const code of [1,8,9,10,11,15]) {
  test("host passes bounded author-reported recovery integer " + code, () => {
    const state=execute(nonce=>diagnostic({...sample(nonce,"failure"),actual:{authorSyncCode:code,kernel:[1],error:"private-rule-error"}}));
    const row=messages(state.stderr)[0];
    assert.equal(row.actual.authorSyncCode,code);
    assert.ok(!Object.hasOwn(row.actual,"kernel"));
    assert.ok(!state.stderr.includes("private-rule-error"));
  });
}
for(const code of [0,-1,16,1.5,"1",{},null]) {
 test("host rejects invalid author recovery integer " + String(code),()=>{
  const state=execute(nonce=>diagnostic({...sample(nonce,"failure"),actual:{authorSyncCode:code}}));
  assert.ok(!Object.hasOwn(messages(state.stderr)[0].actual,"authorSyncCode"));
 });
}

test("timeout progress is a separate authenticated counter and never invents a browser failure row", () => {
  const state = execute(nonce => "studio.fluency.progress " + JSON.stringify({ revision: 1, nonce, progress: [1, 15], secret: "credential-bait" }) + "\n");
  safeOutput(state);
  assert.deepEqual(messages(state.stderr), []);
  const line = state.stderr.split("\n").find(value => value.startsWith("studio.fluency.progress "));
  assert.ok(line);
  assert.deepEqual(JSON.parse(line.slice("studio.fluency.progress ".length)), { revision: 1, progress: [1, 15] });
});

for (const progress of [[-1, 5], [3, 5], [1, -1], [1, 31], [1, 7], [1, 1.5], [1, "5"], [1], [1, 5, 0], {}]) {
  test("timeout progress rejects invalid bounded counters " + JSON.stringify(progress), () => {
    const state = execute(nonce => "studio.fluency.progress " + JSON.stringify({ revision: 1, nonce, progress }) + "\n");
    safeOutput(state);
    assert.ok(!state.stderr.includes("studio.fluency.progress "));
  });
}
