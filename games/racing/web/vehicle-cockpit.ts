import * as T from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { CabinCar, Panel } from "./cockpit-instruments";

type Point = [number, number, number];
const sides = [-1, 1];
const mounts = {
  tesla: [376, 808, 347, 0.22],
  mustang: [363, 804, 360, 0.29],
  veyron: [355, 697, 225, 0.23],
  evo10: [366, 894, 394, 0.33],
  spyderrs: [335, 723, 181, 0.283],
  octavia: [361, 891, 531, 0.242],
  model3: [398, 855, 498, 0.247],
  ae86: [330, 802, 92, 0.245],
};

function grain(cockpit: T.Group, m: Trim) {
  const data = new Uint8Array(128 * 128 * 4);
  let seed = 23517;
  for (let i = 0; i < data.length; i += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const value = 211 + (seed >>> 27) + (i % 16 === 0 ? 0 : 10);
    data[i] = data[i + 1] = data[i + 2] = value;
    data[i + 3] = 255;
  }
  const texture = new T.DataTexture(data, 128, 128);
  texture.userData.cabinGrain = true;
  texture.generateMipmaps = true;
  texture.minFilter = T.LinearMipMapLinearFilter;
  texture.magFilter = T.LinearFilter;
  texture.needsUpdate = true;
  for (const trim of [m.rim, m.leather, m.insert]) {
    trim.map = texture;
    trim.vertexColors = true;
  }
  cockpit.updateWorldMatrix(true, true);
  const inverse = cockpit.matrixWorld.clone().invert();
  const p = new T.Vector3();
  cockpit.traverse((node) => {
    if (!(node instanceof T.Mesh) || node.material.map !== texture) return;
    const matrix = new T.Matrix4().multiplyMatrices(inverse, node.matrixWorld);
    const geometry = node.geometry as T.BufferGeometry;
    const position = geometry.getAttribute("position");
    const uv = [],
      colors = [];
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).applyMatrix4(matrix);
      uv.push((p.x + 0.53 * p.z) / 123, (p.y + 0.74 * p.z) / 123);
      const shade = 0.43 + 0.57 * T.MathUtils.smoothstep(p.y, -237, 134);
      colors.push(shade, shade, shade);
    }
    geometry.setAttribute("uv", new T.Float32BufferAttribute(uv, 2));
    geometry.setAttribute("color", new T.Float32BufferAttribute(colors, 3));
  });
}

function finishes(id: CabinCar) {
  const trim = (hex: string, roughness = 0.62, metalness = 0.06) =>
    new T.MeshStandardMaterial({ color: hex, roughness, metalness, side: T.DoubleSide });
  const glow = (hex: string) => new T.MeshBasicMaterial({ color: hex, toneMapped: false });
  const accent = {
    tesla: "#abc7d2",
    mustang: "#396ae9",
    veyron: "#b76435",
    model3: "#70b3ff",
    ae86: "#a8332e",
    evo10: "#b8262c",
    spyderrs: "#ffca1a",
    octavia: "#8aaf98",
  }[id];
  return {
    leather: trim(id === "ae86" ? "#39322f" : id === "veyron" ? "#302626" : "#292d32", 0.74),
    rim: trim(id === "ae86" ? "#24201d" : "#181b20", 0.67),
    panel: trim("#111318", 0.44),
    dark: trim("#060708", 0.8),
    metal: trim("#a2acb5", 0.34, 0.66),
    bright: trim("#e2e4e9", 0.26, 0.53),
    gun: trim("#565d65", 0.37, 0.48),
    insert: trim(
      id === "tesla"
        ? "#dbd4c3"
        : id === "model3"
          ? "#b6b3ae"
          : id === "ae86"
            ? "#684436"
            : id === "veyron"
              ? "#ad552e"
              : "#50545a",
    ),
    accent: trim(accent, 0.56),
    strip: glow(accent),
    knob: trim("#1e232a", 0.31, 0.28),
    symbol: glow("#c2ccd5"),
  };
}
type Trim = ReturnType<typeof finishes>;

function group(parent: T.Object3D, name: string, x = 0, y = 0, z = 0, tilt = 0) {
  const g = new T.Group();
  g.name = name;
  g.position.set(x, y, z);
  g.rotation.x = tilt;
  parent.add(g);
  return g;
}
function piece(g: T.Group, m: T.Material, geometry: T.BufferGeometry, x: number, y: number, z: number) {
  const node = new T.Mesh(geometry, m);
  node.position.set(x, y, z);
  g.add(node);
  return node;
}
function pad(g: T.Group, m: T.Material, x: number, y: number, z: number, w: number, h: number, d: number, r = 0) {
  return piece(g, m, r ? new RoundedBoxGeometry(w, h, d, 2, r) : new T.BoxGeometry(w, h, d), x, y, z);
}
function disk(g: T.Group, m: T.Material, x: number, y: number, z: number, r: number, d: number) {
  const node = piece(g, m, new T.CylinderGeometry(r, r, d, 48), x, y, z);
  node.rotation.x = Math.PI / 2;
  return node;
}
function ring(g: T.Group, m: T.Material, x: number, y: number, z: number, r: number, t: number) {
  return piece(g, m, new T.TorusGeometry(r, t, 9, 56), x, y, z);
}
function tube(g: T.Group, m: T.Material, r: number, points: Point[], closed = false) {
  const path = new T.CatmullRomCurve3(
    points.map((p) => new T.Vector3(...p)),
    closed,
  );
  return piece(g, m, new T.TubeGeometry(path, Math.max(12, points.length * 3), r, 10, closed), 0, 0, 0);
}
function panel(g: T.Group, kind: Panel, x: number, y: number, z: number, w: number, h: number, main = false) {
  const clear =
    kind === "badge" ||
    kind === "chronograph" ||
    kind === "tachometer" ||
    kind === "speedometer" ||
    kind === "load";
  const mat = new T.MeshBasicMaterial({ transparent: clear, depthWrite: !clear, toneMapped: false, fog: false });
  const node = piece(g, mat, new T.PlaneGeometry(w, h), x, y, z);
  node.name = main ? "instrument-face" : kind;
  node.rotation.y = Math.PI;
  node.userData.panel = kind;
  return node;
}
function batch(g: T.Group) {
  const batches = new Map<T.Material, T.BufferGeometry[]>();
  g.updateWorldMatrix(true, true);
  const inverse = g.matrixWorld.clone().invert();
  const remove: T.Mesh[] = [];
  g.traverse((node) => {
    if (!(node instanceof T.Mesh) || node.userData.panel || node.name.startsWith("source-")) return;
    const geometry: T.BufferGeometry = node.geometry;
    const shape = geometry.index ? geometry.toNonIndexed() : geometry;
    shape.applyMatrix4(new T.Matrix4().multiplyMatrices(inverse, node.matrixWorld));
    shape.deleteAttribute("uv");
    const list = batches.get(node.material) ?? [];
    list.push(shape);
    batches.set(node.material, list);
    remove.push(node);
    if (shape !== geometry) geometry.dispose();
  });
  for (const node of remove) node.removeFromParent();
  for (const [material, list] of batches) {
    piece(g, material, mergeGeometries(list), 0, 0, 0);
    list.forEach((part) => part.dispose());
  }
}
function original(scene: T.Group, parent: T.Group, name: string, mat: T.Material) {
  const mesh = scene.getObjectByName(name);
  if (!(mesh instanceof T.Mesh)) throw Error("车型缺少源模型部件 " + name);
  parent.add(mesh);
  mesh.material = mat;
  mesh.scale.multiplyScalar(1000);
  return mesh;
}

function vent(g: T.Group, m: Trim, x: number, y: number, z: number, width: number, height: number, round = false) {
  const frame = group(g, "outlet", x, y, z, 0.155);
  if (round) {
    disk(frame, m.gun, 0, 0, 0, width / 2 + 3, 12);
    ring(frame, m.metal, 0, 0, -7, width / 2, 3.6);
    disk(frame, m.dark, 0, 0, -7, width / 2 - 3, 6);
  } else {
    pad(frame, m.gun, 0, 0, 1, width + 7, height + 7, 13, 6);
    pad(frame, m.dark, 0, 0, -6, width, height, 6, 3);
  }
  for (let i = -3; i <= 3; i++) {
    const span = round ? Math.sqrt(1 - (i / 4) ** 2) : 1;
    pad(frame, m.knob, 0, i * height * 0.117, -11, (width - 11) * span, 3, 7).rotation.x = 0.16;
  }
  pad(frame, m.metal, 0, 1, -16, width * 0.27, 4, 6, 1.7);
}

function dialHood(g: T.Group, m: Trim, w: number, h: number, retro = false) {
  pad(g, m.leather, 0, 4, 38, w + 40, h + 44, 70, retro ? 9 : 30);
  pad(g, m.knob, 0, 0, 0, w + 24, h + 23, 18, 8);
  pad(g, m.dark, 0, 0, -8, w + 12, h + 11, 9, 4);
  panel(g, "cluster", 0, 0, -13, w, h, true);
  if (!retro) {
    tube(g, m.rim, 12, [
      [-w * 0.5, 8, -15],
      [-w * 0.445, h * 0.46, -27],
      [-w * 0.3, h * 0.61, -33],
      [0, h * 0.68, -38],
      [w * 0.3, h * 0.61, -33],
      [w * 0.445, h * 0.46, -27],
      [w * 0.5, 8, -15],
    ]);
  }
}

function screen(
  g: T.Group,
  m: Trim,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  tilt: number,
  yaw: number,
  main = false,
  kind: Panel = "map",
) {
  const frame = group(g, "display", x, y, z, tilt);
  frame.rotation.order = "YXZ";
  frame.rotation.y = yaw;
  pad(frame, m.gun, 0, 0, 3, w + 18, h + 18, 19, 8);
  pad(frame, m.dark, 0, 0, -6, w + 14, h + 14, 6, 3);
  panel(frame, kind, 0, 0, -10, w, h, main);
  return frame;
}
function interiorShell(root: T.Group, m: Trim, id: CabinCar, left: number) {
  const g = group(root, "interior-trim");
  const width = id === "ae86" ? 674 : id === "veyron" ? 814 : id === "model3" ? 745 : 770;
  const center = -left;
  const top = id === "model3" ? 56 : id === "spyderrs" ? 77 : id === "ae86" ? 98 : 99;
  pad(g, m.dark, center, -210, 455, width * 2, 485, 230, 20);
  if (id === "spyderrs") pad(g, m.rim, center, 50, 483, 1299, 46, 250, 14);
  pad(g, m.panel, center, -358, 134, width * 2, 210, 730, 45);
  for (const sign of sides) {
    const x = center + width * sign;
    const line: Point[] = [
      [x, top - 60, 481],
      [x - 36 * sign, top + 40, 349],
      [x - 66 * sign, top + 219, 96],
      [x - 114 * sign, top + 395, -128],
      [x - 142 * sign, top + 422, -351],
    ];
    if (id !== "spyderrs") {
      tube(g, m.rim, 35, line);
      tube(
        g,
        m.leather,
        32,
        line.map(([a, b, c]) => [a + 4 * sign, b - 4, c - 24]),
      );
      tube(
        g,
        m.panel,
        6,
        line.map(([a, b, c]) => [a - 35 * sign, b, c - 20]),
      );
    }
    if (id === "evo10" && sign === 1) continue;
    pad(g, m.rim, x, -136, -44, 115, 378, 944, 46);
    pad(g, m.leather, x - sign * 16, top - 77, 6, 110, 82, 817, 24);
    const accent: Point[] = [
      [x - sign * 61, top - 118, -315],
      [x - sign * 68, top - 86, 100],
      [x - sign * 83, top - 62, 254],
      [x - sign * 145, top - 63, 316],
    ];
    tube(g, m.insert, id === "tesla" || id === "model3" ? 13 : 9, accent);
    tube(
      g,
      id === "model3" ? m.strip : m.metal,
      2,
      accent.map(([a, b, c]) => [a - sign * 12, b + 7, c]),
    );
    pad(g, m.gun, x - sign * 65, top - 149, 22, 23, 34, 180, 11);
    pad(g, m.panel, x - sign * 76, top - 149, 18, 13, 23, 156, 6);
    pad(g, m.metal, x - sign * 83, top - 151, 33, 6, 10, 112, 3);
  }
  if (id !== "spyderrs") pad(g, m.panel, 0, -62, 100, 115, 81, 176, 25).rotation.x = 0.22;
  return g;
}

function steering(root: T.Group, scene: T.Group, id: CabinCar, m: Trim, tilt: number) {
  const g = group(root, "steering", 0, 0, 0, tilt);
  g.userData = { originalPart: "steering", centeredWheel: true };
  const plaid = id === "tesla",
    ford = id === "mustang",
    bugatti = id === "veyron",
    tesla = plaid || id === "model3";
  if (plaid) {
    const grips = group(g, "plaid-yoke");
    for (const s of sides) {
      tube(grips, m.rim, 22, [
        [s * 146, 76, 0],
        [s * 184, 58, 0],
        [s * 186, 0, 0],
        [s * 161, -80, 0],
        [s * 117, -122, 0],
        [s * 58, -132, 0],
        [0, -132, 0],
      ]);
      tube(grips, m.leather, 23, [
        [s * 162, 73, 0],
        [s * 184, 55, 0],
        [s * 187, 8, 0],
        [s * 175, -52, 0],
      ]);
      pad(grips, m.rim, s * 154, 72, 2, 46, 42, 46, 18);
    }
  } else if (ford || bugatti) {
    if (ford) {
      const points: Point[] = Array.from({ length: 44 }, (_, i) => {
        const a = (Math.PI * i) / 22;
        return [Math.sin(a) * 175, Math.max(-146, Math.cos(a) * 175), 0];
      });
      tube(g, m.rim, 21, points, true);
      tube(
        g,
        m.accent,
        1.4,
        points.map(([x, y]) => [x * 0.905, y * 0.905, -11]),
        true,
      );
      pad(g, m.accent, 0, 175, 0, 16, 42.5, 42.5, 7);
    } else {
      ring(g, m.rim, 0, 0, 0, 171, 22);
      ring(g, m.insert, 0, 0, -12, 155, 2.6);
      for (const s of sides)
        tube(g, m.insert, 23, [
          [s * 150, 81, 0],
          [s * 167, 36, 0],
          [s * 171, 0, 0],
          [s * 162, -53, 0],
          [s * 147, -88, 0],
        ]);
    }
  } else {
    const src = original(scene, g, "source-steering", m.rim);
    src.rotation.x = -tilt;
  }
  const retro = id === "ae86";
  if (plaid || ford || bugatti) {
    for (const s of sides) {
      pad(g, m.rim, s * 110, 6, 0, 118, 53, 33, 13).rotation.z = s * 0.06;
      tube(g, bugatti ? m.metal : m.rim, 15, [
        [s * 34, -34, 3],
        [s * 47, -83, 4],
        [s * (plaid ? 81 : 42), plaid ? -122 : -154, 4],
      ]);
      tube(g, ford ? m.gun : m.metal, 4, [
        [s * 64, -17, -21],
        [s * 116, -17, -20],
        [s * 152, -6, -14],
      ]);
    }
  }
  if (id === "evo10" || id === "spyderrs" || id === "octavia") {
    const rs = id === "spyderrs";
    original(scene, g, "source-wheel-trim", rs ? m.metal : id === "octavia" ? m.leather : m.gun).rotation.x =
      -tilt;
    if (id !== "octavia") original(scene, g, "source-wheel-emblem", m.bright).rotation.x = -tilt;
    if (rs) {
      pad(g, m.accent, 0, 170, 0, 12, 39, 46, 5);
      panel(g, "badge", 0, -12, -19, 45, 46);
    } else if (id === "evo10") {
      for (const s of sides)
        for (let j = 0; j < 2; j++)
          for (let k = 0; k < 3; k++) pad(g, m.symbol, s * (95 + k * 15), 5 - j * 18, -18 + k * 1.8, 5, 1.1, 1);
    } else if (id === "octavia") {
      disk(g, m.panel, 0, 1, -28, 28, 7);
      panel(g, "badge", 0, 1, -33, 58, 47);
      for (const s of sides) {
        pad(g, m.knob, s * 102, 3, -22, 40, 17, 4, 2);
        for (let k = -1; k <= 1; k++) pad(g, m.symbol, s * 102 + k * 11, 3, -25, 5, 1, 1);
        tube(g, m.gun, 1.6, [
          [s * 140, -8, -16],
          [s * 100, -13, -22],
          [s * 63, -25, -26],
          [s * 49, -54, -22],
        ]);
      }
    }
    batch(g);
    return;
  }
  if (id === "model3") {
    for (const s of sides) {
      disk(g, m.gun, s * 98, 21, -11, 9, 5);
      pad(g, m.rim, s * 98, 21, -14, 14, 13, 7, 3);
      for (let k = -2; k < 3; k++) pad(g, m.gun, s * 98, 21 + k * 2, -18, 11, 0.7, 1);
    }
    panel(g, "badge", 0, 18, -19, 75, 60);
    batch(g);
    return;
  }
  if (plaid) {
    pad(g, m.rim, 0, -12, -17, 176, 119, 48, 22);
    pad(g, m.leather, 0, -12, -41, 165, 106, 13, 6);
    for (const s of sides) {
      pad(g, m.knob, s * 118, 7, -15, 68, 34, 19, 8);
      disk(g, m.metal, s * 103, 8, -25, 9, 5);
      pad(g, m.rim, s * 103, 8, -28, 16, 13, 8, 3);
      for (let k = -2; k < 3; k++) pad(g, m.gun, s * 103, 8 + k * 2.4, -33, 13, 0.8, 1);
      for (const offset of [-1, 1]) pad(g, m.symbol, s * 132, 8 + offset * 6, -26, 8, 1.4, 1);
    }
  } else if (retro) {
    pad(g, m.rim, 0, -7, -26, 96, 27, 8, 3);
    for (const s of sides) pad(g, m.insert, s * 94, 1, -17, 58, 10, 9, 4);
  } else {
    const size = bugatti ? 72 : 69;
    disk(g, m.rim, 0, -5, -21, size, 33);
    ring(g, bugatti ? m.bright : m.gun, 0, -5, -39, size - 4, bugatti ? 5 : 2);
    disk(g, m.leather, 0, -5, -40, size - 7, 6);
    if (bugatti) ring(g, m.metal, 0, -5, -45, 39, 2);
    if (ford)
      for (const s of sides) {
        pad(g, m.gun, s * 106, 5, -16, 66, 34, 12, 6).rotation.z = s * 0.08;
        pad(g, m.panel, s * 106, 6, -23, 60, 29, 6, 3).rotation.z = s * 0.08;
        for (let i = -1; i <= 1; i++) {
          pad(g, m.knob, s * 106 + i * 17, 6, -27, 16, 21, 4, 2);
          pad(g, m.symbol, s * 106 + i * 17, 6, -30, 7, 1, 1);
        }
        pad(g, m.symbol, s * 106 - 17, 6, -30, 1, 7, 1);
        pad(g, m.accent, s * 107, -13, -22, 51, 2, 3);
      }
  }
  const size = retro ? 96 : tesla ? 89 : ford ? 94 : 83;
  panel(g, "badge", 0, retro ? -7 : tesla ? 2 : -4, tesla ? -52 : retro ? -33 : -48, size, size * 0.8);
  if (!tesla) {
    for (const s of sides) {
      pad(root, m.panel, s * 143, 1, 65, 133, 20, 26, 8).rotation.z = s * 0.075;
      pad(root, m.knob, s * 209, 6, 62, 40, 29, 31, 9);
      for (let k = 0; k < 3; k++) pad(root, m.gun, s * (199 + 6 * k), 6, 62, 2, 30, 32);
    }
  }
  batch(g);
}
function electric(g: T.Group, m: Trim, plaid: boolean) {
  const x = plaid ? -376 : -398;
  const z = plaid ? 212 : 148;
  if (plaid) {
    pad(g, m.leather, x, -34, 393, 1610, 243, 414, 47);
    pad(g, m.leather, 0, 109, 282, 456, 134, 219, 59);
    const cluster = group(g, "plaid-cluster", 0, 105, 166, 0.18);
    pad(cluster, m.panel, 0, 0, 7, 422, 148, 38, 18);
    panel(cluster, "cluster", 0, 0, -13, 395, 122, true);
  }
  pad(g, m.dark, x, plaid ? 19 : 16, z + 15, 1470, 29, 42, 11);
  pad(g, m.insert, x, plaid ? -19 : -22, z - 4, 1470, 57, 73, 18);
  pad(g, m.metal, x, plaid ? -46 : -49, z - 37, 1456, 5, 5, 2);
  pad(g, m.strip, x, plaid ? 9 : 6, z - 40, 1434, 2.9, 4, 1);
  pad(g, m.rim, x, plaid ? -153 : -158, z + 24, 1474, 203, 158, 31);
  pad(g, m.knob, x, -251, -81, 321, 99, 540, 31);
  pad(g, m.insert, x, -201, -75, 282, 17, 437, 8);
  screen(
    g,
    m,
    x,
    plaid ? -3 : 7,
    plaid ? 79 : 63,
    plaid ? 375 : 323,
    plaid ? 227 : 197,
    0.243,
    plaid ? -0.115 : 0,
    !plaid,
  );
}

function ford(g: T.Group, m: Trim) {
  pad(g, m.leather, -363, -47, 347, 1570, 280, 372, 51);
  pad(g, m.rim, -363, -76, 196, 1560, 195, 141, 37);
  const frame = group(g, "dark-horse-display", 0, 82, 161, 0.145);
  pad(frame, m.gun, 0, 0, 0, 405, 167, 36, 16);
  pad(frame, m.panel, 0, 0, -9, 401, 162, 25, 11);
  panel(frame, "cluster", 0, 0, -23, 376, 136, true);
  screen(g, m, -372, 79, 112, 343, 158, 0.14, -0.24, false, "pcm");
  pad(g, m.rim, -374, -52, 145, 387, 87, 88, 19);
  for (const x of [-487, -375, -263, 300]) vent(g, m, x, -46, x > 0 ? 127 : 98, 101, 48);
  pad(g, m.accent, -363, -102, 117, 1490, 4, 7, 1);
  pad(g, m.gun, -375, -132, 105, 361, 38, 37, 12);
  for (let i = -3; i <= 3; i++) pad(g, i === -3 ? m.accent : m.panel, -375 + i * 47, -132, 84, 43, 25, 11, 4);
}

function veyron(g: T.Group, m: Trim) {
  pad(g, m.leather, -355, -39, 335, 1612, 295, 350, 75);
  pad(g, m.insert, -355, -142, 238, 1600, 228, 206, 74);
  const cluster = group(g, "eb-cluster", 0, 71, 148, 0.21);
  dialHood(cluster, m, 385, 138);
  for (const x of [-128, 0, 128]) ring(cluster, m.bright, x, x ? -5 : 1, -14, x ? 49 : 66, 3.1);
  const spine = group(g, "veyron-spine", -355, -62, 89, 0.2);
  pad(spine, m.metal, 0, -17, 51, 243, 430, 101, 48);
  pad(spine, m.gun, 0, -19, 7, 202, 406, 18, 9);
  for (const s of sides) {
    tube(spine, m.bright, 6, [
      [s * 80, -241, -4],
      [s * 102, -65, -5],
      [s * 109, 117, -5],
      [s * 81, 173, -5],
      [s * 43, 178, -5],
    ]);
    vent(spine, m, s * 53, 99, -9, 83, 83, true);
    ring(spine, m.bright, s * 52, -66, -6, 34, 4);
    disk(spine, m.panel, s * 52, -66, -6, 29, 14);
    disk(spine, m.metal, s * 52, -66, -16, 18, 13);
  }
  disk(spine, m.rim, 0, 181, -6, 40, 14);
  ring(spine, m.bright, 0, 181, -14, 36, 4);
  panel(spine, "chronograph", 0, 181, -17, 68, 68);
  pad(spine, m.panel, 0, 21, -4, 177, 49, 19, 6);
  for (let i = -2; i <= 2; i++) disk(spine, m.bright, i * 33, 21, -15, 10, 11);
  vent(g, m, 309, 47, 134, 93, 93, true);
}

function porsche(g: T.Group, m: Trim) {
  const face = group(g, "spyder-dials", 0, 0, 0);
  panel(face, "tachometer", -4, 42, 236, 106, 106, true).rotation.x = 0.265;
  panel(face, "speedometer", 86, 21, 226, 86, 86).rotation.x = 0.274;
  panel(face, "load", -92, 21, 226, 86, 86).rotation.x = 0.274;
  for (const x of [-415, -255, 237]) {
    const frame = group(g, "vent-housing", x, x > 0 ? 34 : 43, x > 0 ? 194 : 205, 0.43);
    ring(frame, m.gun, 0, 0, -7, 43, 2);
    disk(frame, m.dark, 0, 0, 18, 42, 4);
  }
  const chrono = group(g, "sport-chrono", -335, 93, 367, 0.26);
  disk(chrono, m.rim, 0, 0, 0, 37, 61);
  ring(chrono, m.metal, 0, 0, -32, 33, 2);
  panel(chrono, "chronograph", 0, 0, -34, 63, 63);
  const screen = group(g, "pcm", -335, -56, 161, 0.268);
  pad(screen, m.panel, 0, 0, 3, 201, 107, 9, 4);
  panel(screen, "pcm", 0, 0, -3, 191, 100);
  for (const s of sides) ring(g, m.gun, -335 + s * 60, -151, 129, 14, 2);
}

function evolution(g: T.Group, m: Trim) {
  panel(g, "tachometer", 81, 42, 244, 105, 105, true);
  panel(g, "speedometer", -84, 42, 244, 105, 105);
  panel(g, "trip", 0, 43, 241, 50, 48);
  const radio = group(g, "infotainment", -388, 4, 185, 0.63);
  pad(radio, m.knob, 0, 0, -2, 182, 79, 10, 4);
  panel(radio, "pcm", 0, 0, -8, 172, 73);
  for (const x of [-508, -267, 270]) {
    const width = x > 0 ? 148 : 56;
    const z = x > 0 ? 293 : 230;
    pad(g, m.dark, x, 7, z, width, 66, 7).rotation.x = 0.38;
    if (x > 0)
      for (let k = 0; k < 6; k++) pad(g, m.knob, x, 25 - 10 * k, 245 - 4 * k, width - 11, 2, 4).rotation.x = 0.15;
  }
  pad(g, m.leather, -366, -276, 166, 249, 135, 78, 19);
  for (const x of [-446, -366, -286]) {
    ring(g, m.gun, x, -189, 112, 30, 2.8);
    pad(g, m.symbol, x, -170, 110, 2, 9, 3);
  }
}

function octavia(g: T.Group, m: Trim) {
  const cluster = group(g, "touring-instruments", 0, 43, 134, 0.295);
  pad(cluster, m.rim, 0, 0, 6, 307, 115, 17, 8);
  panel(cluster, "cluster", 0, 0, -4, 294, 105, true);
  tube(g, m.rim, 6, [
    [-157, 19, 122],
    [-126, 89, 132],
    [0, 114, 142],
    [126, 89, 132],
    [157, 19, 122],
  ]);
  pad(g, m.gun, -706, -27, 92, 503, 15, 12, 5);
  const center = group(g, "octavia-console", -361, -40, 77, 0.33);
  pad(center, m.knob, 0, 0, 11, 260, 205, 28, 14);
  for (const x of [-64, 64]) vent(center, m, x, 65, -7, 102, 43);
  vent(g, m, 245, 16, 126, 109, 48);
  pad(center, m.panel, 0, 8, -7, 240, 24, 11, 3);
  pad(center, m.accent, 0, 8, -14, 18, 12, 4, 2);
  panel(center, "pcm", 0, -49, -16, 188, 94);
  for (const s of sides) {
    disk(center, m.metal, s * 109, -77, -13, 11, 12);
    disk(center, m.knob, s * 109, -77, -21, 9, 7);
    for (let i = 0; i < 3; i++) pad(center, m.gun, s * 109, -12 - i * 17, -9, 14, 4, 5, 2);
  }
}
function trueno(g: T.Group, m: Trim) {
  const cluster = group(g, "trueno-binnacle", 0, 31, 161, 0.225);
  dialHood(cluster, m, 369, 133, true);
  pad(cluster, m.panel, 0, 79, -15, 399, 13, 59, 6);
  pad(g, m.insert, -330, -53, 147, 1254, 35, 46, 8);
  pad(g, m.rim, -330, -91, 156, 1270, 30, 42, 8);
  for (const x of [-413, -267, 256]) vent(g, m, x, 30, 175, x > 0 ? 84 : 135, 61);
  const radio = group(g, "cassette", -341, -76, 122, 0.25);
  pad(radio, m.leather, 0, -14, 0, 272, 137, 43, 13);
  pad(radio, m.panel, 0, 6, -21, 249, 72, 21, 4);
  panel(radio, "stereo", 0, 14, -33, 161, 34);
  for (const s of sides) {
    disk(radio, m.gun, s * 101, 4, -32, 17, 15);
    disk(radio, m.rim, s * 101, 4, -40, 14, 11);
  }
  for (let k = -3; k <= 3; k++) pad(radio, m.knob, k * 24, -15, -34, 21, 10, 9, 2);
  pad(radio, m.dark, 0, -52, -24, 189, 24, 13, 3);
  pad(radio, m.knob, 0, -53, -32, 155, 9, 5);
}

export function createCockpit(scene: T.Group, id: CabinCar) {
  const [x, y, z, tilt] = mounts[id];
  const cockpit = group(scene, "cockpit", x / 1000, y / 1000, z / 1000);
  cockpit.userData.vehicle = id;
  cockpit.scale.setScalar(0.001);
  cockpit.visible = false;
  const m = finishes(id);
  const trim = interiorShell(cockpit, m, id, x);
  if (id === "evo10" || id === "spyderrs") {
    original(scene, cockpit, "source-vents", m.gun);
    original(scene, cockpit, "source-instrument-rings", m.knob);
    original(scene, cockpit, "source-shifter", m.rim);
    if (id === "spyderrs") original(scene, cockpit, "source-fascia", m.gun);
    else original(scene, cockpit, "source-door", m.rim);
  }
  if (id !== "tesla" && id !== "mustang" && id !== "veyron")
    original(scene, cockpit, "source-dashboard", m.leather);
  if (id === "tesla" || id === "model3") electric(trim, m, id === "tesla");
  else if (id === "mustang") ford(trim, m);
  else if (id === "veyron") veyron(trim, m);
  else if (id === "evo10") evolution(trim, m);
  else if (id === "spyderrs") porsche(trim, m);
  else if (id === "octavia") octavia(trim, m);
  else trueno(trim, m);
  batch(trim);
  steering(cockpit, scene, id, m, tilt);
  grain(cockpit, m);
  const eyeHeight = id === "tesla" ? 310 : id === "ae86" ? 269 : id === "spyderrs" ? 249 : 285;
  return [x / 1000, (y + eyeHeight) / 1000, (z - 560) / 1000];
}
