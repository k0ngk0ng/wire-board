import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";

const diagnosticNonce = randomBytes(16).toString("hex");
const diagnosticPrefix = "studio.fluency.diagnostic ";
const runtimePrefix = "studio.fluency.runtime ";
const progressPrefix = "studio.fluency.progress ";
const stages = ["ready", "capture-start", "aligned-before-native", "native", "stop", "failure"];
const tags = ["HTML", "BODY", "CANVAS", "BUTTON", "IFRAME", "INPUT", "TEXTAREA", "SELECT", "DIV", "SPAN", "A", "FORM", "LABEL", "SVG", "PATH"];
const integer = (value, maximum = 1000000000000000) => Number.isSafeInteger(value) && value >= 0 && value <= maximum;
const fields = (value, booleans = [], integers = []) => {
  const out = {};
  if (!value || typeof value !== "object" || Array.isArray(value)) return out;
  for (const key of booleans) if (typeof value[key] === "boolean") out[key] = value[key];
  for (const key of integers) if (integer(value[key])) out[key] = value[key];
  return out;
};
const keyCode = value => typeof value === "string" && /^(Arrow(Left|Right|Up|Down)|Space|Enter|Escape|Key[A-Z]|Digit[0-9])$/.test(value);
function snapshot(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const out = fields(value, ["hidden", "focused", "transportTouchActive"], ["atUS", "sampledAtUS", "world", "browser"]);
  if (integer(value.authorSyncCode, 15) && value.authorSyncCode > 0) out.authorSyncCode = value.authorSyncCode;
  if (["visible", "hidden", "prerender"].includes(value.visibility)) out.visibility = value.visibility;
  if (tags.includes(value.active)) out.active = value.active;
  if (Array.isArray(value.controls)) out.controls = value.controls.slice(0, 8).map(control => fields(control, ["present", "disabled", "ariaDisabled"]));
  if (value.host && typeof value.host === "object") {
    out.host = fields(value.host, ["ready", "busy", "clockPaused", "gamePaused", "loading", "canInput", "spectating", "autoPlay", "bot", "left"], ["atUS", "queueAtUS", "inputWindow", "you", "pendingSync", "syncStarted", "syncCompleted", "syncFailed", "inFlight"]);
    if (["initial", "waiting", "playing", "finished", "closed"].includes(value.host.status)) out.host.status = value.host.status;
  }
  if (value.top && typeof value.top === "object") {
    out.top = fields(value.top, ["ready", "busy", "paused", "connected", "loading"], ["atUS", "inputWindow"]);
    const socket = value.top.socket;
    if (socket && typeof socket === "object" && !Array.isArray(socket)) {
      out.top.socket = fields(socket, [], ["atUS"]);
      for (const key of ["opened", "closed"]) if (integer(socket[key], 2147483647)) out.top.socket[key] = socket[key];
      if (integer(socket.code, 4999)) out.top.socket.code = socket.code;
      if (["message", "onerror", "remote-close"].includes(socket.reason)) out.top.socket.reason = socket.reason;
      if (socket.reason === "message" && ["state", "game", "network", "ack", "unknown"].includes(socket.packet)) out.top.socket.packet = socket.packet;
    }
  }
  if (value.role && typeof value.role === "object") out.role = fields(value.role, ["counter", "mobile"], ["seat"]);
  if (value.proxy && typeof value.proxy === "object") out.proxy = fields(value.proxy, [], ["rttMS", "jitterMS", "cpuRate"]);
  if (value.probe && typeof value.probe === "object") out.probe = fields(value.probe, ["failed", "timedOut", "loading", "paused", "roomMatches"], ["atUS", "roundTripUS", "serverNowMS", "clockOffsetMS", "version", "frame"]);
  if (Array.isArray(value.keys)) out.keys = value.keys.filter(keyCode).slice(0, 8);
  if (Array.isArray(value.pointers)) out.pointers = value.pointers.slice(0, 4).map(pointer => {
    const point = fields(pointer, ["primary"], ["id", "buttons"]);
    if (["touch", "mouse", "pen"].includes(pointer.type)) point.type = pointer.type;
    return point;
  });
  if (value.native && typeof value.native === "object") {
    out.native = fields(value.native, ["trusted", "repeat", "composing", "prevented"], ["atUS"]);
    if (["keyboard", "touch"].includes(value.native.kind)) out.native.kind = value.native.kind;
    if (keyCode(value.native.code)) out.native.code = value.native.code;
    if (tags.includes(value.native.target)) out.native.target = value.native.target;
  }
  return out;
}
function difference(value, before) {
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (JSON.stringify(item) === JSON.stringify(before?.[key])) continue;
    out[key] = item && before?.[key] && typeof item === "object" && !Array.isArray(item) && typeof before[key] === "object" && !Array.isArray(before[key]) ? difference(item, before[key]) : item;
  }
  const unset = Object.keys(before ?? {}).filter(key => !Object.hasOwn(value, key));
  if (unset.length) out.unset = unset;
  return out;
}
const diagnosticKeys = { authorSyncCode: "j", probe: "pb", failed: "fl", timedOut: "to", roundTripUS: "rr", serverNowMS: "sn", clockOffsetMS: "of", version: "ve", frame: "fr", roomMatches: "rm", paused: "pa", hidden: "H", left: "lf", host: "h", top: "tp", kind: "k", trusted: "tr", target: "tg", gamePaused: "gp", autoPlay: "A", role: "O", proxy: "X", rttMS: "rt", jitterMS: "jt", cpuRate: "ct", you: "yo", world: "wd", seat: "se", reason: "rs", socket: "sk", opened: "op", closed: "cl", code: "cd", packet: "pk", atUS: "t", sampledAtUS: "s", queueAtUS: "q", inputWindow: "w", transportTouchActive: "u", syncStarted: "S", syncCompleted: "C", syncFailed: "F", pendingSync: "P", inFlight: "i", controls: "c", disabled: "d", present: "p", clockPaused: "Q", canInput: "ci", focused: "f", visibility: "v", counter: "R", connected: "cn", loading: "l", mobile: "m", browser: "b", active: "a", native: "ne", spectating: "st", repeat: "re", composing: "co", prevented: "pr", ready: "r", status: "z", keys: "ks", pointers: "ps" };
function compactValue(value) {
  if (Array.isArray(value)) return value.map(compactValue);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [diagnosticKeys[key] ?? key, key === "unset" ? item.map(name => diagnosticKeys[name] ?? name) : compactValue(item)]));
}
function wireDiagnostic(value) {
  if (!value.actual && !value.control) return value;
  const out = { ...value, cm: 1 };
  if (out.controlBase === "actual") { out.cb = 1; delete out.controlBase; }
  if (out.delta === true) { out.dt = 1; delete out.delta; }
  for (const side of ["actual", "control"]) if (value[side]) out[side] = compactValue(value[side]);
  return out;
}
function diagnostics(stderr) {
  const rows = new Map();
  const lines = String(stderr ?? "").slice(-65536).split("\n");
  let kernel;
  let progress;
  for (const line of lines) {
    if (line.startsWith(progressPrefix) && line.length <= 512) {
      try {
        const value = JSON.parse(line.slice(progressPrefix.length));
        const pair = value.progress;
        if (value.nonce === diagnosticNonce && value.revision === 1 && Array.isArray(pair) && pair.length === 2 && integer(pair[0], 2) && integer(pair[1], 30) && pair[1] % 5 === 0) progress = [...pair];
      } catch {}
    }
    if (!line.startsWith(runtimePrefix) || line.length > 512) continue;
    try {
      const value = JSON.parse(line.slice(runtimePrefix.length));
      if (value.nonce === diagnosticNonce && value.revision === 1 && Array.isArray(value.kernel) && value.kernel.length === 6 && value.kernel.every(item => integer(item)) && integer(value.kernel[5], 64 << 20)) kernel = [...value.kernel];
    } catch {}
  }
  for (const line of lines) {
    const offset = line.indexOf(diagnosticPrefix);
    if (offset < 0 || line.length - offset > 8192) continue;
    try {
      const value = JSON.parse(line.slice(offset + diagnosticPrefix.length));
      if (value?.nonce !== diagnosticNonce || value.revision !== 1 || !stages.includes(value.stage) || !["normal", "delayed", "mixed"].includes(value.scenario)) continue;
      const out = { revision: 1, stage: value.stage, scenario: value.scenario };
      if (integer(value.seat, 3)) out.seat = value.seat;
      for (const key of ["trial", "source", "identity"]) if (typeof value[key] === "string" && /^[a-f0-9]{64}$/.test(value[key])) out[key] = value[key];
      if (integer(value.index, 128)) out.index = value.index;
      if (typeof value.negative === "boolean") out.negative = value.negative;
      if (typeof value.initialization === "boolean") out.initialization = value.initialization;
      if (["unknown", "dom", "top", "host", "recovery", "source", "frame", "pixel"].includes(value.reason)) out.reason = value.reason;
      if (Array.isArray(value.pair) && value.pair.length === 6 && value.pair.every(item => integer(item))) out.pair = value.pair;
      if (["fluency.browser", "fluency.ready", "fluency.capture", "fluency.clone", "fluency.platform", "fluency.canvas", "fluency.causal", "fluency.input", "fluency.readiness", "fluency.samples", "unknown"].includes(value.kind)) out.kind = value.kind;
      if (value.stage === "failure" && value.kind === "fluency.ready" && ["sync-failed", "sync-repeated", "disabled-after-two-RAF", "timeout"].includes(value.readyCode) && ["actual", "control"].includes(value.readySide)) {
        out.readyCode = value.readyCode;
        out.readySide = value.readySide;
        for (const key of ["readyInitialFrame", "readyObservedFrame"]) if (integer(value[key])) out[key] = value[key];
      }
      for (const side of ["actual", "control"]) {
        const state = snapshot(value[side]);
        if (state) out[side] = state;
      }
      rows.set(value.stage, out);
    } catch {}
  }
  if (kernel && rows.has("failure")) rows.get("failure").kernel = kernel;
  if (progress) process.stderr.write(progressPrefix + JSON.stringify({ revision: 1, progress }) + "\n");
  let previous;
  const history = new Map();
  let total = 0;
  let truncated = false;
  for (const stage of stages) {
    const row = rows.get(stage);
    if (!row) continue;
    let out = previous ? { ...difference(row, previous), revision: 1, stage, delta: true } : row;
    const candidates = [out];
    for (const [base, prior] of history) candidates.push({ ...difference(row, prior), revision: 1, stage, delta: true, base });
    for (const candidate of [...candidates]) {
      if (row.actual && row.control) candidates.push({ ...candidate, control: difference(row.control, row.actual), controlBase: "actual" });
    }
    for (const candidate of candidates) if (Buffer.byteLength(JSON.stringify(wireDiagnostic(candidate))) < Buffer.byteLength(JSON.stringify(wireDiagnostic(out)))) out = candidate;
    const line = diagnosticPrefix + JSON.stringify(wireDiagnostic(out)) + "\n";
    if (total + Buffer.byteLength(line) > 2950) { truncated = true; continue; }
    total += Buffer.byteLength(line);
    process.stderr.write(line);
    previous = row;
    history.set(stage, row);
  }
  if (truncated) process.stderr.write(diagnosticPrefix + '{"revision":1,"stage":"failure","truncated":true}\n');
}

try {
  const result = execFileSync("/kit/fluency-host", ["--fluency-host"], {
    env: { ...process.env, GOMEMLIMIT: "512MiB", STUDIO_FLUENCY_WORK: "/tmp", STUDIO_FLUENCY_DIAGNOSTIC_NONCE: diagnosticNonce },
    encoding: "utf8",
    maxBuffer: 8 << 20,
    stdio: ["ignore", "pipe", "pipe"],
  });
  process.stdout.write(result);
} catch (error) {
  if (error.stdout && Buffer.byteLength(error.stdout) <= (8 << 20))
    process.stdout.write(error.stdout);
  diagnostics(error.stderr);
  process.stderr.write("fluency.host isolated browser helper failed\n");
  process.exitCode = 1;
}
