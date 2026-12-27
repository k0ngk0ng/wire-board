import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, createPublicKey, verify } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { unzipSync } from "../../web/node_modules/fflate/esm/index.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const work = join(root, ".local/_common/desktop-client");
const folder = join(work, "build/installer-candidates");
const result = join(work, "reports/mac-dmg");
const system = "macos-aarch64";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const load = async (path) => JSON.parse(await readFile(path));
const release = await load(join(root, "web/src/releases/desktop.json"));
const studio = await load(join(root, "web/src/releases/studio-apps.json"));
const verifyKey = createPublicKey({
  key: Buffer.from(release.packageKey, "base64"),
  format: "der",
  type: "spki",
});
const invoke = (tool, args) =>
  execFileSync(tool, args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
const check = (data, sig) =>
  verify(null, data, verifyKey, Buffer.from(sig, "base64"));
const expectations = new Map([
  ["player", [release, "Joyverse.app", "app.joyverse.client", "joyverse"]],
  ["studio", [studio, "Joyverse Studio.app", "app.joyverse.studio", "Studio"]],
]);
await mkdir(result, { recursive: true });
await mkdir(join(work, "tmp"), { recursive: true });
const manifest = await load(join(folder, "installers.json"));
assert.equal(manifest.packageKey, release.packageKey);
assert.deepEqual(Object.keys(manifest.apps).sort(), ["player", "studio"]);
const rows = [];
for (const [kind, [entry, name, identifier, program]] of expectations) {
  const info = manifest.apps[kind];
  const item = entry.platforms[system];
  assert.equal(info.source, item.sha256);
  assert.equal(info.platform, system);
  assert.equal(info.version, entry.version);
  const expectedName =
    name.slice(0, -4).replaceAll(" ", "-") +
    "-" +
    entry.version +
    "-" +
    system +
    ".dmg";
  assert.equal(info.file, expectedName);
  const source =
    kind === "player"
      ? join(work, "build/stable", system, entry.version, "Joyverse.zip")
      : join(
          root,
          ".local/_common/studio/native/output/stable",
          system,
          expectedName.replace(".dmg", ".zip"),
        );
  const zip = await readFile(source);
  assert.equal(sha(zip), item.sha256);
  assert.ok(check(zip, item.signature));
  const original = unzipSync(zip);
  const image = join(folder, expectedName);
  const body = await readFile(image);
  assert.equal(sha(body), info.sha256);
  assert.equal(body.length, info.bytes);
  assert.ok(check(body, info.signature));
  assert.ok(!check(body.subarray(1), info.signature));
  assert.ok(!check(body, item.signature));
  assert.equal(
    body.toString("ascii", body.length - 512, body.length - 508),
    "koly",
  );
  invoke("/usr/bin/hdiutil", ["verify", image]);
  const scratch = await mkdtemp(join(work, "tmp", "dmg-audit-"));
  const volume = join(scratch, "volume");
  await mkdir(volume, { recursive: true });
  let attached = false;
  try {
    invoke("/usr/bin/hdiutil", [
      "attach",
      image,
      "-readonly",
      "-nobrowse",
      "-mountpoint",
      volume,
    ]);
    attached = true;
    const items = await readdir(volume);
    assert.deepEqual(items.filter((f) => !f.startsWith(".")).sort(), [
      "Applications",
      name,
    ]);
    assert.equal(await readlink(join(volume, "Applications")), "/Applications");
    assert.ok((await stat(join(volume, ".DS_Store"))).size > 1024);
    assert.ok((await stat(join(volume, ".background.tiff"))).size > 1024);
    const installed = join(scratch, name);
    invoke("/usr/bin/ditto", [join(volume, name), installed]);
    const files = (
      await readdir(installed, { recursive: true, withFileTypes: true })
    ).filter((f) => !f.isDirectory());
    const expected = Object.keys(original).filter((f) => !f.endsWith("/"));
    assert.equal(files.length, expected.length);
    for (const file of files) {
      assert.ok(file.isFile());
      const path = join(file.parentPath, file.name);
      const key = path.slice(scratch.length + 1);
      assert.ok(
        original[key] && (await readFile(path)).equals(original[key]),
        key,
      );
    }
    const binary = join(installed, "Contents/MacOS", program);
    assert.equal(invoke("/usr/bin/lipo", ["-archs", binary]), "arm64");
    const plist = (key) =>
      invoke("/usr/bin/plutil", [
        "-extract",
        key,
        "raw",
        join(installed, "Contents/Info.plist"),
      ]);
    assert.equal(plist("CFBundleIdentifier"), identifier);
    assert.equal(plist("CFBundleShortVersionString"), info.version);
    invoke("/usr/bin/codesign", ["--verify", "--deep", "--strict", installed]);
    if (kind === "studio") {
      for (const tool of ["compile", "link", "studio-core"]) {
        assert.ok(
          (await stat(join(installed, "Contents/Resources", tool))).mode &
            0o111,
        );
      }
    }
    rows.push({
      kind,
      version: info.version,
      file: info.file,
      sha256: info.sha256,
      bytes: body.length,
      source: info.source,
      identifier,
      verifiedFiles: expected.length,
      signature: true,
      modifiedRejected: true,
      mountAndCopy: true,
      applicationsLink: true,
    });
  } finally {
    if (attached) invoke("/usr/bin/hdiutil", ["detach", volume]);
    await rm(scratch, { recursive: true, force: true });
  }
}
await writeFile(
  join(result, "verification.json"),
  JSON.stringify({ passed: true, rows }, null, 2) + "\n",
);
console.log(JSON.stringify(rows));
