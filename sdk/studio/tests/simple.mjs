import { readFile } from "node:fs/promises";
import { join } from "node:path";
import assert from "node:assert/strict";
const [folder, platform] = process.argv.slice(2);
const proof = JSON.parse(await readFile(join(folder, "simple.json"), "utf8"));
assert.equal(proof.platform, platform);
for (const key of [
  "newGame",
  "existing",
  "copy",
  "prompt",
  "launch",
  "notSent",
  "safety",
  "files",
  "checked",
  "sameFolder",
  "limits",
  "empty",
])
  assert.equal(proof[key], true, key);
for (const name of ["simple", "request", "handoff", "verified"]) {
  const png = await readFile(join(folder, name + ".png"));
  assert.equal(png.readUInt32BE(0), 0x89504e47);
  assert.ok(png.length > 7000);
}
console.log(platform, proof);
