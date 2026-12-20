import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";
import * as T from "../../../web/node_modules/three/build/three.module.js";
import { classicVehicleByID } from "../web/classic-catalog.ts";
import { classicVehicle, stepClassicMotion } from "../web/classic-motion.ts";
import { collectClassicSceneAssets } from "../web/classic-loading.ts";
import { ClassicEnginePlayback } from "../web/classic-audio.ts";
import { classicGaugeReading } from "../web/classic-gauges.ts";

const json = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url)));
const millimetres = (value) => Math.round(value * 1000);

test("Tesla loads only scene and shared sounds, preserving selection and validation for original cars", () => {
  const manifest = json("../assets/public/racing/v3/manifest.json");
  for (const time of ["day", "night"]) {
    const files = (ids) => collectClassicSceneAssets(manifest, "france", time, ids).map((file) => file.path);
    const solo = files(["tesla", "tesla", "mustang", "veyron"]);
    assert(solo.includes("tracks/france" + (time === "night" ? "-night" : "") + ".glb"));
    assert(!solo.some((path) => path.startsWith("cars/") || path.startsWith("audio/tesla/")));
    assert(solo.includes("audio/horn/horn.flac"));
    assert.deepEqual(files(["tesla", "mclk", "mustang", "veyron"]), files(["mclk"]));
    assert.throws(() => files(["tesla", "missing"]));
  }
});

test("Tesla parameters, single-speed AWD, motor stop, launch, braking and reverse agree", () => {
  const definition = classicVehicleByID("tesla");
  const params = classicVehicle("tesla");
  assert.equal(definition.name, "特斯拉 Model S Plaid");
  assert.deepEqual(params, json("../server/data/extra-vehicles.json").vehicles.tesla);
  assert.equal(params.mass, definition.mass);
  assert.equal(Math.round(params.maxSpeed * 3.6), definition.maxSpeedKmh);
  assert.equal(params.gearCount, 1);
  assert.equal(params.idleRPM, 0);
  assert(Math.round(params.frontDriveRatio * 100) > 0 && Math.round(params.frontDriveRatio * 100) < 100);
  assert.equal(classicGaugeReading({ vehicle: "model3", speed: 50, gear: 1 }, params.redlineRPM).gear, "D");
  assert.equal(classicGaugeReading({ vehicle: "tesla", speed: 50, gear: 1 }, params.redlineRPM).gear, "D");
  assert.equal(classicGaugeReading({ vehicle: "tesla", speed: 50, gear: -1 }, params.redlineRPM).gear, "R");
  let state = { gear: 1 };
  const drive = (count, input) => {
    for (let i = 0; i < count; i++)
      state = stepClassicMotion(state, { ...input, allowReverse: true }, params, {}, 0.02);
  };
  drive(50, {});
  assert.equal(state.rpm, 0);
  drive(200, { throttle: 1 });
  assert.equal(state.gear, 1);
  assert.equal(state.shiftTimer, 0);
  assert(Math.round(state.vx * 3.6) >= 100);
  drive(400, { brakeAmount: 1 });
  assert.equal(state.gear, -1);
  assert(Math.round(state.vx * 3.6) < 0);
});

test("the procedural car matches the physics footprint and has steering, seat paint and independent wheels", async () => {
  const hook = registerHooks({
    resolve(specifier, context, next) {
      if (specifier === "three" || specifier.startsWith("three/")) {
        return next(specifier, {
          ...context,
          parentURL: new URL("../../../web/package.json", import.meta.url).href,
        });
      }
      return next(specifier, context);
    },
  });
  try {
    const { createModernModel } = await import("../web/modern-model.ts");
    const { ClassicCockpitDynamics } = await import("../web/classic-cockpit-dynamics.ts");
    for (const id of ["tesla", "mustang", "veyron"]) {
      const { scene, cockpitCamera } = createModernModel(id);
      const exterior = scene.getObjectByName("exterior");
      const cockpit = scene.getObjectByName("cockpit");
      assert(exterior && cockpit && cockpitCamera.length === 3 && cockpitCamera.every(Number.isFinite));
      assert.equal(cockpit.userData.vehicle, id);
      assert(cockpit.getObjectByName("instrument-face"));
      assert(cockpit.getObjectByName({tesla: "plaid-yoke", mustang:"dark-horse-display", veyron:"veyron-spine"}[id]));
      assert(!cockpit.getObjectByName("digit-0"));
      const body = json("../server/data/car-bodies.json")[id];
      assert.deepEqual(json("../web/classic-extra-vehicles.json").bodies[id], body);
      assert.deepEqual(classicVehicleByID(id).dimensions, [body.width, body.height, body.length]);
      const box = new T.Box3().setFromObject(exterior, true);
      assert.equal(millimetres(box.min.y), 0);
      assert(Math.abs(millimetres(box.max.y - body.height)) < 20);
      assert(Math.abs(millimetres(box.max.z - box.min.z - body.length)) < 30);
      const footprint = json("../web/classic-terrain-wheels.json").vehicles[id];
      assert.deepEqual(footprint, json("../server/data/terrain-wheels.json").vehicles[id]);
      assert.equal(footprint.wheels.length, 4);
      for (const wheel of footprint.wheels) {
        const node = exterior.getObjectByName(wheel.name);
        const [x, y, z] = wheel.position;
        assert.deepEqual(
          node.position.toArray().map(millimetres),
          [x, y + footprint.groundOffset, z].map((n) => Math.round(n * 100)),
        );
        assert.equal(millimetres(new T.Box3().setFromObject(node, true).min.y), 0);
        assert.equal(wheel.front, node.name.startsWith("front_"));
      }
      let paint = false;
      exterior.traverse((node) => {
        if (!node.isMesh) return;
        assert(node.geometry.attributes.position.array.every(Number.isFinite));
        if (node.material.userData.seatPaint) paint = true;
      });
      assert(paint);
      const dynamics = new ClassicCockpitDynamics(cockpit, { steeringRatio: 14, maxRPM: 10000, maxSpeedKmh: 322 });
      dynamics.update({ steeringAngle: 0.1, speedKmh: 90, rpm: 2700 });
      assert.equal(Math.round(dynamics.inspect().find((item) => item.kind === "steering").angle * 100), 140);
      dynamics.dispose();
    }
  } finally {
    hook.deregister();
  }
});

test("the synthesized Tesla motor uses platform continuous audio and follows speed and stop", async () => {
  const { modernEngine } = await import("../web/modern-engine.ts");
  const calls = [],
    stopped = [];
  const playback = new ClassicEnginePlayback({
    loop: async (key, sources, options) => {
      calls.push({ key, sources, options });
    },
    stopLoop: (key) => stopped.push(key),
  });
  const motor = modernEngine("tesla");
  playback.update(motor, 0, 0, true);
  assert.equal(calls.at(-1).options.volume, 0);
  playback.update(motor, 1200, 0.8, true);
  const low = calls.at(-1);
  assert.match(low.sources[0], /^data:audio\/wav;base64,/);
  const samples = Buffer.from(low.sources[0].split(",")[1], "base64");
  assert.equal(samples.toString("ascii", 0, 4), "RIFF");
  assert.equal(samples.readUInt32LE(40), samples.length - 44);
  assert(samples.subarray(44).some((n) => n !== 0));
  assert(low.options.continuous && Math.round(low.options.volume * 1000) > 0);
  playback.update(motor, 6500, 0.8, true);
  assert(Math.round(calls.at(-1).options.rate * 100) > Math.round(low.options.rate * 100));
  playback.update(motor, 0, 0, false);
  assert(stopped.includes(low.key));
});

test("Mustang RWD and Veyron AWD reach their own top gears and use distinct combustion loops", async () => {
  const loops = new Set();
  for (const [id, gears, name] of [
    ["mustang", 6, "Mustang Dark Horse"],
    ["veyron", 7, "Veyron Super Sport"],
  ]) {
    const params = classicVehicle(id);
    const car = classicVehicleByID(id);
    assert(car.name.includes(name), id);
    assert.deepEqual(params, json("../server/data/extra-vehicles.json").vehicles[id]);
    assert.equal(params.mass, car.mass);
    assert.equal(Math.round(params.maxSpeed * 3.6), car.maxSpeedKmh);
    assert.equal(params.gearCount, gears);
    assert.equal(Math.round(params.frontDriveRatio * 100) === 0, id === "mustang");
    let state = { gear: 1 };
    const seen = new Set();
    for (let i = 0; i < 3000; i++) {
      state = stepClassicMotion(state, { throttle: 1 }, params, {}, 0.02);
      seen.add(state.gear);
    }
    assert.deepEqual(
      [...seen],
      Array.from({ length: gears }, (_, i) => i + 1),
    );
    assert(Math.round(state.vx * 3.6) > (car.maxSpeedKmh * 9) / 10);
    const { modernEngine } = await import("../web/modern-engine.ts");
    const engine = modernEngine(id);
    assert.equal(engine.metadata.id, id);
    assert.equal(engine.metadata.idleRPM, params.idleRPM);
    loops.add([...engine.sources.values()][0]);
  }
  assert.equal(loops.size, 2);
});
