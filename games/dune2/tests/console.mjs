import { build } from "../../../web/node_modules/esbuild/lib/main.js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
const out = resolve(".local/dune2/interface/evidence");
mkdirSync(out, { recursive: true });
const { chromium } = await import(
  process.env.PLAYWRIGHT_CORE ??
    resolve(
      ".local/tools/rea/7.2.0/node_modules/rea-agents/node_modules/playwright-core/index.mjs",
    )
);
const { outputFiles } = await build({
  stdin: {
    contents: 'export * from "./console";export * from "./field"',
    resolveDir: resolve("games/dune2/web"),
  },
  format: "iife",
  globalName: "nativeConsole",
  bundle: true,
  write: false,
});
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  headless: true,
});
try {
  const page = await browser.newPage();
  await page.addScriptTag({ content: outputFiles[0].text });
  const asset =
    "data:image/png;base64," +
    readFileSync("games/dune2/assets/public/dune2/console.png").toString(
      "base64",
    );
  const atlas =
    "data:image/png;base64," +
    readFileSync("games/dune2/assets/public/dune2/atlas.png").toString(
      "base64",
    );
  const proof = resolve(".local/dune2/md-verification/records");
  const frames = [
    4970, 6380, 4410, 5690, 8000, 4900, 4690, 5370, 5620, 5300, 5480,
  ];
  const refs = frames.map(
    (n) =>
      "data:image/png;base64," +
      readFileSync(
        [4900, 4690, 5370, 5620].includes(n)
          ? resolve(out, n + ".png")
          : resolve(proof, "frame-" + String(n).padStart(5, "0") + ".png"),
      ).toString("base64"),
  );
  const outputs = await page.evaluate(
    async ({ asset, atlas, refs }) => {
      const load = async (src) => {
        const img = new Image();
        img.src = src;
        await img.decode();
        return img;
      };
      const [ui, sheet] = await Promise.all([load(asset), load(atlas)]);
      const canvas = document.createElement("canvas");
      canvas.width = 320;
      canvas.height = 224;
      document.body.append(canvas);
      const g = canvas.getContext("2d", { willReadFrequently: true });
      return Promise.all(
        refs.map(async (src, i) => {
          const reference = await load(src);
          g.drawImage(reference, 0, 0);
          const pixels = () => g.getImageData(0, 0, 320, 224).data;
          const expected = pixels();
          g.clearRect(0, 0, 320, 224);
          const items = i ? ["slab", "wind", "refinery"] : ["slab", "wind"];
          const regions =
            i < 2 || (i >= 6 && i < 9)
              ? [[0, 0, 320, 224]]
              : i === 4
                ? [
                    [88, 51, 64, 64],
                    [88, 115, 152, 64],
                    [240, 115, 8, 29],
                  ]
                : i === 5
                  ? [
                      [250, 0, 70, 88],
                      [288, 88, 32, 8],
                      [250, 96, 70, 128],
                      [0, 0, 29, 224],
                      [116, 12, 85, 16],
                    ]
                  : [
                      [280, 16, 24, 8],
                      [272, 48, 32, 24],
                      [272, 74, 32, 6],
                      [272, 88, 32, 24],
                    ];
          if (i === 9) regions.push([272, 114, 32, 6]);
          let stripeMismatch = 0;
          if (i < 2)
            nativeConsole.renderPanel(
              g,
              ui,
              { kind: "yard", hp: i ? 799 : 800 },
              {
                items,
                focus: items.length + 2,
                credits: i ? 691 : 990,
                phase: i ? 1 : 0,
                offset: 0,
              },
            );
          else if (i >= 6 && i < 9)
            nativeConsole.renderPanel(
              g,
              ui,
              { kind: "yard", hp: 800, queue: i === 6 ? [] : ["wind"] },
              {
                items: ["slab", "wind"],
                focus: [1, 0, 2][i - 6],
                credits: i === 6 ? 990 : 879,
                phase: [4, 5, 6][i - 6],
                offset: 0,
              },
            );
          else if (i === 4) {
            const field = new nativeConsole.Battlefield(canvas, ui, sheet, 1);
            const full = btoa(String.fromCharCode(255).repeat(168));
            const units = [
              ["yard", 10, 10],
              ["wind", 10, 12],
              ["refinery", 12, 12],
            ].map(([kind, x, y], id) => ({ kind, x, y, id, owner: 0 }));
            field.animate(
              {
                tick: 0,
                terrain: "r".repeat(42 * 32),
                sight: full,
                known: full,
                spice: {},
                base: {},
                effects: [],
                players: [
                  { credits: 281, color: 0, home: { x: 11, y: 11.15625 } },
                ],
                units,
              },
              {
                actor: 0,
                selection: [],
                menu: [],
                pointer: { x: 158, y: 141 },
              },
              0,
            );
          } else if (i === 5)
            nativeConsole.renderOptions(
              g,
              ui,
              ["RESUME", "RETURN TO BASE", "CONSTRUCTION YARD"],
              0,
            );
          else {
            nativeConsole.renderStatus(
              g,
              ui,
              { 2: 990, 3: 691, 9: 820, 10: 694 }[i],
              { kind: "yard", hp: 800, time: i === 9 ? 4 : 0 },
              i === 2 ? "slab" : "wind",
              {},
            );
            if (i === 3 || i === 10) {
              const top = i === 3 ? 118 : 89;
              nativeConsole.stripe(g, 121, top, 64, 64, i === 3);
              const mask = pixels();
              for (let y = top; y < top + 64; y++)
                for (let x = 121; x < 185; x++) {
                  const j = 4 * (320 * y + x);
                  const match = (p) =>
                    p[j] === (i === 3 ? 0 : 172) &&
                    p[j + 1] === (i === 3 ? 170 : 0) &&
                    p[j + 2] === 0 &&
                    p[j + 3] === 255;
                  if (match(mask) !== match(expected)) stripeMismatch++;
                }
            }
          }
          const actual = pixels(),
            examples = [];
          let mismatch = 0,
            compared = 0;
          for (const [left, top, width, height] of regions)
            for (let y = top; y < top + height; y++)
              for (let x = left; x < left + width; x++) {
                const j = (x + y * 320) * 4;
                compared++;
                if (
                  actual[j] === expected[j] &&
                  actual[j + 1] === expected[j + 1] &&
                  actual[j + 2] === expected[j + 2] &&
                  actual[j + 3] === expected[j + 3]
                )
                  continue;
                mismatch++;
                if (examples.length < 7)
                  examples.push([
                    (j / 4) % 320,
                    Math.floor(j / 1280),
                    ...expected.slice(j, j + 3),
                    ...actual.slice(j, j + 3),
                  ]);
              }
          return {
            png: canvas.toDataURL().split(",")[1],
            regions,
            compared,
            mismatch,
            examples,
            ...(i === 3 || i === 10
              ? { stripePixels: 4096, stripeMismatch }
              : {}),
          };
        }),
      );
    },
    { asset, atlas, refs },
  );
  for (const [i, o] of outputs.entries()) {
    writeFileSync(
      resolve(out, "console-" + frames[i] + ".png"),
      Buffer.from(o.png, "base64"),
    );
    delete o.png;
    o.frame = frames[i];
  }
  console.log(JSON.stringify(outputs));
  writeFileSync(resolve(out, "pixels.json"), JSON.stringify(outputs, null, 2));
  assert(outputs.every((x) => x.mismatch === 0 && !x.stripeMismatch));
} finally {
  await browser.close();
}
