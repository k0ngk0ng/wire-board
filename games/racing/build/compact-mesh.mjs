import { readFileSync } from "node:fs";
import { MeshoptEncoder as encoder, MeshoptSimplifier as reducer } from "../../../.local/racing/cockpits/tmp/tools/node_modules/meshoptimizer/index.js";

await Promise.all([reducer.ready, encoder.ready]);
const bytes = readFileSync(0);
const count = bytes.readUInt32LE(0);
const target = bytes.readUInt32LE(4) * 3;
const points = new Float32Array(bytes.buffer, bytes.byteOffset + 8, count * 3);
const indices = new Uint32Array(
  bytes.buffer,
  bytes.byteOffset + 8 + points.byteLength,
  (bytes.byteLength - 8 - points.byteLength) / 4,
);
let [result] = reducer.simplify(indices, points, 3, target, 1, [
  "Prune",
  "RegularizeLight",
  "Permissive",
]);
if (result.length * 10 > target * 12) {
  [result] = reducer.simplifySloppy(result, points, 3, null, target, 1);
}
const [remap, kept] = encoder.reorderMesh(result, true, true);
const original = new Uint32Array(kept);
for (let i = 0; i < remap.length; i++) {
  if (remap[i] < kept) original[remap[i]] = i;
}
for (let i = 0; i < result.length; i++) result[i] = original[result[i]];
process.stdout.write(
  Buffer.from(result.buffer, result.byteOffset, result.byteLength),
);
