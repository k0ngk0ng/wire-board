import { build } from "../../../web/node_modules/esbuild/lib/main.js";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
const bundle = await build({
  entryPoints: ["games/dune2/web/stream.ts"],
  format: "esm",
  bundle: true,
  write: false,
});
const { mergeStreamData } = await import(
  "data:text/javascript;base64," +
    Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);
const samples = JSON.parse(readFileSync(".local/dune2/parity/tmp/stream.json"));
let prev,
  motions = 0,
  events = 0,
  spice = 0;
for (const { packet, truth } of samples) {
  const baseline = JSON.stringify(prev);
  if (packet.delta) {
    assert(!packet.terrain);
    assert.throws(() =>
      mergeStreamData({ ...prev, tick: prev.tick - 1 }, packet),
    );
    assert(packet.effects.every((e) => e.id > (prev.eventID ?? 0)));
    motions += packet.motion?.length ?? 0;
    events += packet.effects.length;
    spice += Object.keys(packet.deposits ?? {}).length;
  }
  const current = mergeStreamData(prev, packet);
  assert.equal(JSON.stringify(prev), baseline);
  assert.deepEqual(
    JSON.parse(JSON.stringify(current)),
    truth,
    "tick " + truth.tick,
  );
  prev = current;
}
assert(motions > 0 && events > 0 && spice > 0);
console.log(
  "PASS",
  samples.length,
  "projections",
  motions,
  "motion updates",
  events,
  "visible effects",
  spice,
  "spice changes",
);
