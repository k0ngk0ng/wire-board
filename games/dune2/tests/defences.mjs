import { build } from "../../../web/node_modules/esbuild/lib/main.js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";

const out = resolve(".local/dune2/final-map-study/defences");
mkdirSync(out, { recursive: true });
const { chromium } = await import(
  process.env.PLAYWRIGHT_CORE ??
    resolve(
      ".local/tools/rea/7.2.0/node_modules/rea-agents/node_modules/playwright-core/index.mjs",
    )
);
const bundle = await build({
  stdin: {
    contents:
      'export * from "./field";export {tech} from "./state";export {renderStatus} from "./console";',
    resolveDir: resolve("games/dune2/web"),
  },
  bundle: true,
  write: false,
  format: "iife",
  globalName: "dune",
});
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  headless: true,
});
const samples = JSON.parse(readFileSync(resolve(out, "directions.json")));
const asset = (file) =>
  "data:image/" +
  file.split(".").at(-1) +
  ";base64," +
  readFileSync(resolve("games/dune2/assets/public/dune2", file)).toString(
    "base64",
  );
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const results = [];
  for (const scale of [1, 4]) {
    const edition = scale === 1 ? "classic" : "remastered";
    const data = await page.evaluate(
      async ({ scale, samples, assets }) => {
        const load = async (src) => {
          const image = new Image();
          image.src = src;
          await image.decode();
          return image;
        };
        const [atlas, ui, fx, ground] = await Promise.all(assets.map(load));
        const canvas = document.createElement("canvas");
        canvas.width = 320 * scale;
        canvas.height = 224 * scale;
        document.body.replaceChildren(canvas);
        const g = canvas.getContext("2d", { willReadFrequently: true });
        const state = {
          selection: [],
          actor: 0,
          mark: null,
          placement: "",
          mode: "",
          box: null,
          point: null,
          pointer: { x: -50, y: -50 },
          panel: null,
          preferred: "",
          radar: false,
          menu: [],
          current: 0,
        };
        const crop = () => {
          const tile = document.createElement("canvas");
          tile.width = tile.height = 128;
          const ctx = tile.getContext("2d");
          ctx.imageSmoothingEnabled = false;
          ctx.drawImage(
            canvas,
            144 * scale,
            96 * scale,
            32 * scale,
            32 * scale,
            0,
            0,
            128,
            128,
          );
          return tile.toDataURL();
        };
        const shots = [];
        const frames = {};
        const field = new dune.Battlefield(
          canvas,
          ui,
          atlas,
          scale,
          fx,
          ground,
        );
        let now = 1;
        const draw = (view) => {
          now += 160;
          field.previous = undefined;
          const visible = { ...view, effects: [] };
          field.animate(visible, state, now);
          field.camera.x = field.camera.y = 30.5;
          field.animate(visible, state, now);
        };
        for (let i = 0; i < samples.length; i += 2) {
          const before = samples[i],
            firing = samples[i + 1];
          draw(before.data);
          const start = crop();
          draw(firing.data);
          const end = crop();
          const unit = firing.data.units.find((u) => u.kind === firing.kind);
          shots.push({
            kind: firing.kind,
            face: firing.face,
            logical: unit.turret ?? 0,
            changed: start !== end,
            image: end,
          });
          frames[firing.kind + "-" + firing.face] = end.split(",")[1];
        }
        const base = samples.at(-1).data;
        const walls = [];
        for (let mask = 0; mask < 16; mask++) {
          const units = [
            { id: 200, owner: 0, kind: "wall", x: 30, y: 30, hp: 140 },
          ];
          const sides = [
            [0, -1],
            [1, 0],
            [0, 1],
            [-1, 0],
          ];
          sides.forEach(([x, y], i) => {
            if (mask & (1 << i))
              units.push({
                id: 201 + i,
                owner: 0,
                kind: "wall",
                x: 30 + x,
                y: 30 + y,
                hp: 140,
              });
          });
          draw({ ...base, tick: 60 + mask, units, effects: [] });
          const image = crop();
          walls.push(image);
          frames["wall-" + mask] = image.split(",")[1];
        }
        const repaired = {
          id: 400,
          owner: 0,
          kind: "wind",
          x: 30,
          y: 30,
          hp: 200,
          repair: true,
        };
        const still = { ...base, tick: 90, units: [repaired], effects: [] };
        draw({ ...still, units: [{ ...repaired, repair: false }] });
        const clean = crop();
        draw(still);
        const repair = crop();
        frames.repair = repair.split(",")[1];
        draw({ ...still, units: [{ ...repaired, repair: false }] });
        const repairCleared = crop() === clean;
        const truck = {
          id: 410,
          owner: 0,
          kind: "harvester",
          x: 30,
          y: 30,
          hp: dune.tech.harvester.hp,
          mode: "mining",
          cargo: 0,
        };
        draw({ ...base, units: [truck] });
        const emptyTruck = crop();
        now -= 160;
        draw({ ...base, units: [{ ...truck, cargo: 100 }] });
        const cargoInPlace = crop() === emptyTruck;
        const flight = {
          id: 800,
          kind: "rocket",
          ammo: 20,
          track: [7808, 7808, 64, 7840, 7808, 64, 7872, 7808, 64],
        };
        draw({ ...base, units: [], projectiles: [] });
        const sky = crop();
        now -= 160;
        draw({ ...base, units: [], projectiles: [flight] });
        const flightVisible = sky !== crop();
        frames.flight = crop().split(",")[1];
        now -= 160;
        draw({ ...base, units: [], projectiles: [] });
        const flightCleared = sky === crop();
        const gauges = [];
        for (const kind of ["harvester", "silo", "refinery"]) {
          for (const [amount, capacity] of [
            [0, 100],
            [50, 100],
            [100, 100],
            [150, 100],
            [0, 0],
          ]) {
            const u = {
              id: 500,
              kind,
              owner: 1,
              x: 30,
              y: 30,
              hp: dune.tech[kind].hp,
              cargo: amount,
            };
            const view = {
              ...base,
              players: base.players.map((p, i) => ({
                ...p,
                credits: i === 1 ? amount : 97,
                capacity: i === 1 ? capacity : 200,
              })),
            };
            g.setTransform(scale, 0, 0, scale, 0, 0);
            g.fillStyle = "#8c3690";
            g.fillRect(0, 0, 320, 224);
            dune.renderStatus(g, ui, amount, u, undefined, view);
            const count = (y, color) => {
              let found = 0;
              for (let x = 272; x < 304; x++) {
                const pixel = [
                  ...g.getImageData(x * scale, y * scale, 1, 1).data,
                ]
                  .slice(0, 3)
                  .join(",");
                if (pixel === color) found++;
              }
              return found;
            };
            const max = kind === "harvester" ? 100 : capacity;
            const expected = max
              ? Math.min(30, Math.max(0, Math.ceil((32 * amount) / max) - 2))
              : 0;
            gauges.push({
              kind,
              amount,
              capacity,
              expected,
              blue: count(83, "0,68,205"),
              black: count(82, "0,0,0"),
              production: count(115, "0,68,205"),
            });
            frames[kind + "-gauge-" + amount + "-" + capacity] = canvas
              .toDataURL()
              .split(",")[1];
          }
        }
        return {
          edition: scale === 1 ? "classic" : "remastered",
          changed: shots.filter((r) => r.changed).length,
          directions: shots.map(({ image, ...r }) => r),
          towerImages: ["turret", "rocket"].map(
            (kind) =>
              new Set(shots.filter((r) => r.kind === kind).map((r) => r.image))
                .size,
          ),
          wallImages: new Set(walls).size,
          repairChanged: repair !== clean,
          repairCleared,
          cargoInPlace,
          flightVisible,
          flightCleared,
          gauges,
          frames,
        };
      },
      {
        scale,
        samples,
        assets: [
          asset(scale === 1 ? "atlas.png" : "remastered/atlas.webp"),
          asset(scale === 1 ? "console.png" : "remastered/console.webp"),
          asset("effects.png"),
          asset("arrakis8.png"),
        ],
      },
    );
    for (const [name, png] of Object.entries(data.frames))
      writeFileSync(
        resolve(out, edition + "-" + name + ".png"),
        Buffer.from(png, "base64"),
      );
    delete data.frames;
    results.push(data);
    writeFileSync(
      resolve(out, "visual.json"),
      JSON.stringify(results, null, 2),
    );
  }
  for (const data of results) {
    assert.equal(data.changed, 16, data.edition + " did not turn");
    assert.deepEqual(data.towerImages, [8, 8], data.edition + " directions");
    assert.equal(
      data.wallImages,
      data.edition === "classic" ? 12 : 16,
      data.edition + " wall joints",
    );
    assert(data.repairChanged, data.edition + " repair marker");
    assert(data.repairCleared, data.edition + " repair marker did not clear");
    assert(data.cargoInPlace, data.edition + " cargo bar below vehicle");
    assert(data.flightVisible, data.edition + " actual flight is missing");
    assert(data.flightCleared, data.edition + " expired flight remained");
    for (const gauge of data.gauges) {
      assert.equal(gauge.blue, gauge.expected, JSON.stringify(gauge));
      assert.equal(
        gauge.black,
        32,
        "missing empty slot " + JSON.stringify(gauge),
      );
      assert.equal(
        gauge.production,
        0,
        "cargo in production slot " + JSON.stringify(gauge),
      );
    }
    assert(data.directions.every((r) => r.face === r.logical));
  }
  console.log("PASS 32 tower views, wall joints and repair markers");
} finally {
  await browser.close();
}
