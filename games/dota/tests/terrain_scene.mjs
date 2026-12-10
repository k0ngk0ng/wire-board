import * as THREE from "three";
import ModelModule from "mdx-m3-viewer/dist/cjs/parsers/mdlx/model.js";
import { BlpImage } from "mdx-m3-viewer/dist/cjs/parsers/blp/image.js";
import { DotaTerrain } from "../web/terrain.mjs";

const Model = ModelModule.default ?? ModelModule;
const manifest = await (await fetch("/assets/manifest.json")).json();
const paths = [
  ...new Set([
    ...manifest.groups.terrain,
    "terrainart\\terrain.slk",
    "terrainart\\clifftypes.slk",
  ]),
];
const bytes = new Map(
  await Promise.all(
    paths.map(async (path) => [
      path,
      await (
        await fetch("/assets/" + manifest.assets[path].file)
      ).arrayBuffer(),
    ]),
  ),
);
const sourceModels = new Map();
const sourceTextures = new Map();
const models = {
  texture(path) {
    const key = path.replaceAll("/", "\\").toLowerCase();
    if (sourceTextures.has(key)) return sourceTextures.get(key);
    const source = bytes.get(key);
    if (!source) throw Error("Missing native texture " + key);
    const parser = new BlpImage();
    parser.load(source);
    const pixels = parser.getMipmap(0);
    const canvas = document.createElement("canvas");
    canvas.width = pixels.width;
    canvas.height = pixels.height;
    canvas.getContext("2d").putImageData(pixels, 0, 0);
    const texture = new THREE.CanvasTexture(canvas);
    texture.flipY = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.userData.source = key;
    sourceTextures.set(key, texture);
    return texture;
  },
  load(path) {
    const key = path.replaceAll("/", "\\").toLowerCase();
    if (sourceModels.has(key)) return sourceModels.get(key);
    const source = bytes.get(key);
    if (!source) throw Error("Missing native model " + key);
    const model = new Model();
    model.load(source);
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
    sourceModels.set(key, result);
    return result;
  },
};
const map = await (await fetch("/assets/scene.w3x")).arrayBuffer();
const sceneData = await (await fetch("/assets/scene.json")).json();
const terrain = new DotaTerrain({ bytes }, models, map, sceneData.ramps);
const scene = new THREE.Scene();
scene.background = new THREE.Color("#19221d");
scene.add(terrain.group);
scene.add(new THREE.AmbientLight(0xffffff, 1.2));
const sun = new THREE.DirectionalLight(0xffffff, 1.4);
sun.position.set(-1000, -1500, 3000);
scene.add(sun);
const canvas = document.querySelector("canvas");
const renderer = new THREE.WebGLRenderer({
  canvas,
  preserveDrawingBuffer: true,
  antialias: true,
});
renderer.setSize(960, 600);
renderer.outputColorSpace = THREE.SRGBColorSpace;
const camera = new THREE.PerspectiveCamera(45, 960 / 600, 10, 20000);
camera.up.set(0, 0, 1);
const x = -512,
  y = -512,
  z = terrain.height(x, y);
camera.position.set(x, y - 1700, z + 2200);
camera.lookAt(x, y, z);
renderer.render(scene, camera);
window.terrainTest = {
  passed: true,
  drawCalls: renderer.info.render.calls,
  cliffModels: sourceModels.size,
  cliffTextures: [...sourceTextures.keys()].filter((key) =>
    key.includes("replaceabletextures\\cliff\\"),
  ),
};
document.body.dataset.ready = "true";
