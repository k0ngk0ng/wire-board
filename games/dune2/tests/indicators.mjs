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
const out = resolve(".local/dune2/parity/evidence/controls/visual");
mkdirSync(out, { recursive: true });
const { outputFiles } = await build({
  entryPoints: ["games/dune2/web/field.ts"],
  bundle: true,
  write: false,
  format: "iife",
  globalName: "arena",
});
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  headless: true,
});
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: outputFiles[0].text });
  for (const scale of [1, 4]) {
    const edition = scale === 1 ? "classic" : "remastered";
    const asset = (name) => {
      const ext = scale === 1 ? "png" : "webp";
      return (
        "data:image/" +
        ext +
        ";base64," +
        readFileSync(
          resolve(
            "games/dune2/assets/public/dune2",
            scale === 1 ? "." : "remastered",
            name + "." + ext,
          ),
        ).toString("base64")
      );
    };
    const { frames, ...results } = await page.evaluate(
      async ({ scale, atlas, ui, landscape, fx }) => {
        const load = async (src) => {
          const img = new Image();
          img.src = src;
          await img.decode();
          return img;
        };
        const canvas = document.createElement("canvas");
        canvas.width = 320 * scale;
        canvas.height = 224 * scale;
        document.body.replaceChildren(canvas);
        const g = canvas.getContext("2d", { willReadFrequently: true });
        const field = new arena.Battlefield(
          canvas,
          await load(ui),
          await load(atlas),
          scale,
          await load(fx),
          await load(landscape),
        );
        const state = {
          actor: 0,
          selection: [],
          menu: [],
          placement: "",
          radar: false,
          pointer: { x: 24, y: 28 },
        };
        const home = { x: 20, y: 20 };
        const wind = { id: 1, kind: "wind", hp: 200, owner: 0, x: 20, y: 18 };
        const yard = { id: 2, kind: "yard", hp: 800, owner: 1, x: 18, y: 20 };
        const tank = { id: 3, kind: "tank", hp: 200, owner: 1, x: 22, y: 21 };
        const enemies = [yard, tank];
        const sight = btoa("\xff".repeat(512));
        let tick = 0;
        let worms = [],
          effects = [];
        const paint = (units, used = 30, power = 50) => {
          tick++;
          if (
            !field.animate(
              {
                map: "arrakis8",
                terrain: "s".repeat(4096),
                players: [
                  { color: 0, credits: 1300, home, used, power },
                  { color: 1, home },
                ],
                units: [wind, ...units],
                sight,
                known: sight,
                tick,
                base: {},
                spice: {},
                effects,
                worms,
              },
              state,
              tick * 200,
            )
          )
            throw Error("no paint");
        };
        const count = (x, y, width, color) => {
          const row = g.getImageData(
            x * scale,
            y * scale,
            width * scale,
            1,
          ).data;
          let n = 0;
          for (let k = 0; k < row.length; k += 4 * scale)
            if (((row[k] << 16) | (row[k + 1] << 8) | row[k + 2]) === color)
              n++;
          return n;
        };
        const peak = (x, y, w, color) =>
          Math.max(
            ...Array.from({ length: 7 }, (_, i) => count(x, y + i, w, color)),
          );
        const bars = (ink) => [peak(56, 82, 66, ink), peak(183, 114, 36, ink)];
        const frames = {};
        paint(enemies);
        const full = bars(0x00ee00);
        frames.full = canvas.toDataURL();
        paint(enemies.map((u) => ({ ...u, hp: u.hp / 2 })));
        const half = bars(0xeece00);
        paint(enemies.map((u) => ({ ...u, hp: u.hp / 4 })));
        const low = bars(0xee0000);
        frames.low = canvas.toDataURL();
        paint([]);
        const hidden = bars(0xee0000);
        paint(enemies.map((u) => ({ ...u, hp: 0 })));
        const destroyed = bars(0xee0000);
        state.actor = -1;
        paint(enemies);
        const spectator = bars(0x00ee00);
        state.actor = 0;
        state.selection = [wind.id];
        const power = [];
        for (const [supply, demand] of [
          [50, 30],
          [50, 0],
          [50, 50],
          [50, 60],
          [100, 30],
          [100, 20],
          [100, 80],
          [100, 1],
          [100, 97],
          [0, 30],
        ]) {
          paint(enemies, demand, supply);
          power.push(count(273, 83, 30, 0x0044cd));
          if (supply === 50 && demand === 30) frames.wind = canvas.toDataURL();
          if (supply === 50 && demand === 60)
            frames.deficit = canvas.toDataURL();
        }
        state.selection = [];
        paint([]);
        const cleared = count(273, 83, 30, 0x0044cd);
        const factory = {
          id: 4,
          kind: "refinery",
          hp: 450,
          owner: 0,
          x: 18,
          y: 20,
        };
        const vehicle = {
          id: 5,
          kind: "harvester",
          hp: 150,
          owner: 0,
          dock: 4,
          x: 20,
          y: 21,
          cargo: 1,
        };
        const draw = g.drawImage.bind(g);
        let planes = 0;
        g.drawImage = (img, ...args) => {
          if (
            img === field.img &&
            (scale === 1
              ? args[1] === 1248
              : args[0] === 6 * 192 && args[1] === 192)
          )
            planes++;
          draw(img, ...args);
        };
        const flights = [];
        for (const [mode, bayTicks, cargo] of [
          ["delivery", 12, 1],
          ["landing", 13, 1],
          ["unload", 9, 0],
        ]) {
          planes = 0;
          paint([factory, { ...vehicle, mode, bayTicks, cargo }]);
          flights.push(planes);
          frames[mode] = canvas.toDataURL();
        }
        const own = { ...tank, owner: 0 };
        paint([own]);
        const ownHp = bars(0x00ee00)[1];
        const facings = [0, 4, 1, 5, 2, 6, 3, 7];
        const angles = [];
        let rotations = [];
        g.drawImage = (img, ...args) => {
          const t = g.getTransform();
          if (
            Math.round(t.e / scale) === 201 &&
            Math.round(t.f / scale) === 137
          ) {
            if (scale === 4)
              rotations.push(
                (Math.round((Math.atan2(t.b, t.a) * 4) / Math.PI) + 8) % 8,
              );
            else if (args[0] >= 768)
              rotations.push(facings.indexOf((args[0] - 768) / 32));
          }
          draw(img, ...args);
        };
        for (const kind of ["tank", "siege"]) {
          for (const face of facings) {
            rotations = [];
            paint([{ ...own, kind, face, turret: 0 }]);
            angles.push(rotations[0]);
          }
        }
        g.drawImage = draw;
        const units = facings.flatMap((face, i) =>
          ["tank", "siege"].map((kind, j) => ({
            ...own,
            id: 10 + i * 2 + j,
            x: 17 + i,
            y: 20 + j * 2,
            face,
            turret: 0,
            kind,
            hp: j ? 300 : 200,
          })),
        );
        paint(units);
        frames.armour = canvas.toDataURL();
        field.camera.x = 26.5;
        field.camera.y = 13.5;
        paint([]);
        frames.dunes = canvas.toDataURL();
        const sand = g.getImageData(
          138 * scale,
          80 * scale,
          44 * scale,
          64 * scale,
        ).data;
        worms = [
          { x: 26, y: 13 },
          { x: 24, y: 14 },
        ];
        paint([]);
        frames.sandwave = canvas.toDataURL();
        const wake = g.getImageData(
          138 * scale,
          80 * scale,
          44 * scale,
          64 * scale,
        ).data;
        const changes = wake.reduce(
          (sum, v, i) => sum + Number(v !== sand[i]),
          0,
        );
        worms = [];
        effects = [
          {
            kind: "worm",
            id: 30,
            tick: tick + 1,
            owner: 0,
            to: { x: 26, y: 13 },
          },
        ];
        paint([]);
        paint([]);
        frames.bite = canvas.toDataURL();
        effects = [];
        field.camera.tile = 15;
        field.camera.x = 20.5;
        field.camera.y = 20.5;
        paint([{ ...tank, x: 20, y: 13 }]);
        const edge = peak(147, 0, 26, 0x00ee00);
        return {
          ownHp,
          angles,
          changes,
          flights,
          full,
          half,
          low,
          hidden,
          destroyed,
          spectator,
          power,
          cleared,
          edge,
          frames,
        };
      },
      {
        scale,
        fx:
          "data:image/png;base64," +
          readFileSync("games/dune2/assets/public/dune2/effects.png").toString(
            "base64",
          ),
        atlas: asset("atlas"),
        ui: asset("console"),
        landscape:
          "data:image/png;base64," +
          readFileSync("games/dune2/assets/public/dune2/arrakis8.png").toString(
            "base64",
          ),
      },
    );
    for (const [name, data] of Object.entries(frames))
      writeFileSync(
        resolve(out, edition + "-" + name + ".png"),
        Buffer.from(data.split(",")[1], "base64"),
      );
    writeFileSync(
      resolve(out, edition + "-indicators.json"),
      JSON.stringify(results, null, 2),
    );
    console.log(edition, results);
    assert.equal(results.ownHp, results.full[1]);
    assert.deepEqual(
      results.angles,
      Array.from({ length: 16 }, (_, i) => i % 8),
    );
    assert(results.changes > 100);
    assert(results.full[0] > results.full[1] && results.full[1] >= 18);
    for (const i of [0, 1]) {
      assert(Math.abs(results.half[i] * 2 - results.full[i]) <= 1);
      assert(Math.abs(results.low[i] * 4 - results.full[i]) <= 3);
    }
    assert.deepEqual(results.hidden, [0, 0]);
    assert.deepEqual(results.destroyed, [0, 0]);
    assert.deepEqual(results.spectator, results.full);
    assert.deepEqual(results.power, [18, 0, 30, 30, 8, 5, 24, 0, 30, 30]);
    assert.equal(results.cleared, 0);
    assert(results.edge >= 10);
    assert.deepEqual(results.flights, [1, 1, 0]);
  }
} finally {
  await browser.close();
}
