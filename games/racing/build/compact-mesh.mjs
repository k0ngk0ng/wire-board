import { readFileSync } from "node:fs";
import { MeshoptSimplifier as reducer } from "../../../.local/racing/imports/tools/node_modules/meshoptimizer/index.js";

await reducer.ready;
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
process.stdout.write(
  Buffer.from(result.buffer, result.byteOffset, result.byteLength),
);
