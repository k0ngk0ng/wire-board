import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { classicVehicle, stepClassicMotion } from "../web/classic-motion.ts";
import { classicVehicleByID } from "../web/classic-catalog.ts";
import { collectClassicSceneAssets } from "../web/classic-loading.ts";
import { modernEngine } from "../web/modern-engine.ts";

const source = (path) => readFileSync(new URL("../" + path, import.meta.url));
const file = (path) => source("assets/public/racing/v3/" + path);
const manifest = JSON.parse(file("manifest.json"));
const vehicles = [
  ["evo10", "Lancer Evolution X", 5, 240, 2650],
  ["spyderrs", "718 Spyder RS", 7, 308, 2482],
  ["octavia", "Octavia Combi", 7, 229, 2680],
];

test("the race loader fetches only selected compact models with shared audio", () => {
  const selected = (ids) =>
    collectClassicSceneAssets(manifest, "france", "night", ids).map(
      (x) => x.path,
    );
  for (const [id] of vehicles) {
    assert.deepEqual(
      selected([id, id, "tesla"]).filter((path) => path.startsWith("cars/")),
      [`cars/${id}.glb`],
    );
    assert(
      !selected([id]).some(
        (path) =>
          path.startsWith("audio/" + id + "/") || path.includes("previews/"),
      ),
    );
  }
  assert.equal(
    selected(["mclk", "evo10", "spyderrs", "octavia", "tesla", "evo10"]).filter(
      (path) => path.startsWith("cars/"),
    ).length,
    4,
  );
});

test("compact models decode with the production loader and share footprints, active brakes and a live cockpit", async () => {
  const hooks = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "three" || specifier.startsWith("three/"))
        return next(specifier, {
          ...context,
          parentURL: new URL("../../../web/package.json", import.meta.url).href,
        });
      return next(specifier, context);
    },
  });
  try {
    const { GLTFLoader } =
      await import("three/examples/jsm/loaders/GLTFLoader.js");
    const T = await import("three");
    const { attachImportedCockpit, bindModernModel } =
      await import("../web/modern-model.ts");
    const { ClassicCockpitDynamics } =
      await import("../web/classic-cockpit-dynamics.ts");
    for (const [id] of vehicles) {
      const paths = [`cars/${id}.glb`, `previews/cars/${id}.webp`];
      for (const path of paths) {
        const bytes = file(path);
        const row = manifest.assets.find((x) => x.path === path);
        assert.equal(bytes.length, row.bytes);
        assert.equal(
          createHash("sha256").update(bytes).digest("hex"),
          row.sha256,
        );
        if (path.endsWith(".glb")) {
          assert(bytes.length <= 500000);
          assert(gzipSync(bytes).length <= 320000);
        } else {
          assert(bytes.length <= 40000);
          assert.equal(bytes.toString("ascii", 8, 12), "WEBP");
        }
      }
      const data = file(paths[0]);
      const { scene, parser } = await new GLTFLoader().parseAsync(
        data.buffer.slice(data.byteOffset, data.byteOffset + data.length),
        "",
      );
      assert(
        !parser.json.images?.length && !parser.json.buffers.some((b) => b.uri),
      );
      const ext = scene.getObjectByName("exterior");
      const body = JSON.parse(source("server/data/car-bodies.json"))[id];
      const specs = JSON.parse(source("server/data/terrain-wheels.json"))
        .vehicles[id];
      assert.deepEqual(
        specs,
        JSON.parse(source("web/classic-terrain-wheels.json")).vehicles[id],
      );
      assert.deepEqual(
        body,
        JSON.parse(source("web/classic-extra-vehicles.json")).bodies[id],
      );
      assert.deepEqual(classicVehicleByID(id).dimensions, [
        body.width,
        body.height,
        body.length,
      ]);
      assert.equal(specs.wheels.length, 4);
      const mm = (n) => Math.round(n * 1000);
      const bounds = new T.Box3().setFromObject(ext, true);
      assert(Math.abs(mm(bounds.min.y)) <= 2);
      assert(Math.abs(mm(bounds.max.z - bounds.min.z - body.length)) <= 18);
      assert(Math.abs(mm(bounds.max.y - body.height)) < 160);
      for (const wheel of specs.wheels) {
        const node = ext.getObjectByName(wheel.name);
        const [x, y, z] = wheel.position;
        assert.deepEqual(
          node.position.toArray().map(mm),
          [x, y + specs.groundOffset, z].map((a) => Math.round(a * 100)),
        );
        assert.equal(wheel.front, node.name.startsWith("front_"));
        assert(Math.abs(mm(new T.Box3().setFromObject(node, true).min.y)) <= 2);
      }
      let paint = 0,
        triangles = 0;
      ext.traverse((node) => {
        if (!node.isMesh) return;
        if (node.material.userData.seatPaint) paint++;
        assert(node.geometry.getAttribute("normal"));
        const points = node.geometry.getAttribute("position");
        assert(points.array.every(Number.isFinite));
        assert(node.geometry.index.array.every((i) => i < points.count));
        triangles += node.geometry.index.count / 3;
      });
      assert(paint >= 1 && triangles > 6000 && triangles <= 50000);
      const eye = attachImportedCockpit(scene, id);
      assert.equal(eye.length, 3);
      const dashboard = new ClassicCockpitDynamics(
        scene.getObjectByName("cockpit"),
        { steeringRatio: 14, maxRPM: 8000, maxSpeedKmh: 320 },
      );
      dashboard.update({ steeringAngle: 0.1, speedKmh: 66, rpm: 3100 });
      assert(
        dashboard
          .inspect()
          .some(
            (n) => n.kind === "steering" && Math.round(n.angle * 10) === 14,
          ),
      );
      const update = bindModernModel(scene);
      const light = ext.getObjectByName("rear-led");
      update(10, false);
      const dim = light.material.color.getHex();
      update(65, true);
      assert.notEqual(light.material.color.getHex(), dim);
      dashboard.dispose();
    }
  } finally {
    hooks.deregister();
  }
});

test("new cars have independent drive layouts, matching server data and distinct engine voices", () => {
  const audio = new Set();
  for (const [id, name, gears, top, wheelbase] of vehicles) {
    const def = classicVehicleByID(id),
      p = classicVehicle(id);
    assert(def.name.includes(name));
    assert.deepEqual(
      p,
      JSON.parse(source("server/data/extra-vehicles.json")).vehicles[id],
    );
    assert.equal(p.mass, def.mass);
    assert.equal(Math.round(p.maxSpeed * 3.6), top);
    assert.equal(def.maxSpeedKmh, top);
    assert.equal(Math.round(p.wheelbase * 1000), wheelbase);
    assert.equal(p.gearCount, gears);
    assert.equal(
      Math.round(100 * p.frontDriveRatio),
      { evo10: 40, spyderrs: 0, octavia: 100 }[id],
    );
    const engine = modernEngine(id);
    assert.equal(engine.metadata.id, id);
    audio.add([...engine.sources.values()][0]);
    let car = { gear: 1 };
    for (let i = 0; i < 500; i++)
      car = stepClassicMotion(car, { throttle: 1 }, p, {}, 0.02);
    assert(Math.round(car.vx * 3.6) > 90, id);
    for (let i = 0; i < 600; i++)
      car = stepClassicMotion(
        car,
        { brakeAmount: 1, allowReverse: true },
        p,
        {},
        0.02,
      );
    assert.equal(car.gear, -1);
    assert(Math.round(car.vx * 3.6) < 0);
  }
  assert.equal(audio.size, 3);
});
