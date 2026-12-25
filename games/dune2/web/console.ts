import { foundation } from "./foundation";
import { tech, type Unit, type View } from "./state";
type Context = CanvasRenderingContext2D;
type Sheet = HTMLImageElement;
const hd = (img: Sheet) => img.naturalWidth === 1536;
function typeset(
  g: Context,
  t: string,
  x: number,
  y: number,
  anchor: "left" | "right" | "middle",
  size: number,
  ink: string,
) {
  g.save();
  g.font = "700 " + size + "px monospace";
  g.textAlign =
    anchor === "middle" ? "center" : anchor === "left" ? "left" : "right";
  g.textBaseline = "middle";
  g.lineJoin = "round";
  g.lineWidth = 1.4;
  g.strokeStyle = "#071021";
  g.strokeText(t, x, y);
  g.fillStyle = ink;
  g.fillText(t, x, y);
  g.restore();
}
export type Panel = {
  items: string[];
  focus: number;
  credits: number;
  phase: number;
  offset: number;
};
const labels: Record<string, string> = {
  slab: "CONCRETE",
  tile: "CONCRETE",
  palace: "PALACE",
  light: "VEHICLE",
  heavy: "VEHICLE",
  high: "HI-TECH",
  wor: "BARRACKS",
  barracks: "BARRACKS",
  wind: "WINDTRAP",
  outpost: "OUTPOST",
  yard: "CONST YARD",
  rocket: "R-TURRET",
  silo: "SPICE SILO",
  thopter: "'THOPTER",
  raider: "RAIDER TRIKE",
  sonic: "SONIC TANK",
  siege: "SIEGE TANK",
  trike: "TRIKE",
  devastator: "DEVASTATOR",
};
export function text(
  g: Context,
  img: Sheet,
  t: string,
  x: number,
  y: number,
  anchor: "left" | "right" | "middle" = "left",
  transparent = false,
) {
  if (hd(img)) {
    typeset(g, t, x, y + 4, anchor, 9, "#f6f7ff");
    return;
  }
  const start =
    x -
    (anchor === "right"
      ? t.length * 8
      : anchor === "middle"
        ? Math.floor(t.length / 2) * 8
        : 0);
  for (let i = 0; i < t.length; i++) {
    const a = t.charCodeAt(i) - 32;
    if (a >= 0 && a < 96)
      g.drawImage(
        img,
        320 + (a % 16) * 8,
        (transparent ? 120 : 0) + Math.floor(a / 16) * 8,
        8,
        8,
        start + i * 8,
        y,
        8,
        8,
      );
  }
}
function rect(
  g: Context,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
) {
  g.fillStyle = color;
  g.fillRect(x, y, w, h);
}
function outline(
  g: Context,
  x: number,
  y: number,
  w: number,
  h: number,
  color: string,
  d = 1,
) {
  rect(g, x, y, w, d, color);
  rect(g, x, y + h - d, w, d, color);
  rect(g, x, y, d, h, color);
  rect(g, x + w - d, y, d, h, color);
}
function tile(
  g: Context,
  img: Sheet,
  k: string,
  x: number,
  y: number,
  art = false,
) {
  const i = tech[k]?.index;
  if (i === undefined) return;
  const w = art ? 96 : 32,
    h = art ? 56 : 24;
  if (hd(img)) {
    const sx = (i % 6) * 256,
      sy = 1024 + Math.round((Math.floor(i / 6) * 1024) / 6);
    g.save();
    const edge = art ? 0 : 1;
    if (art) {
      g.beginPath();
      g.roundRect(x, y, w, h, 2.6);
      g.clip();
    }
    if (k === "tile" || k === "slab") {
      const size = k === "slab" ? 2 : 1;
      const span = Math.round((h - 2 * edge) * (size === 2 ? 1 : 0.65));
      rect(g, x + edge, y + edge, w - edge * 2, h - edge * 2, "#282625");
      g.drawImage(
        foundation(size),
        x + (w - span) / 2,
        y + (h - span) / 2,
        span,
        span,
      );
    } else
      g.drawImage(
        img,
        sx + 1,
        sy + 2,
        254,
        166,
        x + edge,
        y + edge,
        w - edge * 2,
        h - edge * 2,
      );
    if (!art) {
      g.strokeStyle = "#949db6";
      g.lineWidth = 0.55;
      g.strokeRect(x + 1, y + 1, w - 2, h - 2);
    }
    g.restore();
    return;
  }
  g.drawImage(
    img,
    (i % 12) * 96,
    224 + Math.floor(i / 12) * 88 + (art ? 24 : 0),
    w,
    h,
    x,
    y,
    w,
    h,
  );
}
function stone(g: Context, x: number, y: number, w: number, h: number) {
  for (let i = 0; i < 3; i++)
    for (let j = 0; j < 3; j++) {
      const a = x + i * 5,
        b = y + j * 5;
      outline(g, a, b, 6, 6, "#000");
      if (i < w && j < h) {
        rect(g, a + 1, b + 1, 4, 4, "#414420");
        rect(g, a + 1, b + 1, 3, 1, "#acaa8b");
        rect(g, a + 1, b + 1, 1, 3, "#acaa8b");
      }
    }
}
function lamps(g: Context, img: Sheet, phase: number) {
  const codes = [
    [7, 1, 1, 4],
    [1, 2, 1, 1],
    [0, 2, 2, 2],
    [3, 3, 3, 3],
    [3, 3, 3, 3],
    [5, 5, 4, 5],
    [5, 5, 5, 5],
    [7, 7, 7, 7],
  ][phase % 8];
  const src = ([x, y, w, h]: number[], i: number) =>
    g.drawImage(img, 480 + codes[i] * 64 + x - 126, y - 12, w, h, x, y, w, h);
  src([126, 12, 27, 4], 0);
  src([158, 12, 25, 4], 1);
  src([179, 22, 5, 5], 2);
  g.drawImage(img, 480 + codes[3] * 64, 16, 8, 8, 272, 54, 8, 8);
}
export function renderPanel(g: Context, img: Sheet, u: Unit, p: Panel) {
  const { items, focus, credits, phase, offset } = p;
  const enhanced = hd(img);
  g.imageSmoothingEnabled = enhanced;
  if (enhanced) g.drawImage(img, 0, 0, 1536, 1024, 0, 0, 320, 224);
  else {
    g.drawImage(img, 0, 0, 320, 224, 0, 0, 320, 224);
    lamps(g, img, phase);
  }
  text(g, img, String(credits), 296, 16, "right");
  const fixed = u.hp >= tech[u.kind].hp;
  const heads = [0, fixed && !u.repair ? 1 : 3, u.queue?.length ? 4 : 2];
  for (const [i, head] of heads.entries()) {
    if (enhanced) {
      const x = 32 + i * 32;
      const fill = g.createLinearGradient(x, 48, x, 72);
      fill.addColorStop(0, "#5c6881");
      fill.addColorStop(1, "#202943");
      g.fillStyle = fill;
      g.fillRect(x + 0.5, 48.5, 31, 23);
      outline(g, x + 0.5, 48.5, 31, 23, "#8d9bb2", 0.4);
      typeset(
        g,
        ["EXIT", u.repair ? "STOP" : "FIX", "STOP"][i],
        x + 16,
        60,
        "middle",
        8,
        head === 1 || head === 2 ? "#a8aec2" : "#fff",
      );
    } else
      g.drawImage(img, 320 + head * 32, 64, 32, 24, 32 + 32 * i, 48, 32, 24);
  }
  for (let n = 0; n < 15 && n + offset < items.length; n++)
    tile(
      g,
      img,
      items[offset + n],
      32 + (n % 3) * 32,
      72 + Math.floor(n / 3) * 24,
    );
  const pos = focus < 3 ? focus : focus - offset;
  outline(
    g,
    32 + (pos % 3) * 32,
    48 + Math.floor(pos / 3) * 24,
    32,
    24,
    enhanced
      ? "#ff673c"
      : ["#ac0000", "#ee0000", "#ac0000", "#620000"][phase % 4],
    enhanced ? 1.15 : 2,
  );
  const item =
    focus >= 3 ? items[focus - 3] : focus === 2 ? u.queue?.[0] : undefined;
  const v = tech[item ?? u.kind];
  tile(g, img, v.kind, 160, 40, true);
  if (item && focus >= 3) {
    if (!v.speed) stone(g, 240, 80, v.w, v.h);
    const label =
      enhanced && item === "slab"
        ? "SLAB 2x2"
        : enhanced && item === "tile"
          ? "SLAB 1x1"
          : (labels[item] ?? item.toUpperCase());
    text(g, img, label, 208, 104, "middle");
    text(g, img, String(v.cost), 256, 128, "right");
    text(g, img, String(v.power), 256, 160, "right");
    text(g, img, String(v.hp), 256, 192, "right");
  } else if (focus === 1) {
    if (enhanced) typeset(g, "DMG", 163, 108, "left", 8, "#fff");
    else g.drawImage(img, 320, 96, 32, 8, 160, 104, 32, 8);
    rect(
      g,
      194,
      104,
      Math.min(60, Math.floor((60 * u.hp) / v.hp)),
      8,
      u.hp * 3 < v.hp ? "#ee0000" : u.hp * 3 < v.hp * 2 ? "#eece00" : "#00ee00",
    );
  }
}
export function corners(
  g: Context,
  x: number,
  y: number,
  w: number,
  h: number,
) {
  for (const sign of [0, 1])
    for (const side of [0, 1]) {
      const l = x + sign * (w - 1),
        t = y + side * (h - 1);
      const a = sign ? l - 8 : l,
        b = side ? t - 8 : t;
      rect(g, a, t - 1, 9, 3, "#202041");
      rect(g, l - 1, b, 3, 9, "#202041");
      rect(g, l - 1, t - 1, 3, 3, "#202041");
      rect(g, a + (sign ? -1 : 9), t, 1, 1, "#202041");
      rect(g, l, b + (side ? -1 : 9), 1, 1, "#202041");
      rect(g, a, t, 9, 1, "#eeeeee");
      rect(g, l, b, 1, 9, "#eeeeee");
    }
}
export function stripe(
  g: Context,
  x: number,
  y: number,
  w: number,
  h: number,
  ok: boolean,
) {
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.fillStyle = ok ? "#00aa00" : "#ac0000";
  for (let j = 0; j < h; j++)
    for (let i = 6 - (j % 8) - 8; i < w; i += 8) g.fillRect(x + i, y + j, 3, 1);
  g.restore();
}
export function renderStatus(
  g: Context,
  img: Sheet,
  credits: number,
  u: Unit | undefined,
  preferred: string | undefined,
  data: View,
) {
  text(g, img, String(credits), 304, 16, "right", !!data.map);
  if (!u) return;
  tile(g, img, u.kind, 272, 48);
  const hp = tech[u.kind].hp;
  rect(g, 272, 74, 32, 6, "black");
  rect(
    g,
    273,
    75,
    Math.max(1, Math.floor((30 * u.hp) / hp)),
    4,
    u.hp * 3 < hp ? "#ee0000" : u.hp * 3 < hp * 2 ? "#eece00" : "#00aa00",
  );
  const gauge = (amount: number, capacity: number) => {
    const width =
      capacity > 0
        ? Math.ceil((32 * amount) / capacity) - 2
        : amount > 0
          ? 30
          : 0;
    rect(g, 272, 82, 32, 6, "black");
    rect(g, 273, 83, Math.min(30, Math.max(0, width)), 4, "#0044cd");
  };
  if (!tech[u.kind].speed && u.kind !== "yard") {
    rect(g, 270, 124, 36, 14, "#090e1c");
    outline(g, 270, 124, 36, 14, "#959fba");
    text(g, img, "SELL", 288, 127, "middle", true);
  }
  if (u.kind === "harvester") gauge(u.cargo ?? 0, 100);
  if (u.kind === "refinery" || u.kind === "silo") {
    const p = data.players[u.owner];
    gauge(p.credits, p.capacity);
  }
  if (u.kind === "wind") {
    const { used, power } = data.players[u.owner];
    gauge(used, power);
    const label = used + "/" + power;
    const size = (label.length + 1) * 8;
    const left = Math.min(272, 312 - size);
    rect(g, left - 2, 89, size + 4, 12, used > power ? "#851e14" : "#090e1c");
    const bolt = used > power ? "#ffdf51" : "#8acaff";
    for (let i = 0; i < 4; i++) {
      rect(g, left + 4 - i, 91 + i, 3, 1, bolt);
      rect(g, left + 4 - i, 95 + i, Math.max(1, 3 - i), 1, bolt);
    }
    text(g, img, label, left + 8, 91, "left", true);
    return;
  }
  const next = u.queue?.[0] ?? preferred;
  if (next) tile(g, img, next, 272, 88);
  if (u.kind === "palace")
    tile(
      g,
      img,
      ["troopers", "devastator", "saboteur"][
        ["atreides", "harkonnen", "ordos"].indexOf(data.players[u.owner].house)
      ],
      272,
      88,
    );
  if (u.time || u.ready) {
    const total =
      u.kind === "starport"
        ? 32
        : u.ready
          ? { atreides: 230, harkonnen: 700, ordos: 365 }[
              data.players[u.owner].house
            ]
          : tech[next ?? u.kind].ticks;
    const current = total - (u.time ?? u.ready ?? 0);
    rect(g, 272, 114, 32, 6, "black");
    rect(
      g,
      273,
      115,
      Math.max(1, Math.floor((30 * current) / total)),
      4,
      "#0044cd",
    );
  }
}
export function renderOptions(
  g: Context,
  img: Sheet,
  rows: string[],
  focus: number,
) {
  if (hd(img)) {
    g.drawImage(img, 0, 0, 1536, 1024, 0, 0, 320, 224);
    rect(g, 0, 0, 320, 224, "#050b1bc9");
    rect(g, 38, 25, 244, 174, "#0c1321bf");
    text(g, img, "OPTIONS", 160, 16, "middle");
  } else g.drawImage(img, 1152, 0, 320, 224, 0, 0, 320, 224);
  for (let i = 0; i < rows.length; i++) {
    const y = 40 + i * 16;
    text(g, img, rows[i], hd(img) ? 48 : 32, y, "left", true);
    if (i !== focus) continue;
    if (hd(img)) text(g, img, ">", 39, y);
    else g.drawImage(img, 448, 96, 16, 16, 13, y - 4, 16, 16);
  }
}
