import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const windows = process.platform === "win32";
const [zip, metadata] = process.argv.slice(2);
const sdk = JSON.parse(await readFile(metadata, "utf8"));
const bytes = await readFile(zip);
const key = createPublicKey({
  key: Buffer.from(sdk.packageKey, "base64"),
  type: "spki",
  format: "der",
});
assert.equal(bytes.length, sdk.bytes);
assert.equal(createHash("sha256").update(bytes).digest("hex"), sdk.sha256);
assert.ok(verify(null, bytes, key, Buffer.from(sdk.signature, "base64")));

const base = resolve(".local/_common/desktop-client/tmp");
await mkdir(base, { recursive: true });
const cwd = await mkdtemp(join(base, "乐境 SDK "));
const env = { ...process.env, TEMP: cwd, TMP: cwd, TMPDIR: cwd, NODE_PATH: "" };
const options = { cwd, env, encoding: "utf8" };
const failures = [];
const manifest = join("sdk", "example", "game.json");
const previous = "last-release.json";

function check(code, ...args) {
  const command = [join("sdk", "versions.mjs"), manifest, ...args];
  const run = spawnSync(process.execPath, command, options);
  assert.equal(run.status, code ? 1 : 0, run.stdout + run.stderr);
  const result = JSON.parse(run.stdout);
  assert.equal(result.passed, !code);
  if (code) {
    assert.equal(result.code, code);
    failures.push(code);
  }
  return result;
}

try {
  if (windows) {
    execFileSync(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$ErrorActionPreference='Stop'; Expand-Archive -LiteralPath $env:SDK_ARCHIVE -DestinationPath $env:SDK_OUTPUT",
      ],
      {
        ...options,
        env: { ...env, SDK_ARCHIVE: resolve(zip), SDK_OUTPUT: cwd },
      },
    );
  } else {
    execFileSync("unzip", ["-q", resolve(zip)], options);
  }
  execFileSync(
    process.execPath,
    ["--test", join("sdk", "example", "test.mjs")],
    options,
  );
  const initial = check(null);
  assert.equal(initial.action, "new");
  assert.ok(initial.bytes > 0);
  await writeFile(join(cwd, previous), JSON.stringify(initial.release));
  const repeat = check(null, previous);
  assert.equal(repeat.action, "reuse");
  assert.equal(repeat.bytes, 0);
  const spec = JSON.parse(await readFile(join(cwd, manifest), "utf8"));
  const change = (patch) =>
    writeFile(join(cwd, manifest), JSON.stringify({ ...spec, ...patch }));
  await change({ version: "1.0.1" });
  const versionOnly = check(null, previous);
  assert.equal(versionOnly.action, "update");
  assert.equal(versionOnly.bytes, 0);
  await change({ version: "0.9.0" });
  check("VERSION_DOWNGRADE", previous);
  await change({ protocol: 2 });
  check("SYNC_PROTOCOL", previous);
  const file = spec.files[0];
  await change({ files: [file, { ...file, path: file.path.toUpperCase() }] });
  check("OBJECT_PATH");
  await change({ files: [{ ...file, path: "/../outside.mjs" }] });
  check("OBJECT_PATH");
  await change({});
  const target = join(cwd, "sdk", "example", file.path.slice(1));
  const modified = Buffer.concat([await readFile(target), Buffer.from("\n")]);
  await writeFile(target, modified);
  check("VERSION_CONFLICT", previous);
  await change({ version: "1.0.1" });
  const updated = check(null, previous);
  assert.equal(updated.action, "update");
  assert.equal(updated.bytes, modified.length);
  assert.deepEqual(updated.missing, [file.path]);
  console.log(
    JSON.stringify({
      passed: true,
      platform: process.platform,
      arch: process.arch,
      node: process.version,
      sdk: sdk.version,
      sha256: sdk.sha256,
      example: initial.release.gameId,
      revision: initial.release.revision,
      initialBytes: initial.bytes,
      reuseBytes: repeat.bytes,
      versionOnlyBytes: versionOnly.bytes,
      updatedBytes: updated.bytes,
      rejected: failures,
    }),
  );
} finally {
  await rm(cwd, { recursive: true, force: true });
}
