import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
const base = ".local/dune2/parity/evidence/";
const sample = JSON.parse(readFileSync(base + "original.json", "utf8"));
assert.equal(
  sample.rom,
  "31979d1d9a5d6fe5c9ae95f3cfc1dd6f9f51e9e075268bb8a9f9ca57da847547",
);
for (const [key, map, credits, guards] of [
  ["H8", 27, 2000, 6],
  ["H9", 17, 2500, 6],
  ["A8", 8, 2000, 7],
  ["A9", 27, 2500, 6],
  ["O8", 17, 2000, 6],
  ["O9", 8, 2000, 7],
]) {
  const row = sample.starts[key];
  assert.equal(row.id, map);
  assert.equal(row.money, credits);
  assert.deepEqual(row.structures, ["yard"]);
  assert.equal(row.vehicles.length, guards);
  assert.deepEqual(row.live, row.vehicles);
  assert.equal(row.terrainMatches, 4096);
  assert.equal(row.groundMismatch, 0);
}
assert.equal(sample.harvest.full, 100);
assert.equal(sample.harvest.multiplier, 7);
const transfers = sample.harvest.transfers;
const health = JSON.parse(readFileSync(base + "rules/bay-health.json", "utf8"));
assert.deepEqual(
  health.map(({ frame, cargo, buildings }) => {
    const bay = buildings.find((b) => b.kind === "refinery");
    return [frame, bay.health, bay.link, cargo];
  }),
  [
    [8000, 442, 255, 0],
    [14866, 238, 42, 100],
    [14924, 234, 42, 99],
    [14965, 234, 42, 98],
  ],
);
assert.equal(
  transfers.reduce((sum, tx) => sum + tx.credits, 0),
  700,
);
assert.equal(
  transfers.reduce((sum, tx) => sum + tx.units, 0),
  100,
);
assert(
  transfers.every(
    (tx) =>
      tx.units * 7 === tx.credits &&
      tx.frame > sample.harvest.entered &&
      tx.frame <= sample.harvest.emptied,
  ),
);
assert(sample.harvest.emptied > sample.harvest.entered);
assert(sample.harvest.left > sample.harvest.emptied);
assert(sample.harvest.frames.length >= 3);
assert(sample.combat.hits > 0 && sample.combat.projectiles > 0);
const manifest = JSON.parse(
  readFileSync("games/dune2/assets/runtime-manifest.json", "utf8"),
);
for (const name of [
  "effects.png",
  "arrakis8.png",
  "arrakis17.png",
  "arrakis27.png",
  "maps.webp",
]) {
  const entry = manifest.entries.find((r) => r.urlPath === "/dune2/" + name);
  const file = readFileSync("games/dune2/assets/public/dune2/" + name);
  assert.equal(entry.bytes, file.length);
  assert.equal(entry.sha256, createHash("sha256").update(file).digest("hex"));
}
console.log("PASS 6 live openings, 3 maps, harvest, combat, runtime media");
const walls = Object.values(sample.starts).flatMap((s) => s.walls);
assert.equal(walls.length, 751);
assert.equal(new Set(walls.map((r) => r.mask)).size, 16);
const expected = [1, 4, 2, 3, 4, 4, 5, 6, 2, 7, 2, 8, 9, 10, 11, 12];
for (const { mask, tile } of walls) assert.equal(tile, 0x21 + expected[mask]);
console.log("PASS 751 original wall cells and 16 neighbour patterns");
