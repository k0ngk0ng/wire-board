import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import * as THREE from "three";
import modelModule from "mdx-m3-viewer/dist/cjs/parsers/mdlx/model.js";
import { DotaTerrain } from "../web/terrain.mjs";

const Model = modelModule.default ?? modelModule;
const root = process.cwd();
const directory = root + "/.local/dota/assets/";
const manifest = JSON.parse(readFileSync(directory + "manifest.json"));
const assets = {
  bytes: new Map(
    Object.entries(manifest.assets).map(([name, record]) => [
      name,
      new Uint8Array(readFileSync(directory + record.file)),
    ]),
  ),
};
const sources = new Map();
let nativeVertices = 0;
let nativeIndices = 0;
const countSource = (source) => {
  for (const geometry of source.geometries) {
    nativeVertices += geometry.attributes.position.count;
    nativeIndices += geometry.index.count;
  }
  return source;
};
const models = {
  texture(path) {
    const source = path.replaceAll("/", "\\").toLowerCase();
    const bytes = assets.bytes.get(source);
    assert(bytes, "Missing original texture " + source);
    const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const texture = new THREE.Texture({
      width: data.getUint32(12, true),
      height: data.getUint32(16, true),
    });
    texture.userData.source = source;
    return texture;
  },
  load(path) {
    const source = path.replaceAll("/", "\\").toLowerCase();
    if (sources.has(source)) return countSource(sources.get(source));
    const bytes = assets.bytes.get(source);
    assert(bytes, "Missing original cliff " + source);
    const model = new Model();
    model.load(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    );
    const geometries = model.geosets.map((geoset) => {
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute(
        "position",
        new THREE.BufferAttribute(geoset.vertices, 3),
      );
      geometry.setAttribute(
        "normal",
        new THREE.BufferAttribute(geoset.normals, 3),
      );
      geometry.setAttribute(
        "uv",
        new THREE.BufferAttribute(geoset.uvSets[0], 2),
      );
      geometry.setIndex(new THREE.BufferAttribute(geoset.faces, 1));
      return geometry;
    });
    const result = { model, geometries };
    sources.set(source, result);
    return countSource(result);
  },
};
const raw = readFileSync(directory + "scene.w3x");
const terrain = new DotaTerrain(
  assets,
  models,
  raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength),
  JSON.parse(readFileSync(directory + "scene.json")).ramps,
);
const centerline = [-640, -576, -512, -448, -384].map((x) => {
  const ray = new THREE.Raycaster(
    new THREE.Vector3(x, -64, 3500),
    new THREE.Vector3(0, 0, -1),
  );
  const hit = ray.intersectObjects(terrain.group.children)[0];
  return {
    x,
    height: terrain.height(x, -64),
    surface: hit && Math.round(hit.point.z * 256) / 256,
    ground: hit?.object === terrain.group.children[0],
  };
});
const shoulderHit = new THREE.Raycaster(
  new THREE.Vector3(-576, 64, 3500),
  new THREE.Vector3(0, 0, -1),
).intersectObjects(terrain.group.children)[0];
assert(
  shoulderHit.object.material.map?.userData.source.endsWith("c_cliff0.blp"),
  "The two-cell river ramp shoulder uses the dirt cliff index of its stepped half",
);
const expected = [768, 800, 832, 864, 896];
assert.deepEqual(
  centerline.map((p) => p.height),
  expected,
  "The traversable mid river ramp must rise one level across two tiles",
);
assert.deepEqual(
  centerline.map((p) => p.surface),
  expected,
);
assert(
  centerline.every((p) => p.ground),
  "The ramp entrance must use the original continuous ground surface",
);
const cliffMeshes = terrain.group.children.filter((mesh) =>
  mesh.material?.map?.userData.source.includes("replaceabletextures\\cliff\\"),
);
assert(cliffMeshes.length > 0);
assert(
  cliffMeshes.every((mesh) =>
    /\\c_cliff[01]\.blp$/.test(mesh.material.map.userData.source),
  ),
  "Felwood must select its tileset-specific original cliff textures",
);
assert(
  cliffMeshes.length <= terrain.cliffs.length,
  "Cliff tiles must share merged meshes per original texture",
);
assert.equal(
  cliffMeshes.reduce(
    (sum, mesh) => sum + mesh.geometry.attributes.position.count,
    0,
  ),
  nativeVertices,
);
assert.equal(
  cliffMeshes.reduce((sum, mesh) => sum + mesh.geometry.index.count, 0),
  nativeIndices,
);
assert(
  cliffMeshes.every(
    (mesh) =>
      mesh.geometry.attributes.position.count ===
      mesh.geometry.attributes.uv.count,
  ),
);
const report = {
  passed: true,
  tileset: terrain.environment.tileset,
  cliffMeshes: cliffMeshes.length,
  centerline,
  textures: cliffMeshes.map((mesh) => mesh.material.map.userData.source),
  cliffVertices: cliffMeshes.reduce(
    (sum, mesh) => sum + mesh.geometry.attributes.position.count,
    0,
  ),
  cliffTriangles: cliffMeshes.reduce(
    (sum, mesh) => sum + mesh.geometry.index.count / 3,
    0,
  ),
  uvSha256: cliffMeshes.map((mesh) =>
    createHash("sha256")
      .update(Buffer.from(mesh.geometry.attributes.uv.array.buffer))
      .digest("hex"),
  ),
};
const out = root + "/.local/dota/validation/followup/";
const definition = JSON.parse(readFileSync(directory + "scene.json")).water;
terrain.buildWater(definition);
terrain.group.updateMatrixWorld(true);
const waterSurface = terrain.group.children.at(-1);
const hits = (x, y) => {
  const ray = new THREE.Raycaster(
    new THREE.Vector3(x, y, 3000),
    new THREE.Vector3(0, 0, -1),
  );
  return ray.intersectObjects(terrain.group.children);
};
assert(
  hits(-1600, -576)[0].object === waterSurface,
  "Submerged cliff shelf must meet the river across the W3E cell edge",
);
assert(
  hits(-195, -290)[0].object !== waterSurface,
  "Raised bank must remain above the water surface",
);
assert(
  hits(-305, -346)[0].object === terrain.group.children[0],
  "The raised bank of the mid ramp must emerge from the water",
);
assert.equal(
  terrain.entrances.reduce((a, b) => a + b, 0),
  181,
);
assert.equal(terrain.transitions.length, 79);
assert.equal(new Set(terrain.transitions.map((r) => r[5])).size, 16);
report.ramps = {
  entrances: 181,
  transitionPlacements: 79,
  transitionModels: 16,
};
let matchedCorners = 0;
for (const [x, y, w, h, base, path] of terrain.transitions) {
  const source = sources.get(path);
  const slots = [
    [0, 0],
    [w, 0],
    [0, h],
    [w, h],
  ];
  for (const [dx, dy] of slots) {
    const z =
      (terrain.environment.corners[y + dy][x + dx].layerHeight - base) * 128;
    const found = source.geometries.some((g) => {
      const pos = g.attributes.position;
      for (let i = 0; i < pos.count; i++)
        if (
          Math.round(256 * pos.getY(i)) === dx * 32768 &&
          Math.round(-256 * pos.getX(i)) === dy * 32768 &&
          Math.round(256 * pos.getZ(i)) === 256 * z
        )
          return true;
      return false;
    });
    assert(
      found,
      "Native transition endpoint does not align with its W3E corner: " + path,
    );
    matchedCorners++;
  }
}
report.ramps.matchedMdxCorners = matchedCorners;
report.waterCells = waterSurface.geometry.index.count / 6;
mkdirSync(out, { recursive: true });
writeFileSync(
  out + "terrain-result.json",
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify(report));
