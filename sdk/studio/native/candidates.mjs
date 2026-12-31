import assert from "node:assert/strict";
import {
  createHash,
  createPublicKey,
  createPrivateKey,
  sign,
} from "node:crypto";
import { link, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { unzipSync } from "../../../web/node_modules/fflate/esm/index.mjs";
import { studioTicket } from "./ticket.mjs";

const sourceSHA = process.argv[2];
assert.match(sourceSHA, /^[0-9a-f]{40}$/);
const version = "0.10.0";
const previous = "0.9.1";
const product = "studio";
const root = resolve(".local/_common/studio/native");
const base = join(root, "output");
const output = join(base, "candidates", sourceSHA);
const delivery = join(output, "delivery");
await mkdir(delivery, { recursive: true });
const digest = (data) => createHash("sha256").update(data).digest("hex");
const keys = JSON.parse(await readFile("web/src/releases/desktop.json"));
const release = JSON.parse(await readFile("web/src/releases/studio.json"));
const privateKey = async (file) => createPrivateKey(await readFile(file));
const signer = await privateKey(
  ".local/_common/desktop-release/application.pem",
);
const exportKey = (k) =>
  createPublicKey(k).export({ type: "spki", format: "der" }).toString("base64");
assert.equal(exportKey(signer), keys.packageKey);
assert.equal(release.kit.packageKey, keys.packageKey);
const trialKeys = JSON.parse(
  await readFile(join(root, "tmp/trial-public.json")),
);
const trialSigner = await privateKey(join(root, "tmp/packageKey.pem"));
const trialManifest = await privateKey(join(root, "tmp/updateKey.pem"));
for (const k of [trialKeys.packageKey, trialKeys.updateKey]) {
  assert.ok(k !== keys.packageKey && k !== keys.updateKey);
}
const manifest = { product, version, sourceSHA, platforms: {} };
for (const platform of ["macos-aarch64", "windows-x86_64"]) {
  const identity = {
    product,
    platform,
    version,
    previous,
    revision: sourceSHA,
    catalog: release.kit.catalog,
    files: {},
  };
  const records = {};
  manifest.platforms[platform] = { files: records };
  const target = join(output, platform);
  await mkdir(target, { recursive: true });
  const record = async (name, b) => {
    const item = { bytes: b.length, sha256: digest(b) };
    const path = join(target, name);
    try {
      await writeFile(path, b, { flag: "wx" });
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      assert.equal(digest(await readFile(path)), item.sha256);
    }
    const asset = platform + "-" + name;
    const transfer = join(delivery, asset);
    try {
      await link(path, transfer);
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      assert.equal(digest(await readFile(transfer)), item.sha256);
    }
    records[name] = { asset, ...item };
    return item;
  };
  for (const [name, channel, v] of [
    ["stable.zip", "stable", version],
    ["before.zip", "test", previous],
    ["trial.zip", "test", version],
  ]) {
    const path = join(
      base,
      channel,
      platform,
      "Joyverse-Studio-" + v + "-" + platform + ".zip",
    );
    const raw = await readFile(path);
    const area =
      platform === "macos-aarch64"
        ? "Joyverse Studio.app/Contents/"
        : "Joyverse Studio/";
    const archive = unzipSync(raw);
    const res = area + "Resources/";
    const core = Buffer.from(
      archive[
        res + "studio-core" + (platform === "macos-aarch64" ? "" : ".exe")
      ],
    );
    const published = channel === "stable";
    for (const key of ["packageKey", "updateKey"]) {
      assert.equal(core.includes(keys[key]), published);
      assert.equal(core.includes(trialKeys[key]), !published);
    }
    const templates = JSON.parse(Buffer.from(archive[res + "templates.json"]));
    assert.equal(templates.length, release.templates.length);
    assert.equal(templates.length, 43);
    for (const item of release.templates) {
      assert.equal(
        templates.find((t) => t.source === item.source)?.digest,
        item.digest,
      );
      assert.equal(
        digest(archive[res + "templates/" + item.source + ".zip"]),
        item.digest,
      );
    }
    assert.ok(
      Object.keys(archive).every(
        (k) =>
          k.startsWith(area) &&
          !k.includes("..") &&
          !/\.(pem|key|nes|rom|env|html?|pdb)$/i.test(k),
      ),
    );
    identity.files[name] = await record(name, raw);
    if (name === "trial.zip") {
      const ticket = studioTicket(
        raw,
        version,
        platform,
        trialSigner,
        trialManifest,
        trialKeys,
      );
      identity.files["ticket.json"] = await record(
        "ticket.json",
        Buffer.from(JSON.stringify(ticket) + "\n"),
      );
    }
  }
  const body = Buffer.from(JSON.stringify(identity, null, 2) + "\n");
  await record("identity.json", body);
  await record(
    "identity.sig",
    Buffer.from(sign(null, body, signer).toString("base64") + "\n"),
  );
}
const data = Buffer.from(JSON.stringify(manifest, null, 2) + "\n");
await writeFile(join(delivery, "candidate-manifest.json"), data);
console.log("Studio candidates", sourceSHA, digest(data));
