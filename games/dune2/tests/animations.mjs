import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { build } from "../../../web/node_modules/esbuild/lib/main.js";
const dir = resolve(".local/dune2/parity/evidence/md");
mkdirSync(dir, { recursive: true });
const { chromium } = await import(
  process.env.PLAYWRIGHT_CORE ??
    resolve(
      ".local/tools/rea/7.2.0/node_modules/rea-agents/node_modules/playwright-core/index.mjs",
    )
);
const engine = await build({
  entryPoints: ["games/dune2/web/effects.ts"],
  format: "iife",
  globalName: "fx",
  bundle: true,
  write: false,
});
const source = (f) =>
  "data:image/png;base64," + readFileSync(f).toString("base64");
const samples = JSON.parse(readFileSync(resolve(dir, "sprites.json")));
assert.deepEqual(Object.keys(samples).sort(), [
  "bay",
  "bullet",
  "dust",
  "heavy",
  "hit",
  "rocket",
]);
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME,
});
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: engine.outputFiles[0].text });
  const rows = await page.evaluate(
    async ({ samples, assets, reference }) => {
      async function load(src) {
        const im = new Image();
        im.src = src;
        await im.decode();
        return im;
      }
      const sheet = await load(assets),
        rom = await load(reference);
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = 64;
      document.body.append(canvas);
      const g = canvas.getContext("2d", { willReadFrequently: true });
      g.imageSmoothingEnabled = false;
      const outputs = [];
      for (const [name, items] of Object.entries(samples)) {
        for (const s of items) {
          g.clearRect(0, 0, 64, 64);
          const t = 32;
          if (name === "dust")
            fx.scoop(
              g,
              sheet,
              32,
              32,
              7,
              t,
              ((s.phase * 10 + 1) * 1000) / 49.7014591857706,
              false,
            );
          else if (name === "bay")
            fx.refinery(
              g,
              sheet,
              { mode: "return" },
              -48,
              0,
              t,
              ((s.phase * 40 + 1) * 1000) / 49.7014591857706,
              false,
            );
          else {
            const flight = name === "bullet" || name === "rocket";
            const item = {
              kind: flight
                ? name === "rocket"
                  ? "launcher"
                  : "siege"
                : name === "heavy"
                  ? "explosion"
                  : "impact",
              id: 1,
              x: 3.5,
              y: name === "rocket" ? 3.5 : 0.5,
              to: { x: -2.5, y: name === "rocket" ? -2.5 : 0.5 },
              owner: 0,
              tick: 1,
              flight: flight ? 8 : 0,
            };
            if (!flight) item.to = { x: 0.5, y: 0.5 };
            const v = fx.visual(item, 0, 1);
            const age = flight
              ? 640
              : ((s.phase * 10 + 1) * 1000) / 49.7014591857706;
            fx.drawEffects(
              g,
              sheet,
              [v],
              age,
              t,
              (x) => Math.round(x * 32),
              (x) => Math.round(x * 32),
              false,
            );
          }
          const actual = g.getImageData(0, 0, 64, 64).data;
          g.clearRect(0, 0, 64, 64);
          g.drawImage(rom, 0, s.line * 64, 64, 64, 0, 0, 64, 64);
          const expected = g.getImageData(0, 0, 64, 64).data;
          let mismatch = 0,
            ink = 0;
          for (let n = 0; n < actual.length; n += 4) {
            if (expected[n + 3]) ink++;
            if (
              actual[n] !== expected[n] ||
              actual[n + 1] !== expected[n + 1] ||
              actual[n + 2] !== expected[n + 2] ||
              actual[n + 3] !== expected[n + 3]
            )
              mismatch++;
          }
          outputs.push({
            name,
            phase: s.phase,
            frame: s.frame,
            ink,
            mismatch,
            compared: 4096,
          });
        }
      }
      return outputs;
    },
    {
      samples,
      assets: source("games/dune2/assets/public/dune2/effects.png"),
      reference: source(resolve(dir, "sprites.png")),
    },
  );
  writeFileSync(
    resolve(dir, "animated-pixels.json"),
    JSON.stringify(rows, null, 2),
  );
  assert.equal(rows.length, 16);
  console.log(rows.map((s) => [s.name, s.phase, s.mismatch]));
  assert(rows.every((s) => s.mismatch === 0 && s.ink > 0));
  const locations = await page.evaluate(async (src) => {
    const image = new Image();
    image.src = src;
    await image.decode();
    const g = document.createElement("canvas").getContext("2d");
    const draws = [];
    g.drawImage = (_, sx, sy, sw, sh, x, y, w, h) => {
      const id = sy / 2 + sx / 32;
      if ([153, 174, 183, 188].includes(id))
        draws.push([id, Math.round(x + w / 2), Math.round(y + h / 2)]);
    };
    const result = [];
    for (const hd of [false, true]) {
      for (const [kind, line, flight, age] of [
        ["siege", [4351, 4192, 5342, 4192], 4, 0],
        ["siege", [4351, 4192, 5342, 4192], 4, 320],
        ["rocket", [4351, 4192, 5342, 4192], 4, 320],
        ["explosion", [5358, 4192], 0, 0],
      ]) {
        const item = {
          kind,
          line,
          flight,
          id: 1,
          tick: 1,
          x: 16,
          y: 16,
          to: { x: 20, y: 16 },
          ammo: 23,
        };
        const pixel = (x) => Math.round((x - 16) * 32);
        fx.drawEffects(
          g,
          image,
          [fx.visual(item, 0, 1)],
          age,
          32,
          pixel,
          pixel,
          hd,
        );
        result.push(draws.splice(0));
      }
    }
    return result;
  }, source("games/dune2/assets/public/dune2/effects.png"));
  writeFileSync(resolve(dir, "shot-positions.json"), JSON.stringify(locations));
  for (const offset of [0, 4]) {
    assert.deepEqual(
      locations[offset].find(([id]) => id === 153),
      [153, 32, 12],
    );
    assert.deepEqual(locations[offset + 1], [[174, 94, 12]]);
    assert.deepEqual(locations[offset + 2], [[174, 94, 12]]);
    assert.deepEqual(locations[offset + 3], [[offset ? 188 : 183, 158, 12]]);
  }
  const cases = JSON.parse(
    readFileSync(resolve(dir, "../rules/original.json")),
  ).duels;
  const events = JSON.parse(readFileSync(resolve(dir, "../rules/events.json")));
  assert.equal(events.length, cases.length);
  const tracked = await page.evaluate(
    async ({ events, cases, src }) => {
      const sheet = new Image();
      sheet.src = src;
      await sheet.decode();
      const g = document.createElement("canvas").getContext("2d");
      const rows = [];
      let current;
      g.drawImage = (_, sx, sy, sw, sh, x, y, w, h) => {
        const id = sy / 2 + sx / 32;
        if (id !== 174 && !(id >= 263 && id < 283) && !(id >= 159 && id < 162))
          return;
        const pixel = g
          .getTransform()
          .transformPoint({ x: x + w / 2, y: y + h / 2 });
        current = [Math.round(pixel.x) + 0, Math.round(pixel.y) + 0];
      };
      for (const [n, item] of events.entries()) {
        const sample = cases[n];
        for (const hd of [false, true]) {
          if (
            hd &&
            [
              "sonic",
              "soldier",
              "infantry",
              "trooper",
              "troopers",
              "trike",
              "raider",
              "quad",
            ].includes(item.kind) &&
            !item.missile
          )
            continue;
          for (const [i, point] of sample.trace.slice(0, -1).entries()) {
            const pixel = (v) => Math.round((v - 32.5) * 32);
            current = null;
            fx.drawEffects(
              g,
              sheet,
              [fx.visual(item, 0, item.tick)],
              (i + 1) * 80,
              32,
              pixel,
              pixel,
              hd,
            );
            rows.push({
              n,
              i,
              hd,
              actual: current,
              expected: [Math.round(point[0] / 8), Math.round(point[1] / 8)],
            });
          }
        }
      }
      return rows;
    },
    {
      events,
      cases,
      src: source("games/dune2/assets/public/dune2/effects.png"),
    },
  );
  writeFileSync(resolve(dir, "flight.json"), JSON.stringify(tracked));
  for (const row of tracked)
    assert.deepEqual(row.actual, row.expected, JSON.stringify(row));
  console.log("PASS projectile locations", tracked.length);
} finally {
  await browser.close();
}
