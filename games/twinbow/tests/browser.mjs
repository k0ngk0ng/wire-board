import assert from "node:assert/strict";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const require = createRequire(path.join(root, "web/package.json"));
const { chromium } = require(process.env.TWINBOW_PLAYWRIGHT || "playwright");
const target = process.argv[2];
const output = path.join(
  root,
  process.env.UNO_UI_TEN === "1"
    ? ".local/twinbow/classic/verification/ten-phone"
    : process.env.UNO_UI_FIXTURE === "1"
      ? ".local/twinbow/classic/verification/controls"
      : ".local/twinbow/verification/browser",
);
const cacheDir = path.join(root, ".local/twinbow/tmp/vite");
for (const dir of [output, cacheDir]) await mkdir(dir, { recursive: true });
if (target === "build") {
  const { gameLoadManifest } =
    await import("../../../web/scripts/game-load-manifest.mjs");
  const outDir = path.join(root, ".local/twinbow/tmp/dist");
  await mkdir(outDir, { recursive: true });
  const config = JSON.parse(
    await readFile(path.join(root, ".local/business.json"), "utf8"),
  );
  await require("vite").build({
    configFile: false,
    root: path.join(root, "web"),
    cacheDir,
    publicDir: path.join(root, "games/twinbow/assets/public"),
    logLevel: "error",
    esbuild: { jsx: "automatic" },
    define: {
      "import.meta.env.VITE_CDN_ORIGIN": JSON.stringify(config.CDN_ORIGIN),
    },
    resolve: {
      dedupe: ["react", "react-dom", "lucide-react", "three", "fflate"],
    },
    plugins: [gameLoadManifest()],
    worker: { format: "es" },
    build: { outDir, emptyOutDir: true, target: "es2022", minify: false },
  });
  process.exit(0);
}
const origin = target;
const browser = await chromium.launch({
  channel: "chrome",
  headless: true,
  args: ["--disable-background-networking", "--disable-breakpad"],
});
const sizes =
  process.env.UNO_UI_TEN === "1"
    ? [[320, 568, 10]]
    : [
        [1440, 900, 2],
        [320, 568, 4],
        [740, 360, 10],
        [768, 1024, 2],
        [1024, 768, 10],
      ];
async function check([width, height, players], index) {
  const touch = width !== 1440;
  const ctx = await browser.newContext({
    viewport: { width, height },
    hasTouch: touch,
    isMobile: touch,
    locale: "zh-CN",
  });
  const page = await ctx.newPage();
  if (index === 4 || process.env.UNO_UI_TEN === "1")
    await page.addInitScript(() => {
      Object.defineProperty(Element.prototype, "requestFullscreen", {
        value: undefined,
      });
      Object.defineProperty(Element.prototype, "webkitRequestFullscreen", {
        value: undefined,
      });
    });
  const shot = (name) =>
    page.screenshot({ path: path.join(output, width + "-" + name + ".png") });
  const press = async (locator) => (touch ? locator.tap() : locator.click());
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).first();
  const select = (selector) => page.locator(selector).first();
  const report = {
    width,
    height,
    players,
    touch,
    scope:
      process.env.UNO_UI_FIXTURE === "1"
        ? "explicit near-500 fixture for wild, UNO and viewport controls"
        : "natural 500-point UNO match",
    errors: [],
    media: [],
    moves: [],
    rounds: [],
    passed: false,
  };
  const state = async () => {
    const response = await ctx.request.get(origin + "/api/state");
    assert.equal(response.status(), 200);
    return (await response.json()).room;
  };
  page.on("pageerror", (e) => report.errors.push(e.message));
  page.setDefaultTimeout(18000);
  try {
    await page.goto(origin);
    const registered = await ctx.request.post(origin + "/api/register", {
      data: {
        name: "UNO验收" + width,
        invite: "twinbow-local",
        password: "twinbow-local-only",
      },
    });
    assert.ok(registered.ok(), await registered.text());
    await page.reload();
    await press(select('[data-game-card="twinbow"]'));
    await press(select("[data-download-game]"));
    await press(select(".lobby-create"));
    await page.waitForSelector(".waiting-layout");
    assert.equal((await state()).capacity, 10);
    for (let seat = 1; seat < players; seat++)
      await press(button("添加电脑玩家"));
    await press(button("我准备好了"));
    await shot("waiting");
    await press(button("开始游戏"));
    const table = select(".uno");
    await table.waitFor({ state: "visible" });
    await page.waitForSelector(".game-loading-staging", { state: "detached" });
    await page.waitForTimeout(500);
    await shot("entry");
    const scoreVisibility = await page
      .locator(".uno-players small")
      .evaluateAll((nodes) =>
        nodes.map((el) => {
          const box = el.getBoundingClientRect();
          return (
            getComputedStyle(el).display !== "none" &&
            box.width > 0 &&
            box.height > 0 &&
            Math.round(box.bottom) <= innerHeight
          );
        }),
      );
    assert.equal(scoreVisibility.length, players);
    assert.ok(
      scoreVisibility.every(Boolean),
      "every seat score must be visible",
    );
    report.visibleScores = true;
    assert.equal(await page.locator("[data-discard-pile]").count(), 1);
    if (touch) {
      const client = await ctx.newCDPSession(page);
      const box = await select(".uno-piles").boundingBox();
      const point = {
        x: Math.round(box.x + box.width / 2),
        y: Math.round(box.y + box.height / 2),
        id: 1,
      };
      const other = { ...point, x: point.x + 25, id: 2 };
      const dispatch = (type, ...touchPoints) =>
        client.send("Input.dispatchTouchEvent", { type, touchPoints });
      await dispatch("touchStart", point);
      await page.waitForTimeout(580);
      await dispatch("touchStart", point, other);
      await dispatch("touchMove", point, { ...other, x: other.x + 4 });
      await dispatch("touchEnd", point);
      await dispatch("touchCancel");
      assert.equal(await page.evaluate(() => String(getSelection())), "");
      report.multiTouch = true;
    }
    if (index === 0 || index === 2 || index === 4) {
      if (width === 320) await press(button("房间"));
      await press(button("全屏"));
      await page.waitForSelector(
        "[data-room-fullscreen] [data-fit-fullscreen]",
      );
      await page.waitForFunction(() => {
        const box = document.querySelector(".uno").getBoundingClientRect();
        return (
          Math.round(box.top) === 0 && Math.round(box.height) === innerHeight
        );
      });
      report.fullscreen = await select("[data-room-fullscreen]").getAttribute(
        "data-room-fullscreen",
      );
    }
    page.on("request", (req) => {
      if (["image", "media", "font"].includes(req.resourceType()))
        report.media.push(new URL(req.url()).pathname);
    });
    let first = true;
    let challenged = false;
    for (let step = 0; step < 2400; step++) {
      await page.waitForFunction(
        () =>
          document.querySelector(
            '.match-result-modal,.uno[data-ready="true"],.uno-catch,.uno-self-call',
          ),
        null,
        { timeout: 75000 },
      );
      const room = await state();
      const data = room.game.data;
      if (room.status === "finished") break;
      const before = data.move;
      if (
        data.roundResult &&
        !report.rounds.some((r) => r.round === data.round)
      )
        report.rounds.push({
          round: data.round,
          ...data.roundResult,
          scores: data.scores,
        });
      if (data.canUno) {
        await press(select(".uno-self-call"));
        continue;
      }
      if (data.canCatch) {
        await press(select(".uno-catch"));
        continue;
      }
      if (room.you !== data.turn) continue;
      if (data.phase === "round") {
        await press(select(".uno-next"));
        continue;
      }
      if (data.phase === "draw4") {
        await shot("challenge");
        await press(select(challenged ? ".uno-accept" : ".uno-challenge"));
        challenged = true;
        report.challenge = true;
        report.moves.push({ before, type: "response" });
      } else if (data.phase === "color") {
        await press(select(".uno-colors button"));
        report.moves.push({ before, type: "color" });
      } else {
        const visible = await table.evaluate((el) =>
          [...el.querySelectorAll(".uno-hand,.uno-actions,.uno-center")].map(
            (node) => {
              const b = node.getBoundingClientRect();
              return [b.left, b.top, b.right, b.bottom].map(Math.round);
            },
          ),
        );
        if (first) {
          report.geometry = visible;
          assert.ok(
            visible.every(
              ([l, t, r, b]) => l >= 0 && t >= 0 && r <= width && b <= height,
            ),
            JSON.stringify(visible),
          );
          await shot("play");
        } else assert.deepEqual(visible, report.geometry);
        let cards = data.hand.filter((c) => c.playable && c.legal);
        cards.sort((a, b) => b.rank - a.rank);
        const chosen = cards[0];
        if (chosen) {
          const card = select('[data-card="' + chosen.id + '"]');
          if (!touch && first) {
            await card.focus();
            await page.keyboard.press("Enter");
            report.keyboard = true;
          } else await press(card);
          if (data.hand.length === 2) {
            await press(select('.uno-call[aria-pressed="false"]'));
            report.uno = true;
          }
          const hue = select(".uno-colors button");
          if (await hue.count()) await press(hue);
          if (first) {
            await page.waitForTimeout(300);
            await shot("selection");
          }
          const play = select(".uno-play:enabled");
          await play.waitFor({ state: "visible" });
          const targets = await page
            .locator(".uno-actions button:visible")
            .evaluateAll((nodes) =>
              nodes.map((el) => {
                const b = el.getBoundingClientRect();
                return {
                  name: el.textContent,
                  inside:
                    Math.round(b.left) >= 0 &&
                    Math.round(b.top) >= 0 &&
                    Math.round(b.right) <= innerWidth &&
                    Math.round(b.bottom) <= innerHeight,
                  hit: el.contains(
                    document.elementFromPoint(
                      b.left + b.width / 2,
                      b.top + b.height / 2,
                    ),
                  ),
                };
              }),
            );
          assert.ok(
            targets.every((t) => t.inside && t.hit),
            JSON.stringify(targets),
          );
          report.controls = targets;
          report.moves.push({ before, type: "play", card: chosen.id });
          await press(play);
          first = false;
        } else {
          report.moves.push({ before, type: data.drawn ? "pass" : "draw" });
          await press(select(".uno-draw:enabled"));
        }
      }
      await page.waitForFunction(
        (move) =>
          document.querySelector(".uno")?.dataset.move !== String(move) ||
          document.querySelector(".match-result-modal"),
        before,
      );
    }
    await page.waitForSelector(".match-result-modal", { timeout: 75000 });
    const final = await state();
    assert.ok(final.game.data.scores.some((n) => n >= 500));
    assert.ok(report.moves.some((m) => m.type === "play"));
    report.final = {
      scores: final.game.data.scores,
      winners: final.game.winners,
      round: final.game.data.round,
    };
    await shot("finish");
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.media, []);
    report.passed = true;
    console.log(
      width,
      players,
      report.moves.length,
      "actions",
      report.final.round,
      "rounds",
      report.final.scores,
    );
  } catch (error) {
    await shot("failure").catch(() => {});
    console.error(
      width,
      error.message,
      (await page.locator("body").innerText()).slice(-600),
    );
    throw error;
  } finally {
    await writeFile(
      path.join(output, width + ".json"),
      JSON.stringify(report, null, 2) + "\n",
    );
    await ctx.close();
  }
}
try {
  const results = await Promise.allSettled(sizes.map(check));
  for (const result of results)
    if (result.status === "rejected") throw result.reason;
} finally {
  await browser.close();
}
