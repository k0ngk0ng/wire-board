import { build } from "../../../web/node_modules/esbuild/lib/main.js";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const out = resolve(".local/dune2/parity/evidence/controls");
mkdirSync(out, { recursive: true });
const bundle = await build({
  entryPoints: ["games/dune2/web/audio.ts"],
  format: "esm",
  bundle: true,
  write: false,
});
const { Soundscape } = await import(
  "data:text/javascript;base64," +
    Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);
globalThis.document = { hidden: false };
const events = [];
const units = [0, 1, 2].map((owner) => ({
  owner,
  id: owner + 1,
  x: 8 + owner,
  y: 10,
  kind: "tank",
  hp: 200,
}));
for (const seat of [0, 1, 2, -1]) {
  const mix = new Soundscape("unit" + seat);
  let tick = 30;
  const silent = async () => true;
  const port = {
    effect: async (_, files) => events.push({ seat, tick, file: files[0] }),
    transient: silent,
    music: silent,
    stop: () => {},
  };
  const update = (owner, to, hit = false) => {
    const players = units.map((u) => ({
      credits: 2000,
      attackAt: hit && u.owner === to ? tick : 0,
    }));
    mix.update(port, true, seat, {
      tick,
      units,
      players,
      eventID: tick,
      map: "arrakis8",
      effects:
        owner < 0
          ? []
          : [{ owner, tick, id: tick, kind: "tank", to: units[to], flight: 3 }],
    });
  };
  update(-1, 0);
  tick++;
  update(0, 1);
  tick++;
  update(-1, 1, true);
  update(-1, 1, true);
  tick++;
  update(2, 0);
  tick++;
  update(-1, 0, true);
  mix.stop();
  tick++;
  update(-1, 2, true);
}
writeFileSync(resolve(out, "voice.json"), JSON.stringify(events, null, 2));
assert.deepEqual(events, [
  { seat: 0, tick: 34, file: "/dune2/audio/under-attack.flac" },
  { seat: 1, tick: 32, file: "/dune2/audio/under-attack.flac" },
]);
console.log(
  "PASS damage recipients, misses, duplicate packets, observers and resume",
);
