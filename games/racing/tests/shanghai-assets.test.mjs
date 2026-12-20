import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { classicTrackNames } from "../web/classic-catalog.ts";
import { selectClassicAssets } from "../web/classic-assets.ts";
import { classicTrackFromRoute, classicPropWorld } from "../web/classic-road.ts";
import { classicTerrainForRoute } from "../web/classic-terrain-loading.ts";
import { classicTerrainAt } from "../web/classic-terrain.ts";
import { validateClassicPropCatalog } from "../web/classic-prop-animation.ts";

const prefix = "games/racing/assets/public/racing/v3/";
const read = (name) => readFileSync(new URL("../../../" + name, import.meta.url));
const publicBytes = (path) => read(prefix + path);
const digest = (data) => createHash("sha256").update(data).digest("hex");
const files = JSON.parse(read("assets/resources.json")).files;
const manifest = JSON.parse(publicBytes("manifest.json"));

test("Shanghai matches the race geometry, physical road surface, movable braking boards and asset registry", () => {
  assert.equal(Object.keys(classicTrackNames)[0], "shanghai");
  assert.equal(classicTrackNames.shanghai, "上海国际赛车场");
  const source = JSON.parse(publicBytes("tracks/shanghai.route.json"));
  const rule = classicTrackFromRoute(source);
  assert.equal(rule.length, 54510);
  assert.equal(rule.id, "shanghai");
  const ruleData = read("games/racing/server/data/rules/" + rule.geometry + ".json");
  const stored = JSON.parse(ruleData);
  for (const key of ["points", "road", "barriers", "geometry", "length", "roadWidth", "width", "height"])
    assert.deepEqual(stored[key], rule[key], key);
  const collision = publicBytes("tracks/shanghai.collision.json");
  const mesh = classicTerrainForRoute(JSON.parse(collision), source, digest(collision), rule);
  assert(mesh.triangles.length > 7000);
  assert(mesh.triangles.some((t) => t.surface === 2) && mesh.triangles.some((t) => t.surface === 3));
  let distance = 0;
  for (let i = 0; i < rule.points.length; i++) {
    const a = rule.points[i],
      b = rule.points[(i + 1) % rule.points.length],
      road = rule.road[i];
    const hit = classicTerrainAt(mesh, a.x, a.y, road.height);
    assert.equal(hit.surface, 1, "road " + i);
    assert(Math.round(Math.abs(hit.height - road.height) * 100) <= 35);
    distance += Math.hypot(b.x - a.x, b.y - a.y, rule.road[(i + 1) % rule.points.length].height - road.height);
  }
  assert(Math.abs(Math.round(distance) - rule.length) < 20);
  const catalog = JSON.parse(publicBytes("props/shanghai.json"));
  assert.equal(catalog.ruleSha256, digest(ruleData));
  assert.equal(catalog.props.length, 18);
  const world = classicPropWorld(catalog, { catalog: catalog.catalogHash, broken: "AAAA" }, rule);
  assert.equal(world.byEdge.size, 72);
  assert.equal(manifest.propCatalogs.shanghai.catalogHash, catalog.catalogHash);
  const specs = manifest.assets.filter((entry) => entry.path.includes("shanghai"));
  assert.equal(specs.length, 8);
  for (const item of [...specs, { path: "manifest.json", sha256: files[prefix + "manifest.json"].sha256 }]) {
    const bytes = publicBytes(item.path);
    assert.equal(digest(bytes), item.sha256);
    assert.equal(files[prefix + item.path].sha256, item.sha256);
    assert.equal(files[prefix + item.path].bytes, bytes.length);
  }
  const scenes = [];
  for (const period of ["day", "night"]) {
    const list = selectClassicAssets(manifest, "shanghai", period, ["p911", "evo10"]);
    const scene = "tracks/shanghai" + (period === "day" ? "" : "-night");
    assert.deepEqual(
      list
        .filter((item) => item.path.startsWith("tracks/"))
        .map((item) => item.path)
        .sort(),
      [scene + ".glb", scene + "-sky.png", "tracks/shanghai.route.json", "tracks/shanghai.collision.json"].sort(),
    );
    const glb = publicBytes(scene + ".glb");
    assert.equal(glb.readUInt32LE(8), glb.length);
    assert(glb.length < 16 * 1024 * 1024);
    const json = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12)));
    assert.equal(json.extras.geometryHash, rule.geometry);
    validateClassicPropCatalog(catalog, "shanghai", rule.geometry, json.extras.propsCatalogHash);
    assert.equal(json.nodes.filter((n) => n.extras?.destructible).length, 18);
    assert(json.nodes.some((n) => n.extensions?.EXT_mesh_gpu_instancing));
    assert(json.images.every((img) => !img.uri && ["image/png", "image/webp"].includes(img.mimeType)));
    assert(json.animations.length >= 36);
    scenes.push(digest(glb));
  }
  assert.notEqual(...scenes);
});
