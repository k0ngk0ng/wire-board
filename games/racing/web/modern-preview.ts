import * as T from "three";
import { createModernModel } from "./modern-model";
import type { ModernCar } from "./classic-catalog";

function studio() {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  const gradient = ctx.createLinearGradient(0, 0, 0, 256);
  for (const [stop, color] of [
    [0, "#8395a9"],
    [0.22, "#eff7ff"],
    [0.33, "#71859e"],
    [0.47, "#34404d"],
    [0.5, "#0e101a"],
    [0.54, "#8d93a0"],
    [0.78, "#41444c"],
    [1, "#090910"],
  ] as const)
    gradient.addColorStop(stop, color);
  ctx.fillStyle = gradient;
  ctx.fillRect(0, 0, 512, 256);
  ctx.fillStyle = "#ffffff";
  for (const x of [-23, 114, 302, 477]) {
    ctx.fillRect(x, 70, 83, 15);
    ctx.fillRect(x + 6, 87, 75, 2);
    ctx.fillRect(x + 82, 99, 7, 28);
  }
  const env = new T.CanvasTexture(canvas);
  env.mapping = T.EquirectangularReflectionMapping;
  env.colorSpace = T.SRGBColorSpace;
  return env;
}

const previews = new Map<string, string>();
export function modernPreview(id: ModernCar, paint: string) {
  const cacheKey = id + paint;
  const cached = previews.get(cacheKey);
  if (cached) return cached;
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
  const world = new T.Scene();
  const model = createModernModel(id, true);
  const sky = studio();
  try {
    renderer.setSize(762, 356);
    world.environment = sky;
    world.environmentIntensity = 1.27;
    const key = new T.DirectionalLight("#fff2ec", 2.2);
    key.position.set(4, 6, 5);
    const rim = new T.DirectionalLight("#c7e8ff", 2.7);
    rim.position.set(-3, 4, -5);
    model.scene.traverse((node) => {
      if (node instanceof T.Mesh && node.material.userData.seatPaint) node.material.color.set(paint);
    });
    world.add(model.scene, key, rim, new T.HemisphereLight("#edf5ff", "#b1abb3", 0.95));
    const camera = new T.PerspectiveCamera(14, 762 / 356, 0.1, 80);
    camera.position.set(8.6, 2.93, 6.4);
    camera.lookAt(0.118, 0.62, 0);
    renderer.render(world, camera);
    const thumbnail = renderer.domElement.toDataURL("image/png");
    previews.set(cacheKey, thumbnail);
    return thumbnail;
  } finally {
    model.scene.traverse((node) => {
      if (node instanceof T.Mesh) {
        node.geometry.dispose();
        node.material.dispose();
      }
    });
    sky.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
