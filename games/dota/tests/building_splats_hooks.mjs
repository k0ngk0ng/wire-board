import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { BuildingSplats } from "../web/building-splats.mjs";

const out = path.join(process.cwd(), ".local/dota/validation/building-splats");
mkdirSync(out, { recursive: true });
globalThis.ImageData = class {
  constructor(width, height) {
    this.width = width;
    this.height = height;
    this.data = new Uint8ClampedArray(width * height * 4);
  }
};
const report = {
  passed: false,
  nativeRuntimeObserved: false,
  scope:
    "Independent original-BLP module contract; integrated original-map/MDX GPU acceptance belongs to Dragon rooted_runtime",
  cases: [],
};
try {
  const definitions = JSON.parse(
      readFileSync(path.join(out, "definitions.json")),
    ).buildingSplats,
    source = JSON.parse(readFileSync(path.join(out, "source-index.json"))),
    original = readFileSync(path.join(out, "AncientUberSplat.blp"));
  let vision = 2,
    textureDisposals = 0;
  const match = { frame: 100, round: 1, vision: { stateAt: () => vision } },
    objects = source.units.map((unit) => ({
      ...unit,
      sourceId: unit.id,
      instance: { visible: true, alternate: Boolean(unit.nativeRootAbility) },
      unit: { id: unit.id, hp: 100, hidden: false },
    })),
    world = {
      objects,
      scene: new THREE.Scene(),
      terrain: { environment: { centerOffset: [-8192, -8192] } },
      assets: {
        bytes: new Map([
          [
            source.texture.path,
            original.buffer.slice(
              original.byteOffset,
              original.byteOffset + original.byteLength,
            ),
          ],
        ]),
      },
      models: { animationTime: 0 },
      height: (x, y) => 20 + x / 16 + y / 32,
      battle: { match, actor: 0, observer: false },
    };
  const splats = new BuildingSplats(world, definitions);
  splats.update();
  let state = splats.inspect();
  assert.equal(state.buildings, 22);
  assert.equal(state.visible, 22);
  assert.equal(world.scene.children.length, 22);
  for (const record of splats.records) {
    const { mesh, def } = record,
      position = mesh.geometry.attributes.position,
      uv = mesh.geometry.attributes.uv,
      cells = 2 + Math.floor((2 * def.scale) / 128);
    assert.equal(position.count, (cells + 1) ** 2);
    assert.equal(mesh.geometry.index.count, cells * cells * 6);
    for (let index = 0; index < position.count; index++) {
      const x = position.getX(index),
        y = position.getY(index);
      assert.equal(
        Math.round(position.getZ(index) * 256),
        Math.round((world.height(x, y) + 0.8) * 256),
      );
      assert.equal(
        Math.round(uv.getX(index) * 1000000),
        Math.round(((x - (def.x - def.scale)) / (2 * def.scale)) * 1000000),
      );
      assert.equal(
        Math.round(uv.getY(index) * 1000000),
        Math.round((1 - (y - (def.y - def.scale)) / (2 * def.scale)) * 1000000),
      );
    }
    assert.equal(mesh.material.map.flipY, false);
    assert.equal(mesh.material.map.wrapS, THREE.ClampToEdgeWrapping);
    assert.equal(mesh.material.map.wrapT, THREE.ClampToEdgeWrapping);
    assert.equal(mesh.material.map.magFilter, THREE.LinearFilter);
    assert.equal(mesh.material.map.minFilter, THREE.LinearMipmapNearestFilter);
    assert.equal(mesh.material.map.generateMipmaps, false);
    assert.equal(mesh.material.map.mipmaps.length, 9);
    assert.equal(mesh.material.depthWrite, false);
    assert.equal(mesh.material.blendSrc, THREE.SrcAlphaFactor);
    assert.equal(mesh.material.blendDst, THREE.OneMinusSrcAlphaFactor);
  }
  const shader = { fragmentShader: "#include <alphatest_fragment>" };
  splats.records[0].mesh.material.onBeforeCompile(shader);
  assert.match(shader.fragmentShader, /diffuseColor\.a<=4\.0\/255\.0/);
  report.cases.push(
    "twenty-two-source-bindings-original-nine-mips-native-terrain128-extents-uv-height-and-strict-alpha4of255",
  );
  const object = objects.find((value) => value.id === "I70"),
    record = splats.records.find((value) => value.def.id === "I70");
  object.unit.hp = 0;
  object.unit.diedAt = 100;
  object.instance.visible = false;
  splats.update();
  assert.equal(record.mesh.visible, true);
  assert.equal(
    splats.inspect().records.find((value) => value.id === "I70").alpha,
    255,
  );
  match.frame = 120;
  splats.update();
  assert.equal(
    splats.inspect().records.find((value) => value.id === "I70").alpha,
    127,
  );
  match.frame = 140;
  splats.update();
  assert.equal(record.mesh.visible, false);
  match.frame = 110;
  splats.update();
  assert.equal(
    splats.inspect().records.find((value) => value.id === "I70").alpha,
    191,
  );
  report.cases.push(
    "original-visible-death-two-second-decay-exact-frame-boundary-and-checkpoint-rewind",
  );
  match.round = 2;
  match.frame = 0;
  object.unit.hp = 100;
  delete object.unit.diedAt;
  object.instance.visible = true;
  splats.update();
  object.instance.alternate = false;
  match.frame = 1;
  splats.update();
  assert.equal(
    splats.inspect().records.find((value) => value.id === "I70").phase,
    "decay",
  );
  match.frame = 41;
  splats.update();
  assert.equal(record.mesh.visible, false);
  object.instance.alternate = true;
  match.frame = 42;
  splats.update();
  assert.equal(
    splats.inspect().records.find((value) => value.id === "I70").alpha,
    0,
  );
  match.frame = 92;
  splats.update();
  assert.equal(
    splats.inspect().records.find((value) => value.id === "I70").alpha,
    127,
  );
  match.frame = 142;
  splats.update();
  assert.equal(
    splats.inspect().records.find((value) => value.id === "I70").alpha,
    255,
  );
  report.cases.push(
    "root-capability-separated-from-unitui-worldtree-with-visible-unroot-decay-and-five-second-rebirth",
  );
  const before = JSON.stringify(match);
  vision = 1;
  splats.update();
  assert.equal(record.mesh.visible, true);
  vision = 0;
  splats.update();
  assert.equal(record.mesh.visible, false);
  vision = 1;
  object.unit.hp = 0;
  object.unit.diedAt = match.frame;
  object.instance.visible = false;
  splats.update();
  assert.equal(record.mesh.visible, false);
  assert.equal(
    JSON.stringify(match),
    JSON.stringify({ ...JSON.parse(before), frame: match.frame }),
  );
  world.battle.observer = true;
  match.round = 3;
  object.unit.hp = 100;
  delete object.unit.diedAt;
  object.instance.visible = true;
  splats.update();
  assert.equal(splats.inspect().visible, 22);
  report.cases.push(
    "explored-terrain-fog-composition-unexplored-suppression-unseen-removal-observer-and-render-purity",
  );
  for (const texture of splats.textures.values())
    texture.addEventListener("dispose", () => textureDisposals++);
  splats.dispose();
  assert.equal(world.scene.children.length, 0);
  assert.equal(textureDisposals, 1);
  splats.dispose();
  assert.equal(textureDisposals, 1);
  report.cases.push(
    "private-original-texture-single-dispose-no-shared-model-texture-or-shadow-mutation",
  );
  report.passed = true;
} finally {
  writeFileSync(
    path.join(out, "hooks.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
}
console.log(JSON.stringify(report));
