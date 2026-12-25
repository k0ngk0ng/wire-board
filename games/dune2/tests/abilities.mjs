import assert from "node:assert/strict";
import { build } from "../../../web/node_modules/esbuild/lib/main.js";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const out = resolve(".local/dune2/final-map-study/abilities");
mkdirSync(out, { recursive: true });
const frames = JSON.parse(readFileSync(resolve(out, "frames.json")));
for (const kind of ["carryall", "thopter"])
  frames[kind] = JSON.parse(
    readFileSync(resolve(out, "../aircraft", kind + ".json")),
  );
const engine = await build({
  stdin: {
    contents:
      'import React from "react";import {createRoot} from "react-dom/client";import {Board} from "./Board";window.mountDune=(props)=>{window.boardRoot?.unmount();window.boardRoot=createRoot(document.getElementById("root"));window.boardRoot.render(React.createElement(Board,props));};',
    resolveDir: resolve("games/dune2/web"),
    loader: "tsx",
  },
  nodePaths: [resolve("web/node_modules")],
  loader: { ".css": "empty" },
  jsx: "automatic",
  define: { "process.env.NODE_ENV": '"production"' },
  bundle: true,
  format: "iife",
  write: false,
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
const results = [];
try {
  for (const touch of [false, true]) {
    const context = await browser.newContext({
      hasTouch: touch,
      viewport: touch
        ? { width: 390, height: 844 }
        : { width: 1024, height: 768 },
    });
    const page = await context.newPage();
    await page.route("http://dune2.test/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path.startsWith("/dune2/")) {
        await route.fulfill({
          body: readFileSync(resolve("games/dune2/assets/public" + path)),
          contentType: path.endsWith(".webp") ? "image/webp" : "image/png",
        });
      } else
        await route.fulfill({
          contentType: "text/html",
          body: '<div id="root"></div>',
        });
    });
    await page.goto("http://dune2.test/");
    await page.addStyleTag({
      content: readFileSync("games/dune2/web/style.css", "utf8"),
    });
    await page.addScriptTag({ content: engine.outputFiles[0].text });
    for (const edition of ["classic", "remastered"]) {
      for (const kind of ["mcv", "devastator", "carryall", "thopter"]) {
        const sample = frames[kind];
        if (kind === "carryall" || kind === "thopter") {
          const plane = sample.before.units.find((u) => u.id === sample.id);
          sample.before.players[0].home = { x: plane.x, y: plane.y };
        }
        await page.evaluate(
          ({ sample, edition }) => {
            window.duneActions = [];
            window.mountDune({
              data: sample.before,
              room: {
                id: "isolated-" + edition,
                you: 0,
                options: { edition, map: "arrakis8" },
                seats: [{ id: "" }],
                game: { finished: false },
              },
              assets: "",
              sound: false,
              audio: { prepare: async () => true, stop: () => {} },
              clock: {},
              act: async (a) => {
                window.duneActions.push(a);
              },
              command: async () => {},
            });
          },
          { sample, edition },
        );
        const board = page.locator(".dune-board");
        await board.waitFor();
        const map = page.locator("[data-map]");
        await page.waitForFunction(
          () =>
            document
              .querySelector("[data-map]")
              ?.getContext("2d")
              .getImageData(100, 100, 1, 1).data[3] > 0,
        );
        const area = await map.boundingBox();
        const unit = sample.before.units.find((u) => u.id === sample.id);
        const home = sample.before.players[0].home;
        const position = {
          x:
            (area.width * (160 + (unit.x + 0.5 - home.x - 39 / 32) * 32)) / 320,
          y:
            (area.height * (112 + (unit.y + 0.5 - home.y - 23 / 32) * 32)) /
            224,
        };
        const click = () =>
          touch ? map.tap({ position }) : map.click({ position });
        const count = () => page.evaluate(() => window.duneActions.length);
        await click();
        await board.locator(":scope[data-selected=" + kind + "]").waitFor();
        assert.equal(await count(), 0, "single click activated " + kind);
        if (kind === "mcv") {
          await page.waitForTimeout(650);
          await click();
          assert.equal(await count(), 0, "slow click activated mcv");
          if (!touch) {
            const x = area.x + position.x,
              y = area.y + position.y;
            await page.mouse.move(x, y);
            await page.mouse.down({ button: "right" });
            await page.mouse.move(x + 20, y, { steps: 2 });
            await page.mouse.move(x, y, { steps: 2 });
            await page.mouse.up({ button: "right" });
            await click();
            assert.equal(
              await count(),
              0,
              "pan became the second deployment click",
            );
          }
        }
        if (kind === "carryall" || kind === "thopter") {
          const menu = page.getByRole("button", { name: / · 指令/ });
          await (touch ? menu.tap() : menu.click());
          const auto = page.getByRole("button", {
            name: kind === "carryall" ? "自动接送" : "自动作战",
            exact: true,
          });
          await (touch ? auto.tap() : auto.click());
        } else await click();
        await page.waitForFunction(() => window.duneActions.length > 0, null, {
          timeout: 1500,
        });
        const sent = await page.evaluate(() => window.duneActions);
        if (kind === "carryall" || kind === "thopter") {
          assert.equal(sent.length, 1);
          assert.equal(sent[0].type, "order");
          assert.equal(sent[0].mode, "hunt");
          assert.deepEqual(sent[0].ids, [sample.id]);
        } else assert.deepEqual(sent, [{ type: sample.action, id: sample.id }]);
        await map.screenshot({
          path: resolve(
            out,
            edition + "-" + kind + (touch ? "-touch" : "-mouse") + ".png",
          ),
        });
        results.push({ edition, touch, kind, sent });
        writeFileSync(
          resolve(out, "ui.json"),
          JSON.stringify({ passed: true, results }, null, 2),
        );
      }
    }
    await context.close();
  }
  console.log("PASS vehicle direct actions", JSON.stringify(results));
} catch (e) {
  writeFileSync(
    resolve(out, "ui-failure.json"),
    JSON.stringify({ error: e.message, results }, null, 2),
  );
  throw e;
} finally {
  await browser.close();
}
