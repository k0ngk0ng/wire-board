import * as THREE from "three";
import { DotaAssets, resourceDigest } from "../web/assets.mjs";
import { NativeModels } from "../web/model.mjs";
import { EffectEmitters } from "../web/effect-emitters.mjs";

const manifest = await (await fetch("/manifest.json")).json();
const assets = new DotaAssets(manifest);
await assets.prepare();
const models = new NativeModels(assets);
const renderer = new THREE.WebGLRenderer({
  canvas: document.querySelector("canvas"),
  antialias: false,
  preserveDrawingBuffer: true,
});
renderer.setSize(512, 512);
renderer.setPixelRatio(1);
const definitions = {
  rifle: [
    "abilities\\weapons\\rifle\\rifleimpact.mdx",
    "Birth",
    [0, 50, 100, 200, 450],
    100,
  ],
  flying: [
    "abilities\\weapons\\flyingmachine\\flyingmachineimpact.mdx",
    "Birth",
    [0, 50, 100, 190, 350, 590, 1100],
    850,
  ],
  bolt: [
    "abilities\\spells\\human\\stormbolt\\stormboltmissile.mdx",
    "Death",
    [0, 80, 240, 450, 900],
    260,
  ],
  cannon: [
    "abilities\\weapons\\cannontowermissile\\cannontowermissile.mdx",
    "Death",
    [0, 80, 200, 500, 1400],
    400,
  ],
  glaive: [
    "abilities\\weapons\\glaivemissile\\glaivemissile.mdx",
    "Stand",
    [0, 100, 250, 350, 900],
    280,
  ],
  atlas: [
    "abilities\\weapons\\glaivemissile\\glaivemissile.mdx",
    "Death",
    [0, 100, 250, 500, 1200],
    150,
  ],
  local: [
    "abilities\\spells\\other\\volcano\\volcanomissile.mdx",
    "Birth",
    [0, 100, 200, 280, 900],
    220,
  ],
  tracks: [
    "buildings\\human\\arcanesanctum\\arcanesanctum.mdx",
    "Death",
    [0, 100, 400, 900, 2000],
    1000,
  ],
  batch: [
    "abilities\\weapons\\rifle\\rifleimpact.mdx",
    "Birth",
    [0, 60, 180, 500],
    100,
  ],
};
const cases = new Map();
for (const [key, [path]] of Object.entries(definitions)) {
  const source = models.load(path);
  cases.set(key, {
    path,
    sha256: manifest.assets[path].sha256,
    emitters: source.model.particleEmitters2.map((e) => ({
      name: e.name,
      flags: e.flags,
      squirt: e.squirt,
      headOrTail: e.headOrTail,
      tracks: e.animations.map((a) => a.name),
    })),
    ribbons: source.model.ribbonEmitters.length,
  });
}

async function run(name) {
  const [path, sequenceName, times, releaseAt] = definitions[name];
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x151515);
  scene.add(new THREE.AmbientLight(0xffffff, 1));
  const camera = new THREE.OrthographicCamera(-350, 350, 350, -350, 1, 3000);
  camera.position.set(0, -800, 550);
  camera.up.set(0, 0, 1);
  camera.lookAt(0, 0, 0);
  camera.updateMatrixWorld();
  const effects = new EffectEmitters({ scene, camera, models });
  const instances = [];
  for (let i = 0; i < (name === "batch" ? 12 : 1); i++) {
    const instance = models.create(path, 0);
    instance.sequence(new RegExp("^" + sequenceName + "\\b", "i"));
    if (name === "local" || name === "tracks") {
      const keep = instance.source.model.particleEmitters2.filter((e) =>
        name === "local"
          ? e.flags & 524288
          : e.animations.some((a) => a.name === "KP2N"),
      );
      instance.source = {
        ...instance.source,
        model: {
          ...instance.source.model,
          particleEmitters2: keep,
          ribbonEmitters: [],
        },
      };
      instance.position.z = -(
        instance.source.model.pivotPoints[keep[0].objectId]?.[2] ?? 0
      );
    }
    if (name === "batch")
      instance.position.set(
        ((i % 4) - 1.5) * 110,
        (Math.floor(i / 4) - 1) * 110,
        0,
      );
    instance.updateAnimation(0);
    effects.bind(instance);
    effects.bind(instance);
    instances.push(instance);
  }
  renderer.render(scene, camera);
  const baseline = new Uint8Array(512 * 512 * 4);
  renderer
    .getContext()
    .readPixels(
      0,
      0,
      512,
      512,
      renderer.getContext().RGBA,
      renderer.getContext().UNSIGNED_BYTE,
      baseline,
    );
  const frames = [];
  let time = 0;
  let released = false;
  for (const target of times) {
    while (time < target) {
      const dt = Math.min(
        16,
        target - time,
        !released && releaseAt > time ? releaseAt - time : 16,
      );
      time += dt;
      for (const instance of instances) {
        if (!released && ["glaive", "local"].includes(name))
          instance.position.x = time * 0.3;
        instance.updateAnimation(dt);
      }
      effects.update(dt);
      if (!released && time >= releaseAt) {
        for (const instance of instances) {
          effects.release(instance);
          effects.release(instance);
          instance.visible = false;
          instance.position.x += 8000;
          instance.updateMatrixWorld(true);
        }
        released = true;
      }
    }
    effects.update(0);
    renderer.info.reset();
    renderer.render(scene, camera);
    const pixels = new Uint8Array(baseline.length);
    renderer
      .getContext()
      .readPixels(
        0,
        0,
        512,
        512,
        renderer.getContext().RGBA,
        renderer.getContext().UNSIGNED_BYTE,
        pixels,
      );
    let changed = 0;
    for (let i = 0; i < pixels.length; i += 4)
      if (
        Math.max(
          Math.abs(pixels[i] - baseline[i]),
          Math.abs(pixels[i + 1] - baseline[i + 1]),
          Math.abs(pixels[i + 2] - baseline[i + 2]),
        ) > 6
      )
        changed++;
    frames.push({
      atMs: time,
      pixels: changed,
      sha256: await resourceDigest(pixels.buffer),
      calls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      state: effects.inspect(),
      png: renderer.domElement.toDataURL("image/png"),
    });
  }
  return {
    source: cases.get(name),
    frames,
    unresolved: [...assets.unresolved],
    webgl: renderer.getContext().getParameter(renderer.getContext().VERSION),
  };
}
globalThis.effectTests = { cases: Object.fromEntries(cases), run };
document.body.dataset.ready = "true";
