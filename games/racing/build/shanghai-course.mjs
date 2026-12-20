import { vec, between } from "./shanghai-mesh.mjs";
import { lap } from "./shanghai-route.mjs";

export const origin = vec(-600, 0, -420);
const metric = (n) => Math.round(n * 1e6) / 1e6;
const xyz = (p) => p.clone().sub(origin).toArray().map(metric);
const segment = (s) => Math.floor(s / 60);
export function course(route) {
  const points = [],
    barriers = [],
    boards = [],
    surfaces = new Map();
  const patches = new Map(),
    rails = new Map();
  function station(s) {
    const { p, right, forward, half } = route.frame(s);
    const normal = right.clone().cross(forward).normalize();
    const [x, y, z] = xyz(p),
      [nx, ny, nz] = normal.toArray().map(metric);
    const [rx, ry, rz] = right.toArray().map(metric),
      [fx, fy, fz] = forward.toArray().map(metric);
    points.push({
      x,
      y,
      z,
      leftWidth: metric(half),
      rightWidth: metric(half),
      nx,
      ny,
      nz,
      rx,
      ry,
      rz,
      fx,
      fy,
      fz,
      surface: 1,
      segment: segment(s),
    });
  }
  function wall(s, a, b) {
    if (!rails.has(s)) rails.set(s, []);
    rails.get(s).push(a.clone());
    barriers.push({
      kind: "wall",
      a: xyz(a),
      b: xyz(b),
      height: metric(Math.abs(a.y - b.y) + 1.23),
      segment: segment(s),
    });
  }
  function ground(s, surface, quad) {
    const section = segment(s),
      key = section * 32 + surface;
    if (!surfaces.has(key)) {
      surfaces.set(key, { surface, segment: section, vertices: [], faces: [] });
      patches.set(key, new Map());
    }
    const patch = surfaces.get(key),
      map = patches.get(key);
    const face = quad.map((p) => {
      const v = xyz(p),
        k = v.join(",");
      if (!map.has(k)) {
        map.set(k, patch.vertices.length);
        patch.vertices.push(v);
      }
      return map.get(k);
    });
    patch.faces.push(face);
  }
  function board(s, label, a, b) {
    const at = between(a, b, 0.5);
    at.y -= 0.75;
    const angle = -Math.atan2(route.frame(s).forward.z, route.frame(s).forward.x);
    const vertices = [];
    for (const [dx, dz] of [
      [-0.075, -0.89],
      [-0.075, 0.89],
      [0.075, 0.89],
      [0.075, -0.89],
    ]) {
      const base = vec(dx, 0, dz)
        .applyAxisAngle(vec(0, 1, 0), angle)
        .add(at);
      vertices.push(xyz(base), xyz(base.add(vec(0, 1.73, 0))));
    }
    boards.push({ s, angle, label, position: xyz(at), vertices });
  }
  function data() {
    const props = boards.map(({ s, label, position, angle, vertices }, index) => {
      const routeBarrier = barriers.length,
        edge = routeBarrier + index * 3;
      barriers.push({ kind: "object", collisionType: 2, vertices, segment: segment(s) });
      const limit = (fn) => [0, 1, 2].map((i) => fn(...vertices.map((p) => p[i])));
      return {
        index,
        id: "shanghai:board:" + s,
        routeBarrier,
        ruleEdges: [edge, edge + 1, edge + 2, edge + 3],
        position,
        angle,
        label,
        bounds: { min: limit(Math.min), max: limit(Math.max) },
        node: "prop_" + index,
        motionNode: "prop_" + index + "_motion",
        clips: { low: "prop_" + index + "_destroy_low_speed", high: "prop_" + index + "_destroy_high_speed" },
      };
    });
    const info = { version: 1, id: "shanghai", origin: origin.toArray(), sourceTransform: [1, 1, 1] };
    return {
      route: {
        ...info,
        name: "上海国际赛车场",
        bounds: { min: [30, -2, 30], max: [1300, 55, 1400] },
        length: lap,
        points,
        barriers,
        start: { index: 0, gridLineMetres: 190 },
      },
      collision: { ...info, surfaces: [...surfaces.values()] },
      props,
    };
  }
  function mount(s, side) {
    const base = rails.get(s)[side === 1 ? 1 : 0];
    return base.clone().addScaledVector(route.frame(s).right, side * 0.7);
  }
  return { data, station, wall, ground, board, mount };
}
