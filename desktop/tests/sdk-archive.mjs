import assert from "node:assert/strict";
import { createHash, createPublicKey, verify } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const work = join(root, ".local/_common/desktop-client");
const release = JSON.parse(
  await readFile(join(root, "web/src/releases/sdk.json")),
);
const archive = join(work, "build/sdk", release.version, "joyverse-sdk.zip");
const bytes = await readFile(archive);
assert.equal(bytes.length, release.bytes);
assert.equal(createHash("sha256").update(bytes).digest("hex"), release.sha256);
const key = createPublicKey({
  key: Buffer.from(release.packageKey, "base64"),
  format: "der",
  type: "spki",
});
assert.ok(verify(null, bytes, key, Buffer.from(release.signature, "base64")));
const names = execFileSync("unzip", ["-Z1", archive], { encoding: "utf8" })
  .trim()
  .split("\n");
assert.deepEqual(
  names.sort(),
  [
    "LICENSE",
    "sdk/README.md",
    "sdk/example/game.json",
    "sdk/example/rules.mjs",
    "sdk/example/test.mjs",
    "sdk/game-version.ts",
    "sdk/versions.mjs",
  ].sort(),
);
for (const name of names)
  assert.deepEqual(
    execFileSync("unzip", ["-p", archive, name]),
    await readFile(join(root, name)),
  );
await mkdir(join(work, "tmp"), { recursive: true });
await mkdir(join(work, "reports"), { recursive: true });
const cwd = await mkdtemp(join(work, "tmp/sdk-archive-"));
try {
  execFileSync("unzip", ["-q", archive], { cwd });
  const node = (...args) =>
    execFileSync(process.execPath, args, {
      cwd,
      encoding: "utf8",
      env: { HOME: cwd, TMPDIR: cwd },
    });
  node("--test", "sdk/example/test.mjs");
  const inspect = (...args) =>
    JSON.parse(node("sdk/versions.mjs", "sdk/example/game.json", ...args));
  const first = inspect();
  assert.ok(first.passed && first.action === "new" && first.bytes > 0);
  await writeFile(join(cwd, "last.json"), JSON.stringify(first.release));
  const reuse = inspect("last.json");
  assert.ok(reuse.passed && reuse.action === "reuse" && reuse.bytes === 0);
  const proof = {
    passed: true,
    version: release.version,
    sha256: release.sha256,
    example: first.release.gameId,
    bytes: bytes.length,
    reuse: reuse.bytes,
  };
  await writeFile(
    join(work, "reports/sdk-package.json"),
    JSON.stringify(proof, null, 2) + "\n",
  );
  console.log(proof);
} finally {
  await rm(cwd, { recursive: true, force: true });
}
