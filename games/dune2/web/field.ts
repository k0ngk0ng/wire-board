import { foundation } from "./foundation";
import { riftTile } from "./rift";
import { armour } from "./armour";
import { tower, wall, repair } from "./fortifications";
import { TerrainDetail } from "./desert";
import {
  cartridgeFrame,
  refinery,
  scoop,
  sandWake,
  sandDrift,
  visual,
  drawEffects,
  drawProjectiles,
  type Visual,
} from "./effects";
import {
  corners,
  stripe,
  renderStatus,
  renderPanel,
  renderOptions,
  type Panel,
} from "./console";
import {
  clamp,
  dimensions,
  tech,
  visible,
  placementMask,
  limit,
  type Camera,
  type Point,
  type View,
  type Unit,
} from "./state";

export type Marker = { p: Point; time: number; bad?: boolean };
export type Interaction = {
  selection: number[];
  point: Point | null;
  placement: string;
  box: Point | null;
  mark: Marker | null;
  actor: number;
  mode: string;
  panel: Panel | null;
  preferred: string;
  menu: string[];
  pointer: Point | null;
  radar: boolean;
  current: number;
};
type Tween = { start: Point; to: Point; since: number; span: number };
const center = (u: Unit) => ({
  x: u.x + tech[u.kind].w / 2,
  y: u.y + tech[u.kind].h / 2,
});
function surface(canvas: HTMLCanvasElement, scale: number) {
  const g = canvas.getContext("2d")!;
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.imageSmoothingEnabled = scale > 1;
  return g;
}
function sprite(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  i: number,
  row: number,
  x: number,
  y: number,
  w: number,
  h: number,
  crop = 96,
) {
  const ratio = img.naturalWidth / 1152;

  const s = (96 - crop) / 2;
  ctx.drawImage(
    img,
    ((i % 12) * 96 + s) * ratio,
    ((row + Math.floor(i / 12)) * 96 + s) * ratio,
    crop * ratio,
    crop * ratio,
    Math.round(x),
    Math.round(y),
    Math.ceil(w),
    Math.ceil(h),
  );
}
const compass = [0, 2, 4, 6, 1, 3, 5, 7];

function edges(
  x: number,
  y: number,
  width: number,
  height: number,
  has: (n: number) => boolean,
) {
  const n = y * width + x;
  return (
    Number(y > 0 && has(n - width)) |
    (Number(x + 1 < width && has(n + 1)) << 1) |
    (Number(y + 1 < height && has(n + width)) << 2) |
    (Number(x > 0 && has(n - 1)) << 3)
  );
}

function terrain(
  img: HTMLImageElement,
  land: string,
  width: number,
  height: number,
) {
  const el = document.createElement("canvas");
  el.width = width * 32;
  el.height = height * 32;
  const g = el.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  for (let n = 0; n < land.length; n++) {
    const x = n % width,
      y = Math.floor(n / width);
    const seed = (x * 97 + y * 287 + x * y * 57) % 31;
    const r = land[n],
      id = r === "r" ? 1 : r === "d" ? 2 : r === "m" ? 3 : seed === 17 ? 6 : 0;
    const px = x * 32,
      py = y * 32;
    sprite(g, img, id, 12, px, py, 32, 32, 32);
    if (r === "r" && seed % 4 === 0) {
      g.globalAlpha = 0.28;
      sprite(g, img, 7, 12, px, py, 32, 32, 32);
      g.globalAlpha = 1;
    }
    if (r === "r") {
      for (const [dx, dy] of [
        [-1, 0],
        [1, 0],
        [0, -1],
        [0, 1],
      ]) {
        if (land[n + dy * width + dx] === "r") continue;
        g.fillStyle = dy > 0 || dx > 0 ? "#422405" : "#efb34a";
        for (let j = 0; j < 32; j += 2) {
          const t = ((seed + j * j) % 5) + 1;
          if (dx) g.fillRect(px + (dx < 0 ? 0 : 32 - t), py + j, t, 2);
          else g.fillRect(px + j, py + (dy < 0 ? 0 : 32 - t), 2, t);
        }
      }
    }
  }
  return el;
}
export class Battlefield {
  camera: Camera = { x: 0, y: 0, w: 0, h: 0, tile: 0 };
  previous?: View;
  stepTime = 0;
  trails = new Map<string, Tween>();
  drawnAt = 0;
  scene?: HTMLCanvasElement | HTMLImageElement;
  tracks = new Map<number, Tween>();
  effects: Visual[] = [];
  detail?: TerrainDetail;
  groundAtlas: HTMLImageElement;
  landscape?: HTMLImageElement;
  lights = new Map<number, number>();
  sight = "";
  known = "";
  constructor(
    public map: HTMLCanvasElement,
    public ui: HTMLImageElement,
    public img: HTMLImageElement,
    public scale: number,
    public fx?: HTMLImageElement,
    ground?: HTMLImageElement,
  ) {
    this.landscape = ground?.naturalWidth === 2048 ? ground : undefined;
    this.groundAtlas = ground && !this.landscape ? ground : img;
    if (this.landscape && scale > 1)
      this.detail = new TerrainDetail(this.landscape, fx);
  }
  focus(at: Point, reset = false) {
    const c = this.camera;
    c.x = at.x + (c.map && c.map !== "skirmish" ? 39 / 32 : 1.25);
    c.y = at.y + (c.map && c.map !== "skirmish" ? 23 / 32 : 0.75);
    if (reset || !c.tile) c.tile = 32;
    limit(c);
  }
  animate(data: View, state: Interaction, now: number) {
    const c = this.camera,
      el = this.map;
    if (!el.clientWidth || !el.clientHeight || !data.terrain) return false;
    const g = surface(el, this.scale);
    c.map = data.map;
    const { width, height } = dimensions(c.map);
    c.w = 320;
    c.h = 224;
    this.drawnAt = now;
    const frame = cartridgeFrame(now);
    const selected = data.units.find((u) => state.selection.includes(u.id));
    const balance = data.players[Math.max(0, state.actor)].credits;
    if (state.menu.length) {
      renderOptions(g, this.ui, state.menu, state.current);
      return true;
    }
    if (state.panel && selected) {
      renderPanel(g, this.ui, selected, {
        ...state.panel,
        credits: balance,
        phase: Math.floor(now / 150) % 8,
      });
      return true;
    }
    const rift = data.map === "rift";
    if (!this.scene || this.previous?.terrain !== data.terrain) {
      this.scene = rift
        ? this.img
        : (this.landscape ??
          terrain(this.groundAtlas, data.terrain, width, height));
      this.focus(
        data.players[Math.max(0, state.actor)]?.home ?? { x: 20, y: 15 },
        true,
      );
    }
    limit(c);
    if (this.previous !== data) {
      if (this.previous?.tick !== data.tick) this.stepTime = now;
      const fresh =
        this.previous &&
        data.tick - this.previous.tick <= 4 &&
        data.tick >= this.previous.tick;
      const before = new Map(this.previous?.units.map((u) => [u.id, u]));
      const trails = new Map<string, Tween>();
      if (fresh)
        for (const worm of data.worms ?? []) {
          const prev = this.previous?.worms?.find(
            (p) =>
              Math.max(Math.abs(worm.x - p.x), Math.abs(worm.y - p.y)) <= 1,
          );
          if (!prev) continue;
          const key = worm.x + "," + worm.y;
          const old = this.trails.get(key);
          if (prev.x !== worm.x || prev.y !== worm.y)
            trails.set(key, { start: prev, to: worm, since: now, span: 800 });
          else if (old && now - old.since < old.span) trails.set(key, old);
        }
      this.trails = trails;
      if (!fresh) {
        this.effects = [];
        this.tracks.clear();
      }
      const live = new Set(data.units.map((u) => u.id));
      for (const id of this.lights.keys())
        if (!live.has(id)) this.lights.delete(id);
      for (const id of this.tracks.keys())
        if (!live.has(id)) this.tracks.delete(id);
      for (const u of data.units) {
        const old = before.get(u.id);
        if (!fresh) continue;
        if (!old) {
          if (u.kind === "harvester" && u.dock && u.mode === "exit") {
            const refinery = before.get(u.dock);
            if (refinery)
              this.tracks.set(u.id, {
                start: { x: refinery.x + 2.5, y: refinery.y + 1.5 },
                to: center(u),
                since: now,
                span: (u.move ?? 4) * 160,
              });
          }
          continue;
        }
        if (old.x === u.x && old.y === u.y) continue;
        this.tracks.set(u.id, {
          start: this.position(old, now),
          to: center(u),
          since: now,
          span: (u.move ?? 1) * 160,
        });
      }
      if (fresh) {
        const seen = this.previous?.eventID ?? 0;
        for (const item of data.effects) {
          if (
            item.id <= seen ||
            item.homing ||
            data.tick - item.tick > Math.max(item.flight ?? 0, 3)
          )
            continue;
          this.effects.push(visual(item, now, data.tick));
        }
      }
      this.sight = atob(data.sight);
      this.known = atob(data.known);
      this.previous = data;
    }
    const t = c.tile,
      ox = Math.round(c.w / 2 - c.x * t),
      oy = Math.round(c.h / 2 - c.y * t);
    const px = (x: number) => Math.round(ox + x * t),
      py = (y: number) => Math.round(oy + y * t);
    if (rift) {
      g.fillStyle = "#000";
      g.fillRect(0, 0, c.w, c.h);
    } else if (!this.detail)
      g.drawImage(this.scene, ox, oy, t * width, t * height);
    const hover = state.point;
    for (
      let y = Math.max(0, Math.floor(-oy / t));
      y < Math.min(height, (c.h - oy) / t);
      y++
    ) {
      for (
        let x = Math.max(0, Math.floor(-ox / t));
        x < Math.min(width, (c.w - ox) / t);
        x++
      ) {
        const n = x + y * width,
          x0 = rift ? ox + x * t : px(x),
          y0 = rift ? oy + y * t : py(y);
        if (rift) {
          if (!visible(this.known, n)) continue;
          if (this.scale > 1)
            riftTile(g, this.img, data.terrain, n, data.spice[n], x0, y0, t);
          else {
            const land = data.terrain[n];
            sprite(
              g,
              this.img,
              land === "m" ? 3 : land === "r" ? 1 : land === "d" ? 2 : 0,
              12,
              x0,
              y0,
              t,
              t,
              32,
            );
          }
        } else if (this.detail) {
          let tile = n;
          const kind = data.terrain[n];
          if (this.fx && visible(this.sight, n)) {
            if ((kind === "l" || kind === "h") && !data.spice[n])
              tile = width * height;
            else if (kind === "h" && data.spice[n] <= 300)
              tile = width * height + 1;
          }
          if (visible(this.known, n))
            g.drawImage(this.detail.tile(tile), x0, y0, t, t);
        } else if (this.landscape && visible(this.known, n)) {
          const border = edges(
            x,
            y,
            width,
            height,
            (k) => !visible(this.known, k),
          );
          if (border)
            g.drawImage(
              this.img,
              512 + 32 * border,
              1216,
              32,
              32,
              x0,
              y0,
              t,
              t,
            );
        }
        if (!visible(this.sight, n)) {
          g.fillStyle = visible(this.known, n) ? "#08091593" : "#000";
          g.fillRect(x0, y0, t, t);
          continue;
        }
        if (this.landscape && this.fx && !this.detail) {
          const field = data.terrain[n];
          if ((field === "l" || field === "h") && !data.spice[n])
            g.drawImage(this.fx, 96, 640, 32, 32, x0, y0, t, t);
          else if (field === "h" && data.spice[n] <= 300)
            g.drawImage(this.fx, 128, 640, 32, 32, x0, y0, t, t);
        } else if (
          !this.landscape &&
          (!rift || this.scale === 1) &&
          data.spice[n]
        ) {
          sprite(
            g,
            this.groundAtlas,
            data.spice[n] > 300 ? 5 : 4,
            12,
            x0,
            y0,
            t,
            t,
            32,
          );
        }
        if (data.terrain[n] === "d" && !data.base[n])
          sandDrift(g, x0, y0, t, n, now);
        const rubble = data.ruins?.[n];
        if (rubble && this.fx) {
          const slot = rubble - 1;
          g.drawImage(
            this.fx,
            (slot % 16) * 32,
            704 + Math.floor(slot / 16) * 32,
            32,
            32,
            x0,
            y0,
            t,
            t,
          );
        }
        if (data.base[n]) {
          if (this.scale === 1)
            g.drawImage(this.img, 0, 0, 32, 32, x0, y0, t, t);
          else {
            const part = data.slabs?.[n] ?? 0;
            const i = part ? part - 1 : 0;
            g.drawImage(
              foundation(part ? 2 : 1),
              (i % 2) * 128,
              Math.floor(i / 2) * 128,
              128,
              128,
              x0,
              y0,
              t,
              t,
            );
          }
        }
      }
    }
    if (this.fx)
      for (const worm of data.worms ?? []) {
        const tr = this.trails.get(worm.x + "," + worm.y);
        const remaining = tr ? clamp(1 - (now - tr.since) / tr.span, 0, 1) : 0;
        const x = worm.x + 0.5 + (tr ? tr.start.x - worm.x : 0) * remaining;
        const y = worm.y + 0.5 + (tr ? tr.start.y - worm.y : 0) * remaining;
        sandWake(g, this.fx, px(x), py(y), t, now);
      }
    this.effects = this.effects.filter((f) => now < f.end);
    const bays = new Map(
      data.units.filter((u) => u.dock).map((u) => [u.dock, u]),
    );
    const walls = new Set(
      data.units.filter((u) => u.kind === "wall").map((u) => u.y * width + u.x),
    );
    const paint = (u: Unit, p = this.position(u, now)) => {
      const v = tech[u.kind];
      const x = px(p.x),
        y = py(p.y) + (u.mode === "airlift" ? Math.round(t * 0.25) : 0);
      if (x < -2 * t || y < -2 * t || x > c.w + 2 * t || y > c.h + 2 * t)
        return;
      const w = t * v.w,
        h = t * v.h,
        sel = state.selection.includes(u.id);
      const left = Math.round(x - w / 2),
        top = Math.round(y - h / 2);
      if (v.speed) {
        g.save();
        g.translate(x, y);
        const pivot = u.kind === "tank" || u.kind === "siege";
        const face = pivot ? (u.turret ?? 0) : (u.face ?? 0);
        const a = (compass[face] * Math.PI) / 4;
        const poseY =
          1248 + (data.players[u.owner].color * 18 + v.index - 18) * 32;
        if (this.scale === 1 && pivot)
          g.drawImage(
            this.img,
            768 + 32 * (u.face ?? 0),
            poseY,
            32,
            32,
            -Math.floor(t / 2),
            -Math.floor(t / 2),
            t,
            t,
          );
        const air = u.kind === "carryall" || u.kind === "thopter";
        g.fillStyle =
          air && this.scale > 1
            ? "#27170370"
            : this.scale > 1
              ? "#1b0d0560"
              : "transparent";
        g.beginPath();
        g.ellipse(
          air ? t * 0.35 : t * 0.05,
          air ? t * 0.42 : t * 0.14,
          t * 0.38,
          t * 0.26,
          0,
          0,
          7,
        );
        g.fill();
        const moving =
          (this.tracks.get(u.id)?.since ?? -10000) +
            (this.tracks.get(u.id)?.span ?? 0) >
          now;
        const walk = moving ? Math.floor(now / 118) % 3 : 0;
        const wing = Math.floor(now / 85) % 4;
        const phase = u.kind === "thopter" ? [0, 1, 2, 1][wing] : walk;
        const firing = this.effects.some(
          (f) =>
            f.item.flight &&
            now - f.when < 110 &&
            f.item.owner === u.owner &&
            f.item.kind === u.kind &&
            f.item.x === u.x &&
            f.item.y === u.y,
        );
        if (firing && (!pivot || this.scale === 1))
          g.translate(
            -Math.round((Math.sin(a) * t) / 24),
            Math.round((Math.cos(a) * t) / 24),
          );
        if (this.scale === 1) {
          g.drawImage(
            this.img,
            (face * 3 + phase) * 32,
            poseY,
            32,
            32,
            -Math.floor(t / 2),
            -Math.floor(t / 2),
            t,
            t,
          );
        } else if (pivot) {
          armour(
            g,
            this.img,
            v.index,
            data.players[u.owner].color,
            u.kind === "siege",
            t,
            (compass[u.face ?? 0] * Math.PI) / 4,
            a,
            firing,
          );
        } else {
          const foot = [
            "soldier",
            "infantry",
            "trooper",
            "troopers",
            "saboteur",
          ].includes(u.kind);
          if (!foot) g.rotate(a);
          if (moving && foot)
            g.translate(([0, 1, -1][walk] * t) / 32, walk === 1 ? -t / 20 : 0);
          if (u.kind === "thopter") g.scale([1, 0.8, 0.6, 0.8][wing], 1);
          sprite(
            g,
            this.img,
            v.index,
            data.players[u.owner].color * 3,
            -t / 2,
            -t / 2,
            t,
            t,
          );
        }
        g.restore();
        if (u.kind === "harvester" && u.mode === "mining" && this.fx)
          scoop(g, this.fx, x, y, u.face ?? 0, t, now, this.scale > 1);
      } else {
        if (this.scale > 1 && u.kind !== "wall") {
          g.fillStyle = "#23120696";
          g.fillRect(left + t * 0.07, top + t * 0.1, w, h);
        }
        if (this.scale === 1 || u.kind !== "wall") {
          g.fillStyle = "#484328";
          g.fillRect(left, top, w, h);
        }
        if (u.build && this.scale > 1) g.globalAlpha = 0.55;
        if (this.scale === 1) {
          if (u.build) {
            const count = v.w * v.h;
            const start =
              count === 9 ? 0 : count === 6 ? 9 : count === 4 ? 15 : 19;
            for (let i = 0; i < count; i++)
              g.drawImage(
                this.img,
                (start + i) * 32,
                1056,
                32,
                32,
                left + (i % v.w) * t,
                top + Math.floor(i / v.w) * t,
                t,
                t,
              );
          } else if (u.kind === "turret" || u.kind === "rocket") {
            g.drawImage(
              this.img,
              (u.kind === "rocket" ? 256 : 0) + compass[u.turret ?? 0] * 32,
              1216,
              32,
              32,
              left,
              top,
              t,
              t,
            );
          } else if (u.kind === "wall") {
            const pattern = edges(u.x, u.y, width, height, (n) => walls.has(n));
            g.drawImage(this.img, pattern * 32, 1104, 32, 32, left, top, t, t);
          } else
            g.drawImage(
              this.img,
              (v.index % 12) * 96,
              Math.floor(v.index / 12) * 96,
              v.w * 32,
              v.h * 32,
              left,
              top,
              w,
              h,
            );
        } else if (u.kind === "turret" || u.kind === "rocket")
          tower(
            g,
            this.img,
            v.index,
            data.players[u.owner].color,
            left,
            top,
            t,
            compass[u.turret ?? 0],
          );
        else if (u.kind === "wall")
          wall(
            g,
            this.img,
            data.players[u.owner].color,
            edges(u.x, u.y, width, height, (n) => walls.has(n)),
            left,
            top,
            t,
          );
        else
          sprite(
            g,
            this.img,
            v.index,
            data.players[u.owner].color * 3,
            left,
            top,
            w,
            h,
          );
        if (this.scale === 1 && v.w > 1 && !u.build) {
          const phase = Math.floor(frame / 8) % 8;
          g.drawImage(
            this.img,
            data.players[u.owner].color * 128 + phase * 16,
            1152,
            16,
            16,
            left,
            top + h - t / 2,
            t / 2,
            t / 2,
          );
        }
        g.globalAlpha = 1;

        if (u.build && this.scale > 1) stripe(g, left, top, w, h, true);
        const truck = bays.get(u.id);
        if (u.kind === "refinery" && this.fx) {
          if (u.guiding || (truck && truck.mode !== "unload")) {
            if (!this.lights.has(u.id)) this.lights.set(u.id, now);
            refinery(
              g,
              this.fx,
              truck ?? u,
              left,
              top,
              t,
              now - this.lights.get(u.id)!,
              this.scale > 1,
            );
          } else {
            this.lights.delete(u.id);
            if (truck && this.scale > 1)
              refinery(g, this.fx, truck, left, top, t, now, true);
          }
        }
        if (u.repair) repair(g, x, y, t, this.scale > 1);
      }
      if (sel && this.scale === 1 && Math.floor(frame / 11) % 2 === 0) {
        for (const dx of [0, 1])
          for (const dy of [0, 1]) {
            g.save();
            g.translate(left + (dx ? w + 5 : -3), top + (dy ? h + 5 : -3));
            g.scale(dx ? -1 : 1, dy ? -1 : 1);
            g.drawImage(this.img, 384, 1152, 16, 16, 0, 0, 16, 16);
            g.restore();
          }
      } else if (sel && this.scale !== 1)
        corners(g, left - 1, top - 1, w + 2, h + 2);
    };
    for (const u of data.units) if (!tech[u.kind].speed) paint(u);
    for (const u of data.units)
      if (
        tech[u.kind].speed &&
        u.kind !== "carryall" &&
        u.kind !== "thopter" &&
        u.mode !== "delivery"
      )
        paint(u);
    for (const u of data.units)
      if (u.kind === "carryall" || u.kind === "thopter") paint(u);
    const fraction = clamp((now - this.stepTime) / 160, 0, 1);
    for (const u of bays.values()) {
      if (u.mode !== "delivery" && (u.mode !== "landing" || !u.bayTicks))
        continue;
      const incoming = u.mode === "delivery";
      const remaining = (u.bayTicks ?? 0) - fraction;
      const q = incoming ? (remaining / 23) ** 2 : (15 - remaining) / 15;
      const dock = center(u);
      const point = {
        x: dock.x + (incoming ? 4 * q : -2 * Math.sin(q * Math.PI)),
        y: dock.y - (incoming ? 6 * q : 9 * q),
      };
      const cx = Math.floor(point.x),
        cy = Math.floor(point.y);
      if (
        cx < 0 ||
        cy < 0 ||
        cx >= width ||
        cy >= height ||
        (u.owner !== state.actor && !visible(this.sight, cx + cy * width))
      )
        continue;
      if (incoming) paint(u, point);
      paint(
        {
          ...u,
          id: -u.id,
          kind: "carryall",
          face: incoming ? 6 : q < 0.4 ? 7 : 0,
        },
        { ...point, y: point.y - 0.32 },
      );
    }
    if (this.fx) {
      drawProjectiles(
        g,
        this.fx,
        data.projectiles ?? [],
        now - this.stepTime,
        t,
        px,
        py,
        this.scale > 1,
      );
      drawEffects(g, this.fx, this.effects, now, t, px, py, this.scale > 1);
    }
    for (const u of data.units) {
      if (
        (u.owner === state.actor && !tech[u.kind].speed) ||
        u.hp <= 0 ||
        u.mode === "delivery" ||
        u.mode === "airlift"
      )
        continue;
      const v = tech[u.kind],
        p = this.position(u, now);
      const x = px(p.x),
        y = py(p.y),
        w = v.w * t,
        h = v.h * t;
      if (
        x + w / 2 <= 0 ||
        x - w / 2 >= c.w ||
        y + h / 2 <= 0 ||
        y - h / 2 >= c.h
      )
        continue;
      const size = clamp(
        Math.round(w * 0.75),
        Math.min(12, t),
        v.speed ? 32 : 48,
      );
      const left = clamp(Math.round(x - size / 2), 0, c.w - size);
      const top = clamp(Math.round(y - h / 2) - 5, 0, c.h - 4);
      g.fillStyle = "#100c0b";
      g.fillRect(left, top, size, 4);
      g.fillStyle =
        u.hp * 3 < v.hp
          ? "#ee0000"
          : u.hp * 3 < 2 * v.hp
            ? "#eece00"
            : "#00ee00";
      g.fillRect(
        left + 1,
        top + 1,
        clamp(Math.round(((size - 2) * u.hp) / v.hp), 1, size - 2),
        2,
      );
    }
    if (hover) {
      const v = tech[state.placement],
        x = px(hover.x),
        y = py(hover.y);
      if (v) {
        const mask = placementMask(data, state.actor, v.kind, hover);
        if (v.kind === "slab") {
          for (let i = 0; i < 4; i++) {
            const dx = i % 2,
              dy = Math.floor(i / 2);
            if (hover.x + dx < width && hover.y + dy < height)
              stripe(g, x + dx * t, y + dy * t, t, t, Boolean(mask & (1 << i)));
          }
        } else stripe(g, x, y, t * v.w, t * v.h, Boolean(mask));
      } else if (state.box) {
        const a = state.box,
          b = state.pointer;
        g.fillStyle = "#70e2fb30";
        g.strokeStyle = "#a8f9ff";
        g.lineWidth = 1;
        if (b) {
          g.fillRect(a.x, a.y, b.x - a.x, b.y - a.y);
          g.strokeRect(a.x, a.y, b.x - a.x, b.y - a.y);
        } else {
          const r = Math.max(5, Math.round((18 * c.w) / el.clientWidth));
          g.strokeRect(a.x - r, a.y - r, r * 2, r * 2);
        }
      }
    }
    if (!state.placement && !state.box) {
      const pointer = state.pointer ?? { x: 121, y: 89 };
      const kx = Math.round(pointer.x),
        ky = Math.round(pointer.y);
      corners(g, kx - 12, ky - 12, 24, 24);
      if (state.mode || (selected && tech[selected.kind].speed)) {
        g.strokeStyle = "#eee";
        g.lineWidth = 1;
        g.beginPath();
        g.arc(kx, ky, 8, 0, Math.PI * 2);
        g.stroke();
      }
    }
    const mark = state.mark;
    if (mark && now - mark.time < 600) {
      const q = (now - mark.time) / 600;
      g.beginPath();
      g.lineWidth = 2;
      g.strokeStyle = mark.bad ? "#ff7157" : "#d2ff61";
      g.globalAlpha = 1 - q;
      g.arc(px(mark.p.x + 0.5), py(mark.p.y + 0.5), t * (1 - q) + 3, 0, 7);
      g.stroke();
      g.globalAlpha = 1;
    }
    renderStatus(g, this.ui, balance, selected, state.preferred, data);
    if (state.radar) this.drawRadar(g, data, state.actor);
    return true;
  }
  intersects(u: Unit, a: Point, b: Point) {
    const c = this.camera,
      p = this.position(u, this.drawnAt);
    const x = Math.round(c.w / 2 - c.x * c.tile) + p.x * c.tile;
    const y = Math.round(c.h / 2 - c.y * c.tile) + p.y * c.tile;
    const r = c.tile * 0.4;
    return (
      x + r >= Math.min(a.x, b.x) &&
      x - r <= Math.max(a.x, b.x) &&
      y + r >= Math.min(a.y, b.y) &&
      y - r <= Math.max(a.y, b.y)
    );
  }
  pick(units: Unit[], at: Point) {
    return units.find(
      (u) => tech[u.kind].speed > 0 && !u.dock && this.intersects(u, at, at),
    );
  }
  position(u: Unit, now: number) {
    const tr = this.tracks.get(u.id);
    if (!tr || now - tr.since >= tr.span) return center(u);
    const q = (now - tr.since) / tr.span;
    return {
      x: tr.start.x + (tr.to.x - tr.start.x) * q,
      y: tr.start.y + (tr.to.y - tr.start.y) * q,
    };
  }
  drawRadar(g: CanvasRenderingContext2D, v: View, seat: number) {
    const c = this.camera;
    const radar =
      seat < 0 ||
      (v.players[seat].power >= v.players[seat].used &&
        v.units.some(
          (u) => u.owner === seat && u.kind === "outpost" && !u.build,
        ));
    g.save();
    g.translate(240, 144);
    g.fillStyle =
      seat < 0
        ? "#eee"
        : ["#0044cd", "#8b0000", "#00aa00"][v.players[seat].color];
    g.fillRect(0, 0, 64, 64);
    g.beginPath();
    g.rect(1, 1, 62, 62);
    g.clip();
    g.fillStyle = "#000";
    g.fillRect(0, 0, 64, 64);
    const { width, height } = dimensions(v.map);
    const w = 62 / width,
      h = 62 / height;
    if (radar)
      for (let i = 0; i < v.terrain.length; i++) {
        if (!visible(this.known, i)) continue;
        g.fillStyle = v.spice[i]
          ? "#cd4400"
          : v.terrain[i] === "d"
            ? "#cdaa62"
            : v.terrain[i] === "r"
              ? "#624400"
              : v.terrain[i] === "m"
                ? "#412020"
                : "#ac8941";
        g.fillRect(
          1 + Math.floor((i % width) * w),
          1 + Math.floor(Math.floor(i / width) * h),
          2,
          2,
        );
      }
    for (const u of v.units) {
      if (!radar) break;
      g.fillStyle = ["#0044cd", "#ee0000", "#00aa00"][v.players[u.owner].color];
      g.fillRect(
        1 + Math.floor(u.x * w),
        1 + Math.floor(u.y * h),
        Math.ceil(w * tech[u.kind].w),
        Math.ceil(h * tech[u.kind].h),
      );
    }
    if (!radar) {
      const x =
          v.map === "rift" ? Math.floor(c.x * w) + 1 : Math.floor(c.x) - 2,
        y = v.map === "rift" ? Math.floor(c.y * h) + 1 : Math.floor(c.y) - 1;
      g.fillStyle = "#eee";
      for (const dx of [-1, 1])
        for (const dy of [-1, 1]) {
          g.fillRect(x + 2 * dx, y + 2 * dy, 1, 1);
          g.fillRect(x + dx, y + 2 * dy, 1, 1);
          g.fillRect(x + 2 * dx, y + dy, 1, 1);
        }
      g.restore();
      return;
    }
    g.lineWidth = 1;
    g.strokeStyle = "#eee";
    const bw = radar ? Math.floor((c.w * w) / c.tile) : 4,
      bh = radar ? Math.floor((c.h * h) / c.tile) : 4;
    g.strokeRect(
      Math.round(c.x * w - bw / 2) + 1.5,
      Math.round(c.y * h - bh / 2) + 1.5,
      bw,
      bh,
    );
    g.restore();
  }
}
