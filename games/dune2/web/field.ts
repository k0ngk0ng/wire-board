import {
  corners,
  stripe,
  renderStatus,
  renderPanel,
  renderOptions,
  type Panel,
} from "./console";
import {
  dimensions,
  tech,
  visible,
  validSite,
  limit,
  type Camera,
  type Point,
  type View,
  type Unit,
  type Effect,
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
  if (img.naturalWidth === 2304 && row === 12) {
    const patch = [0, 1, 2, 1, 3, 3, 0, 1][i];
    const tx = Math.round(x / w) % 6,
      ty = Math.round(y / h) % 6;
    ctx.drawImage(
      img,
      patch * 576 + tx * 96,
      1728 + ty * 96,
      96,
      96,
      x,
      y,
      w,
      h,
    );
    return;
  }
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
function terrain(
  img: HTMLImageElement,
  land: string,
  width: number,
  height: number,
) {
  const el = document.createElement("canvas");
  const factor = img.naturalWidth === 1152 ? 1 : width === 64 ? 2 : 3;
  el.width = width * 32 * factor;
  el.height = height * 32 * factor;
  const g = el.getContext("2d")!;
  g.scale(factor, factor);
  g.imageSmoothingEnabled = factor > 1;
  for (let n = 0; n < land.length; n++) {
    const x = n % width,
      y = Math.floor(n / width);
    const seed = (x * 97 + y * 287 + x * y * 57) % 31;
    const r = land[n],
      id = r === "r" ? 1 : r === "d" ? 2 : r === "m" ? 3 : seed === 17 ? 6 : 0;
    const px = x * 32,
      py = y * 32;
    sprite(g, img, id, 12, px, py, 32, 32, 32);
    if (factor === 1 && r === "r" && seed % 4 === 0) {
      g.globalAlpha = 0.28;
      sprite(g, img, 7, 12, px, py, 32, 32, 32);
      g.globalAlpha = 1;
    }
    if (factor > 1 && r === "m") {
      g.fillStyle = "#231a127e";
      g.fillRect(px, py, 32, 32);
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
  scene?: HTMLCanvasElement;
  tracks = new Map<number, Tween>();
  effects: { item: Effect; when: number }[] = [];
  sight = "";
  known = "";
  constructor(
    public map: HTMLCanvasElement,
    public ui: HTMLImageElement,
    public img: HTMLImageElement,
    public scale: number,
  ) {}
  focus(at: Point, reset = false) {
    const c = this.camera;
    c.x = at.x + 1.25;
    c.y = at.y + 0.75;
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
    if (!this.scene || this.previous?.terrain !== data.terrain) {
      this.scene = terrain(this.img, data.terrain, width, height);
      this.focus(
        data.players[Math.max(0, state.actor)]?.home ?? { x: 20, y: 15 },
        true,
      );
    }
    limit(c);
    if (this.previous !== data) {
      const fresh =
        this.previous &&
        data.tick - this.previous.tick <= 4 &&
        data.tick >= this.previous.tick;
      const before = new Map(this.previous?.units.map((u) => [u.id, u]));
      if (!fresh) {
        this.effects = [];
        this.tracks.clear();
      }
      const live = new Set(data.units.map((u) => u.id));
      for (const id of this.tracks.keys())
        if (!live.has(id)) this.tracks.delete(id);
      for (const u of data.units) {
        const old = before.get(u.id);
        if (!fresh || !old || (old.x === u.x && old.y === u.y)) continue;
        this.tracks.set(u.id, {
          start: this.position(old, now),
          to: center(u),
          since: now,
          span: (u.move ?? 1) * 160,
        });
      }
      if (fresh && this.previous?.tick !== data.tick)
        for (const item of data.effects) this.effects.push({ item, when: now });
      this.sight = atob(data.sight);
      this.known = atob(data.known);
      this.previous = data;
    }
    const t = c.tile,
      ox = Math.round(c.w / 2 - c.x * t),
      oy = Math.round(c.h / 2 - c.y * t);
    const px = (x: number) => Math.round(ox + x * t),
      py = (y: number) => Math.round(oy + y * t);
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
          x0 = px(x),
          y0 = py(y);
        if (!visible(this.sight, n)) {
          g.fillStyle = visible(this.known, n) ? "#11121f90" : "#100f12";
          g.fillRect(x0, y0, t, t);
          continue;
        }
        if (data.spice[n]) {
          const patch = this.img.naturalWidth === 2304;
          if (patch) {
            g.globalAlpha = data.spice[n] > 750 ? 1 : 0.62;
            g.drawImage(
              this.img,
              1728 + (x % 6) * 96,
              1728 + (y % 6) * 96,
              96,
              96,
              x0,
              y0,
              t,
              t,
            );
            g.globalAlpha = 1;
          } else
            sprite(
              g,
              this.img,
              data.spice[n] > 750 ? 5 : 4,
              12,
              x0,
              y0,
              t,
              t,
              32,
            );
        }
        if (data.base[n]) sprite(g, this.img, 0, 0, x0, y0, t, t);
      }
    }
    if (data.worm) {
      const x = px(data.worm.x + 0.5),
        y = py(data.worm.y + 0.5);
      for (let n = 0; n < 3; n++) {
        g.beginPath();
        g.strokeStyle = ["#49210f", "#fdcc79", "#77411b"][n];
        g.lineWidth = 2;
        g.ellipse(
          x,
          y,
          t * (0.45 + n * 0.18) + Math.sin(now / 150) * 2,
          t * (0.3 + n * 0.14),
          -0.3,
          0,
          Math.PI * 2,
        );
        g.stroke();
      }
    }
    const paint = (u: Unit) => {
      const v = tech[u.kind],
        p = this.position(u, now);
      const x = px(p.x),
        y = py(p.y);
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
        const a = [
          0,
          Math.PI / 2,
          Math.PI,
          -Math.PI / 2,
          Math.PI / 4,
          Math.PI * 0.75,
          -Math.PI * 0.75,
          -Math.PI / 4,
        ][u.face ?? 0];
        const air = u.kind === "carryall" || u.kind === "thopter";
        g.fillStyle = air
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
        if (firing)
          g.translate(
            -Math.round((Math.sin(a) * t) / 24),
            Math.round((Math.cos(a) * t) / 24),
          );
        if (this.scale === 1) {
          g.drawImage(
            this.img,
            ((u.face ?? 0) * 3 + phase) * 32,
            1248 + (data.players[u.owner].color * 18 + v.index - 18) * 32,
            32,
            32,
            -Math.floor(t / 2),
            -Math.floor(t / 2),
            t,
            t,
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
      } else {
        if (this.scale > 1) {
          g.fillStyle = "#23120696";
          g.fillRect(left + t * 0.07, top + t * 0.1, w, h);
        }
        g.fillStyle = "#484328";
        g.fillRect(left, top, w, h);
        if (u.build) g.globalAlpha = 0.55;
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
        if (this.scale === 1 && v.w > 1) {
          const phase = Math.floor(now / 160) % 8;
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

        if (u.build) stripe(g, left, top, w, h, true);
      }
      if (sel) corners(g, left - 1, top - 1, w + 2, h + 2);
    };
    for (const u of data.units) if (!tech[u.kind].speed) paint(u);
    for (const u of data.units) if (tech[u.kind].speed) paint(u);
    const duration = (f: Effect) => (f.flight ? f.flight * 160 : 380);
    this.effects = this.effects.filter((f) => now - f.when < duration(f.item));
    for (const { item: f, when } of this.effects) {
      const q = (now - when) / duration(f),
        hit = [
          "destroy",
          "explosion",
          "build",
          "unload",
          "fremen",
          "frigate",
          "release",
          "impact",
          "gas",
          "worm",
          "trained",
        ].includes(f.kind);
      const progress = f.flight ? q : 1;
      const x = px(f.x + 0.5 + (f.to.x - f.x) * progress),
        y = py(f.y + 0.5 + (f.to.y - f.y) * progress);
      g.globalAlpha = f.flight ? 1 : 1 - q;
      g.beginPath();
      if (hit) {
        g.strokeStyle = f.kind === "destroy" ? "#ff6725" : "#ffec8e";
        g.lineWidth = t * (1 - q) * 0.2;
        g.arc(x, y, (0.16 + q) * t, 0, 7);
        g.stroke();
      } else {
        g.strokeStyle =
          f.kind === "sonic"
            ? "#91ecff"
            : f.kind === "deviator"
              ? "#8aff69"
              : "#ffe891";
        g.lineWidth = f.kind === "sonic" ? 5 : 2;
        const tail = Math.max(0, progress - (f.kind === "sonic" ? 0.5 : 0.14));
        g.moveTo(
          px(f.x + 0.5 + (f.to.x - f.x) * tail),
          py(f.y + 0.5 + (f.to.y - f.y) * tail),
        );
        g.lineTo(x, y);
        g.stroke();
        g.fillStyle = "#ffffd7";
        g.fillRect(x - 3, y - 3, 6, 6);
      }
      g.globalAlpha = 1;
    }
    if (hover) {
      const v = tech[state.placement],
        x = px(hover.x),
        y = py(hover.y);
      if (v) {
        const ok = validSite(data, state.actor, v.kind, hover);
        stripe(g, x, y, t * v.w, t * v.h, ok);
      } else if (state.box) {
        const a = state.box;
        g.fillStyle = "#70e2fb30";
        g.strokeStyle = "#a8f9ff";
        g.lineWidth = 1;
        g.fillRect(px(a.x), py(a.y), x - px(a.x), y - py(a.y));
        g.strokeRect(px(a.x), py(a.y), x - px(a.x), y - py(a.y));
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
        : ["#0044cd", "#ac0000", "#00aa00"][v.players[seat].color];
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
      if (!radar && u.owner !== seat) continue;
      g.fillStyle = ["#0044cd", "#ee0000", "#00aa00"][v.players[u.owner].color];
      g.fillRect(
        1 + Math.floor(u.x * w),
        1 + Math.floor(u.y * h),
        Math.ceil(w * tech[u.kind].w),
        Math.ceil(h * tech[u.kind].h),
      );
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
