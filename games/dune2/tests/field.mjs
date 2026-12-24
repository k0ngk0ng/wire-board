import assert from "node:assert/strict";
import { build } from "../../../web/node_modules/esbuild/lib/main.js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
const dir = resolve(".local/dune2/parity/evidence");
const samples = resolve(dir, "md");
const dest = resolve(dir, "controls/openings");
mkdirSync(dest, { recursive: true });
const { chromium } = await import(
  process.env.PLAYWRIGHT_CORE ??
    resolve(
      ".local/tools/rea/7.2.0/node_modules/rea-agents/node_modules/playwright-core/index.mjs",
    )
);
const bundle = await build({
  stdin: {
    contents:
      'export * from "./field";export * from "./state";export * from "./effects"',
    resolveDir: resolve("games/dune2/web"),
  },
  bundle: true,
  write: false,
  format: "iife",
  globalName: "dune",
});
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME,
});
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const original = JSON.parse(readFileSync(resolve(dir, "original.json")));
  const resources = {};
  for (const file of [
    "atlas",
    "console",
    "effects",
    "arrakis8",
    "arrakis17",
    "arrakis27",
  ])
    resources[file] =
      "data:image/png;base64," +
      readFileSync(
        resolve("games/dune2/assets/public/dune2", file + ".png"),
      ).toString("base64");
  const series = JSON.parse(readFileSync(resolve(samples, "openings.json")));
  for (const [k, r] of Object.entries(series)) {
    assert.equal(r.frames.length, 180);
    resources[k + "-still"] =
      "data:image/png;base64," +
      readFileSync(resolve(dir, k + ".png")).toString("base64");
    resources[k + "-reference"] =
      "data:image/png;base64," +
      readFileSync(resolve(samples, k + "-source.png")).toString("base64");
  }
  const checks = await page.evaluate(
    async ({ cases, resources, series }) => {
      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = 224;
      document.body.append(canvas);
      const g = canvas.getContext("2d", { willReadFrequently: true });
      const images = {};
      for (const [key, url] of Object.entries(resources)) {
        const image = new Image();
        image.src = url;
        await image.decode();
        images[key] = image;
      }
      const all = [];

      for (const [name, row] of Object.entries(cases)) {
        const [x, y] = row.position;
        const map = "arrakis" + row.id;
        const yard = { id: 1, owner: 0, x, y, kind: "yard", hp: 800 };
        const units = [
          yard,
          ...row.actors.map((unit, i) => ({
            ...unit,
            hp: dune.tech[unit.kind].hp,
            id: i + 2,
            owner: 0,
          })),
        ];
        const field = new dune.Battlefield(
          canvas,
          images.console,
          images.atlas,
          1,
          images.effects,
          images[map],
        );
        const view = {
          tick: 0,
          map,
          players: [
            {
              home: { x, y },
              color: "AHO".indexOf(name[0]),
              credits: row.money,
              power: 0,
              used: 0,
            },
          ],
          units,
          sight: row.explored,
          known: row.explored,
          terrain: row.terrain,
          base: {},
          effects: [],
          spice: {},
        };
        for (let i = 0; i < view.terrain.length; i++) {
          if (view.terrain[i] === "l") view.spice[i] = 300;
          if (view.terrain[i] === "h") view.spice[i] = 600;
        }
        const controls = {
          selection: row.selected ? [1] : [],
          actor: 0,
          menu: [],
          preferred: "slab",
          radar: true,
          current: 0,
          point: null,
          pointer: null,
          box: null,
          mark: null,
          mode: "",
          placement: "",
          panel: null,
        };
        const frame = Array.from({ length: 704 }, (_, i) => i).find(
          (i) =>
            Math.floor(i / 8) % 8 === row.lamp &&
            (!row.selected || row.bracket === (Math.floor(i / 11) % 2 === 0)),
        );
        field.animate(
          view,
          controls,
          ((frame + 0.5) * 1000) / 49.7014591857706,
        );
        const screen = canvas.toDataURL().split(",")[1];
        const frames = series[name].frames;
        const ref = document.createElement("canvas");
        const source = images[name + "-reference"];
        ref.width = source.width;
        ref.height = source.height;
        const r = ref.getContext("2d");
        r.drawImage(source, 0, 0);
        const expectedHealth = (pixels) => {
          for (const unit of row.actors) {
            const left = 125 + (unit.x - x) * 32;
            const top = 84 + (unit.y - y) * 32;
            for (let i = 0; i < 24; i++)
              for (let j = 0; j < 4; j++) {
                const col = left + i,
                  line = top + j;
                if (
                  col < 0 ||
                  col >= 320 ||
                  line < 0 ||
                  line >= 224 ||
                  (col >= 240 && col < 304 && line >= 144 && line < 208)
                )
                  continue;
                pixels.set(
                  i > 0 && i < 23 && j > 0 && j < 3
                    ? [0, 238, 0, 255]
                    : [16, 12, 11, 255],
                  4 * (line * 320 + col),
                );
              }
          }
          return pixels;
        };
        const references = Array.from(
          { length: ref.height / 224 },
          (_, i) => r.getImageData(0, i * 224, 320, 224).data,
        );
        const expectedFrames = references.map((r) => expectedHealth(r.slice()));
        const sequence = [],
          cartridge = [];
        const sampleReference = await (async () => {
          const image = new Image();
          image.src = resources[name + "-still"];
          await image.decode();
          const surface = document.createElement("canvas");
          surface.width = 320;
          surface.height = 224;
          const g = surface.getContext("2d");
          g.drawImage(image, 0, 0);
          const pixels = g.getImageData(0, 0, 320, 224);
          expectedHealth(pixels.data);
          g.putImageData(pixels, 0, 0);
          return surface.toDataURL();
        })();
        const offsets = [0, 4, 1, 5, 2, 6, 3, 7];
        for (const snap of frames) {
          const actors = view.units.map((u, i) =>
            i
              ? {
                  ...u,
                  face: offsets[((snap.headings[i - 1][0] + 16) >> 5) % 8],
                  turret: offsets[((snap.headings[i - 1][1] + 16) >> 5) % 8],
                }
              : u,
          );
          const sample = {
            ...view,
            units: actors,
            players: [{ ...view.players[0], credits: snap.credits }],
          };
          const phase = Array.from({ length: 704 }, (_, i) => i).find(
            (i) =>
              Math.floor(i / 8) % 8 === snap.lamp &&
              (!row.selected ||
                snap.bracket === (Math.floor(i / 11) % 2 === 0)),
          );
          field.animate(
            sample,
            controls,
            ((phase + 0.5) * 1000) / 49.7014591857706,
          );
          const actual = g.getImageData(0, 0, 320, 224).data;
          const expected = expectedFrames[snap.reference],
            original = references[snap.reference];
          let difference = 0,
            raw = 0;
          for (let j = 0; j < actual.length; j += 4) {
            if (
              actual[j] !== original[j] ||
              actual[j + 1] !== original[j + 1] ||
              actual[j + 2] !== original[j + 2] ||
              actual[j + 3] !== original[j + 3]
            )
              raw++;
            if (
              actual[j] !== expected[j] ||
              actual[j + 1] !== expected[j + 1] ||
              actual[j + 2] !== expected[j + 2] ||
              actual[j + 3] !== expected[j + 3]
            )
              difference++;
          }
          sequence.push(difference);
          cartridge.push(raw);
        }
        all.push({ name, screen, sequence, cartridge, sampleReference });
      }
      return all;
    },
    { cases: original.starts, resources, series },
  );
  const result = [];
  const motion = checks.map(({ name, sequence, cartridge }) => ({
    rawCartridgeMismatch: cartridge.reduce((a, b) => a + b, 0),
    addedLayer: "friendly health bars",
    name,
    frames: sequence.length,
    compared: sequence.length * 320 * 224,
    mismatch: sequence.reduce((a, b) => a + b, 0),
    differences: sequence,
  }));
  writeFileSync(
    resolve(dest, "openings-result.json"),
    JSON.stringify(motion, null, 2),
  );
  console.log(
    "motion",
    motion.map(({ name, frames, mismatch }) => [name, frames, mismatch]),
  );
  for (const { name, screen, sampleReference } of checks) {
    writeFileSync(
      resolve(dest, name + "-board.png"),
      Buffer.from(screen, "base64"),
    );
    const ref = sampleReference;
    const stats = await page.evaluate(
      async ({ ref, screen }) => {
        const canvas = document.createElement("canvas");
        canvas.width = 320;
        canvas.height = 224;
        const g = canvas.getContext("2d", { willReadFrequently: true });
        async function pixels(src) {
          const img = new Image();
          img.src = src;
          await img.decode();
          g.drawImage(img, 0, 0);
          return g.getImageData(0, 0, 320, 224);
        }
        const md = await pixels(ref);
        const copy = await pixels("data:image/png;base64," + screen);
        const diff = new ImageData(320, 224);
        let mismatch = 0;
        const blocks = {};
        for (let n = 0; n < 320 * 224; n++) {
          const i = n * 4;
          const wrong =
            md.data[i] !== copy.data[i] ||
            md.data[i + 1] !== copy.data[i + 1] ||
            md.data[i + 2] !== copy.data[i + 2] ||
            md.data[i + 3] !== copy.data[i + 3];
          diff.data[i + 3] = 255;
          if (!wrong) continue;
          mismatch++;
          const zone =
            Math.floor(((n % 320) - 121) / 32) +
            "," +
            Math.floor((Math.floor(n / 320) - 89) / 32);
          blocks[zone] = (blocks[zone] ?? 0) + 1;
          diff.data.set([255, 91, 54], i);
        }
        g.putImageData(diff, 0, 0);
        return {
          compared: 320 * 224,
          mismatch,
          blocks,
          png: canvas.toDataURL().split(",")[1],
        };
      },
      { ref, screen },
    );
    writeFileSync(
      resolve(dest, name + "-difference.png"),
      Buffer.from(stats.png, "base64"),
    );
    delete stats.png;
    result.push({ name, ...stats });
    console.log(name, stats.mismatch, stats.blocks);
  }
  writeFileSync(
    resolve(dest, "field.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  assert.equal(result.length, 6);
  assert(motion.every((r) => r.mismatch === 0));
  assert.equal(
    result.reduce((n, s) => n + s.mismatch, 0),
    0,
  );
} finally {
  await browser.close();
}
