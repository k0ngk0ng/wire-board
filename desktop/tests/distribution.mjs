import assert from "node:assert/strict";
import { createHash, createPublicKey, verify } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const manifest = JSON.parse(
  await readFile(join(root, "web/src/releases/desktop.json")),
);
const check = (key, bytes, signature) =>
  verify(
    null,
    bytes,
    createPublicKey({
      key: Buffer.from(key, "base64"),
      type: "spki",
      format: "der",
    }),
    Buffer.from(signature, "base64"),
  );
const hash = (data) => createHash("sha256").update(data).digest("hex");
assert.notEqual(manifest.packageKey, manifest.updateKey);
for (const platform of ["macos-aarch64", "windows-x86_64"]) {
  const data = manifest.platforms[platform];
  const bytes = await readFile(
    join(
      root,
      ".local/_common/desktop-client/build/stable",
      platform,
      manifest.version,
      "Joyverse.zip",
    ),
  );
  const paths = execFileSync(
    "unzip",
    [
      "-Z1",
      join(
        root,
        ".local/_common/desktop-client/build/stable",
        platform,
        manifest.version,
        "Joyverse.zip",
      ),
    ],
    { encoding: "utf8" },
  )
    .trim()
    .split("\n");
  assert.ok(
    paths.every(
      (path) =>
        !path.includes("._") &&
        !path.includes("__MACOSX") &&
        !path.includes(".."),
    ),
  );
  assert.equal(bytes.length, data.bytes);
  assert.equal(hash(bytes), data.sha256);
  const bin = execFileSync(
    "unzip",
    [
      "-p",
      join(
        root,
        ".local/_common/desktop-client/build/stable",
        platform,
        manifest.version,
        "Joyverse.zip",
      ),
      platform === "macos-aarch64"
        ? "Joyverse.app/Contents/MacOS/joyverse"
        : "Joyverse/Joyverse.exe",
    ],
    { maxBuffer: 10000000 },
  );
  for (const variable of ["PUBLIC_ORIGIN", "CDN_ORIGIN"]) {
    const value = execFileSync("gh", ["variable", "get", variable], {
      encoding: "utf8",
    }).trim();
    assert.match(value, /^https:\/\/[^/]+$/);
    assert.ok(bin.includes(value));
  }
  assert.ok(!bin.includes("JOYVERSE_TEST_HOME"));
  assert.ok(check(manifest.packageKey, bytes, data.signature));
  assert.ok(!check(manifest.updateKey, bytes, data.signature));
  const payload = Buffer.from(data.ticket.payload, "base64");
  assert.ok(check(manifest.updateKey, payload, data.ticket.signature));
  const release = JSON.parse(payload);
  assert.equal(release.platform, platform);
  assert.equal(release.version, manifest.version);
  assert.equal(release.channel, "stable");
  const source = platform === "macos-aarch64" ? bytes : bin;
  assert.equal(release.sha256, hash(source));
  assert.ok(check(manifest.packageKey, source, release.package_signature));
  assert.ok(check(manifest.packageKey, bin, release.application_signature));
  console.log(platform, manifest.version, bytes.length, data.sha256);
}
