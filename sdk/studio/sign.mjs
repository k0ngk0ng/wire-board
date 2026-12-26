import {
  createHash,
  createPrivateKey,
  createPublicKey,
  sign,
} from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import assert from "node:assert/strict";
import {
  unzipSync,
  strFromU8,
} from "../../web/node_modules/fflate/esm/index.mjs";
const root = resolve(".local/_common/studio");
const out = join(root, "release", "objects");
const dist = join(root, "release", "dist");
const hash = (b) => createHash("sha256").update(b).digest("hex");
const key = createPrivateKey(
  await readFile(".local/_common/desktop-release/application.pem"),
);
const packageKey = createPublicKey(key)
  .export({ type: "spki", format: "der" })
  .toString("base64");
const trusted = JSON.parse(
  await readFile("web/src/releases/desktop.json"),
).packageKey;
assert.equal(trusted, packageKey);
const kit = JSON.parse(await readFile(join(dist, "kit.json")));
const catalog = await readFile(join(root, "catalog", "catalog.json"));
assert.equal(hash(catalog), kit.catalog);
const templates = JSON.parse(catalog);
const bytes = await readFile(
  join(dist, "Joyverse-Studio-" + kit.version + ".zip"),
);
const entry = strFromU8(unzipSync(bytes)["Studio.html"]);
const data = JSON.parse(entry.split('id="library">')[1].split("</script>")[0]);
assert.ok(process.env.PUBLIC_ORIGIN && data.site === process.env.PUBLIC_ORIGIN);
assert.deepEqual(data.templates, templates);
await mkdir(out, { recursive: true });
async function seal(item, source) {
  const sha = hash(source);
  assert.equal(sha, item.sha256 ?? item.digest);
  assert.equal(source.length, item.bytes);
  item.signature = sign(null, source, key).toString("base64");
  await writeFile(join(out, sha + ".zip"), source);
}
kit.packageKey = packageKey;
await seal(kit, bytes);
for (const item of templates) {
  const raw = await readFile(join(root, "catalog", item.source + ".zip"));
  assert.ok(raw.equals(Buffer.from(data.archives[item.source], "base64")));
  await seal(item, raw);
}
await writeFile(
  "web/src/releases/studio.json",
  JSON.stringify({ kit, templates }, null, 2) + "\n",
);
console.log("signed", kit.version, templates.length, kit.sha256);
