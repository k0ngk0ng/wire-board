import assert from "node:assert/strict";
import { studioTicket } from "./ticket.mjs";
import {
  createPrivateKey,
  createPublicKey,
  sign,
  verify,
  createHash,
} from "node:crypto";
import { join, resolve } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { unzipSync } from "../../../web/node_modules/fflate/esm/index.mjs";

const root = resolve(".local/_common/studio");
const objects = join(root, "release/objects");
await mkdir(objects, { recursive: true });
const hash = (b) => createHash("sha256").update(b).digest("hex");
const key = createPrivateKey(
  await readFile(".local/_common/desktop-release/application.pem"),
);
const verifier = createPrivateKey(
  await readFile(".local/_common/desktop-release/manifest.pem"),
);
const keys = JSON.parse(await readFile("web/src/releases/desktop.json"));
const published = JSON.parse(await readFile("web/src/releases/studio.json"));
const trusted = JSON.parse(
  await readFile("web/src/releases/desktop.json"),
).packageKey;
assert.equal(
  createPublicKey(key)
    .export({ type: "spki", format: "der" })
    .toString("base64"),
  trusted,
);
assert.equal(published.kit.packageKey, trusted);
const report = async (name) =>
  JSON.parse(await readFile(join(root, "native/results", name)));
const mac = await report("stable/macos/desktop.json");
const win = await report("stable/windows/desktop.json");
assert.ok(
  mac.passed &&
    win.passed &&
    mac.os === "darwin" &&
    win.os === "win32" &&
    mac.digest === win.digest,
);
const release = {
  version: "0.10.0",
  catalog: published.kit.catalog,
  platforms: {},
};
for (const platform of ["macos-aarch64", "windows-x86_64"]) {
  const isMac = platform === "macos-aarch64";
  const ui = await report((isMac ? "macos" : "windows") + "/ui.json");
  const os = isMac ? "macos" : "windows";
  const proof = await report(os + "/report.json");
  assert.ok(proof.passed && proof.platform === platform);
  assert.match(proof.revision, /^[0-9a-f]{40}$/);
  assert.equal(proof.revision, process.env.STUDIO_NATIVE_SOURCE);
  const declaration = await readFile(
    join(
      root,
      "native/output/candidates",
      proof.revision,
      platform,
      "identity.json",
    ),
  );
  assert.equal(hash(declaration), proof.identity);
  const signature = await readFile(
    join(
      root,
      "native/output/candidates",
      proof.revision,
      platform,
      "identity.sig",
    ),
    "utf8",
  );
  assert.ok(
    verify(
      null,
      declaration,
      createPublicKey(key),
      Buffer.from(signature, "base64"),
    ),
  );
  const candidate = JSON.parse(declaration);
  assert.equal(candidate.revision, proof.revision);
  assert.equal(candidate.version, release.version);
  assert.equal(candidate.catalog, release.catalog);
  assert.equal(candidate.platform, platform);
  assert.equal(candidate.files["stable.zip"].sha256, proof.stable);
  assert.equal(candidate.files["trial.zip"].sha256, proof.trial);
  const workbench = await report("stable/" + os + "/workbench.json");
  assert.ok(
    workbench.passed &&
      workbench.cancel &&
      workbench.retry &&
      workbench.changed,
  );
  assert.deepEqual(workbench.storage, { completed: [1, 2], secondProject: 0 });
  assert.equal(workbench.templates.length, published.templates.length);
  assert.ok(ui.changedOnly && ui.toggleAI && ui.normalCheck && ui.fileGroups);
  const queue = await report(os + "/review.json");
  assert.equal(queue.status, "queued");
  assert.equal(queue.platform, os);
  assert.equal(queue.loggedOut, true);
  assert.ok(queue.switched && queue.cover && queue.stages >= 5);
  const trash = await report(os + "/trash.json");
  assert.ok(trash.removed && trash.restored && trash.safe);
  assert.equal(queue.doubleSubmit, false);
  assert.ok(queue.reopened && queue.readOnly && queue.direct);
  assert.match(queue.digest, /^[0-9a-f]{64}$/);
  for (const name of ["skip", "afterSkip", "afterCreate", "upgrade"]) {
    const check = await report(os + "/" + name + ".json");
    assert.ok(check.passed && check.platform === os);
  }
  assert.ok(
    ui.firstRun &&
      ui.back &&
      ui.validations &&
      ui.blankProject &&
      ui.localOnly &&
      ui.templateChoice &&
      ui.toolSelection &&
      ui.board &&
      ui.center &&
      ui.savedSettings &&
      ui.toolsSafe &&
      ui.created &&
      ui.edited &&
      ui.external &&
      ui.prompt &&
      ui.version === 2,
  );
  const folder = join(root, "native/output/stable", platform);
  const meta = JSON.parse(await readFile(join(folder, "package.json")));
  assert.equal(meta.version, release.version);
  assert.equal(meta.platform, platform);
  assert.equal(
    meta.file,
    "Joyverse-Studio-" + release.version + "-" + platform + ".zip",
  );
  const bytes = await readFile(join(folder, meta.file));
  assert.equal(hash(bytes), meta.sha256);
  assert.equal(meta.sha256, proof.stable);
  assert.equal(bytes.length, meta.bytes);
  const files = unzipSync(bytes);
  const prefix = isMac ? "Joyverse Studio.app/Contents/" : "Joyverse Studio/";
  assert.equal(
    hash(files[prefix + "Resources/studio-core" + (isMac ? "" : ".exe")]),
    (isMac ? mac : win).coreSha256,
  );
  const program = Buffer.from(
    files[prefix + (isMac ? "MacOS/Studio" : "Studio.exe")],
  );
  assert.equal(
    program.subarray(0, isMac ? 4 : 2).toString("hex"),
    isMac ? "cffaedfe" : "4d5a",
  );
  for (const marker of [
    "STUDIO_CHECK_DIR",
    "STUDIO_WELCOME_CASE",
    "STUDIO_TEST_AUTHOR",
    "STUDIO_TEST_PASSWORD",
  ])
    for (const encoding of ["utf8", "utf16le"])
      assert.equal(program.includes(Buffer.from(marker, encoding)), false);
  assert.ok(
    Object.keys(files).every(
      (name) =>
        name.startsWith(prefix) &&
        !name.includes("..") &&
        !/\.(html?|pem|url|webloc|key|pdb)$/i.test(name),
    ),
  );
  for (const template of published.templates)
    assert.equal(
      hash(files[prefix + "Resources/templates/" + template.source + ".zip"]),
      template.digest,
    );
  const updates = await report(os + "/updates.json");
  assert.ok(
    updates.passed &&
      updates.sha256 === proof.trial &&
      updates.stages[0].version === candidate.previous &&
      updates.platform === platform &&
      updates.stages.length === 6 &&
      updates.stages.at(-1).version === release.version,
  );
  assert.ok((await report(os + "/login.json")).passed);
  const item = {
    ticket: studioTicket(bytes, release.version, platform, key, verifier, keys),
    version: release.version,
    bytes: bytes.length,
    sha256: meta.sha256,
    signature: sign(null, bytes, key).toString("base64"),
  };
  release.platforms[platform] = item;
  const path = join(objects, item.sha256 + ".zip");
  try {
    await writeFile(path, bytes, { flag: "wx" });
  } catch (e) {
    if (e.code !== "EEXIST") throw e;
    assert.equal(hash(await readFile(path)), item.sha256);
  }
}
await writeFile(
  "web/src/releases/studio-apps.json",
  JSON.stringify(release, null, 2) + "\n",
);
console.log("signed", release.version, Object.keys(release.platforms));
