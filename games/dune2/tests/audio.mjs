import { build } from "../../../web/node_modules/esbuild/lib/main.js";
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const out = resolve(".local/dune2/parity/evidence/encounter");
mkdirSync(out, { recursive: true });
const bundle = await build({
  entryPoints: ["games/dune2/web/audio.ts"],
  format: "esm",
  bundle: true,
  write: false,
});
const { Soundscape, sounds } = await import(
  "data:text/javascript;base64," +
    Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);
globalThis.document = { hidden: false };
const events = [];
const play = async (tag, files, meta) => {
  events.push([
    tag,
    files[0].split("/").at(-1),
    meta.playbackID,
    Math.round((meta.startOffset ?? 0) * 1000),
  ]);
  return true;
};
const port = {
  music: (files, meta) => play("music", files, meta),
  effect: play,
  transient: play,
  stop: () => {},
};
const m = new Soundscape("fixture");
const first = {
  players: [{ credits: 2000 }],
  map: "arrakis8",
  units: [],
  effects: [],
  tick: 50,
  music: { driver: 2, since: 0 },
  eventID: 0,
};
const update = (v, enabled = true) => m.update(port, enabled, 0, v);
update(first);
const firing = {
  ...first,
  eventID: 1,
  effects: [{ id: 1, kind: "missile", owner: 0, tick: 50, flight: 12 }],
};
update(firing);
update({ ...firing });
update({ ...firing, tick: 51 });
for (const name of ["missile", "death-hand"])
  assert.equal(events.filter((e) => e[1] === name + ".flac").length, 1, name);
assert.equal(events.filter((e) => e[0] === "music").length, 1);
const paid = { ...firing, tick: 52, players: [{ credits: 2007 }] };
update(paid);
assert(events.some((e) => e[1] === "earning.flac"));
update(paid, false);
const old = events.length;
const late = {
  ...paid,
  tick: 120,
  eventID: 2,
  effects: [{ id: 2, kind: "destroy", tick: 118 }],
};
update(late);
update({ ...late, tick: 121 });
assert(!events.slice(old).some((e) => e[0] !== "music"));
assert(sounds("arrakis8").includes("/dune2/audio/trenching.flac"));
assert(!sounds("arrakis8").includes("/dune2/audio/battle.flac"));
assert(sounds("arrakis8").includes("/dune2/audio/turbulence.flac"));
assert(sounds("arrakis17").includes("/dune2/audio/command.flac"));
assert(sounds("arrakis27").includes("/dune2/audio/command.flac"));
assert.equal(events.at(-1)[3], 19200);
const selections = JSON.parse(
  readFileSync(resolve(out, "score-platform.json")),
);
const original = JSON.parse(readFileSync(resolve(out, "tracks.json")));
const names = {
  "spice trip": "music",
  "the lego tune": "lego",
  "command post": "command",
  trenching: "trenching",
  turbulence: "turbulence",
};
for (const [map, rows] of Object.entries(selections)) {
  const state = new Soundscape(map);
  assert.equal(rows.length, 20);
  for (const [n, music] of rows.entries()) {
    const sample = original.rotations[map][n];
    const count = events.length;
    state.update(port, true, 0, {
      ...first,
      map,
      tick: music.since + 1,
      music,
    });
    assert.equal(events.length, count + 1);
    assert.equal(events.at(-1)[1], names[sample.name] + ".flac");
    assert.equal(events.at(-1)[3], 160);
  }
}
assert.equal(new Set(events.map((e) => e[2])).size, events.length);
writeFileSync(
  resolve(out, "sound-events.json"),
  JSON.stringify(events, null, 2),
);
console.log(
  "PASS 60 cartridge choices, uninterrupted combat, muted resume and cue offsets",
);
