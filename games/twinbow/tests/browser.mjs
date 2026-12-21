import assert from "node:assert/strict";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const require = createRequire(path.join(root, "web/package.json"));
const { chromium } = require(process.env.TWINBOW_PLAYWRIGHT || "playwright");
const target = process.argv[2];
const output = path.join(root, ".local/twinbow/verification/browser");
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
const sizes = [
  [1440, 900],
  [320, 568],
  [740, 360],
  [768, 1024],
  [1024, 768],
];
async function check([width, height], index) {
  const touch = index !== 0;
  const ctx = await browser.newContext({
    viewport: { width, height },
    hasTouch: touch,
    isMobile: touch,
    locale: "zh-CN",
  });
  const page = await ctx.newPage();
  const shot = (name) =>
    page.screenshot({ path: path.join(output, width + "-" + name + ".png") });
  const press = async (locator) => (touch ? locator.tap() : locator.click());
  const button = (name) =>
    page.getByRole("button", { name, exact: true }).first();
  const select = (selector) => page.locator(selector).first();
  const report = {
    width,
    height,
    touch,
    errors: [],
    media: [],
    moves: [],
    passed: false,
  };
  page.on("pageerror", (e) => report.errors.push(e.message));
  page.setDefaultTimeout(12000);
  try {
    await page.goto(origin);
    const registered = await ctx.request.post(origin + "/api/register", {
      data: {
        name: "接龙验收" + width,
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
    await shot("waiting");
    await press(button("添加电脑玩家"));
    await press(button("我准备好了"));
    await press(button("开始游戏"));
    const table = select(".twinbow");
    await table.waitFor({ state: "visible" });
    await page.waitForFunction(
      () =>
        document.querySelector(".twinbow")?.getBoundingClientRect().width > 0,
    );
    await page.waitForSelector(".game-loading-staging", { state: "detached" });
    await page.waitForTimeout(400);
    await shot("entry");
    page.on("request", (req) => {
      if (["image", "media", "font"].includes(req.resourceType()))
        report.media.push(new URL(req.url()).pathname);
    });
    if (touch) {
      const client = await ctx.newCDPSession(page);
      const box = await select(".twinbow-piles").boundingBox();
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
      await press(button("全屏"));
      await page.waitForSelector(
        "[data-room-fullscreen] [data-fit-fullscreen]",
      );
      await page.waitForFunction(() => {
        const table = document
          .querySelector(".twinbow")
          .getBoundingClientRect();
        return (
          Math.round(table.top) === 0 &&
          Math.round(table.height) === innerHeight
        );
      });
      report.fullscreen = await select("[data-room-fullscreen]").getAttribute(
        "data-room-fullscreen",
      );
    }
    let first = true;
    for (let step = 0; step < 120; step++) {
      await page.waitForFunction(
        () =>
          document.querySelector(
            '.match-result-modal,.twinbow[data-ready="true"]',
          ),
        null,
        { timeout: 65000 },
      );
      if (await page.locator(".match-result-modal").count()) break;
      const before = await table.getAttribute("data-move");
      const card = select('.twinbow-hand button[data-playable="true"]');
      const visible = await table.evaluate((el) => {
        const boxes = [
          ...el.querySelectorAll(
            ".twinbow-hand,.twinbow-actions,.twinbow-piles",
          ),
        ].map((n) => n.getBoundingClientRect());
        return boxes.map((b) =>
          [b.left, b.top, b.right, b.bottom].map(Math.round),
        );
      });
      if (!first) assert.deepEqual(visible, report.geometry);
      if (first) {
        report.geometry = visible;
        await shot("play");
        assert.equal(visible.length, 3);
        assert.ok(
          visible.every(
            ([l, t, r, b]) => l >= 0 && t >= 0 && r <= width && b <= height,
          ),
          JSON.stringify(visible),
        );
      }
      if (await card.count()) {
        if (!touch && first) {
          await card.focus();
          await page.keyboard.press("Enter");
          report.keyboard = true;
        } else await press(card);
        const called = select(".twinbow-call");
        if (await called.count()) await press(called);
        const hue = select(".twinbow-colors button");
        if (await hue.count()) await press(hue);
        const pile = select(".twinbow-piles button:enabled");
        await pile.waitFor({ state: "visible" });
        if (first) {
          await page.waitForTimeout(420);
          await shot("selection");
          report.hit = await pile.evaluate((el) => {
            const rect = el.getBoundingClientRect();
            return el.contains(
              document.elementFromPoint(
                rect.left + rect.width / 2,
                rect.top + rect.height / 2,
              ),
            );
          });
          assert.equal(report.hit, true);
        }
        report.moves.push({
          before,
          play: await card.getAttribute("aria-label"),
          pile: await pile.getAttribute("aria-label"),
        });
        await press(pile);
        first = false;
      } else {
        report.moves.push({ before, draw: true });
        await press(select(".twinbow-draw:enabled"));
      }
      await page.waitForFunction(
        (move) =>
          document.querySelector(".twinbow")?.dataset.move !== move ||
          document.querySelector(".match-result-modal"),
        before,
      );
    }
    await page.waitForSelector(".match-result-modal");
    await shot("finish");
    assert.ok(report.moves.some((m) => m.play));
    assert.deepEqual(report.errors, []);
    assert.deepEqual(report.media, []);
    report.passed = true;
    console.log(width, report.moves.length, "moves to result");
  } catch (error) {
    await shot("failure").catch(() => {});
    console.error(
      width,
      error.message,
      (await page.locator("body").innerText()).slice(-400),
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
