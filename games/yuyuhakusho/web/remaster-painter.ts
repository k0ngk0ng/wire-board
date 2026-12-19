import { planeLength, type Sheet } from "./remaster-assets";
import type { RuntimeView } from "./wasm";
import type { GameOptions, NetworkView } from "./types";
import { yomiSeal, yomiSprite } from "./yomi";
import { characters } from "./labels";

const count = 320 * 224;
const color = (n: number) => {
  const r = (n & 7) * 2,
    g = ((n >> 3) & 7) * 2,
    b = ((n >> 6) & 7) * 2;
  return [
    r * 16 + (r >> 3) * 8 + (r >> 1),
    g * 16 + (g >> 2) * 4 + (g >> 2),
    b * 16 + (b >> 3) * 8 + (b >> 1),
  ];
};
const rgb = Array.from({ length: 512 }, (_, i) => color(i));
const clamp = (v: number) => Math.max(0, Math.min(255, v));
function surface(w: number, h: number) {
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw Error("无法创建重制版图层");
  return ctx;
}

type Cut = { sheet: Sheet; key: string };
const keyFor = (
  id: number,
  param: number,
  bank: number,
  hero: string | undefined,
) => {
  if (id === 0xffffff) return "S10-F" + param;
  let key =
    (hero ?? id.toString(16).toUpperCase()) +
    "-" +
    String(param).padStart(3, "0");
  if (id === 0x27f618 && param >= 16 && param <= 22)
    key += "-" + (bank & 2047).toString(16).toUpperCase().padStart(3, "0");
  return key;
};
export function remasterPainter(
  canvas: HTMLCanvasElement,
  options: GameOptions,
  sheets: Map<string, Sheet>,
) {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw Error("浏览器无法显示重制版");
  canvas.width = 1280;
  canvas.height = 896;
  const stamp = new Map<string, Cut>();
  const heroes = new Map<number, string>();
  const arena = sheets.get("arena-" + options.arena)!;
  const source = surface(1024, 1024);
  source.drawImage(arena.bitmap, 0, 0);
  const art = source.getImageData(0, 0, 1024, 1024).data;
  const words = new Uint32Array(art.buffer);
  source.canvas.width = 1;
  const back = surface(640, 448);
  const display = back.createImageData(640, 448);
  const flat = new Uint32Array(display.data.buffer);
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  const shade = surface(288, 72);
  shade.scale(1, 0.25);
  const fade = shade.createRadialGradient(144, 144, 0, 144, 144, 144);
  fade.addColorStop(0, "#00000078");
  fade.addColorStop(0.25, "#00000065");
  fade.addColorStop(0.5, "#00000038");
  fade.addColorStop(0.75, "#00000010");
  fade.addColorStop(1, "#00000000");
  shade.fillStyle = fade;
  shade.fillRect(0, 0, 288, 288);
  const drawShadows = (meta: Uint16Array, view: RuntimeView) => {
    const ground = new Int16Array(
      meta.buffer,
      meta.byteOffset + meta.byteLength - 32,
      16,
    );
    for (const player of view.players) {
      if (!player.active) continue;
      const i = player.slot * 4;
      const depth = ground[i + 3];
      if (!depth) continue;
      const x = ground[i] * 4;
      const y = ground[i + 1] * 4;
      const lift = ground[i + 2];
      const width = Math.round((shade.canvas.width * depth) / 256);
      const height = Math.round((shade.canvas.height * depth) / 256);
      ctx.globalAlpha = 1 / (1 + lift / 94);
      ctx.drawImage(shade.canvas, x - width / 2, y - height / 2, width, height);
    }
    ctx.globalAlpha = 1;
  };
  for (const [name, sheet] of sheets) {
    if (name.startsWith("fighter-"))
      heroes.set(sheet.graphics, "C" + name.slice(8).padStart(2, "0"));
    for (const key of Object.keys(sheet.frames)) stamp.set(key, { sheet, key });
  }
  const draw = (
    cut: Cut,
    x: number,
    y: number,
    depth: number,
    attr: number,
  ) => {
    const { sheet, key } = cut;
    const [sx, sy, sw, sh, ox, oy, w, h] = sheet.frames[key];
    const scale = depth / 256;
    ctx.setTransform(
      attr & 2048 ? -4 : 4,
      0,
      0,
      attr & 4096 ? -4 : 4,
      x * 4,
      y * 4,
    );
    ctx.drawImage(
      sheet.bitmap,
      sx,
      sy,
      sw,
      sh,
      (ox + w / 2) * scale - w / 2,
      (oy + h / 2) * scale - h / 2,
      w,
      h,
    );
  };
  const drawHud = (view: RuntimeView, auth: NetworkView) => {
    const n = auth.options.characters.length;
    if (!view.players.some((p) => p.active) || view.completed) return;
    const box = (x: number, y: number, w: number, h: number, c: string) => {
      ctx.fillStyle = c;
      ctx.fillRect(x, y, w, h);
    };
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    const pulse = reducedMotion.matches
      ? 1
      : 0.6 - 0.4 * Math.cos(((view.logic_frame & 63) * Math.PI) / 32);
    const healthHint = `rgb(255 ${255 - Math.round(112 * pulse)} ${255 - Math.round(196 * pulse)})`;
    const energyHint = `rgb(${255 - Math.round(198 * pulse)} ${255 - Math.round(32 * pulse)} 255)`;
    for (let j = 0; j < n; j++) {
      const player = view.players.find((p) => p.slot === auth.seatSlots[j]);
      if (!player) continue;
      const id = auth.options.characters[j];
      const x =
        4 * (n === 2 ? 40 + j * 144 : n === 3 ? 8 + j * 104 : 8 + j * 80);
      const barX = x + (n === 4 ? 0 : 128);
      if (n !== 4) {
        const pic = stamp.get("P" + String(id).padStart(2, "0"))!;
        const [a, b, c, d] = pic.sheet.frames[pic.key];
        ctx.drawImage(pic.sheet.bitmap, a, b, c, d, x, 64, 128, 128);
      }
      const bar = (y: number, val: number, hot: string, cold: string) => {
        box(barX, y, 234, 27, "#0a0b18");
        box(barX + 3, y + 3, 228, 21, cold);
        box(
          barX + 3,
          y + 3,
          Math.round((228 * Math.min(223, Math.max(0, val))) / 223),
          21,
          hot,
        );
        box(barX + 3, y + 3, 228, 3, "#ffffff70");
      };
      bar(66, player.health, "#ffee43", "#d30f21");
      bar(97, player.energy, "#61e1fb", "#292a64");
      ctx.lineJoin = "round";
      ctx.textBaseline = "top";
      ctx.lineWidth = 6;
      const alive = player.active && player.health > 0;
      for (const [text, dx, dy, c, font, max] of [
        [
          auth.inputs[j].automated ? "CP" : j + 1 + "P",
          0,
          134,
          "#91ffac",
          27,
          53,
        ],
        [characters[id], 62, 137, "#ffffff", 35, 188],
        [
          "体",
          236,
          66,
          alive && player.health < 112 ? healthHint : "#ffffff",
          24,
          27,
        ],
        [
          "霊",
          236,
          97,
          alive && player.energy >= 200 ? energyHint : "#ffffff",
          24,
          27,
        ],
      ] as const) {
        ctx.font = "bold " + font + "px system-ui";
        ctx.strokeStyle = "#10112b";
        ctx.strokeText(text, barX + dx, dy, max);
        ctx.fillStyle = c;
        ctx.fillText(text, barX + dx, dy, max);
      }
    }
  };
  const paint = (
    pixels: Uint8Array,
    plane: Uint8Array,
    view: RuntimeView,
    auth: NetworkView,
  ) => {
    if (plane.byteLength !== planeLength) throw Error("重制版画面数据不完整");
    const meta = new Uint16Array(plane.buffer, plane.byteOffset + count * 5);
    const pal = meta.subarray(896, 960);
    const owners = plane.subarray(count * 4, count * 5);
    const ground = new Int16Array(
      plane.buffer,
      plane.byteOffset + plane.byteLength - 32,
      16,
    );
    const cmds = [];
    const mapped = new Uint8Array(256);
    const visible = new Uint8Array(256);
    const show = view.players.some((p) => p.active) && !view.completed;
    for (let j = 0; j < meta[960]; j++) {
      const start = 962 + j * 10;
      const set = meta[start] + 65536 * meta[start + 1],
        p = meta[start + 2],
        attr = meta[start + 3];
      const code = meta[start + 9];
      const anchor = ((meta[start + 7] - 0x8400) >> 10) * 4;
      const anchored = (code & 0x8000) !== 0;
      const cast = 1800 + anchor;
      const tick = anchored ? meta[cast + 2] : 0;
      const sprite = anchored
        ? yomiSprite(code, p, view.logic_frame, tick)
        : undefined;
      const marks = anchored
        ? yomiSeal(
            code,
            tick,
            (meta[cast] << 16) >> 16,
            (meta[cast + 1] << 16) >> 16,
          )
        : [];
      const key =
        code === 1
          ? "winner11"
          : (sprite?.key ?? keyFor(set, p, attr, heroes.get(set)));
      const x = anchored ? ground[anchor] : (meta[start + 4] << 16) >> 16;
      const y = anchored
        ? ground[anchor + 1] - ground[anchor + 2]
        : (meta[start + 5] << 16) >> 16;
      const cut = stamp.get(key);
      const shadow = set === 0x27f618 && p === 38;
      const hits = set === 0x27f618 && p >= 260 && p <= 290;
      if (cut || shadow || hits) mapped[j + 1] = 1;
      cmds.push({
        cut,
        sprite,
        marks,
        hits,
        p,
        x,
        y,
        depth: meta[start + 6],
        attr,
      });
    }
    const stagePal = arena.palette;
    const tiles = arena.map;
    const original = new Uint32Array(plane.buffer, plane.byteOffset, count);
    const live = new Uint32Array(pixels.buffer, pixels.byteOffset, count);
    let hud = false;
    const clip = new Path2D();
    clip.rect(0, 56, 1280, 776);
    const behindScenery = (layer: number) =>
      (layer & 128) !== 0 && (layer & 127) !== 3;
    for (let y = 0; y < 224; y++) {
      let blocked = -1;
      for (let x = 0; x < 320; x++) {
        const i = y * 320 + x;
        const owner = owners[i];
        if (owner) visible[owner] = 1;
        const layer = plane[4 * i + 3];
        if (behindScenery(layer)) {
          if (blocked < 0) blocked = x;
          if (x === 319 || !behindScenery(plane[4 * i + 7])) {
            clip.rect(blocked * 4, y * 4, (x - blocked + 1) * 4, 4);
            blocked = -1;
          }
        }
        let src = layer & 127;
        const at = y * 1280 + x * 2;
        const unknown = owner !== 0 && !mapped[owner];
        if (src === 3 && show) {
          src = 2;
          hud = true;
        }
        if (unknown || src === 0 || src > 2) {
          const c = (unknown ? live[i] : original[i]) | 0xff000000;
          flat[at] = flat[at + 1] = flat[at + 640] = flat[at + 641] = c;
          continue;
        }
        const line = y * 4 + (src - 1) * 2;
        const col = (meta[line] + x) & 511;
        const row = meta[line + 1] + (src - 1) * 256;
        const pos = row * 512 + col;
        const uv = row * 2048 + col * 2;
        const slot = tiles[pos];
        if ((slot & 15) === 0) {
          const [rr, gg, bb] = rgb[pal[meta[961]]];
          const c = rr | (gg << 8) | (bb << 16) | 0xff000000;
          flat[at] = flat[at + 1] = flat[at + 640] = flat[at + 641] = c;
          continue;
        }
        const ref = slot < 16 ? stagePal[slot] : pal[slot];
        if (pal[slot] === ref) {
          flat[at] = words[uv] | 0xff000000;
          flat[at + 1] = words[uv + 1] | 0xff000000;
          flat[at + 640] = words[uv + 1024] | 0xff000000;
          flat[at + 641] = words[uv + 1025] | 0xff000000;
        } else {
          const curr = rgb[pal[slot]],
            prev = rgb[ref];
          for (let n = 0; n < 4; n++) {
            const offset = 4 * (uv + (n & 1) + (n >> 1) * 1024);
            const a = clamp(art[offset] + curr[0] - prev[0]);
            const b = clamp(art[offset + 1] + curr[1] - prev[1]);
            const c = clamp(art[offset + 2] + curr[2] - prev[2]);
            flat[at + (n & 1) + (n >> 1) * 640] =
              a | (b << 8) | (c << 16) | 0xff000000;
          }
        }
      }
    }
    back.putImageData(display, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(back.canvas, 0, 0, 1280, 896);
    ctx.save();
    ctx.clip(clip, "evenodd");
    if (show) drawShadows(meta, view);
    for (let j = cmds.length - 1; j >= 0; j--) {
      if (!visible[j + 1]) continue;
      const c = cmds[j];
      if (c.cut && c.sprite) {
        const facing = c.attr & 2048 ? -1 : 1;
        const scale = (4 * c.depth) / 256;
        const [sx, sy, sw, sh, ox, oy, w, h] = c.cut.sheet.frames[c.cut.key];
        ctx.setTransform(facing * scale, 0, 0, scale, c.x * 4, c.y * 4);
        ctx.drawImage(c.cut.sheet.bitmap, sx, sy, sw, sh, ox, oy, w, h);
        ctx.globalCompositeOperation = "screen";
        for (const effect of c.sprite.effects) {
          const [ax, ay, aw, ah] = c.cut.sheet.frames[effect.frame];
          ctx.globalAlpha = effect.alpha;
          ctx.drawImage(
            c.cut.sheet.bitmap,
            ax,
            ay,
            aw,
            ah,
            effect.x - effect.width / 2,
            effect.y - effect.height / 2,
            effect.width,
            effect.height,
          );
        }
        ctx.globalAlpha = 1;
        ctx.globalCompositeOperation = "source-over";
      } else if (c.cut) draw(c.cut, c.x, c.y, c.depth, c.attr);
      else if (c.hits) {
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.font = "italic bold 29px system-ui";
        ctx.textBaseline = "middle";
        ctx.lineWidth = 6;
        ctx.strokeStyle = "#000";
        ctx.fillStyle = "#fffa86";
        const label = (c.p === 290 ? "16+" : String(c.p / 2 - 129)) + " HIT";
        ctx.strokeText(label, c.x * 4 - 46, c.y * 4);
        ctx.fillText(label, c.x * 4 - 46, c.y * 4);
      }
    }
    ctx.setTransform(4, 0, 0, 4, 0, 0);
    ctx.globalCompositeOperation = "screen";
    for (const c of cmds) {
      if (!c.cut) continue;
      for (const mark of c.marks) {
        const [ax, ay, aw, ah] = c.cut.sheet.frames[mark.frame];
        ctx.globalAlpha = mark.alpha;
        ctx.drawImage(
          c.cut.sheet.bitmap,
          ax,
          ay,
          aw,
          ah,
          mark.x - mark.width / 2,
          mark.y - mark.height / 2,
          mark.width,
          mark.height,
        );
      }
    }
    ctx.restore();
    if (hud) drawHud(view, auth);
  };
  return {
    paint,
    dispose: () => {
      sheets.forEach((s) => s.bitmap.close());
      sheets.clear();
    },
  };
}
