import { readFileSync } from "node:fs";
import {
  MeshoptEncoder as encoder,
  MeshoptSimplifier as reducer,
} from "../../../.local/racing/cockpits/tmp/tools/node_modules/meshoptimizer/index.js";

await Promise.all([reducer.ready, encoder.ready]);
const [id, part, level] = process.argv.slice(2);
const bytes = readFileSync(0);
const count = bytes.readUInt32LE(0);
const target = bytes.readUInt32LE(4) * 3;
const begin = bytes.byteOffset + 8;
const points = new Float32Array(bytes.buffer, begin, count * 3);
const normals = new Float32Array(bytes.buffer, begin + points.byteLength, count * 3);
const indices = new Uint32Array(
  bytes.buffer,
  begin + points.byteLength * 2,
  (bytes.byteLength - 8 - points.byteLength * 2) / 4,
);
const distant = level === "distant";
let result = indices;
if (target < indices.length) {
  const locks = new Uint8Array(count);
  if (!distant && part === "paint" && (id === "model3" || id === "octavia")) {
    for (let i = 0; i < count; i++) {
      const x = Math.abs(points[i * 3]),
        y = points[i * 3 + 1],
        z = points[i * 3 + 2];
      if (
        id === "model3" &&
        (z < -1.84 || z > 1.73 || (z > 1.05 && y > 0.62 && x > 0.62) || (z < -0.6 && x > 0.88 && y > 0.59))
      )
        locks[i] = 1;
      if (id === "octavia" && (z < -2.035 || z > 1.04 || (z < -1.75 && x > 0.75))) locks[i] = 1;
    }
  }
  const protect = !distant && (part === "paint" || part === "glass");
  const weight = protect || part === "trim" ? 0.012 : 0.002;
  const flags = protect ? ["RegularizeLight", "Prune"] : ["Permissive", "RegularizeLight", "Prune"];
  [result] = reducer.simplifyWithAttributes(
    indices,
    points,
    3,
    normals,
    3,
    [weight, weight, weight],
    locks,
    target,
    1,
    flags,
  );
  if (!protect && result.length * 2 > target * 3) {
    const [reduced] = reducer.simplifySloppy(result, points, 3, null, target, 1);
    if (reduced.length) result = reduced;
  }
}
if (!result.length) throw Error("Empty mesh " + id + " " + part);
const [remap, kept] = encoder.reorderMesh(result, true, true);
const original = new Uint32Array(kept);
for (let i = 0; i < remap.length; i++) {
  if (remap[i] < kept) original[remap[i]] = i;
}
for (let i = 0; i < result.length; i++) result[i] = original[result[i]];
process.stdout.write(Buffer.from(result.buffer, result.byteOffset, result.byteLength));
