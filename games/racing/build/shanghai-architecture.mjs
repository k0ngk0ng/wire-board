import { vec, high, rng } from "./shanghai-mesh.mjs";

export function buildings(kit, m, route) {
  const { face, block, pole } = kit;
  const rand = rng(163);
  const stone = 0xa7b0b4,
    white = 0xf2f5f6,
    steel = 0x495b67,
    dark = 0x202d37;
  function cylinder(x, z, r, base, top, mat, segments = 48) {
    const at = (u, y) => vec(x + r * Math.cos(u * Math.PI * 2), y, z + r * Math.sin(u * Math.PI * 2));
    for (let i = 0; i < segments; i++) {
      const u = i / segments,
        v = (i + 1) / segments;
      face(at(u, base), at(v, base), at(v, top), at(u, top), mat, u * 8, 0, v * 8, 2);
      face(at(u, top), at(v, top), vec(x, top, z), vec(x, top, z), steel);
    }
  }
  let wings = 0,
    canopies = 0,
    gates = 0;
  function wing(center) {
    wings++;
    const r = 15.45;
    const round = center < 0 ? -1 : 1;
    const body = (u, side, f, forward = 0) => {
      const height = (1 - u * u) * 10.5;
      return vec(center + side * (r + forward), 29.75 + height * f, 69 * u);
    };
    cylinder(center, 39.6, 15.35, -1, 29.75, m.glass, 64);
    cylinder(center, 39.6, 15.6, 0, 3, 0x546875);
    cylinder(center, -62, 6.1, -1, 30.7, 0xc62b2b);
    for (let y = 3; y <= 28; y += 2.7) cylinder(center, 39.6, 15.52, y, y + 0.21, y > 24 ? 0xb5c9d3 : 0x688796);
    for (const side of [1, -1]) {
      for (let i = 0; i < 80; i++) {
        const u = i / 40 - 1,
          v = (i + 1) / 40 - 1;
        const shell = (z, h, q = 0) => body(z, side, h, q);
        face(shell(u, -0.5), shell(v, -0.5), shell(v, 0.5), shell(u, 0.5), 0xeff2f0);
        face(shell(u, -0.5, 0.08), shell(v, -0.5, 0.08), shell(v, -0.44, 0.08), shell(u, -0.44, 0.08), 0x6f7f8c);
        face(shell(u, 0.42, 0.08), shell(v, 0.42, 0.08), shell(v, 0.5, 0.08), shell(u, 0.5, 0.08), 0x96a5ae);
        if (i >= 17 && i <= 62) {
          const edge = (y) => 0.302 * Math.min(1, Math.pow(Math.max(0, (0.575 - Math.abs(y)) / 0.08), 0.52));
          const panel = (y, top, offset) => vec(center + side * (r + offset), 29.75 + top * edge(y) * 10.5, 69 * y);
          face(
            panel(u, -1, 0.15),
            panel(v, -1, 0.15),
            panel(v, 1, 0.15),
            panel(u, 1, 0.15),
            m.glass,
            u * 6,
            0,
            v * 6,
            1,
          );
          for (const t of [-1, 1]) pole(panel(u, t, 0.16), panel(v, t, 0.16), 0.13, 0xa7bdc7);
          if (i % 2 === 0) pole(panel(u, -1, 0.19), panel(u, 1, 0.19), 0.046, 0x9db3ba);
        }
        if ((i >= 6 && i <= 13) || (i >= 66 && i <= 73)) {
          const w = i === 6 || i === 66 ? 0.04 : 0.23;
          const h = i === 13 || i === 73 ? 0.04 : 0.23;
          face(shell(u, -w, 0.16), shell(v, -h, 0.16), shell(v, h, 0.16), shell(u, w, 0.16), 0x2c4452);
        }
        if (side === 1) {
          face(
            shell(u, 0.5),
            body(u, -1, 0.5),
            body(v, -1, 0.5),
            shell(v, 0.5),
            m.roof,
            0,
            i / 10,
            3,
            (i + 1) / 10,
          );
          face(body(u, -1, -0.5), shell(u, -0.5), shell(v, -0.5), body(v, -1, -0.5), 0x9aa5ad);
          if (i % 2 === 0) pole(body(u, -1, -0.505), shell(u, -0.505), 0.047, 0x6c7b83);
        }
      }
      const left = side === -1 ? -29 : 29;
      const right = -left;
      const wall = center + side * (r + 0.33);
      face(
        vec(wall, 27.62, left),
        vec(wall, 27.62, right),
        vec(wall, 31.86, right),
        vec(wall, 31.86, left),
        m.sign("S H A N G H A I    ·    上 海", "#1c3e50", "#f4fbff", 14),
      );
    }
    for (let level = 0; level < 7; level++) {
      block(center + round * 5.6, level * 3.9, -49, 9, 0.36, 11, 0xabb7bc);
      pole(
        vec(center + round * 10, level * 3.9, -54),
        vec(center + round * 10, (level + 1) * 3.9, -45),
        0.19,
        white,
      );
    }
    for (const z of [-55, -44]) block(center + round * 10, 13, z, 0.7, 27, 0.7, 0xe4e6e5);
  }
  function seating(x, z, length, angle, depth, low, gain, rows, bays, side) {
    const along = vec(Math.cos(angle), 0, -Math.sin(angle));
    const away = vec(-along.z * side, 0, along.x * side);
    function p(s, q, y) {
      return vec(x, y, z).addScaledVector(along, s).addScaledVector(away, q);
    }
    face(
      p(0, 0, low),
      p(length, 0, low),
      p(length, depth, low + gain),
      p(0, depth, low + gain),
      m.chairs,
      0,
      0,
      length / 65,
      rows / 32,
    );
    face(p(0, 0, -0.85), p(length, 0, -0.85), p(length, 0, low), p(0, 0, low), stone);
    face(
      p(0, depth, -0.85),
      p(length, depth, -0.85),
      p(length, depth, low + gain),
      p(0, depth, low + gain),
      0x828d94,
    );
    for (const end of [0, length]) {
      face(p(end, 0, -0.85), p(end, depth, -0.85), p(end, depth, low + gain), p(end, 0, low), 0x9da8ac);
    }
    for (let i = 0; i <= bays; i++) {
      const l = (i * length) / bays,
        a = Math.max(0, l - 0.88),
        b = Math.min(length, l + 0.88);
      face(
        p(a, 0, low + 0.088),
        p(b, 0, low + 0.088),
        p(b, depth, low + gain + 0.088),
        p(a, depth, low + gain + 0.088),
        0xd9d6c9,
      );
      pole(p(l, 0, low + 0.7), p(l, depth, low + gain + 0.7), 0.06, white);
      for (let j = 0; j < rows; j += 6)
        pole(
          p(l, (depth * j) / rows, low + (gain * j) / rows),
          p(l, (depth * j) / rows, low + (gain * j) / rows + 0.7),
          0.049,
          white,
        );
    }
    for (let i = 0; i < bays; i++) {
      const l = ((i + 0.5) * length) / bays;
      face(
        p(l - 1.6, depth * 0.33, low + gain * 0.33 + 0.13),
        p(l + 1.6, depth * 0.33, low + gain * 0.33 + 0.13),
        p(l + 1.6, depth * 0.55, low + gain * 0.55 + 0.13),
        p(l - 1.6, depth * 0.55, low + gain * 0.55 + 0.13),
        0x343a42,
      );
    }
    for (let i = 1; i < rows; i += 2) {
      const u = i / rows;
      pole(p(0, depth * u, low + gain * u + 0.09), p(length, depth * u, low + gain * u + 0.09), 0.056, 0x423841);
    }
    pole(p(0, 0, low + 0.7), p(length, 0, low + 0.7), 0.065, white);
  }
  seating(-28, -17.2, 390, 0, 17, 2, 8.4, 22, 21, -1);
  seating(-28, -32.2, 390, 0, 20.4, 13.3, 11.25, 29, 23, -1);
  for (let i = 0; i < 2; i++) {
    const z = i ? -31.9 : -17;
    const y = i ? 12.4 : 1.35;
    face(
      vec(-28, y - 0.77, z),
      vec(362, y - 0.77, z),
      vec(362, y + 0.77, z),
      vec(-28, y + 0.77, z),
      m.sign("SHANGHAI  INTERNATIONAL  CIRCUIT", i ? "#192a38" : "#bb2335", "#ffffff", 14),
      0,
      0,
      17,
      1,
    );
  }
  block(167, 11, -36, 389, 2.4, 7, dark);
  for (let i = 0; i <= 30; i++) {
    const x = -28 + 13 * i;
    block(x, 14, -53, 0.88, 30, 1, stone);
    block(x, 3.7, -33, 1, 9, 1.25, stone);
    block(x, 12.8, -33, 0.31, 2.3, 0.31, white);
    for (let y = 0; y < 6; y++) {
      block(x, 1 + y * 4.1, -56, 12.8, 0.4, 7.6, 0xc0c9c8);
      pole(vec(x, 1 + y * 4.1, -60), vec(x + 6, 1 + (y + 1) * 4.1, -60), 0.13, steel);
    }
    for (let j = 0; j < 7; j++) {
      const top = 30.35 + (4.5 * (j + 1)) / 7;
      const end = -68 + (52 * (j + 1)) / 7;
      pole(vec(x, top - 0.7, end - 7.43), vec(x, top, end), 0.28, white);
      pole(vec(x, top - 0.7, end - 7.43), vec(x, top - 1.4, end), 0.1, steel);
    }
  }
  face(vec(2, 30.35, -68), vec(332, 30.35, -68), vec(332, 35, -16), vec(2, 35, -16), m.roof, 0, 0, 33, 6);
  face(vec(2, 28.95, -68), vec(332, 28.95, -68), vec(332, 33.6, -16), vec(2, 33.6, -16), 0x788894);
  block(167, 34.3, -16, 330, 1.44, 0.46, white);
  block(167, 29.62, -68, 330, 1.46, 0.4, white);
  for (let i = 0; i < 10; i++) {
    const z = -66 + i * 5;
    block(167, 28.88 + (4.65 * (z + 68)) / 52, z, 329, 0.15, 0.24, 0xa8b4ba);
  }
  for (let i = 0; i < 30; i++) {
    const x = 9 + i * 10.7;
    block(x, 33.08, -20, 4, 0.28, 0.48, 0xeff3ef);
  }
  wing(-13.3);
  wing(347.3);
  block(167, 5.1, 43, 321.6, 11.3, 30.4, 0x758796);
  block(167, 2.6, 27.25, 321.7, 5.8, 0.62, dark);
  const bay = 322 / 36;
  for (let j = 0; j < 36; j++) {
    const center = 5.8 + (j + 0.5) * bay;
    const z = 26.9;
    block(center - bay * 0.5, 2.84, z, 0.43, 5.5, 0.84, white);
    if (j >= 33) {
      block(center, 2.36, z, 8.3, 4.55, 0.36, 0x627781);
    } else {
      gates++;
      const gate = m.sign(String(33 - j).padStart(2, "0"), "#b71a37", "#ffffff", 1.5);
      face(
        vec(center + 0.81, 4.3, z),
        vec(center - 0.81, 4.3, z),
        vec(center - 0.81, 5.35, z),
        vec(center + 0.81, 5.35, z),
        gate,
      );
      const tint = [0x2d9296, 0xc02938, 0x278eda, 0xef9435, 0x284b62][Math.floor(j / 3) % 5];
      block(center, 4.67, 26.96, bay - 0.28, 0.45, 0.06, tint);
      if (j % 7 === 2) block(center, 2.14, 26.98, 8, 4.06, 0.18, 0x97a5a8);
      for (let k = -1; k <= 1; k++) block(center + k * 2.3, 0.89, 27, 0.67, 1.7, 0.26, 0x47505a);
      block(center, 0.144, 20.9, 0.15, 0.012, 7.9, white);
    }
  }
  for (let i = 0; i < 6; i++) {
    const a = 6 + i * 53.65,
      b = a + 52;
    face(vec(b, 6.22, 26.66), vec(a, 6.22, 26.66), vec(a, 10.5, 26.66), vec(b, 10.5, 26.66), m.glass, 0, 0, 4, 0.5);
    face(vec(b, 10.5, 36), vec(a, 10.5, 36), vec(a, 15.88, 36), vec(b, 15.88, 36), m.glass, 0, 0, 4, 0.5);
    block(a + 26, 6, 41, 53, 0.61, 33.4, white);
    block(a + 26, 10.6, 42, 53, 0.59, 33.4, white);
    block(a + 26, 15.95, 46, 53, 0.38, 24, white);
    block(a + 26, 11.05, 30.6, 51, 0.22, 7, 0x409673);
    block(a + 26, 16.17, 46, 51, 0.24, 21, 0xb4bec4);
    block(b - 5, 13, 46, 10.8, 5.8, 20, 0xb9cccf);
    for (let k = 0; k < 12; k++) {
      block(a + 1 + k * 4.36, 8.25, 26.3, 0.16, 4.4, 0.19, 0xa5b6b8);
      block(a + 1 + k * 4.36, 12.09, 26, 0.065, 2.7, 0.075, steel);
    }
    for (let k = 0; k < 4; k++) block(a + 26, 11.46 + k * 0.27, 26, 52, 0.043, 0.052, 0x465764);
    block(a + 26, 5.55, 25.5, 52, 0.28, 1.4, [0xc42e42, 0x266678, 0x222e39][i % 3]);
  }
  for (let i = 0; i < 13; i++) {
    const x = 25 + i * 23;
    block(x, 1.35, 12.4, 12, 2.66, 1.9, 0x293842);
    block(x, 2.82, 12.4, 12.6, 0.26, 2.6, white);
    block(x, 1.65, 11.43, 11.8, 0.96, 0.16, 0x7295a0);
    pole(vec(x, 2.91, 12.4), vec(x, 4.46, 12.4), 0.039, dark);
  }
  function lotus(x, z, h) {
    canopies++;
    const steelRoof = 0xf6f6ef;
    pole(vec(x, -0.75, z), vec(x, h - 4.2, z), 0.76, 0xdddede);
    pole(vec(x, h - 5.6, z), vec(x, h - 4.3, z), 1.45, white);
    pole(vec(x, h - 5, z), vec(x, h + 9.4, z), 0.22, 0xcdd2d6);
    const at = (a, r, y) => vec(x + Math.cos(a) * r, y, z + Math.sin(a) * r);
    for (let j = 0; j < 32; j++) {
      const a = (j * Math.PI) / 16,
        b = ((j + 1) * Math.PI) / 16;
      for (const [r1, r2, y1, y2] of [
        [1.5, 6, h - 4.5, h - 2.2],
        [6, 12, h - 2.2, h - 0.43],
        [12, 14.8, h - 0.43, h],
      ]) {
        face(at(a, r1, y1), at(a, r2, y2), at(b, r2, y2), at(b, r1, y1), j % 2 ? steelRoof : 0xe7ebee);
      }
      face(at(a, 14.8, h), at(b, 14.8, h), at(b, 14.8, h + 0.37), at(a, 14.8, h + 0.37), 0xb9c7ca);
      if (j % 4 === 0) pole(vec(x, h + 8.7, z), at(a, 12, h - 0.42), 0.047, 0xedefec);
    }
  }
  for (const [x, z, dx, dz, side] of [
    [-383, -30, -8.5, -22.54, 1],
    [-261, -80, -9.45, -22.12, -1],
  ]) {
    const length = Math.hypot(dx, dz),
      angle = Math.atan2(-dz, dx);
    const d = vec((dz / length) * side, 0, (-dx / length) * side);
    const first = vec(x - dx * 0.45, 0, z - dz * 0.45).addScaledVector(d, side === 1 ? -7.65 : -14.4);
    seating(first.x, first.z, length * 12.75, angle, 22, 1.5, 10.6, 32, 18, -side);
    for (let i = 0; i < 13; i++) lotus(x + i * dx, z + i * dz, i % 2 ? 23.5 : 19);
  }
  seating(448, -23, 152, 0, 31, 1.2, 12, 34, 12, -1);
  seating(613, -21, 92, -0.46, 26, 1.4, 11, 32, 7, -1);
  seating(697, 32, 116, -1.59, 24, 1.4, 9, 29, 8, -1);
  for (let k = 0; k < 9; k++) {
    const x = 405 + k * 23;
    pole(vec(x, -0.5, -16), vec(x, 11, -16), 0.098, steel);
    const h = 8.8 + rand();
    const top = vec(x, h, -16);
    const q = vec(x - 4, h - 0.39, -15.1 * 1.02);
    face(top, q, high(q, 1.74), high(top, 1.74), k % 3 ? 0xda2637 : white);
  }
  Object.assign(route.stats, { wings, gates, canopies });
}
