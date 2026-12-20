import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import { classicTrackFromRoute } from "../web/classic-road.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const require = createRequire(new URL("../../../web/package.json", import.meta.url));
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const dir = path.join(root, ".local/racing/shanghai");
const tmp = path.join(dir, "game/tmp", "export-" + process.pid);
const evidence = path.join(dir, "game/evidence");
const data = path.join(root, "games/racing/server/data");
const relative = "games/racing/assets/public/racing/v3/";
const assets = path.join(root, relative);
const json = async (file) => JSON.parse(await readFile(file));
const encoded = (value) => Buffer.from(JSON.stringify(value) + "\n");
const hash = (bytes) => createHash("sha256").update(bytes).digest("hex");
const readInput = (name) => readFile(path.join(dir, "sources", name + ".json"), "utf8");
const outputs = new Map();
const publicFiles = new Map();
function output(file, body) {
  outputs.set(file, body);
}
function client(file, bytes) {
  publicFiles.set(file, bytes);
  output(path.join(assets, file), bytes);
}
const decimetres = (p) => p.map((x) => Math.round(x * 1e9) / 1e8);
async function rules({ route, collision, props }) {
  const terrainBytes = encoded(collision);
  const sourceSha256 = hash(terrainBytes);
  const geometry = hash(encoded({ route, sourceSha256 }));
  route.geometryHash = geometry;
  const routeBytes = encoded(route);
  const rule = classicTrackFromRoute(route);
  const rules = encoded(rule);
  const ruleSha256 = hash(rules);
  const identity = { version: 1, track: "shanghai", geometry, ruleSha256 };
  const catalog = {
    ...identity,
    unit: "metres",
    animations: { low: { duration: 0.46875 }, high: { duration: 1.5 } },
    props,
  };
  const catalogHash = hash(encoded(catalog));
  catalog.catalogHash = catalogHash;
  const propBytes = encoded({
    ...identity,
    unit: "decimetres",
    catalogHash,
    props: props.map(({ index, id, routeBarrier, ruleEdges, position, bounds }) => ({
      index,
      id,
      routeBarrier,
      ruleEdges,
      position: decimetres(position),
      bounds: { min: decimetres(bounds.min), max: decimetres(bounds.max) },
    })),
  });
  const terrain = encoded({
    version: 1,
    id: "shanghai",
    unit: "decimetres",
    geometry,
    sourceSha256,
    surfaces: collision.surfaces.map((p) => ({ ...p, vertices: p.vertices.map(decimetres) })),
  });
  client("tracks/shanghai.route.json", routeBytes);
  client("tracks/shanghai.collision.json", terrainBytes);
  client("props/shanghai.json", encoded(catalog));
  const folder = async (name, entry, replace) => {
    const file = path.join(data, name + ".json");
    const current = await json(file);
    const old = current.find(replace);
    if (old && old.geometry !== geometry) throw Error("请保留旧赛道引用并明确迁移几何版本");
    const others = current.filter((row) => !replace(row));
    output(file, encoded(name === "index" ? [entry, ...others] : [...others, entry]));
  };
  for (const [name, id, bytes] of [
    ["rules", geometry, rules],
    ["terrain", geometry, terrain],
    ["props", catalogHash, propBytes],
  ]) {
    output(path.join(data, name, id + ".json"), bytes);
  }
  await folder(
    "index",
    {
      id: "shanghai",
      geometry,
      ruleSha256,
      bytes: rules.length,
      sourceSha256: hash(routeBytes),
      points: rule.points.length,
      barriers: rule.barriers.length,
    },
    (r) => r.id === "shanghai",
  );
  await folder(
    "terrain-index",
    {
      id: "shanghai",
      geometry,
      sha256: hash(terrain),
      sourcePath: "tracks/shanghai.collision.json",
      sourceSha256,
      materialsSha256: hash(await readFile(path.join(data, "terrain-materials.json"))),
      wheelsSha256: hash(await readFile(path.join(data, "terrain-wheels.json"))),
    },
    (r) => r.geometry === geometry,
  );
  await folder(
    "prop-index",
    { geometry, catalog: catalogHash, sha256: hash(propBytes), current: true, legacy: true },
    (r) => r.geometry === geometry,
  );
  return catalog;
}
async function models(page, catalog) {
  const pack = await json(path.join(assets, "manifest.json"));
  for (const night of [false, true]) {
    const name = night ? "shanghai-night" : "shanghai";
    const files = await page.evaluate(({ catalog, night }) => window.packCourse(catalog, night), {
      catalog,
      night,
    });
    const bytes = Buffer.from(files.model, "base64");
    if (bytes.length > 16 * 1024 * 1024) throw Error("场景超出体积预算");
    client("tracks/" + name + ".glb", bytes);
    client("tracks/" + name + "-sky.png", Buffer.from(files.horizon, "base64"));
    if (files.preview) client("previews/tracks/shanghai.webp", Buffer.from(files.preview, "base64"));
    pack.tracks[name] = {
      ...files.stats,
      bytes: bytes.length,
      sha256: hash(bytes),
      geometryHash: catalog.geometry,
      destructibleObjects: catalog.props.length,
    };
    console.log(name, bytes.length, gzipSync(bytes).length, files.stats);
  }
  pack.propCatalogs.shanghai = {
    path: "props/shanghai.json",
    catalogHash: catalog.catalogHash,
    count: catalog.props.length,
  };
  const types = {
    ".json": "application/json",
    ".glb": "model/gltf-binary",
    ".png": "image/png",
    ".webp": "image/webp",
  };
  const register = (file, bytes) => ({
    path: file,
    bytes: bytes.length,
    sha256: hash(bytes),
    mime: types[path.extname(file)],
  });
  pack.assets = pack.assets.filter((item) => !publicFiles.has(item.path));
  for (const [file, bytes] of publicFiles) pack.assets.push(register(file, bytes));
  pack.assets.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
  pack.totalBytes = pack.assets.reduce((total, a) => total + a.bytes, 0);
  client("manifest.json", encoded(pack));
  const registryFile = path.join(root, "assets/resources.json");
  const registry = await json(registryFile);
  for (const [file, bytes] of publicFiles) {
    const { mime, sha256 } = register(file, bytes);
    registry.files[relative + file] = {
      bytes: bytes.length,
      key: "bga/racing/" + sha256 + path.extname(file),
      mime,
      sha256,
    };
  }
  registry.files = Object.fromEntries(
    Object.keys(registry.files)
      .sort()
      .map((k) => [k, registry.files[k]]),
  );
  output(registryFile, Buffer.from(JSON.stringify(registry)));
  output(
    path.join(evidence, "generated.json"),
    encoded({
      geometry: catalog.geometry,
      props: catalog.catalogHash,
      assets: [...publicFiles].map(([file, bytes]) => register(file, bytes)),
    }),
  );
}
async function build() {
  await Promise.all([tmp, evidence].map((p) => mkdir(p, { recursive: true })));
  const result = await require("esbuild").build({
    entryPoints: [fileURLToPath(new URL("shanghai-stage.mjs", import.meta.url))],
    bundle: true,
    write: false,
    nodePaths: [path.join(root, "web/node_modules")],
    define: {
      mapData: await readInput("circuit"),
      profileData: await readInput("profile"),
      groundsData: await readInput("grounds"),
    },
  });
  process.env.TMPDIR = tmp;
  const ctx = await chromium.launchPersistentContext(path.join(tmp, "profile"), {
    headless: true,
    executablePath: process.env.CHROMIUM,
    offline: true,
    env: { ...process.env, HOME: tmp, TMPDIR: tmp, XDG_CACHE_HOME: tmp },
    args: [
      "--disable-background-networking",
      "--disable-crash-reporter",
      "--disable-breakpad",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
    ],
  });
  try {
    const page = ctx.pages()[0];
    page.on("pageerror", (err) => console.error(err));
    await page.addScriptTag({ content: result.outputFiles[0].text });
    const source = await page.evaluate(() => window.course);
    const catalog = await rules(source);
    console.log("course", catalog.geometry, source.route.points.length, source.collision.surfaces.length);
    await models(page, catalog);
    for (const [file, bytes] of outputs) {
      await mkdir(path.dirname(file), { recursive: true });
      await writeFile(file, bytes);
    }
  } finally {
    await ctx.close();
  }
}
try {
  await build();
} finally {
  await rm(tmp, { recursive: true, force: true });
}
