import { vec, high, between, rng } from "./shanghai-mesh.mjs";
import { lap, wrap, envelope, mix, smooth } from "./shanghai-route.mjs";

const curves = [
  [464, 800, 1],
  [854, 1090, -1],
  [1285, 1410, 1],
  [1550, 1680, 1],
  [1910, 2203, -1],
  [2240, 2470, 1],
  [2490, 2590, -1],
  [2630, 2710, -1],
  [3096, 3184, -1],
  [3200, 3282, 1],
  [3300, 3585, 1],
  [4740, 4870, 1],
  [5124, 5255, -1],
];
const variations = [
  [560, 710, -1, 23, 68],
  [790, 875, -1, 10, 36],
  [925, 1000, 1, 12, 58],
  [1430, 1530, -1, 9, 80],
  [1580, 1635, -1, 41, 48],
  [1990, 2130, 1, 21, 130],
  [2300, 2410, -1, 21, 103],
  [2540, 2590, 1, 15, 69],
  [2640, 2700, 1, 12, 58],
  [3130, 3170, 1, 28, 58],
  [3300, 3450, -1, 21, 116],
  [4807, 4819, -1, 33, 13],
  [5140, 5180, 1, 12, 38],
];

export function roadway(kit, m, route, race) {
  const { point, frame } = route;
  const { face, pole, block } = kit;
  const random = rng(305);
  function fenceDistance(s, side) {
    if (race) s = wrap(s);
    let width = side === 1 ? 15 : 16;
    if (s < 430 || s > 5260) {
      if (side === 1)
        width = race
          ? 10.6 + 4.4 * (s > 5260 ? 1 - smooth(5260, 5410, s) : smooth(375, 430, s))
          : s < 400
            ? 10.6
            : 10.6 + 8 * smooth(397, 430, s);
      else width = 13;
    }
    for (const [from, to, sign, gain, taper] of variations) {
      if (side === sign) width += gain * envelope(s, from, to, taper);
    }
    if (side === 1) {
      width -= 4.8 * envelope(s, 1560, 1644, 40);
      width -= 5.2 * envelope(s, 789, 817, 32);
      width -= 4 * envelope(s, 2642, 2695, 48);
      width -= (race ? 6.28 : 4.5) * envelope(s, 4780, 4840, 40);
    } else {
      width -= 4 * envelope(s, 896, 947, 51);
      width -= 4 * envelope(s, 2510, 2570, 47);
      width -= 5.9 * envelope(s, 3130, 3180, 50);
      width -= 5.5 * envelope(s, 5145, 5210, 43);
    }
    return width;
  }
  function row(s) {
    const v = frame(s);
    const at = (q, y = 0) => {
      const p = v.p.clone().addScaledVector(v.right, q);
      p.y = v.p.y + Math.max(-10, Math.min(10, q)) * v.right.y + y;
      return p;
    };
    return { s, at, half: v.half };
  }
  function ribbon(a, b, x0, x1, y, mat, repeat = 1, y2 = y, u0 = 0, u1 = 1) {
    const ax = a.at(x0[0], y),
      bx = b.at(x0[1], y);
    const vertices = [ax, a.at(x1[0], y2), b.at(x1[1], y2), bx];
    face(...vertices, mat, u0, a.s / repeat, u1, b.s / repeat);
    if (race && mat !== m.line)
      race.ground(a.s, mat === m.grass ? 2 : mat === m.gravel ? 3 : mat === m.kerb ? 7 : 1, vertices);
  }
  const globalEntries = [];
  for (let k = 0; k < lap; k += 3) globalEntries.push(k);
  const entries = [
    ...new Set([
      ...globalEntries,
      lap,
      ...Array.from({ length: 120 }, (_, i) => 4750 + i),
      ...Array.from({ length: 76 }, (_, i) => 5140 + i),
    ]),
  ].sort((a, b) => a - b);
  let a = row(0);
  for (const s of entries.slice(1)) {
    const b = row(s),
      mid = (s + a.s) / 2,
      ha = a.half,
      hb = b.half;
    race?.station(a.s);
    ribbon(a, b, [-ha, -hb], [ha, hb], 0, m.asphalt, 22);
    for (const side of [-1, 1]) {
      const distanceA = fenceDistance(a.s, side),
        distanceB = fenceDistance(b.s, side);
      const da = distanceA * side,
        db = distanceB * side;
      const edge = [side * ha, side * hb];
      const offset = (d) => [side * (ha + d), side * (hb + d)];
      const turns = curves.find(([from, to]) => mid >= from && mid <= to);
      const kerb = turns && (turns[2] === side || mid > turns[1] - 50);
      const curb = kerb ? 1.07 : 0.22;
      const red = kerb ? m.kerb : m.verge;
      const exit = curves.some(([from, to, sign]) => sign !== side && mid > from - 12 && mid < to + 60);
      const pits = side === 1 && (mid > 5180 || mid < 495);
      const pitEntry = side === 1 && ((mid > 5140 && mid < 5417) || (mid >= 375 && mid <= 500));
      const apron = pits || exit || kerb || Math.max(distanceA, distanceB) > 18;
      ribbon(a, b, offset(-0.23), offset(-0.06), 0.012, m.line, 4);
      ribbon(a, b, edge, offset(curb), 0.008, red, 3.6, kerb ? 0.059 : 0.008);
      const skipBarrier = side === 1 && mid > 4722 && mid < 4899;
      const outside = offset(curb + 0.2);
      const extraA = Math.min(distanceA - 0.1, ha + curb + (kerb || exit ? 1.75 : 0.2)) * side;
      const extraB = Math.min(distanceB - 0.1, hb + curb + (kerb || exit ? 1.75 : 0.2)) * side;
      ribbon(a, b, offset(curb), outside, kerb ? 0.059 : 0.008, kerb ? 0xbcc5bc : m.grass, 6, 0);
      ribbon(a, b, outside, [extraA, extraB], 0, kerb || exit ? 0x168d79 : m.grass, 6);
      const runoff = apron && !pits && Math.min(distanceA, distanceB) > 25;
      const runoffA = mix(extraA, da, 0.45),
        runoffB = mix(extraB, db, 0.45);
      const shoulder = side === -1 && mid < 370 ? m.grass : pits || pitEntry || apron ? m.verge : m.grass;
      const second = runoff ? m.gravel : shoulder;
      ribbon(
        a,
        b,
        [extraA, extraB],
        [runoffA, runoffB],
        0,
        shoulder,
        13,
        -0.025,
        0,
        Math.max(0.3, Math.abs(extraA - runoffA) / 9),
      );
      ribbon(
        a,
        b,
        [runoffA, runoffB],
        [da, db],
        -0.025,
        second,
        13,
        -0.045,
        0,
        Math.max(0.4, Math.abs(da - runoffA) / 9),
      );
      const landA = a.at(da, -0.06),
        landB = b.at(db, -0.06);
      const farA = a.at(da + side * (skipBarrier ? 1 : 5)),
        farB = b.at(db + side * (skipBarrier ? 1 : 5));
      farA.y = farB.y = -0.95;
      face(landA, farA, farB, landB, m.grass, 0, a.s / 9, 1, b.s / 9);
      if (!race && (pitEntry || skipBarrier)) continue;
      const nearA = a.at(da, -0.049),
        nearB = b.at(db, -0.049);
      const x = high(nearA, 1.23),
        y = high(nearB, 1.23);
      race?.wall(a.s, nearA, nearB);
      const branding =
        mid < 385 ||
        (side === 1 && mid >= 4130 && mid < 4730) ||
        runoff ||
        (side === -1 && mid > 1025 && mid < 1230);
      const ad = branding
        ? Math.floor(mid / 90) % 3 === 0
          ? m.sign("SHANGHAI", "#192738")
          : m.sign("SHANGHAI", "#c31a32")
        : 0xb9c0c2;
      face(nearA, nearB, y, x, ad, (-side * a.s) / 9, 0, (-side * b.s) / 9, 1);
      face(x, y, b.at(db + 0.34 * side, 1.18), a.at(da + 0.34 * side, 1.18), 0xe3e5e1);
      face(
        a.at(da + 0.34 * side, -1),
        b.at(db + 0.34 * side, -1),
        b.at(db + 0.34 * side, 1.18),
        a.at(da + 0.34 * side, 1.18),
        0x7c858b,
      );
      if (
        !pits &&
        (!turns || turns[2] !== side) &&
        (mid < 750 || mid > 3900 || runoff || Math.floor(mid / 180) % 3 === 1)
      ) {
        const topA = a.at(da + side * 0.24, 3.75),
          topB = b.at(db + side * 0.24, 3.75);
        face(x, y, topB, topA, m.fence, a.s / 2, 0, b.s / 2, 1);
        pole(x, topA, 0.046, 0x374754);
        const tipA = a.at(da - side * 0.44, 4.18),
          tipB = b.at(db - side * 0.44, 4.18);
        pole(topA, tipA, 0.039, 0x374754);
        face(topA, topB, tipB, tipA, m.fence, a.s / 2, 0, b.s / 2, 0.3);
        pole(tipA, tipB, 0.027, 0x3e4950);
      }
    }
    a = b;
  }
  for (const [start, end, side] of curves) {
    const center = (start + end) * 0.5;
    const length = end - start;
    for (let j = 0; j < 30; j++) {
      const d = (random() - 0.5) * 3.35;
      const at = (s) => d + side * 3.4 * Math.cos(((s - center) * 4) / length);
      let s = start - 11 + random() * 27;
      const last = Math.min(s + 19 + random() * (length * 0.56), end);
      const width = 0.055 + random() * 0.18;
      const rubber = j % 3 === 0 ? 0x424449 : 0x45484c;
      for (; s < last; s += 2) {
        const y = at(s),
          z = at(s + 2);
        if (Math.abs(y) > 5 || Math.abs(z) > 5) continue;
        face(
          point(s, y, 0.006),
          point(s, y + width, 0.006),
          point(s + 2, z + width, 0.006),
          point(s + 2, z, 0.006),
          rubber,
        );
      }
    }
  }
  function marker(s, t, w, h, mat, lift = 0.021) {
    face(point(s, t, lift), point(s, t + w, lift), point(s + h, t + w, lift), point(s + h, t, lift), mat);
  }
  for (let i = 0; i < 20; i++) {
    const x = 182 - i * 8,
      z = i % 2 ? 3.65 : -3.65;
    marker(x, z - 1.4, 2.8, 0.13, m.line);
    for (const edge of [-1, 1]) marker(x - 1.7, z + edge * 1.35 - 0.05, 0.12, 1.7, m.line);
    marker(x - 3.2, z - 1.28, 2.56, 0.1, 0xf4ba38);
  }
  for (let i = 0; i < 44; i++)
    for (let j = 0; j < 3; j++) {
      marker(-0.48 + j * 0.34, -7.48 + i * 0.34, 0.34, 0.34, (i + j) % 2 ? 0xf7f7ec : 0x212428);
    }
  marker(190, -7.5, 15, 0.31, m.line);
  for (const s of [479, 1560, 2495, 3115, 4775, 5150]) {
    for (const n of [50, 100, 150]) {
      const pos = s - n;
      const side = s === 3115 || s === 2495 || s === 5150 ? 1 : -1;
      const width = fenceDistance(wrap(pos), side) - 0.95;
      const left = point(pos, width * side - 0.89, 0.75),
        right = point(pos, width * side + 0.89, 0.75);
      if (race) {
        race.board(pos, n, left, right);
        continue;
      }
      face(left, right, high(right, 0.98), high(left, 0.98), m.sign(String(n), "#ffffff", "#121921", 1.82));
      for (const q of [left, right]) pole(high(q, -0.9), q, 0.05, 0x667079);
    }
  }
  for (const pos of [184.5, 375, 1176, 1860, 2480, 2890, 3776, 4340, 4615, 5300]) {
    const start = pos === 184.5,
      span = start ? 12.25 : 16.2;
    const left = point(pos, -span, 6.4),
      right = point(pos, span, 6.4);
    if (start) right.z = 10.3;
    const o = frame(pos).forward;
    const angle = -Math.atan2(o.z, o.x);
    for (const p of [left, right]) {
      block(p.x, p.y - 3.27, p.z, 0.56, 6.9, 0.55, 0x505b66, angle);
      block(p.x, p.y - 5.5, p.z, 1.1, 2.1, 1.1, 0xabb1b2, angle);
    }
    const center = between(left, right, 0.5);
    block(center.x, center.y + 0.85, center.z, 0.79, 1.7, right.distanceTo(left) + 0.65, 0x222e38, angle);
    const frontA = left.clone().addScaledVector(o, -0.45),
      frontB = right.clone().addScaledVector(o, -0.45);
    face(
      frontA,
      frontB,
      high(frontB, 1.72),
      high(frontA, 1.72),
      m.sign(
        start
          ? "上 海 国 际 赛 车 场      /      S H A N G H A I"
          : "S H A N G H A I     •     INTERNATIONAL CIRCUIT",
        pos % 3 ? "#b51632" : "#182433",
        "#ffffff",
        14,
      ),
    );
    if (start) {
      block(pos, 5.83, 0, 0.55, 1.48, 4.4, 0x19212a);
      for (let j = -2; j <= 2; j++)
        for (let y = 0; y < 3; y++) {
          block(pos - 0.32, 5.42 + 0.43 * y, 0.8 * j, 0.16, 0.39, 0.63, 0x0a0b11);
          pole(
            vec(pos - 0.44, 5.42 + 0.43 * y, 0.8 * j),
            vec(pos - 0.39, 5.42 + 0.43 * y, 0.8 * j),
            0.16,
            y === 0 ? 0xfc1528 : 0x57242b,
          );
        }
    }
  }
  const pit = [
    [-245, 68, 3, 1.24],
    [-241, 73, 3, 1.25],
    [-235, 76, 3, 1.24],
    [-220, 74, 3, 1.16],
    [-180, 65, 3, 0.9],
    [-120, 46, 3, 0.65],
    [-47, 23, 3, 0.1],
    [-19, 16, 4, 0.08],
    [0, 14, 4, 0.08],
    [346, 14, 4, 0.09],
    [376, 14, 3, 0.13],
    [396, 12, 3, 0.08],
    [425, 6, 3, 0.12],
    [454, 4, 3, 0.36],
    [491, 1, 2, 0.865],
  ];
  for (let j = 1; j < pit.length; j++) {
    const [x, z, w, e] = pit[j - 1],
      [u, v, h, k] = pit[j];
    const outerA = x >= -19 && x <= 346 ? 29 : z + w;
    const outerB = u >= -19 && u <= 346 ? 29 : v + h;
    const band = (a, b, c, d, lift, mat) =>
      face(
        vec(x, e + lift, a),
        vec(x, e + lift, b),
        vec(u, k + lift, d),
        vec(u, k + lift, c),
        mat,
        0,
        x / 10,
        1,
        u / 10,
      );
    band(z - w, outerA, v - h, outerB, -0.02, m.verge);
    if (x < 375 && u > -24) band(z - 2, z + 2, v - 2, v + 2, 0.023, m.asphalt);
    if (u < 375)
      for (const sign of [-1, 1])
        band(z + sign * 2, z + sign * 2 + 0.16, v + sign * 2, v + sign * 2 + 0.16, 0.035, m.line);
  }
}
