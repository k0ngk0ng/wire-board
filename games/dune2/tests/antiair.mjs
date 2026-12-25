import assert from "node:assert/strict";
import { build } from "../../../web/node_modules/esbuild/lib/main.js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const out = resolve(".local/dune2/final-map-study/antiair");
mkdirSync(out, { recursive: true });
const frames = JSON.parse(readFileSync(resolve(out, "frames.json")));
const bundle = await build({
  stdin: {
    contents: 'export * from "./field";export * from "./stream";',
    resolveDir: resolve("games/dune2/web"),
  },
  bundle: true,
  write: false,
  format: "iife",
  globalName: "dune",
});
const { chromium } = await import(
  process.env.PLAYWRIGHT_CORE ??
    resolve(
      ".local/tools/rea/7.2.0/node_modules/rea-agents/node_modules/playwright-core/index.mjs",
    )
);
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  headless: true,
});
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: bundle.outputFiles[0].text });
  const results = [];
  for (const edition of ["classic", "remastered"]) {
    const names =
      edition === "classic"
        ? ["atlas.png", "console.png"]
        : ["remastered/atlas.webp", "remastered/console.webp"];
    const assets = [...names, "effects.png", "arrakis8.png"].map(
      (name) =>
        "data:image/" +
        name.split(".").at(-1) +
        ";base64," +
        readFileSync(resolve("games/dune2/assets/public/dune2", name)).toString(
          "base64",
        ),
    );
    const result = await page.evaluate(
      async ({ frames, assets, edition }) => {
        const [atlas, ui, fx, ground] = await Promise.all(
          assets.map(async (src) => {
            const image = new Image();
            image.src = src;
            await image.decode();
            return image;
          }),
        );
        const scale = edition === "classic" ? 1 : 4;
        const canvas = document.createElement("canvas");
        canvas.width = 320 * scale;
        canvas.height = 224 * scale;
        document.body.replaceChildren(canvas);
        const field = new dune.Battlefield(
          canvas,
          ui,
          atlas,
          scale,
          fx,
          ground,
        );
        const state = {
          selection: [],
          actor: 0,
          mark: null,
          placement: "",
          mode: "",
          box: null,
          point: null,
          pointer: null,
          panel: null,
          preferred: "",
          radar: false,
          menu: [],
          current: 0,
        };
        const images = [],
          states = [],
          angles = new Set();
        let view;
        for (const [index, row] of frames.entries()) {
          const prior = JSON.stringify(view);
          view = dune.mergeStreamData(view, row.packet);
          if (JSON.stringify(view) === prior && index)
            throw Error("stream stopped");
          states.push({
            tick: view.tick,
            state: JSON.parse(JSON.stringify(view)),
          });
          const now = 1000 + index * 160;
          field.animate(view, state, now);
          field.camera.x = 32;
          field.camera.y = 29;
          field.animate(view, state, now + 120);
          for (const p of view.projectiles ?? [])
            for (let n = 2; n < p.track.length; n += 3) angles.add(p.track[n]);
          images.push(canvas.toDataURL().split(",")[1]);
        }
        return { states, images, angles: [...angles] };
      },
      { frames, assets, edition },
    );
    result.states.forEach((row, i) =>
      assert.deepEqual(
        row.state,
        frames[i].truth,
        edition + " stream " + row.tick,
      ),
    );
    assert(result.angles.length > 1, edition + " missile did not turn");
    result.images.forEach((png, i) =>
      writeFileSync(
        resolve(out, edition + "-flight-" + i + ".png"),
        Buffer.from(png, "base64"),
      ),
    );
    results.push({
      edition,
      frames: result.states.length,
      angles: result.angles,
      stream: true,
    });
  }
  writeFileSync(
    resolve(out, "visual.json"),
    JSON.stringify({ passed: true, results }, null, 2),
  );
  console.log(
    "PASS actual homing stream and battlefield",
    JSON.stringify(results),
  );
} finally {
  await browser.close();
}
