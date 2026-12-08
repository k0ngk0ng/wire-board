import assert from "node:assert/strict";
import fs from "node:fs/promises";
import { pathToFileURL } from "node:url";
import { build } from "../../../web/node_modules/esbuild/lib/main.js";

const folder = ".local/pal/offline-lifecycle";
await fs.mkdir(folder, { recursive: true });
await build({
  entryPoints: ["games/pal/web/local-simulation.ts"],
  bundle: true,
  format: "esm",
  platform: "browser",
  nodePaths: ["web/node_modules"],
  outfile: folder + "/local-simulation.mjs",
});
const { LocalSimulation } = await import(
  pathToFileURL(process.cwd() + "/" + folder + "/local-simulation.mjs")
);
const fixture = JSON.parse(
  await fs.readFile(folder + "/dialogue-fixture.json"),
);
const view = fixture.snapshot;
const coreFile = process.env.PAL_OFFLINE_BUNDLE
  ? `${process.env.PAL_OFFLINE_BUNDLE}/cores/${view.local.core}.wasm`
  : ".local/pal/native/rules.wasm";
const compiled = await WebAssembly.compile(await fs.readFile(coreFile));
const checkpoint = Uint8Array.from(
  Buffer.from(view.local.checkpoint, "base64"),
);
const meta = { ...view.local, serverAt: 100000 };
const sim = await LocalSimulation.create(compiled, checkpoint, meta, 100000);
const before = sim.frame();
assert.equal(before.phase, "dialogue");
for (const time of [101000, 101001, 110000]) sim.tick(time);
assert.equal(
  sim.suspended,
  false,
  "unchanged dialogue triggered repeated recovery",
);
assert.deepEqual(
  sim.frame(),
  before,
  "waiting without input changed native state",
);
const action = sim.input(
  { seq: meta.seq + 1, direction: 4, keys: 1 },
  110001,
  110000,
);
assert.ok(action, "fresh input after idle was refused");
assert.equal(
  action.controlAt,
  110000,
  "idle input reused an expired authoritative timestamp",
);
assert.notDeepEqual(
  sim.frame(),
  before,
  "idle reading waited for authority before visible response",
);
assert.equal(sim.pendingCount, 1);
sim.tick(111001);
assert.equal(
  sim.suspended,
  false,
  "input timed out exactly at the 1000ms boundary",
);
sim.tick(111002);
assert.equal(
  sim.suspended,
  true,
  "unconfirmed idle input bypassed the prediction bound",
);
assert.equal(sim.pendingCount, 0);
assert.deepEqual(sim.frame(), before);
await fs.writeFile(
  folder + "/idle-dialogue-client.json",
  JSON.stringify(
    {
      passed: true,
      scope:
        "actual original dialogue checkpoint and existing native runtime through LocalSimulation",
    core: view.local.core,
      idleWithoutRecoveryMS: 10000,
      freshLogicalInputTime: true,
    localFrameChangedBeforeACK: true,
      pendingInputExpiryMS: 1001,
    },
    null,
    2,
  ) + "\n",
);
console.log(JSON.stringify({ passed: true, idleWithoutRecoveryMS: 10000 }));
