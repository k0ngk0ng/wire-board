import * as T from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import footprints from "./classic-terrain-wheels.json" with { type: "json" };

import type { ImportedCar, ModernCar } from "./classic-catalog";

type Point = [number, number, number];
type Profile = [number, number][];
const mix = T.MathUtils.lerp;
const smooth = T.MathUtils.smoothstep;
const sides = [-1, 1];
const sample = (n: number, low = 0, high = 1) => Array.from({ length: n + 1 }, (_, i) => mix(low, high, i / n));

function profile(rows: Profile) {
  const spline = new T.SplineCurve(rows.map(([x, y]) => new T.Vector2(x, y)));
  const points = spline.getPoints(rows.length * 10);
  return (x: number) => {
    let a = 0,
      b = points.length - 1;
    while (b - a > 1) {
      const mid = (a + b) >> 1;
      if (points[mid].x < x) a = mid;
      else b = mid;
    }
    return mix(
      points[a].y,
      points[b].y,
      T.MathUtils.clamp(T.MathUtils.inverseLerp(points[a].x, points[b].x, x), 0, 1),
    );
  };
}

function bodyProfiles(id: ModernCar) {
  if (id === "mustang") {
    const length = 2.382;
    return {
      length,
      width: profile([
        [-length, 0.889],
        [-2.2, 0.921],
        [-1.6, 0.953],
        [-1.32, 0.958],
        [-0.81, 0.929],
        [0.35, 0.902],
        [1.17, 0.939],
        [1.46, 0.957],
        [2.1, 0.932],
        [length, 0.876],
      ]),
      crown: profile([
        [-length, 1.003],
        [-2.1, 0.999],
        [-1.71, 0.975],
        [-1.11, 0.956],
        [0.5, 0.934],
        [1.32, 0.935],
        [1.94, 0.872],
        [length, 0.81],
      ]),
      shoulder: profile([
        [-length, 0.961],
        [-2.23, 0.979],
        [-1.42, 0.99],
        [-0.98, 0.959],
        [-0.49, 0.914],
        [0.71, 0.89],
        [1.43, 0.913],
        [2.03, 0.837],
        [length, 0.78],
      ]),
      roof: profile([
        [-1.85, 0.984],
        [-1.47, 1.118],
        [-1.06, 1.266],
        [-0.69, 1.37],
        [-0.36, 1.398],
        [-0.12, 1.383],
        [0.1, 1.335],
        [0.36, 1.201],
        [0.826, 0.933],
      ]),
    };
  }
  if (id === "veyron") {
    const length = 2.201;
    return {
      length,
      width: profile([
        [-length, 0.851],
        [-1.97, 0.929],
        [-1.46, 0.998],
        [-1.18, 0.99],
        [-0.53, 0.934],
        [0.38, 0.909],
        [0.98, 0.96],
        [1.37, 0.986],
        [1.68, 0.954],
        [2.01, 0.88],
        [length, 0.78],
      ]),
      crown: profile([
        [-length, 0.836],
        [-1.76, 0.873],
        [-1.26, 0.887],
        [-0.62, 0.83],
        [0.3, 0.768],
        [0.99, 0.727],
        [1.37, 0.67],
        [1.89, 0.588],
        [length, 0.529],
      ]),
      shoulder: profile([
        [-length, 0.807],
        [-1.78, 0.888],
        [-1.38, 0.911],
        [-0.94, 0.847],
        [-0.49, 0.763],
        [0.4, 0.777],
        [1.24, 0.839],
        [1.5, 0.83],
        [1.875, 0.745],
        [length, 0.591],
      ]),
      roof: profile([
        [-1.576, 0.88],
        [-1.133, 0.996],
        [-0.746, 1.115],
        [-0.347, 1.189],
        [0.051, 1.178],
        [0.337, 1.103],
        [0.626, 0.958],
        [1.08, 0.716],
      ]),
    };
  }
  const length = 2.486;
  const width = profile([
    [-length, 0.914],
    [-2.3, 0.946],
    [-1.78, 0.986],
    [-1.46, 0.9935],
    [-1.04, 0.976],
    [-0.1, 0.953],
    [0.86, 0.963],
    [1.48, 0.987],
    [1.93, 0.971],
    [2.29, 0.928],
    [length, 0.86],
  ]);
  const crown = profile([
    [-length, 1.014],
    [-2.36, 1.019],
    [-2.05, 1.002],
    [-1.45, 0.962],
    [-0.6, 0.913],
    [0.33, 0.883],
    [1.1, 0.885],
    [1.52, 0.865],
    [2.03, 0.805],
    [2.29, 0.744],
    [length, 0.675],
  ]);
  const shoulder = profile([
    [-length, 0.926],
    [-2.27, 0.974],
    [-1.58, 0.994],
    [-0.9, 0.936],
    [0.2, 0.876],
    [0.88, 0.873],
    [1.55, 0.903],
    [2, 0.858],
    [2.32, 0.771],
    [length, 0.652],
  ]);
  const roof = profile([
    [-2.12, 1.007],
    [-1.87, 1.108],
    [-1.38, 1.272],
    [-0.91, 1.39],
    [-0.5, 1.438],
    [-0.21, 1.445],
    [0.06, 1.428],
    [0.3, 1.373],
    [0.64, 1.227],
    [0.98, 1.041],
    [1.27, 0.884],
  ]);
  return { length, width, crown, shoulder, roof };
}

const edge = profile([
  [0, 0.94],
  [0.11, 0.972],
  [0.29, 0.983],
  [0.55, 0.983],
  [0.8, 1],
  [0.89, 0.995],
  [0.96, 0.975],
  [1, 0.94],
]);
const faceDepth = profile([
  [0, -0.052],
  [0.13, -0.033],
  [0.36, -0.038],
  [0.5, -0.013],
  [0.68, 0],
  [0.83, -0.005],
  [1, -0.022],
]);
function surfaces(id: ModernCar) {
  const { length, width, crown, shoulder, roof } = bodyProfiles(id);
  const axles = footprints.vehicles[id].wheels
    .filter((wheel) => wheel.name.includes("left"))
    .map((wheel) => wheel.position[2] / 10);
  const wheelDistance = (z: number) => Math.min(...axles.map((axis) => Math.abs(axis - z)));
  const arch = (z: number) =>
    0.155 +
    0.2 * (1 - smooth(wheelDistance(z), 0.379, 0.412)) +
    Math.sqrt(Math.max(0, 0.384 ** 2 - wheelDistance(z) ** 2));
  const curvature = id === "mustang" ? 0.55 : id === "veyron" ? 0.78 : 1;
  const bend = (z: number, q: number) =>
    z - Math.sign(z) * smooth(Math.abs(z), length - 0.46, length) * curvature * (0.125 * q * q + 0.146 * q ** 6);
  const deck = (q: number, z: number): Point => {
    const u = Math.abs(q);
    const ridge = smooth(z, 0.65, 1.33) * (1 - smooth(z, 2.28, length));
    const ridgeX = 0.58 + 0.13 * smooth(z, 1.15, 2.35);
    const height =
      mix(crown(z), shoulder(z), smooth(u, 0.29, 1)) +
      ridge *
        (0.021 * Math.exp(-((u - ridgeX) ** 2) / 0.002) - 0.019 * Math.exp(-((u - ridgeX + 0.09) ** 2) / 0.014));
    const powerDome =
      id === "mustang"
        ? 0.045 * (1 - smooth(u, 0.35, 0.44)) * smooth(z, 0.74, 1.18) * (1 - smooth(z, 2.12, length))
        : 0;
    return [0.94 * width(z) * q, height + powerDome, bend(z, q)];
  };
  const flank = (sign: number, z: number, t: number, offset = 0): Point => {
    const stretch = (1 - smooth(wheelDistance(z), 0.385, 0.69)) * (1 - smooth(t, 0, 0.74));
    const crease = id === "mustang" ? 0.032 * (1 - smooth(Math.abs(t - 0.39), 0, 0.36)) * (1 - stretch) : 0;
    return [
      sign * (width(z) * mix(edge(t), 1, stretch) + offset - crease),
      mix(arch(z), shoulder(z), t),
      bend(z, 1) + Math.sign(z) * smooth(Math.abs(z), length - 0.46, length) * (faceDepth(t) + 0.022),
    ];
  };
  const fascia = (sign: number, q: number, t: number, offset = 0): Point => {
    const z = sign * length;
    const p = deck(q, z);
    return [
      q * width(z) * edge(t),
      mix(0.155, p[1], t),
      p[2] + sign * (faceDepth(t) + 0.022 * (t ** 5 + (1 - t ** 5) * Math.abs(q) ** 4) + offset),
    ];
  };
  const canopy = (q: number, z: number): Point => {
    const u = Math.abs(q);
    const fade = smooth(z, -2.12, -1.11) * (1 - smooth(z, 0.28, 1.27));
    const base = deck(q * (id === "tesla" ? 0.952 + 0.017 * fade : id === "veyron" ? 0.94 : 0.951), z);
    const roll = 0.067 * u * u + 0.107 * u ** 8 + 0.826 * u ** 24;
    return [base[0] * (1 - 0.041 * fade * (1 - u * u)), mix(roof(z), base[1], roll), base[2]];
  };

  return { length, axles, deck, flank, fascia, canopy };
}

type Surfaces = ReturnType<typeof surfaces>;

function group(parent: T.Group, name: string, position: Point = [0, 0, 0]) {
  const node = new T.Group();
  node.name = name;
  node.position.set(...position);
  parent.add(node);
  return node;
}

function finish(group: T.Group) {
  const batches = new Map<T.Material, T.BufferGeometry[]>();
  for (const mesh of [...group.children]) {
    if (!(mesh instanceof T.Mesh)) continue;
    const geometry = mesh.geometry as T.BufferGeometry;
    mesh.updateMatrix();
    geometry.applyMatrix4(mesh.matrix);
    geometry.deleteAttribute("uv");
    if (!geometry.index) geometry.setIndex(Array.from({ length: geometry.attributes.position.count }, (_, i) => i));
    const parts = batches.get(mesh.material) ?? [];
    parts.push(geometry);
    batches.set(mesh.material, parts);
    group.remove(mesh);
  }
  for (const [material, parts] of batches) {
    const combined = mergeGeometries(parts);
    const node = new T.Mesh(combined, material);
    node.name = material.name;
    group.add(node);
    parts.forEach((p) => p.dispose());
  }
}

function mesh(parent: T.Group, material: T.Material, geometry: T.BufferGeometry, at: Point = [0, 0, 0]) {
  const node = new T.Mesh(geometry, material);
  node.name = material.name;
  node.position.set(...at);
  parent.add(node);
  return node;
}
function patch(
  parent: T.Group,
  mat: T.Material,
  columns: number[],
  rows: number[],
  point: (u: number, v: number) => Point,
) {
  const vertices: number[] = [],
    indices: number[] = [];
  for (const [j, v] of rows.entries())
    for (const [i, u] of columns.entries()) {
      const n = vertices.length / 3,
        a = n - columns.length;
      vertices.push(...point(u, v));
      if (i && j) indices.push(a - 1, a, n, a - 1, n, n - 1);
    }
  const geometry = new T.BufferGeometry();
  geometry.setAttribute("position", new T.Float32BufferAttribute(vertices, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return mesh(parent, mat, geometry);
}
function box(parent: T.Group, mat: T.Material, at: Point, size: Point) {
  return mesh(parent, mat, new T.BoxGeometry(...size), at);
}
function line(parent: T.Group, mat: T.Material, radius: number, points: Point[], steps = points.length * 2) {
  const path = new T.CatmullRomCurve3(points.map((p) => new T.Vector3(...p)));
  return mesh(parent, mat, new T.TubeGeometry(path, steps, radius, 5, false));
}
function material(name: string, color: string, roughness = 0.4, metalness = 0.15) {
  return new T.MeshStandardMaterial({ name, color, roughness, metalness, side: T.DoubleSide });
}
function luminous(name: string, color: string) {
  return new T.MeshBasicMaterial({ name, color, side: T.DoubleSide });
}

function finishes(id: ModernCar | ImportedCar) {
  const paint = new T.MeshPhysicalMaterial({
    name: "metallic-coat",
    color: { tesla: "#b40922", mustang: "#2947ae", veyron: "#ff6726", evo10: "#d51621", spyderrs: "#f8b91e", octavia: "#1761bc" }[id],
    metalness: 0.43,
    roughness: 0.2,
    clearcoat: 0.76,
    clearcoatRoughness: 0.13,
    side: T.DoubleSide,
  });
  paint.userData.seatPaint = true;
  const rear = luminous("rear-led", "#ff3443");
  return {
    paint,
    rear,
    glass: material("panoramic-glass", "#182433", 0.095, 0.63),
    rubber: material("sidewall", "#171921", 0.78, 0),
    graphite: material("graphite", "#272b34", 0.29, 0.6),
    trim: material("satin-black", "#0c0e15", 0.39, 0.27),
    alloy: material("machined-alloy", "#b7bdc8", 0.21, 0.8),
    silver: material("brightwork", "#eef3f6", 0.26, 0.38),
    lens: material("smoked-lens", "#520012", 0.16, 0.44),
    light: luminous("daylights", "#e1f7ff"),
    accent: luminous("ambient-strip", "#65d9ee"),
  };
}
type Finishes = ReturnType<typeof finishes>;

function bodyShell(out: T.Group, m: Finishes, id: ModernCar, shape: Surfaces) {
  const { axles, deck, flank, fascia, length } = shape;
  const spans = [
    ...new Set([
      ...sample(54, -length, length),
      ...axles.flatMap((axis) => [
        ...sample(26, 0, Math.PI).map((angle) => axis + 0.384 * Math.cos(angle)),
        ...sides.flatMap((s) => [0.391, 0.401, 0.412].map((d) => axis + s * d)),
      ]),
    ]),
  ].sort((a, b) => a - b);
  const qs = sample(36, -1, 1);
  const bands = [0, 0.06, 0.12, 0.23, 0.4, 0.56, 0.72, 0.8, 0.87, 0.92, 0.96, 0.99, 1];
  patch(out, m.paint, qs, spans, deck);
  patch(out, m.trim, [-1, 1], spans, (s, z) => [s * 0.673, 0.154, z * 0.922]);
  for (const sign of sides) {
    patch(out, m.paint, spans, bands, (z, t) => flank(sign, z, t));
    patch(out, m.paint, qs, bands, (q, t) => fascia(sign, q, t));
    const skirt = sample(14, axles[1] + 0.42, axles[0] - 0.42);
    patch(out, m.graphite, skirt, [0, 0.04, 0.066], (z, t) => flank(sign, z, t, 0.009));
    line(
      out,
      m.trim,
      0.013,
      skirt.map((z) => flank(sign, z, 0.017, 0.01)),
    );
    for (const axis of axles) {
      const ring = sample(32, 0, Math.PI).map((a) => axis + Math.cos(a) * 0.384);
      ring.unshift(axis + 0.412, axis + 0.401, axis + 0.391);
      ring.push(axis - 0.391, axis - 0.401, axis - 0.412);
      line(
        out,
        m.paint,
        0.012,
        ring.map((z) => flank(sign, z, 0, 0.002)),
        40,
      );
      patch(out, m.trim, ring, [0, 1], (z, t) => flank(sign, z, 0, -t * 0.31));
    }
    line(
      out,
      m.trim,
      0.0045,
      sample(25, id === "mustang" ? 0.8 : 1.16, length - 0.04).map((z) =>
        deck(sign * (0.64 + 0.14 * smooth(z, 1.2, 2.5)), z),
      ),
    );
    const doors =
      id === "tesla"
        ? [
            [0.92, 0.988],
            [-0.17, -0.24],
            [-1.55, -0.92],
          ]
        : id === "mustang"
          ? [
              [0.604, 0.71],
              [-0.875, -0.798],
            ]
          : [
              [0.758, 0.713],
              [-0.586, -0.47],
            ];
    for (const [top, base] of doors) {
      line(
        out,
        m.trim,
        0.0045,
        sample(16).map((t) => flank(sign, mix(base, top, t), t, 0.001)),
      );
    }
    for (const z of id === "tesla" ? [-0.96, -0.015] : [id === "mustang" ? -0.706 : -0.395]) {
      const recess = flank(sign, z, 0.819, 0.007);
      box(out, m.trim, recess, [0.014, 0.033, 0.185]);
      box(out, m.alloy, [recess[0] + sign * 0.009, recess[1] + 0.004, z], [0.009, 0.014, 0.166]);
    }
  }
}

function teslaGlazing(out: T.Group, m: Finishes, { canopy }: Surfaces) {
  const spans = sample(44, -2.12, 1.27);
  patch(out, m.glass, sample(26, -0.796, 0.796), spans, canopy);
  for (const z of [-1.014, 0.307]) {
    line(
      out,
      m.trim,
      0.006,
      sample(18, -0.79, 0.79).map((q) => canopy(q, z)),
    );
  }
  for (const sign of sides) {
    const rail = (u: number, z: number) => canopy(u * sign, z);
    const opening = (u: number, z: number) => {
      const taper = (1 - smooth(z, -1.86, -1.16)) * smooth(z, -2.12, -1.865);
      return rail(u, z + (1 - u) * 0.44 + taper * (1 - u) * 1.94);
    };
    patch(out, m.paint, [0.796, 0.82, 0.84, 0.86, 0.872], spans, rail);
    const band = (a: number, b: number, mat: T.Material) => {
      patch(out, mat, sample(7, 0.872, 1), sample(18, a, b), opening);
    };
    band(-2.12, -1.817, m.paint);
    band(-1.817, -1.36, m.glass);
    band(-1.36, -1.32, m.trim);
    band(-1.32, -0.225, m.glass);
    band(-0.225, -0.128, m.trim);
    band(-0.128, 1.02, m.glass);
    band(1.02, 1.22, m.paint);
    patch(out, m.paint, sample(7, 0.872, 1), [0, 1], (u, t) => rail(u, mix(1.22 + (1 - u) * 0.44, 1.27, t)));
    line(
      out,
      m.trim,
      0.011,
      sample(32, -1.817, 1.02).map((z) => opening(0.875, z)),
    );
    line(
      out,
      m.graphite,
      0.012,
      sample(32, -1.817, 1.02).map((z) => rail(0.997, z)),
    );
    line(
      out,
      m.trim,
      0.008,
      sample(32, -1.92, 1.2).map((z) => rail(0.797, z)),
    );
  }
}

function mirrors(out: T.Group, m: Finishes, id: ModernCar) {
  const [y, z] = id === "tesla" ? [0.991, 0.79] : id === "mustang" ? [0.983, 0.594] : [0.864, 0.668];
  for (const sign of sides) {
    line(out, m.trim, 0.026, [
      [sign * 0.812, y - 0.082, z + 0.065],
      [sign * 0.979, y - 0.035, z + 0.021],
      [sign * 1.02, y - 0.036, z - 0.008],
    ]);
    const mirror = mesh(out, id === "mustang" ? m.graphite : m.paint, new T.SphereGeometry(1, 16, 9), [
      sign * 1.035,
      y,
      z,
    ]);
    mirror.scale.set(0.142, 0.056, 0.088);
    mirror.rotation.y = -sign * 0.24;
    const pane = mesh(out, m.graphite, new T.SphereGeometry(1, 14, 8), [sign * 1.036, y - 0.009, z - 0.048]);
    pane.scale.set(0.126, 0.048, 0.046);
    pane.rotation.y = -sign * 0.24;
  }
}

function emblem(parent: T.Group, mat: T.Material, at: Point, size: number) {
  const [x, y, z] = at;
  for (const sign of sides) {
    const stripe = (upper: Profile, lower: Profile) => {
      patch(parent, mat, sample(upper.length - 1, 0, upper.length - 1), [0, 1], (i, t) => {
        const a = upper[Math.round(i)],
          b = lower[Math.round(i)];
        return [x + sign * size * mix(a[0], b[0], t), y + size * mix(a[1], b[1], t), z];
      });
    };
    stripe(
      [
        [0, 0.45],
        [0.16, 0.44],
        [0.35, 0.414],
        [0.52, 0.36],
      ],
      [
        [0, 0.39],
        [0.16, 0.381],
        [0.35, 0.354],
        [0.5, 0.305],
      ],
    );
    stripe(
      [
        [0, 0.242],
        [0.093, 0.35],
        [0.29, 0.327],
        [0.48, 0.277],
      ],
      [
        [0, 0.13],
        [0.085, 0.198],
        [0.299, 0.221],
        [0.401, 0.175],
      ],
    );
    stripe(
      [
        [0, 0.18],
        [0.102, 0.228],
      ],
      [
        [0, -0.52],
        [0.016, -0.42],
      ],
    );
  }
}

function wordmark(parent: T.Group, mat: T.Material, at: Point, size: number) {
  const letters: Profile[][] = [
    [
      [
        [-0.47, 0.5],
        [0.47, 0.5],
      ],
      [
        [0, 0.24],
        [0, -0.5],
      ],
    ],
    [
      [
        [-0.45, 0.5],
        [0.45, 0.5],
      ],
      [
        [-0.45, 0],
        [0.34, 0],
      ],
      [
        [-0.45, -0.5],
        [0.45, -0.5],
      ],
    ],
    [
      [
        [0.45, 0.5],
        [-0.42, 0.5],
        [-0.42, 0],
        [0.42, 0],
        [0.42, -0.5],
        [-0.45, -0.5],
      ],
    ],
    [
      [
        [-0.41, 0.5],
        [-0.41, -0.5],
        [0.42, -0.5],
      ],
    ],
    [
      [
        [-0.45, 0.5],
        [0.45, 0.5],
      ],
      [
        [-0.42, -0.5],
        [-0.42, 0.1],
        [0.42, 0.1],
        [0.42, -0.5],
      ],
    ],
  ];
  letters.forEach((paths, i) =>
    paths.forEach((path) =>
      path.slice(1).forEach(([x, y], j) => {
        const [a, b] = path[j];
        box(
          parent,
          mat,
          [at[0] - (1.68 * (i - 2) + (a + x) / 2) * size, at[1] + ((b + y) * size) / 2, at[2]],
          [(Math.abs(a - x) + 0.15) * size, (Math.abs(b - y) + 0.15) * size, 0.005],
        );
      }),
    ),
  );
}

function teslaTrim(out: T.Group, m: Finishes, { deck, flank, fascia, canopy, length }: Surfaces) {
  const front = (q: number, t: number, d = 0.008) => fascia(1, q, t, d);
  const rear = (q: number, t: number, d = 0.008) => fascia(-1, q, t, d);
  const across = sample(30, -1, 1);
  for (const sign of sides) {
    const face = sign === 1 ? front : rear;
    patch(out, m.trim, across, [0, 0.055, 0.085], (q, t) => face(q, t, 0.011));
    line(
      out,
      m.graphite,
      0.013,
      across.map((q) => face(q, 0.01, 0.022)),
      32,
    );
  }
  patch(out, m.trim, across, [0, 0.45, 1], (q, t) =>
    front(q * mix(0.77, 0.666, t), mix(0.085, 0.385, t) - 0.029 * q * q, 0.013),
  );
  for (const height of [0.13, 0.195, 0.26, 0.325]) {
    line(
      out,
      m.graphite,
      0.005,
      across.map((q) => front(q * (0.777 - height * 0.31), height - 0.029 * q * q, 0.021)),
      32,
    );
  }
  patch(out, m.trim, across, [0, 1], (q, t) =>
    front(q * 0.616, 0.792 + 0.107 * q * q + t * (0.094 - 0.05 * q * q), 0.011),
  );
  line(
    out,
    m.alloy,
    0.005,
    sample(20, -0.57, 0.57).map((q) => front(q, 0.79 + 0.284 * q * q, 0.017)),
  );
  emblem(out, m.silver, [0, 0.593, 2.5], 0.111);
  patch(out, m.trim, across, [0, 0.46, 1], (q, t) =>
    rear(q * (0.99 - 0.1 * t), t * (0.265 - 0.085 * q * q), 0.012),
  );
  for (const x of [-0.51, -0.31, 0.31, 0.51]) {
    box(out, m.graphite, [x, 0.167, -2.36], [0.024, 0.069, 0.197]);
  }
  patch(out, m.graphite, across, [0, 0.5, 1], (q, t) => rear(q * mix(0.351, 0.415, t), 0.344 + t * 0.238, 0.011));
  patch(out, m.trim, across, [0, 0.5, 1], (q, t) => rear(q * mix(0.327, 0.38, t), 0.362 + t * 0.207, 0.016));
  box(out, m.alloy, [0, 0.552, -2.488], [0.405, 0.128, 0.018]);
  box(out, m.trim, [0, 0.552, -2.499], [0.385, 0.111, 0.013]);
  wordmark(out, m.silver, [0, 0.552, -2.508], 0.039);
  patch(out, m.graphite, across, [0, 0.5, 1], (q, t) => rear(q * 0.762, 0.733 + 0.058 * q * q + t * 0.086, 0.012));
  emblem(out, m.silver, [0, 0.866, -2.498], 0.089);
  line(
    out,
    m.trim,
    0.013,
    across.map((q) => {
      const [x, y, z] = deck(0.969 * q, -2.398);
      return [x, y + 0.012, z];
    }),
    32,
  );
  patch(out, m.graphite, across, [0, 1], (q, t) => {
    const [x, y, z] = deck(0.969 * q, -2.398);
    return [x, y - 0.004 + 0.026 * t, z - t * 0.084];
  });
  line(
    out,
    m.rear,
    0.008,
    sample(10, -0.19, 0.19).map((q) => canopy(q, -1.936)),
  );
  for (const s of sides) {
    patch(out, m.trim, sample(12), [0, 0.5, 1], (u, t) =>
      front(s * mix(0.755 + 0.106 * t, 0.966, u), mix(0.147, 0.494, t) + 0.036 * u, 0.012),
    );
    line(out, m.graphite, 0.012, [
      front(0.775 * s, 0.187, 0.02),
      front(0.91 * s, 0.214, 0.022),
      front(0.94 * s, 0.44, 0.022),
    ]);
    const head = (u: number, v: number, d: number): Point => {
      const q = s * (0.529 + 0.425 * u + 0.029 * v);
      const corner = 0.478 + 0.37 * (1 - u) ** 3;
      const sweep = (v - corner) / (1 - corner);
      if (sweep <= 0) return front(q, mix(0.788 + 0.151 * u ** 2, 1, v / corner), d);
      const [x, y, z] = deck(q, length - sweep * (0.022 + 0.287 * u));
      return [x, y + d * smooth(sweep, 0, 0.08), z + d * (1 - smooth(sweep, 0, 0.23))];
    };
    patch(out, m.trim, sample(18), sample(15), (u, v) => head(u, v, 0.011));
    line(
      out,
      m.light,
      0.011,
      sample(22, 0.035, 0.976).map((u) => head(u, 0.907, 0.018)),
      27,
    );
    line(out, m.light, 0.007, [
      head(0.035, 0.9, 0.023),
      head(0.087, 0.35, 0.023),
      head(0.246, 0.164, 0.023),
      head(0.61, 0.143, 0.023),
    ]);
    for (const u of [0.32, 0.555]) {
      const pod = mesh(out, m.alloy, new T.SphereGeometry(0.029, 10, 6), head(u, 0.335, 0.015));
      pod.scale.set(1.31, 0.71, 0.48);
      const bulb = mesh(out, m.light, new T.SphereGeometry(0.019, 10, 6), head(u, 0.321, 0.022));
      bulb.scale.set(1.12, 0.79, 0.52);
    }
    const tail = (u: number, t: number, d: number): Point => {
      const q = 0.375 + 0.625 * u;
      return rear(s * q, 0.674 + 0.02 * u + 0.041 * u * u + t * (0.163 - 0.039 * u), d);
    };
    patch(out, m.lens, sample(20), sample(5), (u, t) => tail(u, t, 0.014));
    line(
      out,
      m.rear,
      0.012,
      sample(15).map((u) => tail(u, 0.788, 0.02)),
      24,
    );
    line(
      out,
      m.rear,
      0.012,
      [
        tail(1, 0.74, 0.022),
        tail(0.925, 0.32, 0.027),
        tail(0.79, 0.185, 0.027),
        tail(0.35, 0.18, 0.027),
        tail(0.174, 0.3, 0.027),
      ],
      18,
    );
    const wrap = (u: number, t: number): Point => {
      const side = flank(s, -length + 0.39 * u, 0.735 + 0.121 * t * (1 - u) + u * 0.067, 0.006);
      const seam = tail(1, t, 0.014);
      return side.map((v, i) => mix(seam[i], v, smooth(u, 0, 0.12))) as Point;
    };
    patch(out, m.lens, sample(10), [0, 1], wrap);
    line(
      out,
      m.rear,
      0.011,
      sample(11).map((u) => wrap(u, 0.782)),
    );
    line(out, m.silver, 0.008, [tail(0.103, 0.48, 0.034), tail(0.33, 0.484, 0.035), tail(0.56, 0.465, 0.037)]);
    line(
      out,
      m.rear,
      0.012,
      sample(10, 0.688, 0.918).map((q) => rear(s * q, 0.312 + 0.045 * q, 0.012)),
    );
    line(out, m.trim, 0.0048, [
      rear(s * 0.66, 0.66),
      rear(s * 0.624, 0.593),
      rear(s * 0.59, 0.35),
      rear(s * 0.46, 0.304),
      rear(s * 0.238, 0.291),
      rear(0, 0.291),
    ]);
  }
}

function wheels(out: T.Group, m: Finishes, id: ModernCar) {
  const footprint = footprints.vehicles[id];
  for (const wheel of footprint.wheels) {
    const [x, y, z] = wheel.position,
      sign = Math.sign(x),
      r = wheel.radius / 10;
    const center: Point = [x / 10, (y + footprint.groundOffset) / 10, z / 10];
    const node = group(out, wheel.name, center);
    const ring = (mat: T.Material, section: Profile) => {
      const shape = new T.LatheGeometry(
        section.map(([radial, axial]) => new T.Vector2(radial, axial * sign)),
        40,
      );
      shape.rotateZ(-Math.PI / 2);
      mesh(node, mat, shape);
    };
    ring(m.rubber, [
      [0.233, -0.119],
      [0.321, -0.119],
      [0.35, -0.1],
      [r, -0.077],
      [r, 0.074],
      [0.35, 0.102],
      [0.326, 0.126],
      [0.279, 0.136],
      [0.26, 0.131],
      [0.255, 0.118],
    ]);
    ring(m.graphite, [
      [0.26, -0.12],
      [0.265, 0.127],
      [0.252, 0.136],
      [0.236, 0.12],
      [0.233, 0.073],
    ]);
    ring(m.alloy, [
      [0.264, 0.126],
      [0.261, 0.134],
      [0.256, 0.135],
    ]);
    ring(m.graphite, [
      [0.01, 0.056],
      [0.21, 0.056],
      [0.21, 0.061],
      [0.01, 0.061],
    ]);
    ring(m.alloy, [
      [0.129, 0.063],
      [0.209, 0.063],
    ]);
    ring(m.trim, [
      [0, 0.107],
      [0.06, 0.107],
      [0.056, 0.126],
      [0, 0.126],
    ]);
    ring(m.alloy, [
      [0.026, 0.129],
      [0.031, 0.129],
    ]);
    const count = id === "mustang" ? 7 : id === "veyron" ? 8 : 10;
    for (let i = 0; i < count; i++) {
      const a = (i * 2 * Math.PI) / count;
      const spoke = (radius: number, offset: number, depth: number): Point => [
        sign * depth,
        Math.sin(a + offset) * radius,
        Math.cos(a + offset) * radius,
      ];
      if (id !== "tesla") {
        for (const side of sides) {
          patch(node, id === "mustang" ? m.graphite : m.alloy, [0, 0.33, 0.81, 1], [0, 0.55, 1], (u, t) =>
            spoke(
              mix(0.048, 0.256, u),
              side * (0.055 + 0.124 * u) + (t - 0.5) * mix(0.31, 0.098, u),
              0.122 + 0.019 * u + 0.005 * Math.sin(Math.PI * t),
            ),
          );
        }
        continue;
      }
      patch(node, m.graphite, [0, 0.24, 0.85, 1], [0, 0.45, 1], (u, t) =>
        spoke(
          mix(0.037, 0.258, u),
          u * 0.254 + (t - 0.5) * mix(0.71, 0.247, u),
          0.114 + 0.022 * u + 0.008 * Math.sin(t * Math.PI),
        ),
      );
      patch(node, m.alloy, [0, 0.24, 0.85, 1], [0, 1], (u, t) =>
        spoke(mix(0.061, 0.258, u), u * 0.235 + 0.07 + t * 0.034, 0.129 + u * 0.016),
      );
      patch(node, m.graphite, [0, 0.75, 1], [0, 1], (u, t) =>
        spoke(mix(0.12, 0.256, u), 0.096 - u * 0.145 + t * 0.085, 0.132),
      );
    }
    box(out, m.lens, [center[0] + sign * 0.082, 0.382, center[2] - 0.176], [0.044, 0.169, 0.062]);
    finish(node);
  }
}

function interior(parent: T.Group, m: Finishes, id: ModernCar | ImportedCar) {
  const cockpit = group(parent, "cockpit");
  box(cockpit, m.trim, [0, 0.556, 0.791], [2, 0.625, 0.39]);
  box(cockpit, m.graphite, [0, 0.859, 0.804], [1.98, 0.079, 0.38]).rotation.x = 0.07;
  box(cockpit, m.alloy, [0, 0.811, 0.587], [2, 0.021, 0.02]);
  box(cockpit, m.accent, [0, 0.789, 0.59], [2, 0.003, 0.02]);
  for (const s of sides) {
    line(
      cockpit,
      m.trim,
      0.054,
      [
        [s * 0.873, 0.731, 0.893],
        [s * 0.816, 1.033, 0.717],
        [s * 0.703, 1.38, 0.206],
      ],
      12,
    );
    box(cockpit, m.trim, [s * 0.888, 0.638, 0.167], [0.108, 0.432, 1.06]);
  }
  box(cockpit, m.trim, [0.365, 0.919, 0.643], [0.393, 0.145, 0.075]);
  box(cockpit, m.glass, [0.365, 0.918, 0.602], [0.378, 0.122, 0.012]);
  box(cockpit, m.accent, [0.365, 0.882, 0.594], [0.306, 0.002, 0.003]);
  if (id === "tesla") {
    box(cockpit, m.trim, [-0.062, 0.767, 0.5], [0.445, 0.267, 0.031]);
    box(cockpit, m.glass, [-0.062, 0.767, 0.481], [0.423, 0.247, 0.014]);
    wordmark(cockpit, m.silver, [-0.062, 0.819, 0.468], 0.023);
    for (const s of sides) {
      line(cockpit, m.graphite, 0.004, [
        [-0.062 + s * 0.024, 0.77, 0.465],
        [-0.074 + s * 0.044, 0.72, 0.465],
        [-0.076 + s * 0.094, 0.666, 0.465],
      ]);
    }
    line(cockpit, m.accent, 0.003, [
      [-0.062, 0.771, 0.462],
      [-0.077, 0.73, 0.462],
      [-0.078, 0.666, 0.462],
    ]);
    box(cockpit, m.light, [-0.074, 0.704, 0.46], [0.02, 0.034, 0.004]);
  } else {
    for (const x of [-0.19, -0.044, 0.102]) {
      mesh(cockpit, m.alloy, new T.TorusGeometry(0.055, 0.006, 6, 24), [x, 0.763, 0.563]);
      for (const y of [-0.024, 0, 0.024]) box(cockpit, m.graphite, [x, 0.763 + y, 0.56], [0.087, 0.012, 0.008]);
    }
    box(cockpit, m.paint, [0, 0.843, 0.59], [1.91, 0.034, 0.013]);
  }
  const yoke = group(cockpit, "steering", [0.365, 0.784, 0.432]);
  yoke.userData.originalPart = "steering";
  yoke.rotation.x = 0.2;
  for (const s of sides) {
    if (id === "tesla")
      line(yoke, m.trim, 0.021, [
        [s * 0.152, 0.081, 0],
        [s * 0.187, 0.059, 0],
        [s * 0.194, -0.022, 0],
        [s * 0.153, -0.11, 0],
        [s * 0.082, -0.135, 0],
        [0, -0.135, 0],
      ]);
    box(yoke, m.graphite, [s * 0.123, 0.002, 0], [0.139, 0.061, 0.042]);
    box(yoke, m.alloy, [s * 0.125, -0.023, -0.023], [0.101, 0.004, 0.005]);
    box(yoke, m.rubber, [s * 0.126, 0.007, -0.025], [0.028, 0.024, 0.012]);
    line(yoke, m.graphite, 0.014, [
      [s * 0.042, -0.023, 0],
      [s * 0.055, -0.085, 0],
      [s * 0.084, -0.133, 0],
    ]);
  }
  box(yoke, m.trim, [0, 0, -0.01], [0.17, 0.103, 0.062]);
  if (id === "tesla") wordmark(yoke, m.silver, [0, 0.005, -0.043], 0.013);
  else {
    mesh(yoke, m.trim, new T.TorusGeometry(0.174, 0.023, 10, 44));
    const badge = mesh(yoke, m.paint, new T.SphereGeometry(0.035, 12, 8), [0, 0, -0.042]);
    badge.scale.set(1.4, 0.76, 0.23);
  }
  finish(yoke);
  finish(cockpit);
  for (let i = 0; i < 3; i++) {
    const digit = group(cockpit, "digit-" + i, [0.404 - i * 0.039, 0.928, 0.593]);
    for (const y of [0.026, 0, -0.026]) box(digit, m.light, [0, y, 0], [0.024, 0.005, 0.002]);
    for (const x of [0.013, -0.013])
      for (const y of [0.013, -0.013]) box(digit, m.light, [x, y, 0], [0.005, 0.021, 0.002]);
  }
  cockpit.visible = false;
}

export function attachImportedCockpit(scene: T.Group, id: ImportedCar) {
  const materials = finishes(id);
  materials.accent.color.set({ evo10: "#ff5737", spyderrs: "#f8be2c", octavia: "#52efb0" }[id]);
  interior(scene, materials, id);
  const height = { evo10: 1.16, spyderrs: 1.04, octavia: 1.18 }[id];
  scene.getObjectByName("cockpit")!.position.y = height - 1.14;
  return [0.365, height, -0.198];
}

export function bindModernModel(body: T.Group) {
  const digits = [0, 1, 2].map((i) => body.getObjectByName("digit-" + i)!);
  const segments = [
    "1011111",
    "0000011",
    "1110110",
    "1110011",
    "0101011",
    "1111001",
    "1111101",
    "1000011",
    "1111111",
    "1111011",
  ];
  const tail = body.getObjectByName("rear-led") as T.Mesh<T.BufferGeometry, T.MeshBasicMaterial>;
  let previous = "";
  return (speedKmh: number, braking: boolean) => {
    tail.material.color.set(braking ? "#ff5d50" : "#ee142c");
    const reading = String(Math.min(999, Math.round(Math.abs(speedKmh)))).padStart(3);
    if (previous === reading) return;
    previous = reading;
    digits.forEach((digit, i) => {
      digit.visible = reading[i] !== " ";
      if (digit.visible)
        digit.children.forEach((bar, j) => {
          bar.visible = segments[Number(reading[i])][j] === "1";
        });
    });
  };
}

export function createModernModel(id: ModernCar) {
  const scene = new T.Group();
  const exterior = group(scene, "exterior");
  const m = finishes(id);
  const shape = surfaces(id);
  bodyShell(exterior, m, id, shape);
  if (id === "tesla") {
    teslaGlazing(exterior, m, shape);
    teslaTrim(exterior, m, shape);
  } else {
    coupeGlazing(exterior, m, shape, id);
    if (id === "mustang") mustangTrim(exterior, m, shape);
    else veyronTrim(exterior, m, shape);
  }
  mirrors(exterior, m, id);
  wheels(exterior, m, id);
  finish(exterior);
  interior(scene, m, id);
  return { scene, cockpitCamera: [0.365, 1.14, -0.198] };
}

function coupeGlazing(out: T.Group, m: Finishes, { canopy }: Surfaces, id: ModernCar) {
  const ford = id === "mustang";
  const [rear, back, front, nose] = ford ? [-1.85, -0.912, 0.032, 0.826] : [-1.576, -0.802, 0.063, 1.08];
  const tinted = ford ? m.paint : m.graphite;
  const qs = sample(25, -0.766, 0.766);
  patch(out, m.glass, qs, sample(16, rear, back), canopy);
  patch(out, tinted, qs, sample(16, back, front), canopy);
  patch(out, m.glass, qs, sample(16, front, nose), canopy);
  const end = ford ? -1.353 : -0.876;
  const pillar = ford ? -0.778 : -0.617;
  const start = ford ? 0.707 : 0.927;
  for (const s of sides) {
    const pillarLine = (q: number, z: number): Point => {
      const pull = smooth(z, rear, end) * (1 - smooth(z, end, back));
      const rake = smooth(z, front, start) * (1 - smooth(z, start, nose));
      return canopy(s * q, z + (0.996 - q) * ((ford ? 1.86 : 1.49) * pull - 1.9 * rake));
    };

    patch(out, tinted, [0.766, 0.812, 0.836, 0.865], sample(55, rear, nose), pillarLine);
    const panes: [number, number, T.Material][] = [
      [rear, end, tinted],
      [end, pillar, m.glass],
      [pillar, pillar + 0.055, m.trim],
      [pillar + 0.055, start, m.glass],
      [start, nose, tinted],
    ];
    for (const [from, to, mat] of panes) patch(out, mat, sample(7, 0.865, 1), sample(19, from, to), pillarLine);
    for (const q of [0.866, 0.989])
      line(
        out,
        m.trim,
        0.012,
        sample(25, end, start).map((z) => pillarLine(q, z)),
      );
    line(
      out,
      m.trim,
      0.008,
      sample(30, front, nose).map((z) => canopy(s * 0.767, z)),
    );
    if (!ford)
      line(
        out,
        m.alloy,
        0.011,
        sample(38, rear, nose).map((z) => canopy(s * 0.768, z)),
      );
  }
}

function port(out: T.Group, m: Finishes, at: Point, radius: number, depth: number) {
  const bore = mesh(out, m.trim, new T.CylinderGeometry(radius, radius, depth, 24), at);
  bore.rotation.x = Math.PI / 2;
  mesh(out, m.alloy, new T.TorusGeometry(radius, 0.006, 6, 24), [at[0], at[1], at[2] - depth / 2]);
}

function mustangTrim(out: T.Group, m: Finishes, { deck, flank, fascia, length }: Surfaces) {
  const front = (q: number, t: number, d = 0.013) => fascia(1, q, t, d);
  const rear = (q: number, t: number, d = 0.013) => fascia(-1, q, t, d);
  const across = sample(32, -1, 1);
  for (const face of [front, rear]) {
    patch(out, m.graphite, across, [0, 0.08, 0.147], (q, t) => face(q, t, 0.018));
    line(
      out,
      m.trim,
      0.021,
      across.map((q) => face(q, 0.016, 0.047)),
      34,
    );
  }
  const grille = (q: number, t: number) =>
    front(q * mix(0.537, 0.728, t), 0.395 + 0.494 * t + 0.023 * q * q, 0.016);
  patch(out, m.trim, across, sample(7), grille);
  for (const t of [0.177, 0.362, 0.547, 0.732])
    line(
      out,
      m.graphite,
      0.008,
      across.map((q) => grille(q * 0.97, t)),
      30,
    );
  patch(out, m.graphite, across, [0, 0.5, 1], (q, t) =>
    front(q * mix(0.668, 0.554, t), mix(0.108, 0.355, t), 0.022),
  );
  line(
    out,
    m.trim,
    0.01,
    across.map((q) => front(q * 0.967, 0.945 - 0.038 * q * q)),
  );
  patch(out, m.trim, sample(18, -0.309, 0.309), sample(8, 1.14, 1.565), (q, z) => {
    const [x, y, depth] = deck(q, z);
    return [x, y + 0.012 + 0.051 * (1 - smooth(z, 1.14, 1.565)), depth];
  });
  for (const z of [1.18, 1.262, 1.344, 1.426, 1.508]) {
    line(
      out,
      m.graphite,
      0.011,
      sample(12, -0.294, 0.294).map((q) => {
        const [x, y] = deck(q, z);
        return [x, y + 0.019 + 0.051 * (1 - smooth(z, 1.14, 1.565)), z];
      }),
    );
  }
  patch(out, m.trim, across, sample(6), (q, t) => rear(q * 0.994, mix(0.497, 0.902, t) - 0.036 * q * q, 0.019));
  patch(out, m.trim, across, [0, 0.5, 1], (q, t) => rear(q, 0.284 * t + 0.032 * q * q, 0.013));
  box(out, m.graphite, [0, 0.483, -2.39], [0.45, 0.151, 0.021]);
  box(out, m.trim, [0, 0.481, -2.407], [0.409, 0.127, 0.012]);
  for (const s of sides) {
    const strip = (q: number, z: number): Point => {
      const [x, y, depth] = deck(q * s, z);
      return [x, y + 0.005, depth];
    };
    patch(out, m.graphite, [0.027, 0.119, 0.209], sample(30, 0.827, length - 0.011), strip);
    patch(out, m.trim, [0.235, 0.259], sample(30, 0.827, length - 0.011), strip);
    patch(out, m.trim, sample(8), sample(5), (u, t) =>
      front(s * mix(0.618 + 0.153 * t, 0.98, u), mix(0.123, 0.669, t) - u * 0.064, 0.014),
    );
    line(out, m.graphite, 0.015, [
      front(s * 0.716, 0.198, 0.023),
      front(s * 0.895, 0.403, 0.025),
      front(s * 0.931, 0.592, 0.025),
    ]);
    const light = (u: number, t: number, d = 0.021) =>
      front(s * (0.676 + 0.31 * u - 0.049 * t), 0.696 + 0.185 * t + 0.038 * u, d);
    patch(out, m.trim, sample(12), sample(5), (u, t) => light(u, t));
    line(
      out,
      m.light,
      0.01,
      sample(14).map((u) => light(u, 0.857, 0.034)),
    );
    for (const x of [0.21, 0.473, 0.73]) {
      line(out, m.light, 0.015, [light(x, 0.34, 0.038), light(x + 0.125, 0.34, 0.038)]);
    }
    line(out, m.trim, 0.012, [flank(s, 1.009, 0.607, 0.009), flank(s, 0.83, 0.574, 0.01)]);
    for (const u of [0.431, 0.634, 0.837]) {
      const lens = (q: number, t: number, d: number) =>
        rear(s * (u + 0.118 * q + 0.043 * t + 0.016 * Math.sin(t * Math.PI)), 0.535 + t * 0.297 - 0.015 * q, d);
      patch(out, m.lens, sample(6), sample(8), (q, t) => lens(q, t, 0.024));
      patch(out, m.rear, sample(4, 0.21, 0.79), sample(8, 0.071, 0.952), (q, t) => lens(q, t, 0.031));
    }
    for (const x of [0.583, 0.756]) port(out, m, [x * s, 0.262, -2.254], 0.067, 0.192);
    box(out, m.trim, [s * 0.485, 1.041, -2.146], [0.043, 0.15, 0.192]).rotation.x = -0.27;
    box(out, m.graphite, [s * 0.888, 1.108, -2.195], [0.024, 0.082, 0.283]);
    for (const x of [0.22, 0.376]) box(out, m.graphite, [s * x, 0.18, -2.305], [0.023, 0.11, 0.136]);
  }
  const badge = mesh(out, m.alloy, new T.SphereGeometry(0.076, 20, 9), [0, 0.756, -2.397]);
  badge.scale.set(1, 1, 0.116);
  const medallion = mesh(out, m.trim, new T.SphereGeometry(0.062, 16, 8), [0, 0.756, -2.403]);
  medallion.scale.set(1, 1, 0.13);
  line(out, m.silver, 0.008, [
    [-0.042, 0.769, -2.415],
    [-0.017, 0.787, -2.415],
    [0.035, 0.752, -2.415],
    [0.021, 0.734, -2.415],
    [-0.024, 0.743, -2.415],
  ]);
  patch(out, m.graphite, across, [0, 0.5, 1], (q, t) => [
    0.89 * q,
    1.097 + 0.035 * t + 0.018 * q * q,
    -2.299 + 0.202 * t,
  ]);
  line(
    out,
    m.trim,
    0.016,
    across.map((q) => [0.89 * q, 1.101 + 0.018 * q * q, -2.3]),
  );
  const horse: Profile = [
    [-0.104, 0.595],
    [-0.069, 0.632],
    [-0.038, 0.62],
    [0.038, 0.634],
    [0.072, 0.664],
    [0.115, 0.652],
    [0.073, 0.658],
    [0.047, 0.612],
    [-0.048, 0.602],
    [-0.087, 0.581],
  ];
  line(
    out,
    m.alloy,
    0.011,
    horse.map(([x, y]) => [x, y, 2.405]),
  );
  for (const x of [-0.04, 0.048])
    line(out, m.alloy, 0.007, [
      [x, 0.612, 2.405],
      [x - 0.018, 0.587, 2.405],
      [x - 0.045, 0.573, 2.405],
    ]);
}

function veyronTrim(out: T.Group, m: Finishes, { deck, flank, fascia, length }: Surfaces) {
  const across = sample(36, -1, 1);
  const arch = (q: number, t: number, d = 0.017): Point => {
    const height = 0.13 + (0.87 - 0.245 * Math.abs(q) ** 3) * t;
    return fascia(1, q * mix(0.338, 0.407, t), height, d);
  };
  patch(out, m.trim, across, sample(14), (q, t) => arch(q, t));
  line(
    out,
    m.silver,
    0.018,
    across.map((q) => arch(q, 1, 0.019)),
  );
  line(
    out,
    m.alloy,
    0.011,
    across.map((q) => arch(q, 0, 0.026)),
  );
  for (const q of sample(16, -0.94, 0.94))
    line(
      out,
      m.graphite,
      0.004,
      sample(8).map((t) => arch(q, t, 0.021)),
      10,
    );
  const badge = mesh(out, m.lens, new T.SphereGeometry(0.036, 20, 9), [0, 0.499, 2.224]);
  badge.scale.set(1.52, 0.754, 0.18);
  line(out, m.silver, 0.004, [
    [0.038, 0.498, 2.233],
    [0, 0.502, 2.233],
    [-0.038, 0.498, 2.233],
  ]);
  patch(out, m.trim, across, [0, 0.08, 0.174], (q, t) => fascia(-1, q, t, 0.018));
  patch(out, m.trim, across, sample(6), (q, t) =>
    fascia(-1, q * 0.995, mix(0.542, 0.884, t) - 0.024 * q * q, 0.024),
  );
  patch(out, m.graphite, across, [0, 0.5, 1], (q, t) => fascia(-1, q * mix(0.933, 0.791, t), t * 0.464, 0.017));
  const cap = mesh(out, m.alloy, new T.SphereGeometry(0.052, 18, 9), [0, 0.651, -2.22]);
  cap.scale.set(1.11, 0.92, 0.18);
  box(out, m.trim, [0, 0.423, -2.22], [0.367, 0.098, 0.013]);
  const exhaust = mesh(out, m.alloy, new T.BoxGeometry(0.39, 0.133, 0.177), [0, 0.236, -2.135]);
  exhaust.rotation.x = -0.084;
  box(out, m.trim, [0, 0.236, -2.229], [0.359, 0.109, 0.012]);
  for (const s of sides) {
    patch(out, m.graphite, sample(12, 0.03, 0.48), sample(20, 1.09, length - 0.06), (q, z) => {
      const [x, y, depth] = deck(s * q, z);
      return [x, y + 0.006, depth];
    });
    line(
      out,
      m.silver,
      0.018,
      sample(16).map((t) => arch(s, t, 0.022)),
    );
    const intake = (u: number, t: number, d = 0.013) =>
      fascia(1, s * mix(0.413 + 0.034 * t, 0.975 - 0.062 * t, u), mix(0.122, 0.561, t) - 0.05 * u, d);
    patch(out, m.trim, sample(12), sample(7), (u, t) => intake(u, t));
    for (const t of [0.23, 0.49, 0.753])
      line(
        out,
        m.graphite,
        0.009,
        sample(12).map((u) => intake(u, t, 0.024)),
      );
    line(
      out,
      m.trim,
      0.022,
      sample(20).map((q) => fascia(1, s * q, 0.056, 0.034)),
    );
    const light = (u: number, v: number, d = 0.015) =>
      fascia(1, s * (0.517 + 0.386 * u + 0.068 * v), 0.637 + 0.215 * v + 0.062 * u, d);
    patch(out, m.glass, sample(14), sample(6), (u, v) => light(u, v));
    for (const u of [0.146, 0.38, 0.6, 0.82]) {
      const lamp = mesh(out, m.silver, new T.SphereGeometry(0.027, 10, 8), light(u, 0.52, 0.02));
      lamp.scale.set(1.19, 1, 0.83);
      mesh(out, m.light, new T.SphereGeometry(0.02, 9, 6), light(u, 0.52, 0.038));
    }
    line(
      out,
      m.light,
      0.007,
      sample(14).map((u) => light(u, 0.165, 0.028)),
    );
    const corner = (u: number, t: number): Point =>
      flank(s, mix(-0.963, 0.816, u), mix(0.132 + 0.047 * u, 0.913 - 0.207 * smooth(u, 0.1, 1), t), 0.011);
    patch(out, m.graphite, sample(25), sample(8), corner);
    const vent = (q: number, t: number): Point =>
      flank(s, mix(-0.941, -0.482 - 0.11 * t, q), mix(0.142 + 0.064 * q, 0.896 - 0.064 * q, t), 0.028);
    patch(out, m.trim, sample(14), sample(8), vent);
    for (const q of [0.19, 0.388, 0.581, 0.769])
      line(
        out,
        m.graphite,
        0.009,
        sample(9).map((t) => vent(q, t)),
      );
    line(out, m.alloy, 0.017, [
      flank(s, 0.854, 0.163, 0.007),
      flank(s, -0.448, 0.103, 0.017),
      flank(s, -0.868, 0.178, 0.032),
      flank(s, -0.931, 0.657, 0.03),
      flank(s, -0.836, 0.895, 0.024),
      flank(s, -0.497, 0.99, 0.012),
    ]);
    line(
      out,
      m.trim,
      0.012,
      sample(18, 0.419, 1.07).map((z) => flank(s, z, 0.052, 0.013)),
    );
    for (const q of [0.466, 0.791]) {
      const [x, y, z] = fascia(-1, s * q, 0.716, 0.008);
      const cluster = group(out, "tail-lens", [x, y, z]);
      cluster.rotation.y = -s * q * 0.48;
      const lens = mesh(cluster, m.lens, new T.CylinderGeometry(0.094, 0.094, 0.043, 32));
      lens.rotation.x = Math.PI / 2;
      mesh(cluster, m.rear, new T.TorusGeometry(0.073, 0.014, 8, 28), [0, 0, -0.025]);
      mesh(cluster, m.alloy, new T.TorusGeometry(0.092, 0.004, 5, 28), [0, 0, -0.024]);
    }
    for (const x of [0.361, 0.526, 0.686]) box(out, m.trim, [s * x, 0.205, -2.093], [0.026, 0.127, 0.16]);
    for (const z of sample(4, -1.896, -1.537)) {
      line(
        out,
        m.trim,
        0.019,
        sample(8, 0.202, 0.59).map((q) => {
          const [x, y, depth] = deck(s * q, z);
          return [x, y + 0.018 + 0.105 * smooth(z, -1.79, -1.115), depth];
        }),
      );
    }
    const scoop = mesh(out, m.graphite, new T.SphereGeometry(1, 22, 12), [s * 0.592, 1.007, -1.151]);
    scoop.scale.set(0.152, 0.122, 0.426);
    const opening = mesh(out, m.trim, new T.SphereGeometry(1, 14, 8), [s * 0.61, 1.048, -0.877]);
    opening.scale.set(0.124, 0.074, 0.184);
  }
  patch(out, m.graphite, across, [0, 1], (q, t) => [
    q * 0.801,
    0.907 + 0.022 * t + 0.015 * q * q,
    -length + 0.076 + 0.224 * t,
  ]);
  line(
    out,
    m.trim,
    0.012,
    across.map((q) => [q * 0.801, 0.907 + 0.015 * q * q, -length + 0.076]),
  );
  for (const s of sides) box(out, m.trim, [s * 0.372, 0.88, -2.014], [0.034, 0.102, 0.164]);
}
