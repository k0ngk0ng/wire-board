import { Vector3, CatmullRomCurve3, MathUtils } from "three";

export const lap = 5451;
export const wrap = (distance) => ((distance % lap) + lap) % lap;
export const mix = MathUtils.lerp;
export const smooth = (a, b, x) => MathUtils.smoothstep(x, a, b);
export const turns = [
  [587, 1],
  [765, 1],
  [927, -1],
  [1040, -1],
  [1346, 1],
  [1602, 1],
  [2061, -1],
  [2359, 1],
  [2557, -1],
  [2675, -1],
  [3151, -1],
  [3234, 1],
  [3436, 1],
  [4806, 1],
  [4890, 1],
  [5184, -1],
];
export function envelope(s, from, to, fade) {
  return smooth(from - fade, from, s) * (1 - smooth(to, to + fade, s));
}

function line(source) {
  const nodes = new Map(source.elements.filter((e) => e.type === "node").map((e) => [e.id, e]));
  const route = source.elements.find((e) => e.id === 156328670 && e.type === "way");
  if (route.version !== 14 || route.nodes[0] !== route.nodes.at(-1)) throw Error("请核对上海站底图版本与首尾节点");
  const angle = 0.23010380992;
  const projected = route.nodes.slice(0, -1).map((id) => {
    const node = nodes.get(id);
    const x = (node.lon - 121.2225) * 95162;
    const z = (node.lat - 31.33765) * 110879;
    return new Vector3(
      -x * Math.cos(angle) - z * Math.sin(angle),
      0,
      z * Math.cos(angle) - x * Math.sin(angle) - 5.3,
    );
  });
  function fitTurn(first, second, third, last, radius) {
    const a = projected[first],
      b = projected[second],
      c = projected[third],
      d = projected[last];
    const entry = b.clone().sub(a).normalize(),
      exit = d.clone().sub(c).normalize();
    const cross = (p, q) => p.x * q.z - p.z * q.x;
    const pivot = a.clone().addScaledVector(entry, cross(c.clone().sub(a), exit) / cross(entry, exit));
    const angle = Math.atan2(cross(entry, exit), entry.dot(exit));
    const before = pivot.clone().addScaledVector(entry, -radius * Math.tan(angle / 2));
    const center = before.clone().addScaledVector(new Vector3(-entry.z, 0, entry.x), radius);
    const radial = before.clone().sub(center);
    const arc = Array.from({ length: 25 }, (_, i) =>
      radial
        .clone()
        .applyAxisAngle(new Vector3(0, 1, 0), (-angle * i) / 24)
        .add(center),
    );
    projected.splice(second + 1, third - second - 1, ...arc);
    return before;
  }
  const tangent = fitTurn(221, 230, 239, 242, 10.07);
  const axis = projected[230].clone().sub(projected[221]).normalize();
  projected[221] = tangent.clone().addScaledVector(axis, -1177);
  for (let i = 222; i <= 229; i++) {
    const u = (projected[i].z - projected[221].z) / (projected[230].z - projected[221].z);
    projected[i].x = mix(projected[221].x, projected[230].x, u);
  }
  fitTurn(79, 80, 87, 88, 18.7);
  const points = [new Vector3()];
  for (let i = 0; i < projected.length; i++) {
    const p = projected[i];
    if (i < 4 || i >= projected.length - 2) p.z = 0;
    const prev = points.at(-1);
    const steps = Math.ceil(prev.distanceTo(p) / 15);
    for (let n = 1; n <= steps; n++) points.push(prev.clone().lerp(p, n / steps));
  }
  const spline = new CatmullRomCurve3(points, true, "centripetal");
  spline.arcLengthDivisions = 22000;
  const samples = spline.getSpacedPoints(5451).slice(0, -1);
  const filtered = samples.map((p, i) => {
    const result = new Vector3();
    const spread = 3 - 2.3 * envelope(i, 4770, 4845, 40) - 2.1 * envelope(i, 1560, 1645, 40);
    let weight = 0;
    for (let j = -10; j <= 10; j++) {
      const w = Math.exp((-j * j) / (2 * spread * spread));
      weight += w;
      result.addScaledVector(samples[wrap(i + j)], w);
    }
    return result.divideScalar(weight);
  });
  const curve = new CatmullRomCurve3(filtered, true, "centripetal");
  curve.arcLengthDivisions = 32500;
  return curve.getSpacedPoints(lap * 2).slice(0, -1);
}

function heights(profile, count) {
  const smoothProfile = profile.map(
    (v, i) => (2 * v + profile[(i + profile.length - 1) % profile.length] + profile[(i + 1) % profile.length]) / 4,
  );
  const altitude = Array.from({ length: count }, (_, i) => {
    const p = (i * profile.length) / count;
    const n = Math.floor(p),
      t = p - n;
    const at = (j) => smoothProfile[(n + profile.length + j) % profile.length];
    const a = at(-1),
      b = at(0),
      c = at(1),
      d = at(2);
    return b + 0.5 * t * (c - a + t * (2 * a - 5 * b + 4 * c - d + t * (3 * b - 3 * c + d - a)));
  });
  const lo = Math.min(...altitude),
    hi = Math.max(...altitude);
  const result = altitude.map((y) => ((y - lo) * 6.74) / (hi - lo));
  const step = lap / count;
  for (let i = count - 2; i >= 0; i--) result[i] = Math.max(result[i], result[i + 1] - 0.02995 * step);
  for (let i = 1; i < count; i++) result[i] = Math.max(result[i], result[i - 1] - 0.0797 * step);
  return result;
}

export function circuit(source, profile) {
  const points = line(source);
  const levels = heights(profile, points.length);
  points.forEach((point, i) => (point.y = levels[i]));
  const coords = (i) => points[(i + points.length) % points.length];
  function length() {
    let sum = 0;
    points.forEach((p, i) => (sum += p.distanceTo(coords(i + 1))));
    return sum;
  }
  for (let i = 0; i < 4; i++) {
    const factor = lap / length();
    points.forEach((p) => {
      p.x *= factor;
      p.z *= factor;
    });
  }
  const widths = (s) =>
    13 +
    2 * envelope(s, 0, 365, 120) +
    2 * smooth(5290, 5445, s) +
    envelope(s, 3460, 4670, 150) +
    2 * envelope(s, 4780, 4880, 85);
  const frames = points.map((p, i) => {
    const s = i / 2;
    const forward = coords(i + 3)
      .clone()
      .sub(coords(i - 3))
      .normalize();
    const right = new Vector3(-forward.z, 0, forward.x).normalize();
    let slope = 0;
    for (const [turn, sign] of turns) {
      const bank = turn === 3436 ? 0.072 : 0.018;
      const span = turn === 3436 ? 145 : 52;
      slope -= sign * bank * envelope(s, turn - span / 2, turn + span / 2, span);
    }
    right.y = slope;
    return { p, right, forward, half: Math.min(15, widths(s)) / 2 };
  });
  function frame(distance) {
    const k = wrap(distance) * 2;
    const i = Math.floor(k);
    const a = frames[i],
      b = frames[(i + 1) % frames.length];
    if (Number.isInteger(k)) return a;
    return {
      p: a.p.clone().lerp(b.p, k - i),
      right: a.right.clone().lerp(b.right, k - i),
      forward: a.forward.clone().lerp(b.forward, k - i),
      half: mix(a.half, b.half, k - i),
    };
  }
  function point(s, offset = 0, lift = 0) {
    const { p, right } = frame(s);
    const result = p.clone().addScaledVector(right, offset);
    result.y += lift;
    return result;
  }
  const mm = (x) => Math.round(x * 1000);
  const sizes = frames.map((v) => mm(2 * v.half));
  const signs = turns.map(([s]) =>
    Math.sign(
      frame(s - 14)
        .forward.clone()
        .cross(frame(s + 14).forward).y,
    ),
  );
  const stats = {
    highestGradePermille: Math.round(Math.max(...frames.map((v) => v.forward.y)) * 1000),
    lowestGradePermille: Math.round(Math.min(...frames.map((v) => v.forward.y)) * 1000),
    lengthMm: mm(length()),
    joinMm: mm(point(0).distanceTo(point(lap))),
    left: signs.filter((v) => v > 0).length,
    right: signs.filter((v) => v < 0).length,
    widthMinMm: Math.min(...sizes),
    widthMaxMm: Math.max(...sizes),
    elevationMm: mm(Math.max(...levels) - Math.min(...levels)),
  };
  return { points, frame, point, stats };
}
