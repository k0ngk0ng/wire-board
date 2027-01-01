import assert from "node:assert/strict";
import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { promisify } from "node:util";
import { setTimeout as pause } from "node:timers/promises";
import { join, dirname, resolve, sep } from "node:path";
import { tmpdir } from "node:os";
import {
  mkdir,
  mkdtemp,
  readFile,
  writeFile,
  copyFile,
  readdir,
  rm,
  stat,
} from "node:fs/promises";
import { unzipSync } from "../../../web/node_modules/fflate/esm/index.mjs";

const [input, output] = process.argv.slice(2).map((x) => resolve(x));
const mac = process.platform === "darwin" && process.arch === "arm64";
assert.ok(mac || (process.platform === "win32" && process.arch === "x64"));
const os = mac ? "macos" : "windows";
const platform = mac ? "macos-aarch64" : "windows-x86_64";
const suffix = mac ? "" : ".exe";
const revision = process.env.STUDIO_NATIVE_SOURCE;
assert.match(revision, /^[a-f0-9]{40}$/);
const digest = (b) => createHash("sha256").update(b).digest("hex");
const json = async (file) => JSON.parse(await readFile(file, "utf8"));
const release = await json("web/src/releases/studio.json");
const keys = await json("web/src/releases/desktop.json");
const signature = await readFile(join(input, "identity.sig"), "utf8");
const body = await readFile(join(input, "identity.json"));
const key = createPublicKey({
  key: Buffer.from(keys.packageKey, "base64"),
  format: "der",
  type: "spki",
});
assert.ok(verify(null, body, key, Buffer.from(signature.trim(), "base64")));
const identity = JSON.parse(body);
assert.equal(identity.product, "studio");
assert.equal(identity.platform, platform);
assert.equal(identity.revision, revision);
assert.equal(identity.version, "0.10.0");
assert.equal(identity.previous, "0.9.1");
assert.equal(identity.catalog, release.kit.catalog);
assert.deepEqual(Object.keys(identity.files).sort(), [
  "before.zip",
  "stable.zip",
  "ticket.json",
  "trial.zip",
]);
assert.equal(release.templates.length, 43);
await mkdir(output, { recursive: true });
assert.equal((await readdir(output)).length, 0);
await mkdir(tmpdir(), { recursive: true });
const temp = await mkdtemp(join(tmpdir(), "studio-"));
const report = {
  revision,
  platform,
  identity: digest(body),
  stable: identity.files["stable.zip"].sha256,
  trial: identity.files["trial.zip"].sha256,
  steps: [],
  passed: false,
};
const stable = join(temp, "proof");
const archiveProof = join(output, "stable", os);
const result = join(output, os);
const run = promisify(execFile);
const baseEnv = {
  ...process.env,
  GOENV: "off",
  GOTELEMETRY: "off",
  CGO_ENABLED: "0",
  TMPDIR: temp,
  TMP: temp,
  TEMP: temp,
};
const invoke = async (name, exe, args, env = {}, timeout = 180000) => {
  console.log(name);
  try {
    await run(exe, args, {
      timeout,
      windowsHide: !name.startsWith("ui-"),
      env: { ...baseEnv, ...env },
      maxBuffer: 1 << 20,
    });
  } catch (e) {
    const diagnostic = String(e.stderr || "")
      .split("\n")
      .filter((l) => /\.mjs:\d|\.go:\d|Error:/.test(l))
      .slice(0, 4)
      .map((l) => l.slice(0, 180));
    if (!Object.keys(env).some((k) => k.startsWith("STUDIO_TEST_")))
      console.error(diagnostic.join("\n"));
    throw new Error(name + " failed (" + String(e.code || e.signal) + ")");
  }
  report.steps.push(name);
};
const test = (name, ...args) =>
  invoke(
    name,
    process.execPath,
    ["sdk/studio/tests/" + name + ".mjs", ...args],
    {},
    540000,
  );
const extract = async (name) => {
  const raw = await readFile(join(input, name));
  assert.equal(raw.length, identity.files[name].bytes);
  assert.equal(digest(raw), identity.files[name].sha256);
  if (!name.endsWith(".zip")) return;
  const where = join(temp, name.split(".")[0]);
  const prefix = mac ? "Joyverse Studio.app/Contents/" : "Joyverse Studio/";
  const files = unzipSync(raw);
  for (const [path, data] of Object.entries(files)) {
    assert.ok(
      path.startsWith(prefix) &&
        !path.includes("..") &&
        !/[\\:\x00]/.test(path),
    );
    assert.ok(!/\.(?:pem|key|nes|rom|env|url|html?|pdb)$/i.test(path));
    const dest = resolve(where, path);
    assert.ok(dest.startsWith(where + sep));
    await mkdir(dirname(dest), { recursive: true });
    await writeFile(dest, data, {
      mode: /\/(?:Studio|compile|link|studio-core)$/.test(path) ? 0o755 : 0o644,
      flag: "wx",
    });
  }
  for (const row of release.templates)
    assert.equal(
      digest(files[prefix + "Resources/templates/" + row.source + ".zip"]),
      row.digest,
    );
  const folder = join(where, prefix);
  if (mac)
    await invoke("codesign-" + name, "/usr/bin/codesign", [
      "--verify",
      "--deep",
      "--strict",
      resolve(folder, ".."),
    ]);
  return {
    exe: join(folder, mac ? "MacOS/Studio" : "Studio.exe"),
    res: join(folder, "Resources"),
    core: join(folder, "Resources", "studio-core" + suffix),
  };
};
const proof = async (from, file) => {
  const raw = await readFile(join(from, file));
  const text = raw.toString("utf8");
  assert.ok(!/wb_session|STUDIO_TEST_PASSWORD|BEGIN PRIVATE KEY/i.test(text));
  await writeFile(join(result, file), raw, { flag: "wx" });
};
const scenario = async (app, name, folder = name, env = {}) => {
  const dir = join(temp, "ui-" + folder);
  await mkdir(dir, { recursive: true });
  await invoke("ui-" + name, app.exe, [], {
    STUDIO_CHECK_DIR: dir,
    STUDIO_WELCOME_CASE: name,
    ...env,
  });
  return dir;
};
const restoreWindows = async (dir) => {
  const target = await json(join(dir, "target.json"));
  const removed = await json(join(dir, "removed.json"));
  assert.ok(removed.safe && removed.removed);
  assert.match(target.marker, /^[0-9a-f]{32}$/);
  assert.equal(dirname(resolve(target.path)), dir);
  const restore = `$ErrorActionPreference="Stop"
$path=$env:STUDIO_RECOVER_TARGET
$marker=$env:STUDIO_RECOVER_MARKER
$bin=(New-Object -ComObject Shell.Application).NameSpace(10)
$found=@($bin.Items() | Where-Object {Test-Path -LiteralPath (Join-Path $_.Path $marker)})
if ($found.Count -ne 1) {throw "Missing isolated recycle item"}
$found[0].InvokeVerb("undelete")
for ($n=0;$n -lt 100;$n++){if (Test-Path -LiteralPath (Join-Path $path $marker)){exit 0};Start-Sleep -Milliseconds 100}
throw "Restore timeout"`;
  await invoke(
    "restore",
    "powershell.exe",
    [
      "-NoLogo",
      "-NoProfile",
      "-NonInteractive",
      "-EncodedCommand",
      Buffer.from(restore, "utf16le").toString("base64"),
    ],
    {
      STUDIO_RECOVER_TARGET: target.path,
      STUDIO_RECOVER_MARKER: target.marker,
    },
  );
  assert.equal(
    await readFile(join(target.path, target.marker), "utf8"),
    target.marker,
  );
  assert.equal((await json(join(target.path, "studio.json"))).source, "blank");
  await writeFile(
    join(dir, "trash.json"),
    JSON.stringify({ ...removed, restored: true }),
  );
};
const review = async (app) => {
  const queue = join(temp, "queue");
  const catalog = join(queue, "catalog");
  await mkdir(catalog, { recursive: true });
  const entries = release.templates.filter((t) =>
    ["blank", "turnbased", "realtime"].includes(t.source),
  );
  assert.equal(entries.length, 3);
  await writeFile(join(catalog, "catalog.json"), JSON.stringify(entries));
  for (const { source } of entries)
    await copyFile(
      join(app.res, "templates", source + ".zip"),
      join(catalog, source + ".zip"),
    );
  const registry = resolve("games/registry.go");
  const entry = await readFile(registry, "utf8");
  const offset = entry.indexOf("var Legacy =");
  assert.ok(offset > 0);
  const replacement = join(queue, "registry.go");
  await writeFile(replacement, "package games\n" + entry.slice(offset));
  const overlay = join(queue, "review.json");
  await writeFile(
    overlay,
    JSON.stringify({ Replace: { [registry]: replacement } }),
  );
  const exe = join(queue, "server" + suffix);
  await invoke(
    "review-host",
    "go",
    [
      "test",
      "-mod=readonly",
      "-overlay",
      overlay,
      "-c",
      "-o",
      exe,
      "./sdk/studio/tests/native_review_test.go",
    ],
    {},
    360000,
  );
  const secret = () => randomBytes(24).toString("hex");
  const invite = secret(),
    name = "Test" + secret().slice(0, 8),
    password = secret().slice(0, 22);
  const child = spawn(exe, ["-test.run", "^TestNativeReviewQueue$"], {
    stdio: "ignore",
    windowsHide: true,
    env: {
      ...baseEnv,
      STUDIO_NATIVE_QUEUE: queue,
      STUDIO_INVITE: invite,
      STUDIO_NATIVE_AUTH: secret(),
      STUDIO_ACTIONS_TOKEN: secret(),
    },
  });
  const exit = once(child, "exit");
  try {
    for (let n = 0; n < 160; n++) {
      if (await stat(join(queue, "ready")).catch(() => null)) break;
      assert.equal(child.exitCode, null);
      await pause(100);
    }
    assert.ok(await stat(join(queue, "ready")));
    const base = "http://127.0.0.1:61347";
    const response = await fetch(base + "/api/register", {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: base },
      body: JSON.stringify({ name, password, invite }),
    });
    assert.equal(response.status, 200);
    const dir = await scenario(app, "review", "review", {
      STUDIO_TEST_AUTHOR: name,
      STUDIO_TEST_PASSWORD: password,
      STUDIO_TEST_COVER: join(app.res, "templates", "gomoku.png"),
    });
    await test("review-ui", dir, os, "queued");
    await proof(dir, "review.json");
  } finally {
    await writeFile(join(queue, "stop"), "stop");
    assert.equal((await exit)[0], 0);
  }
};
try {
  await mkdir(stable, { recursive: true });
  await mkdir(result, { recursive: true });
  const app = await extract("stable.zip");
  const old = await extract("before.zip");
  const trial = await extract("trial.zip");
  await extract("ticket.json");
  await test("desktop", app.core, stable);
  assert.equal(
    (await json(join(stable, "desktop.json"))).coreSha256,
    digest(await readFile(app.core)),
  );
  await test("desktop-stage", app.core, stable);
  await test("workbench", app.core, stable);
  await test("desktop-matrix", app.core, stable);
  const ui = await scenario(trial, "new");
  await scenario(trial, "afterCreate", "new");
  const skipped = await scenario(trial, "skip");
  await scenario(trial, "afterSkip", "skip");
  const upgrade = await scenario(trial, "upgrade");
  for (const [from, name] of [
    [skipped, "skip"],
    [skipped, "afterSkip"],
    [upgrade, "upgrade"],
  ])
    await copyFile(join(from, name + ".json"), join(ui, name + ".json"));
  await test("desktop-ui", ui, os);
  for (const name of ["ui", "afterCreate", "skip", "afterSkip", "upgrade"])
    await proof(ui, name + ".json");
  const simple = await scenario(trial, "simple");
  await test("simple", simple, os);
  await proof(simple, "simple.json");
  const login = await scenario(trial, "login");
  assert.equal((await json(join(login, "login.json"))).passed, true);
  await proof(login, "login.json");
  const trash = await scenario(trial, "trash");
  if (!mac) await restoreWindows(trash);
  const deleted = await json(join(trash, "trash.json"));
  assert.ok(deleted.safe && deleted.removed && deleted.restored);
  await proof(trash, "trash.json");
  await review(trial);
  const updateArea = join(temp, "updates");
  await test(
    "updates",
    old.exe,
    updateArea,
    join(input, "trial.zip"),
    join(input, "ticket.json"),
    identity.previous,
  );
  await proof(updateArea, "updates.json");
  report.passed = true;
} finally {
  await mkdir(archiveProof, { recursive: true });
  for (const item of [
    "desktop.json",
    "workbench.json",
    "matrix.json",
    "stage.json",
    "realtime.json",
    "turn.png",
    "realtime.png",
    "stage-failure.json",
  ]) {
    const saved = await stat(join(stable, item)).catch(() => null);
    if (report.passed && item !== "stage-failure.json")
      assert.ok(saved?.isFile(), "missing native artifact " + item);
    if (saved?.isFile())
      await copyFile(join(stable, item), join(archiveProof, item));
  }
  const status = JSON.stringify(report, null, 2);
  await writeFile(join(output, "report.json"), status);
  await writeFile(join(result, "report.json"), status);
  await rm(temp, {
    recursive: true,
    force: true,
    maxRetries: 6,
    retryDelay: 500,
  });
}
