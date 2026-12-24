import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const root = ".local/dune2/campaign/evidence/";
const read = (name) => JSON.parse(readFileSync(root + name + ".json", "utf8"));
const maps = read("maps");
const files = ["A8", "A9", "H8", "H9", "O8", "O9"];
assert.deepEqual(
  maps.flatMap((m) => m.sources.map((s) => s.name)).sort(),
  files,
);
assert.equal(new Set(maps.map((m) => m.sha256)).size, maps.length);
for (const m of maps) {
  assert.equal(m.homes.length, 3);
  assert.equal(new Set(m.homes.map(String)).size, 3);
  assert(m.spice > 0);
  for (const s of m.sources) {
    const bytes = readFileSync(root + s.name + ".bin");
    assert.equal(bytes.length, m.width * m.height);
    assert.equal(createHash("sha256").update(bytes).digest("hex"), m.sha256);
  }
}
const sounds = read("sounds");
const clock = read("timing");
const intervals = clock.events.filter((e) => e[1] === 59 && e[2] === 10);
assert(intervals.length >= 4);
assert(intervals[0][3] <= 6 && intervals[1][3] >= 90);
assert(
  intervals[1][0] - intervals[0][0] >= 20 &&
    intervals[1][0] - intervals[0][0] <= 35,
);
assert(
  intervals[2][0] - intervals[1][0] >= 340 &&
    intervals[2][0] - intervals[1][0] <= 500,
);
assert.equal(Object.keys(sounds).length, 38);
for (const [key, id] of Object.entries({
  trenching: 7,
  command: 6,
  lego: 3,
  turbulence: 4,
  countdown: 6,
  spending: 7,
  earning: 8,
  drop: 18,
  heavy: 23,
  multi: 25,
  dud: 26,
  scream: 27,
})) {
  assert.equal(sounds[key].slot, id);
}
for (const [key, code] of Object.entries({
  command: 3,
  trenching: 2,
  lego: 4,
  turbulence: 10,
}))
  assert.equal(sounds[key].driver, code);

for (const n of [
  "reporting",
  "yes-sir",
  "moving-out",
  "acknowledged",
  "complete",
  "approach",
  "under-attack",
  "death-hand",
  "music",
  "cannon",
  "rifle",
  "sonic",
  "missile",
  ...Object.keys(sounds),
]) {
  const s = sounds[n];
  assert(s && s.frames > 0 && s.peak > 50 && s.pcm === s.decoded, n);
  const hash = createHash("sha256")
    .update(readFileSync("games/dune2/assets/public/dune2/" + s.file))
    .digest("hex");
  assert.equal(hash, s.sha256);
}
const frames = read("motion");
for (const n of ["harvester", "quad", "tank", "trike", "soldier", "thopter"])
  assert(frames[n].distinct >= 2, n);
console.log(
  "PASS",
  files.length,
  "missions",
  maps.length,
  "maps",
  Object.keys(sounds).length,
  "audio clips",
  Object.keys(frames).length,
  "animated units",
);
