import { planeLength, type Sheet } from "./remaster-assets";
import type { RuntimeView } from "./wasm";
import type { GameOptions, NetworkView } from "./types";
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
  if (!ctx) throw Error("无法创建重置版图层");
  return ctx;
}

type Cut = { sheet: Sheet; key: string; fighter: boolean };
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
function makeTints(source: number[], target: number[]) {
  const swatches = source
    .map((n, i) => ({ old: rgb[n], next: rgb[target[i]] }))
    .slice(1);
  const offsets = new Int16Array(32768 * 4);
  return (pixels: Uint8ClampedArray) => {
    for (let k = 0; k < pixels.length; k += 4) {
      if (!pixels[k + 3]) continue;
      const r = (pixels[k] & 248) + 4,
        g = (pixels[k + 1] & 248) + 4,
        b = (pixels[k + 2] & 248) + 4;
      const key = 4 * (((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3));
      if (!offsets[key + 3]) {
        let red = 0,
          green = 0,
          blue = 0,
          total = 0;
        for (const { old, next } of swatches) {
          const distance =
            (r - old[0]) ** 2 + (g - old[1]) ** 2 + (b - old[2]) ** 2;
          const weight = 1 / (distance + 256) ** 2;
          red += weight * (next[0] - old[0]);
          green += weight * (next[1] - old[1]);
          blue += weight * (next[2] - old[2]);
          total += weight;
        }
        offsets[key] = Math.round(red / total);
        offsets[key + 1] = Math.round(green / total);
        offsets[key + 2] = Math.round(blue / total);
        offsets[key + 3] = 1;
      }
      for (let ch = 0; ch < 3; ch++) pixels[k + ch] += offsets[key + ch];
    }
  };
}
export function remasterPainter(
  canvas: HTMLCanvasElement,
  options: GameOptions,
  sheets: Map<string, Sheet>,
) {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw Error("浏览器无法显示重置版");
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
  const tinted = new Map<string, HTMLCanvasElement>();
  const tones = new Map<string, ReturnType<typeof makeTints>>();
  for (const [name, sheet] of sheets) {
    const fighter = name.startsWith("fighter-");
    if (fighter)
      heroes.set(sheet.graphics, "C" + name.slice(8).padStart(2, "0"));
    for (const key of Object.keys(sheet.frames))
      stamp.set(key, { sheet, key, fighter });
  }
  const draw = (
    cut: Cut,
    x: number,
    y: number,
    depth: number,
    attr: number,
    palette: Uint16Array,
    bank: number,
  ) => {
    const { sheet, key, fighter } = cut;
    const [sx, sy, sw, sh, ox, oy, w, h] = sheet.frames[key];
    let tile: CanvasImageSource = sheet.bitmap;
    if (fighter && bank && sheet.palette.length) {
      const target = palette.subarray(bank * 16, bank * 16 + 16);
      if (sheet.palette.some((c, i) => i >= 6 && target[i] !== c)) {
        const id = sheet.graphics + "/" + target.join(".");
        const cacheKey = key + "/" + id;
        let cached = tinted.get(cacheKey);
        if (!cached) {
          const t = surface(sw, sh);
          t.drawImage(sheet.bitmap, sx, sy, sw, sh, 0, 0, sw, sh);
          const px = t.getImageData(0, 0, sw, sh);
          let apply = tones.get(id);
          if (!apply) {
            apply = makeTints(sheet.palette, Array.from(target));
            if (tones.size >= 12) tones.clear();
            tones.set(id, apply);
          }
          apply(px.data);
          t.putImageData(px, 0, 0);
          cached = t.canvas;
          if (tinted.size >= 96) tinted.delete(tinted.keys().next().value!);
          tinted.set(cacheKey, cached);
        }
        tile = cached;
      }
    }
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
      tile,
      tile === sheet.bitmap ? sx : 0,
      tile === sheet.bitmap ? sy : 0,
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
        ["体", 236, 66, "#ffffff", 24, 27],
        ["霊", 236, 97, "#ffffff", 24, 27],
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
    if (plane.byteLength !== planeLength) throw Error("重置版画面数据不完整");
    const meta = new Uint16Array(plane.buffer, plane.byteOffset + count * 5);
    const pal = meta.subarray(896, 960);
    const owners = plane.subarray(count * 4, count * 5);
    const cmds = [];
    const mapped = new Uint8Array(256);
    const visible = new Uint8Array(256);
    const show = view.players.some((p) => p.active) && !view.completed;
    for (let j = 0; j < meta[960]; j++) {
      const start = 962 + j * 10;
      const set = meta[start] + 65536 * meta[start + 1],
        p = meta[start + 2],
        attr = meta[start + 3];
      const key = keyFor(set, p, attr, heroes.get(set));
      const x = (meta[start + 4] << 16) >> 16,
        y = (meta[start + 5] << 16) >> 16;
      const cut = stamp.get(key);
      const shadow = set === 0x27f618 && p === 38;
      const hits = set === 0x27f618 && p >= 260 && p <= 290;
      if (cut || shadow || hits) mapped[j + 1] = 1;
      cmds.push({
        cut,
        shadow,
        hits,
        p,
        x,
        y,
        depth: meta[start + 6],
        attr,
        bank: meta[start + 8],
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
    for (let j = cmds.length - 1; j >= 0; j--) {
      if (!visible[j + 1]) continue;
      const c = cmds[j];
      if (c.cut) draw(c.cut, c.x, c.y, c.depth, c.attr, pal, c.bank);
      else if (c.shadow) {
        ctx.setTransform(4, 0, 0, 4, 0, 0);
        ctx.beginPath();
        ctx.ellipse(c.x, c.y, 24, 7, 0, 0, 2 * Math.PI);
        ctx.fillStyle = "#000";
        ctx.fill();
      } else if (c.hits) {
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
    ctx.restore();
    if (hud) drawHud(view, auth);
  };
  return {
    paint,
    dispose: () => {
      tinted.clear();
      tones.clear();
      sheets.forEach((s) => s.bitmap.close());
      sheets.clear();
    },
  };
}
