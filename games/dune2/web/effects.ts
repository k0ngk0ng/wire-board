import type { Effect, Unit, Projectile } from "./state";

type Context = CanvasRenderingContext2D;
type Sprite = HTMLImageElement;
export type Visual = { item: Effect; when: number; end: number };

export const cartridgeFrame = (ms: number) =>
  Math.floor((ms * 49.7014591857706) / 1000);
function frame(
  g: Context,
  sheet: Sprite,
  id: number,
  x: number,
  y: number,
  size: number,
) {
  g.drawImage(
    sheet,
    (id % 16) * 32,
    Math.floor(id / 16) * 32,
    32,
    32,
    Math.round(x - size / 2),
    Math.round(y - size / 2),
    size,
    size,
  );
}

function flare(
  g: Context,
  x: number,
  y: number,
  r: number,
  core: string,
  edge: string,
) {
  if (r <= 0) return;
  const gradient = g.createRadialGradient(x, y, 0, x, y, r);
  gradient.addColorStop(0, core);
  gradient.addColorStop(0.35, edge);
  gradient.addColorStop(1, "transparent");
  g.fillStyle = gradient;
  g.fillRect(x - r, y - r, 2 * r, 2 * r);
}

export function refinery(
  g: Context,
  sheet: Sprite,
  u: Unit,
  x: number,
  y: number,
  t: number,
  time: number,
  hd: boolean,
) {
  const phase = Math.floor(cartridgeFrame(time) / 40) % 4;
  if (phase === 3 || (u.mode === "unload" && !hd)) return;
  if (!hd) {
    g.drawImage(sheet, phase * 32, 640, 32, 64, x + 2 * t, y, t, 2 * t);
    return;
  }
  const cx = x + 2.5 * t;
  for (let j = 0; j < 5; j++)
    for (let i = 0; i < 4; i++) {
      if (Math.min(i, 3 - i) + Math.min(j, 4 - j) !== phase) continue;
      const a = cx + (i - 1.5) * t * 0.226;
      const b = y + (0.89 + j * 0.24) * t;
      flare(g, a, b, t * 0.19, "#fff", "#f8b31ee3");
      g.fillStyle = "#fff6bc";
      g.fillRect(a - t * 0.045, b - t * 0.045, t * 0.09, t * 0.09);
    }
  if (u.mode === "unload") {
    const p = (time % 760) / 760;
    const v = y + (0.87 + p) * t;
    g.fillStyle = "#ffcf6c";
    g.fillRect(x + 2 * t, v, t, 0.5);
    g.fillStyle = "#fbb13977";
    g.fillRect(x + 2 * t, v, t, 2);
  }
}

export function sandDrift(
  g: Context,
  x: number,
  y: number,
  size: number,
  cell: number,
  now: number,
) {
  if (size < 16 || now <= 0) return;
  const shift = (now / 1850 + cell * 0.317) % 1;
  g.save();
  for (let i = 0; i < 8; i++) {
    const part = (shift + i * 0.219) % 1;
    const u = (cell * 13 + i * 17) % 29;
    const v = ((cell * 11 + i * 7) % 20) + 5;
    const dx = 3 + (u % 18) + part * 9;
    const dy = v + part * 3;
    g.globalAlpha = 0.34 * Math.sin(part * Math.PI);
    g.fillStyle = "#ffe5aa";
    g.fillRect(
      Math.floor(x + (dx * size) / 32),
      Math.floor(y + (dy * size) / 32),
      Math.max(1, Math.round(size / 18)),
      1,
    );
  }
  g.restore();
}

export function sandWake(
  g: Context,
  sheet: Sprite,
  x: number,
  y: number,
  size: number,
  now: number,
) {
  g.save();
  for (let i = 0; i < 3; i++) {
    const age = (now / 1260 + i / 3) % 1;
    g.globalAlpha = (1 - age) * 0.9;
    frame(g, sheet, 213, x, y, size * (0.6 + age * 1.35));
    g.beginPath();
    g.ellipse(
      x,
      y + size * 0.05,
      size * (0.24 + age * 0.74),
      size * (0.12 + age * 0.52),
      -0.36,
      0.18,
      Math.PI * 1.88,
    );
    g.strokeStyle = "#673613";
    g.lineWidth = Math.max(1, size / 14);
    g.stroke();
    g.translate(0, -1);
    g.strokeStyle = "#fdd892";
    g.lineWidth = Math.max(1, size / 24);
    g.stroke();
  }
  g.restore();
}

export function scoop(
  g: Context,
  sheet: Sprite,
  x: number,
  y: number,
  face: number,
  t: number,
  time: number,
  hd: boolean,
) {
  const a = ([0, 2, 4, 6, 1, 3, 5, 7][face] * Math.PI) / 4;
  const dx = -Math.sin(a),
    dy = Math.cos(a);
  const phase = Math.floor(cartridgeFrame(time) / 10) % 3;
  const rearX = x + dx * t * 0.52,
    rearY = y + dy * t * 0.52;
  g.save();
  g.globalAlpha = hd ? 0.8 : 1;
  frame(g, sheet, 223 + phase, rearX, rearY, t);
  if (hd) {
    for (let i = 0; i < 11; i++) {
      const k = (time / 620 + i * 0.618) % 1;
      const spread = Math.sin(i * 17) * (k + 0.3) * t * 0.28;
      const px = rearX + t * 0.46 * dx * k + dy * spread;
      const py =
        rearY +
        t * 0.46 * dy * k -
        dx * spread -
        Math.sin(k * Math.PI) * t * 0.12;
      g.globalAlpha = 0.8 * (1 - k);
      flare(g, px, py, (k + 0.25) * t * 0.34, "#eb9943", "#db601fc9");
      g.fillStyle = "#ffc058";
      g.fillRect(px, py, 0.8, 0.8);
    }
  }
  g.restore();
}

function vapor(
  g: Context,
  x: number,
  y: number,
  t: number,
  age: number,
  seed: number,
) {
  for (let i = 0; i < 7; i++) {
    const q = (age - i * 80) / 1500;
    if (q < 0 || q > 1) continue;
    const u = x + Math.sin(i * 32 + seed) * t * 0.17 + q * t * 0.34;
    const v = y - q * t * 0.88;
    g.globalAlpha = (1 - q) * 0.72;
    flare(g, u, v, (0.25 + q * 0.68) * t, "#171520", "#494140d8");
  }
}

export function visual(item: Effect, now: number, tick: number): Visual {
  const duration = item.flight
    ? item.flight * 160
    : item.kind === "worm"
      ? 1050
      : item.kind === "destroy"
        ? 2500
        : item.kind === "explosion"
          ? 1250
          : item.kind === "gas"
            ? 1480
            : 620;
  const skipped = Math.max(0, tick - item.tick) * 160;
  const when = now - Math.min(skipped, Math.max(0, duration - 200));
  return { item, when, end: when + duration };
}

function inFlight(
  track: number[] | undefined,
  age: number,
  px: (x: number) => number,
  py: (y: number) => number,
) {
  if (!track || track.length < 3) return;
  const step = Math.max(0, age / 80 - 1);
  const from = Math.min(track.length - 3, Math.floor(step) * 3);
  const to = Math.min(track.length - 3, from + 3);
  const part = step - Math.floor(step);
  const coordinate = (axis: number) =>
    (track[from + axis] + (track[to + axis] - track[from + axis]) * part) / 256;
  const angle = (track[from + 2] * Math.PI) / 128;
  return {
    x: px(coordinate(0)),
    y: py(coordinate(1)),
    dx: Math.sin(angle),
    dy: -Math.cos(angle),
  };
}

function tracer(
  g: Context,
  sheet: Sprite,
  kind: string,
  x: number,
  y: number,
  tx: number,
  ty: number,
  t: number,
  q: number,
  age: number,
  hd: boolean,
  fixed: boolean,
  position: ReturnType<typeof inFlight>,
) {
  const deltaX = tx - x,
    deltaY = ty - y;
  const span = Math.max(1, Math.hypot(deltaX, deltaY));
  const dx = position?.dx ?? deltaX / span,
    dy = position?.dy ?? deltaY / span;
  const missile = [
    "rocket",
    "missile",
    "launcher",
    "deviator",
    "thopter",
  ].includes(kind);
  const rifle = [
    "soldier",
    "infantry",
    "trike",
    "raider",
    "quad",
    "trooper",
    "troopers",
  ].includes(kind);
  const sonic = kind === "sonic";
  const gas = kind === "deviator";
  const x0 = fixed ? x : x + dx * t * 0.32,
    y0 = fixed ? y : y + dy * t * 0.32;
  if (!hd) {
    const cx = position?.x ?? x + (tx - x) * q;
    const cy = position?.y ?? y + (ty - y) * q;
    if (missile) {
      g.save();
      g.translate(Math.round(cx), Math.round(cy));
      if (dx < 0) g.scale(-1, 1);
      if (dy > 0) g.scale(1, -1);
      const direction = Math.round(
        (Math.atan2(Math.abs(dx), Math.abs(dy)) * 8) / Math.PI,
      );
      frame(
        g,
        sheet,
        (kind === "missile" ? 278 : kind === "thopter" ? 273 : 263) + direction,
        0,
        0,
        t,
      );
      g.restore();
    } else if (sonic) {
      frame(
        g,
        sheet,
        159 + (Math.floor(cartridgeFrame(age) / 4) % 3),
        cx,
        cy,
        t,
      );
    } else frame(g, sheet, 174, cx, cy, t);
    if (age < 145 && kind !== "missile" && !sonic)
      frame(g, sheet, 153 + Math.floor(age / 50), x0, y0, t);
    return;
  }
  const posX = position?.x ?? x0 + (tx - x0) * q;
  const posY = position?.y ?? y0 + (ty - y0) * q;
  const length = position ? Math.hypot(posX - x0, posY - y0) : q * span;
  const color = gas ? "#aafa50" : sonic ? "#67e2ff" : "#ffb140";
  if (age < 195 && kind !== "missile") {
    if (hd) flare(g, x0, y0, t * 0.68, "#fff", "" + color + "aa");
    frame(
      g,
      sheet,
      153 + Math.min(2, Math.floor(age / 65)),
      x0,
      y0,
      t * (rifle ? 0.78 : 1.2),
    );
  }
  if (sonic) {
    for (let i = 0; i < 4; i++) {
      const k = length - i * t * 0.34;
      if (k < 0) continue;
      const cx = posX - dx * (length - k),
        cy = posY - dy * (length - k);
      g.globalAlpha = 1 - i * 0.2;
      g.strokeStyle = "#95efff";
      g.lineWidth = hd ? 1.2 : 1;
      const a = Math.atan2(dy, dx);
      g.beginPath();
      g.arc(cx - dx * t * 0.42, cy - dy * t * 0.42, t * 0.56, a - 1, a + 1);
      g.stroke();
      flare(g, cx, cy, t * 0.5, "#aee9ffdd", "#308ad2a0");
    }
    return;
  }
  if (missile) {
    for (let i = 1; i <= 9; i++) {
      const tail = i * t * 0.14;
      if (tail > length) break;
      const a = posX - dx * tail + Math.sin(i * 6.9 + age * 0.02) * t * 0.036;
      const b = posY - dy * tail;
      g.globalAlpha = (10 - i) / 13;
      if (hd)
        flare(
          g,
          a,
          b,
          t * (0.16 + i * 0.015),
          gas ? "#74b54a" : "#dad5b9",
          "#837b6f99",
        );
      else {
        g.fillStyle = i < 3 ? color : "#8b89ac";
        g.fillRect(Math.round(a), Math.round(b), 2, 2);
      }
    }
    g.globalAlpha = 1;
    g.save();
    g.translate(posX, posY);
    if (dx < 0) g.scale(-1, 1);
    if (dy > 0) g.scale(1, -1);
    const dir = Math.round(
      (Math.atan2(Math.abs(dx), Math.abs(dy)) * 8) / Math.PI,
    );
    const size = kind === "missile" ? t * 1.6 : t * 1.1;
    if (hd) flare(g, 0, 0, size * 0.36, "#ffffd0", color + "88");
    frame(
      g,
      sheet,
      (kind === "missile" ? 278 : kind === "thopter" ? 273 : 263) + dir,
      0,
      0,
      size,
    );
    g.restore();
    return;
  }
  const trail = Math.min((rifle ? 0.34 : 0.5) * t, length);
  g.lineCap = "round";
  g.lineWidth = hd ? 1.45 : 1;
  g.strokeStyle = "#ffd258";
  g.beginPath();
  g.moveTo(posX - dx * trail, posY - dy * trail);
  g.lineTo(posX, posY);
  g.stroke();
  if (!rifle) frame(g, sheet, 174, posX, posY, t);
  if (hd) flare(g, posX, posY, t * (rifle ? 0.12 : 0.22), "#fff", "#ff9624c4");
  g.fillStyle = "#fffdaa";
  g.fillRect(Math.round(posX) - 1, Math.round(posY) - 1, 2, 2);
}

function burst(
  g: Context,
  sheet: Sprite,
  k: string,
  x: number,
  y: number,
  t: number,
  age: number,
  seed: number,
  hd: boolean,
) {
  if (!hd && k !== "destroy") {
    const step = Math.floor(cartridgeFrame(age) / 10);
    if (step < (k === "impact" ? 3 : 5))
      frame(g, sheet, (k === "impact" ? 153 : 183) + step, x, y, t);
    return;
  }
  const huge = k === "destroy",
    heavy = huge || k === "explosion";
  if (heavy && age > 120) {
    g.globalAlpha = 0.85 * Math.min(1, (huge ? 2500 - age : 1250 - age) / 420);
    g.fillStyle = "#311806bc";
    g.beginPath();
    g.ellipse(x, y, 0.38 * t, 0.24 * t, 0, 0, Math.PI * 2);
    g.fill();
    g.globalAlpha = 1;
  }
  if (hd && heavy) vapor(g, x, y, t, age, seed);
  const count = huge ? 5 : heavy ? 2 : 1;
  for (let n = 0; n < count; n++) {
    const elapsed = age - n * 98;
    const time = elapsed / (heavy ? 590 : 420);
    if (time < 0 || time >= 1) continue;
    const theta = seed + n * 2.4;
    const a = x + Math.cos(theta) * t * (n ? 0.37 : 0);
    const b = y + Math.sin(theta) * t * (n ? 0.33 : 0);
    g.globalAlpha = 1;
    const r = t * (huge ? 1.58 : heavy ? 1.2 : 0.92) * (n ? 0.7 : 1);
    if (hd) flare(g, a, b, r * 0.83 * (1 - time), "#fff4ad", "#ff6505bf");
    frame(
      g,
      sheet,
      (n % 2 ? 198 : heavy ? 188 : 183) + Math.floor(time * 5),
      a,
      b,
      r,
    );
    for (let i = 0; i < (heavy ? 9 : 4); i++) {
      const d = theta + i * 2.4;
      const distance = (time + 0.1) * r * (i % 2 ? 0.45 : 0.68);
      const px = a + Math.cos(d) * distance,
        py = b + Math.sin(d) * distance - 4 * time * (1 - time) * r * 0.29;
      g.fillStyle = time < 0.5 ? "#fff8af" : "#eb631e";
      g.globalAlpha = 1 - time;
      g.fillRect(Math.round(px), Math.round(py), hd ? 1.45 : 1, hd ? 1.45 : 1);
    }
  }
  if (huge && !hd && age > 560 && age < 1850) {
    g.globalAlpha = Math.min(1, (1850 - age) / 400);
    frame(
      g,
      sheet,
      180 + (Math.floor(age / 130) % 3),
      x,
      y - t * 0.28,
      t * 1.4,
    );
  }
}

export function drawProjectiles(
  g: Context,
  sheet: Sprite,
  projectiles: Projectile[],
  age: number,
  t: number,
  px: (x: number) => number,
  py: (y: number) => number,
  hd: boolean,
) {
  for (const projectile of projectiles) {
    const track = projectile.track;
    const position = inFlight(
      track,
      80 + Math.min(160, Math.max(0, age)),
      px,
      py,
    );
    if (!position) continue;
    g.save();
    tracer(
      g,
      sheet,
      projectile.ammo === 22 ? "thopter" : projectile.kind,
      px(track[0] / 256),
      py(track[1] / 256),
      position.x,
      position.y,
      t,
      1,
      1000 + age,
      hd,
      true,
      position,
    );
    g.restore();
  }
}

export function drawEffects(
  g: Context,
  sheet: Sprite,
  effects: Visual[],
  now: number,
  t: number,
  px: (x: number) => number,
  py: (y: number) => number,
  hd: boolean,
) {
  for (const { item: f, when, end } of effects) {
    const age = now - when,
      q = age / (end - when);
    if (q < 0 || q >= 1) continue;
    const line = f.line;
    const x = px(line ? line[line.length - 2] / 256 : f.to.x + 0.5),
      y = py(line ? line[line.length - 1] / 256 : f.to.y + 0.5);
    const fixed = line?.length === 4;
    g.save();
    if (f.flight)
      tracer(
        g,
        sheet,
        f.missile
          ? "thopter"
          : f.kind === "rocket" && f.ammo === 23
            ? "turret"
            : f.kind,
        px(fixed ? line[0] / 256 : f.x + 0.5),
        py(fixed ? line[1] / 256 : f.y + 0.5),
        x,
        y,
        t,
        q,
        age,
        hd,
        fixed,
        inFlight(f.track, age, px, py),
      );
    else if (["impact", "explosion", "destroy"].includes(f.kind))
      burst(g, sheet, f.kind, x, y, t, age, f.id, hd);
    else if (f.kind === "gas") {
      g.globalAlpha = 1 - q;
      frame(g, sheet, 208 + Math.floor(q * 5), x, y, t * (1 + q));
      if (hd) flare(g, x, y, t * 0.84, "#bfe649aa", "#6ab428aa");
    } else if (f.kind === "wave") {
      g.globalAlpha = 1 - q;
      flare(g, x, y, t * q, "#d0fdff", "#7eccee99");
    } else if (f.kind === "worm")
      frame(g, sheet, 218 + Math.floor(q * 5), x, y, t * 1.65);
    else if (
      ["miss", "build", "dispatch", "trained", "frigate", "fremen"].includes(
        f.kind,
      )
    ) {
      g.globalAlpha = 1 - q;
      frame(g, sheet, 213, x, y, t * (0.6 + q));
    }
    g.restore();
  }
}
