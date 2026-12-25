import { specs } from "./catalog-data";
export const assetPath = (base: string, path: string) =>
  base.replace(/\/$/, "") + path;
export const battlefields = {
  arrakis8: "中央矿带",
  arrakis17: "南北沙海",
  arrakis27: "三角高地",
};
export type MapId = keyof typeof battlefields | "skirmish" | "rift";
export const dimensions = (map?: MapId) =>
  map === "rift"
    ? { width: 128, height: 128 }
    : map && map !== "skirmish"
      ? { width: 64, height: 64 }
      : { width: 42, height: 32 };

export const houses = ["atreides", "harkonnen", "ordos"] as const;
export type House = (typeof houses)[number];
export type Edition = "classic" | "remastered";
export type Options = {
  economy: "md" | "fast";
  houses: House[];
  edition: Edition;
  map: MapId;
};
export const clans = {
  atreides: {
    name: "厄崔迪",
    accent: "#62c6ff",
    mask: 2,
    crest: 8,
    power: "弗雷曼援军",
  },
  harkonnen: {
    name: "哈肯尼",
    accent: "#ff6a48",
    mask: 1,
    crest: 10,
    power: "死亡之手",
  },
  ordos: {
    name: "奥多斯",
    accent: "#85df65",
    mask: 4,
    crest: 9,
    power: "破坏者",
  },
};
export type Point = { x: number; y: number };
export type Player = {
  house: House;
  color: number;
  home: Point;
  credits: number;
  capacity: number;
  power: number;
  used: number;
  out: boolean;
  kills?: number;
  harvest?: number;
  attackAt?: number;
};
export type Unit = Point & {
  id: number;
  owner: number;
  kind: string;
  hp: number;
  build?: number;
  queue?: string[];
  time?: number;
  ready?: number;
  mode?: string;
  goal?: Point;
  target?: number;
  move?: number;
  fire?: number;
  face?: number;
  turret?: number;
  guiding?: boolean;
  cargo?: number;
  dock?: number;
  bayTicks?: number;
  repair?: boolean;
  until?: number;
};
export type Effect = Point & {
  homing?: boolean;
  track?: number[];
  line?: [number, number] | [number, number, number, number];
  ammo?: number;
  missile?: boolean;
  id: number;
  tick: number;
  kind: string;
  to: Point;
  owner: number;
  flight?: number;
};
export type Projectile = {
  id: number;
  kind: string;
  ammo: number;
  track: number[];
};
export type View = {
  projectiles?: Projectile[];
  music?: { driver: number; since: number };
  eventID?: number;
  map: MapId;
  tick: number;
  terrain: string;
  sight: string;
  known: string;
  units: Unit[];
  players: Player[];
  effects: Effect[];
  base: Record<number, number>;
  slabs?: Record<number, number>;
  ruins?: Record<number, number>;
  spice: Record<number, number>;
  worms?: Point[];
};
export type Camera = {
  map?: MapId;
  x: number;
  y: number;
  tile: number;
  w: number;
  h: number;
};
export type Spec = (typeof specs)[number];
export const tech = Object.fromEntries(
  specs.map((s, i) => [s.kind, { ...s, index: i }]),
);
export const team = (data: View, p: number) =>
  clans[houses[data.players[p].color]].accent;
export const clamp = (x: number, min: number, max: number) =>
  Math.max(min, Math.min(max, x));
export const index = (p: Point, map: MapId) =>
  p.x + p.y * dimensions(map).width;
export const visible = (bits: string, i: number) =>
  Boolean(bits.charCodeAt(i >> 3) & (1 << (i % 8)));
export const contains = (u: Unit, p: Point) =>
  p.x >= u.x &&
  p.y >= u.y &&
  p.x < u.x + tech[u.kind].w &&
  p.y < u.y + tech[u.kind].h;
export const bitPrice = (v: Spec) => v.cost.toLocaleString("en-US");
export const isMarket = (v: Spec) =>
  [
    "carryall",
    "thopter",
    "launcher",
    "tank",
    "siege",
    "trike",
    "raider",
    "quad",
    "mcv",
  ].includes(v.kind);
export const pass = (v: Spec, p: Player, market = false) =>
  Boolean(v.mask & clans[p.house].mask) || (market && v.kind === "launcher");
export const missing = (v: Spec, owned: Unit[]) =>
  v.needs
    .split(",")
    .filter(
      (k) =>
        k &&
        !owned.some(
          (u) =>
            (u.kind === k || (k === "light" && u.kind === "heavy")) && !u.build,
        ),
    );
export function placementMask(data: View, seat: number, k: string, p: Point) {
  const { width, height } = dimensions(data.map);
  const v = tech[k];
  if (!v || p.x < 0 || p.y < 0 || p.x >= width || p.y >= height) return 0;
  const sight = atob(data.sight);
  const obstacles = data.units.filter(
    (u) => u.kind !== "carryall" && u.kind !== "thopter" && !u.dock,
  );
  let near = false,
    mask = 0;
  for (let i = 0; i < v.w * v.h; i++) {
    const x = p.x + (i % v.w),
      y = p.y + Math.floor(i / v.w),
      n = y * width + x;
    if (
      x >= width ||
      y >= height ||
      data.terrain[n] !== "r" ||
      !visible(sight, n) ||
      (data.base[n] && (k === "tile" || k === "slab")) ||
      obstacles.some((u) => contains(u, { x, y }))
    ) {
      if (k === "slab") continue;
      return 0;
    }
    mask |= 1 << i;
    for (const u of obstacles) {
      const s = tech[u.kind];
      if (
        u.owner === seat &&
        !s.speed &&
        !u.build &&
        x >= u.x - 1 &&
        y >= u.y - 1 &&
        x <= u.x + s.w &&
        y <= u.y + s.h
      )
        near = true;
    }
    for (let dy = -1; dy <= 1; dy++)
      for (let dx = -1; dx <= 1; dx++) {
        if (
          (dx || dy) &&
          x + dx >= 0 &&
          x + dx < width &&
          y + dy >= 0 &&
          y + dy < height &&
          data.base[(y + dy) * width + x + dx] === seat + 1
        )
          near = true;
      }
  }
  return near ? mask : 0;
}
export function limit(c: Camera) {
  const { width, height } = dimensions(c.map);
  const steps = c.map === "rift" ? 2 : 1;
  const minTile =
    Math.max(
      Math.ceil((c.w * steps) / width),
      Math.ceil((c.h * steps) / height),
    ) / steps;
  c.tile = clamp(c.tile, minTile, Math.max(90, minTile));
  const w = c.w / (2 * c.tile),
    h = c.h / (2 * c.tile);
  c.x = clamp(c.x, w, width - w);
  c.y = clamp(c.y, h, height - h);
}
export function world(c: Camera, x: number, y: number) {
  const { width, height } = dimensions(c.map);
  return {
    x: clamp(Math.floor(c.x + (x - c.w / 2) / c.tile), 0, width - 1),
    y: clamp(Math.floor(c.y + (y - c.h / 2) / c.tile), 0, height - 1),
  };
}
export function magnify(c: Camera, by: number, x = c.w / 2, y = c.h / 2) {
  const before = c.tile;
  const steps = c.map === "rift" && Math.round(before * 2) <= 10 ? 2 : 1;
  c.tile = Math.round(before * by * steps) / steps;
  limit(c);
  c.x += (x - c.w / 2) * (1 / before - 1 / c.tile);
  c.y += (y - c.h / 2) * (1 / before - 1 / c.tile);
  limit(c);
}
