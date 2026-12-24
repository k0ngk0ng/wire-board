import { build } from "../../../web/node_modules/esbuild/lib/main.js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const { chromium } = await import(
  process.env.PLAYWRIGHT_CORE ??
    resolve(
      ".local/tools/rea/7.2.0/node_modules/rea-agents/node_modules/playwright-core/index.mjs",
    )
);
const out = resolve(".local/dune2/parity/evidence/service/terrain");
mkdirSync(out, { recursive: true });
const { outputFiles } = await build({
  stdin: {
    contents: 'export * from "./field";export {battleAssets} from "./Board";',
    resolveDir: resolve("games/dune2/web"),
  },
  loader: { ".css": "empty" },
  nodePaths: [resolve("web/node_modules")],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "dune",
});
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  headless: true,
});
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: outputFiles[0].text });
  const asset = (file) =>
    "data:image/" +
    file.split(".").at(-1) +
    ";base64," +
    readFileSync(resolve("games/dune2/assets/public/dune2", file)).toString(
      "base64",
    );
  const original = JSON.parse(
    readFileSync(".local/dune2/parity/evidence/original.json"),
  );
  const results = [];
  for (const [id, x, y] of [
    [8, 27, 44],
    [17, 15, 26],
    [27, 39, 43],
  ]) {
    const map = "arrakis" + id;
    const { terrain } = Object.values(original.starts).find((s) => s.id === id);
    const { frames, ...record } = await page.evaluate(
      async ({ map, x, y, terrain, files }) => {
        const assets = dune.battleAssets({
          options: { map, edition: "remastered" },
        });
        const load = async (src) => {
          const img = new Image();
          img.src = src;
          await img.decode();
          return img;
        };
        const [atlas, ui, fx, raw] = await Promise.all(files.map(load));
        const hasMap = assets.includes("/dune2/" + map + ".png");
        const canvas = document.createElement("canvas");
        canvas.width = 1280;
        canvas.height = 896;
        document.body.replaceChildren(canvas);
        const g = canvas.getContext("2d", { willReadFrequently: true });
        const field = new dune.Battlefield(
          canvas,
          ui,
          atlas,
          4,
          fx,
          hasMap ? raw : undefined,
        );
        const ref = document.createElement("canvas");
        ref.width = ref.height = 2048;
        const r = ref.getContext("2d", { willReadFrequently: true });
        r.drawImage(raw, 0, 0);
        const pixels = new Uint32Array(
          r.getImageData(0, 0, 2048, 2048).data.buffer,
        );
        const sight = btoa("\xff".repeat(512));
        const state = {
          actor: 0,
          selection: [],
          menu: [],
          placement: "",
          radar: false,
          pointer: { x: -50, y: -50 },
        };
        const spice = {};
        for (let i = 0; i < terrain.length; i++) {
          if (terrain[i] === "l") spice[i] = 300;
          if (terrain[i] === "h") spice[i] = 600;
        }
        let data = {
          map,
          players: [{ color: 0, credits: 0, home: { x, y } }],
          units: [],
          terrain,
          spice,
          sight,
          known: sight,
          base: {},
          effects: [],
          tick: 0,
        };
        const draw = (cx, cy) => {
          field.camera.x = cx;
          field.camera.y = cy;
          if (!field.animate(data, state, 0)) throw Error("map failed");
        };
        draw(x, y);
        draw(x + 0.5, y + 0.5);
        const crop = (c, x, y, w, h) => {
          const el = document.createElement("canvas");
          el.width = 640;
          el.height = 512;
          const ctx = el.getContext("2d");
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(c, x, y, w, h, 0, 0, 640, 512);
          return el.toDataURL().split(",")[1];
        };
        const frames = {
          original: crop(ref, x * 32 - 64, y * 32 - 48, 160, 128),
          render: crop(canvas, 320, 192, 640, 512),
        };
        const counts = {};
        let changed = 0,
          miss = 0,
          compared = 0;
        const seen = new Set();
        for (let row = 0; row < 64; row += 7)
          for (let col = 0; col < 64; col += 10) {
            const a = Math.min(54, col),
              b = Math.min(57, row);
            draw(a + 5, b + 3.5);
            const view = new Uint32Array(
              g.getImageData(0, 0, 1280, 896).data.buffer,
            );
            for (let j = 0; j < 7; j++)
              for (let i = 0; i < 10; i++) {
                const n = (b + j) * 64 + a + i;
                if (seen.has(n)) continue;
                seen.add(n);
                counts[terrain[n]] = (counts[terrain[n]] ?? 0) + 1;
                for (let dy = 0; dy < 32; dy++)
                  for (let dx = 0; dx < 32; dx++) {
                    const sy = j * 32 + dy,
                      sx = i * 32 + dx;
                    if (sx >= 292 && sy >= 13 && sy <= 28) continue;
                    const offset = 4 * (sy * 1280 + sx);
                    const expected = pixels[(b * 32 + sy) * 2048 + a * 32 + sx];
                    if (view[offset + 1281] !== expected) miss++;
                    if (view[offset] !== view[offset + 1281]) changed++;
                    compared++;
                  }
              }
          }
        const n = terrain
          .split("")
          .findIndex(
            (k, i) =>
              k === "h" &&
              i % 64 >= 5 &&
              i % 64 < 59 &&
              Math.floor(i / 64) >= 4 &&
              Math.floor(i / 64) < 60,
          );
        const stages = [];
        for (const quantity of [600, 300, 0, -1]) {
          data = {
            ...data,
            tick: data.tick + 1,
            sight: quantity < 0 ? btoa("\0".repeat(512)) : sight,
            known: quantity < 0 ? btoa("\0".repeat(512)) : sight,
            spice: { ...spice, [n]: Math.max(0, quantity) },
          };
          draw((n % 64) + 0.5, Math.floor(n / 64) + 0.5);
          const red = new Uint32Array(
            g.getImageData(576, 384, 128, 128).data.buffer,
          );
          let minerals = 0,
            black = 0;
          for (const px of red) {
            if ((px & 255) >= 172 && ((px >> 16) & 255) === 0) minerals++;
            if (px === 0xff000000) black++;
          }
          stages.push({ minerals, black });
        }
        return {
          map,
          x,
          y,
          frames,
          hasMap,
          compared,
          changed,
          miss,
          tiles: seen.size,
          counts,
          stages,
        };
      },
      {
        map,
        x,
        y,
        terrain,
        files: [
          asset("remastered/atlas.webp"),
          asset("remastered/console.webp"),
          asset("effects.png"),
          asset(map + ".png"),
        ],
      },
    );
    for (const [name, content] of Object.entries(frames))
      writeFileSync(
        resolve(
          out,
          map +
            "-" +
            (name === "render" && !record.hasMap ? "before" : name) +
            ".png",
        ),
        Buffer.from(content, "base64"),
      );
    results.push(record);
    console.log(JSON.stringify(record));
  }
  writeFileSync(
    resolve(out, results[0].hasMap ? "terrain.json" : "before.json"),
    JSON.stringify(results, null, 2),
  );
  for (const r of results) {
    assert(r.hasMap);
    assert.equal(r.tiles, 4096);
    assert.equal(r.miss, 0);
    assert(r.changed > 0);
    const [rich, low, empty, fog] = r.stages;
    assert(
      rich.minerals > low.minerals &&
        low.minerals > empty.minerals &&
        empty.minerals === 0,
    );
    assert.equal(fog.black, 128 * 128);
  }
} finally {
  await browser.close();
}
