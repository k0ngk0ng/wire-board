import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  createHash,
  createPrivateKey,
  createPublicKey,
  verify,
} from "node:crypto";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const root = fileURLToPath(new URL("../../", import.meta.url));
const work = join(root, ".local/_common/desktop-client");
const reports = join(work, "reports");
await mkdir(reports, { recursive: true });
const version = process.env.JOYVERSE_VERSION ?? "0.1.0";
assert.match(version, /^\d+\.\d+\.\d+$/);
const privateKey = createPrivateKey(
  await readFile(join(work, "local-signing-key.pem")),
);
const publicKey = createPublicKey(privateKey);
const fingerprint = publicKey
  .export({ type: "spki", format: "der" })
  .subarray(-32)
  .toString("hex");
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const report = { channel: "local", version, packages: [] };
const sha = [];
for (const platform of ["macos-aarch64", "windows-x86_64"]) {
  const mac = platform.startsWith("macos");
  const dir = join(work, "build/local", platform, version);
  const archive = join(dir, "Joyverse.zip");
  execFileSync("unzip", ["-tq", archive]);
  const files = execFileSync("unzip", ["-Z1", archive], { encoding: "utf8" })
    .trim()
    .split("\n");
  assert.ok(
    files.every(
      (path) =>
        path.startsWith(mac ? "Joyverse.app/" : "Joyverse/") &&
        !path.includes(".."),
    ),
  );
  assert.ok(
    !files.some((path) =>
      /\.(?:rs|go|js|ts|pem|wasm|webp|db|wav|flac)$/i.test(path),
    ),
  );
  const getFile = (path) =>
    execFileSync("unzip", ["-p", archive, path], { maxBuffer: 33554432 });
  const executable = mac
    ? "Joyverse.app/Contents/MacOS/joyverse"
    : "Joyverse/Joyverse.exe";
  const license = mac ? "Joyverse.app/Contents/Resources/" : "Joyverse/";
  assert.deepEqual(
    getFile(license + "LICENSE"),
    await readFile(join(root, "LICENSE")),
  );
  assert.ok(getFile(license + "DEPENDENCIES.txt").includes("wry "));
  if (mac)
    execFileSync("codesign", [
      "--verify",
      "--strict",
      "--deep",
      join(dir, "Joyverse.app"),
    ]);
  else assert.ok(files.includes("Joyverse/WebView2Loader.dll"));
  const bin = getFile(executable);
  assert.equal(bin.includes(fingerprint), true);
  assert.equal(bin.includes("JOYVERSE_TEST_HOME"), false);
  assert.equal(bin.includes("BEGIN PRIVATE KEY"), false);
  const update = join(work, "build/updates/desktop/local", platform);
  const ticket = JSON.parse(await readFile(join(update, "latest.json")));
  const payload = Buffer.from(ticket.payload, "base64");
  assert.ok(
    verify(null, payload, publicKey, Buffer.from(ticket.signature, "base64")),
  );
  const data = JSON.parse(payload);
  const zip = await readFile(archive);
  const expected = mac ? zip : bin;
  assert.deepEqual(data, {
    channel: "local",
    version,
    platform,
    bytes: expected.length,
    sha256: digest(expected),
  });
  assert.deepEqual(
    await readFile(join(update, data.sha256 + (mac ? ".zip" : ".exe"))),
    expected,
  );
  const name = platform + "/" + version + "/Joyverse.zip";
  sha.push(digest(zip) + "  " + name);
  report.packages.push({
    platform,
    archive: name,
    bytes: zip.length,
    sha256: digest(zip),
    executableBytes: bin.length,
    executableSha256: digest(bin),
    updateSignatureVerified: true,
  });
}
await writeFile(join(work, "build/local/SHA256SUMS"), sha.join("\n") + "\n");
await writeFile(
  join(reports, "packages.json"),
  JSON.stringify({ ...report, passed: true }, null, 2) + "\n",
);
console.log(JSON.stringify(report));
