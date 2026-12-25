import { recordPalette, verifyPalette } from "./joyverse-colors.mjs";
import assert from "node:assert/strict";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
const root = fileURLToPath(new URL("../../", import.meta.url));
const owned = path.join(root, ".local/_common/joyverse");
const html = path.join(owned, "Joyverse.html");
const output = path.join(owned, "verification/offline");
const { catalog } = JSON.parse(
  await readFile(path.join(owned, "verification/result.json"), "utf8"),
);
const temporary = path.join(owned, randomUUID());
for (const dir of [output, temporary]) await mkdir(dir, { recursive: true });
process.env.TMPDIR = temporary;
const { chromium } = await import(
  process.env.JOYVERSE_PLAYWRIGHT
    ? pathToFileURL(path.resolve(process.env.JOYVERSE_PLAYWRIGHT)).href
    : "playwright-core"
);
const report = {
  passed: false,
  external: [],
  errors: [],
  checks: [],
  bytes: (await stat(html)).size,
};
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.JOYVERSE_CHROME,
  env: { ...process.env, HOME: temporary, XDG_CACHE_HOME: temporary },
  args: ["--disable-breakpad", "--disable-crash-reporter"],
});
try {
  for (const [width, height] of [
    [1440, 930],
    [320, 766],
  ]) {
    const touch = width === 320;
    const context = await browser.newContext({
      viewport: { width, height },
      hasTouch: touch,
      isMobile: touch,
      offline: true,
    });
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    page.on("pageerror", (e) => report.errors.push(e.message));
    page.on("request", (r) => {
      if (!/^(?:file:|blob:|data:)/.test(r.url()))
        report.external.push(r.url());
    });
    const choose = (target) => (touch ? target.tap() : target.click());
    const click = (selector) => choose(page.locator(selector));
    const button = (name) =>
      choose(page.getByRole("button", { name, exact: true }));
    const shot = async (name) => {
      await page.screenshot({
        path: path.join(output, width + "-" + name + ".png"),
        animations: "disabled",
      });
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
        name,
      );
      await recordPalette(page, report, width + "-" + name);
      report.checks.push(width + " " + name);
    };
    await page.goto(pathToFileURL(html).href);
    await page.waitForSelector("[data-open-login]");
    await page.waitForFunction(
      (count) =>
        document.querySelectorAll("[data-game-card]").length === count &&
        [...document.images].every((img) => img.naturalWidth > 0),
      catalog.length,
    );
    assert.equal(await page.locator(".jv-auth").count(), 0);
    await shot("store");
    await click("[data-open-login]");
    assert.equal(
      await page.locator(".jv-auth input:not([readonly])").count(),
      0,
    );
    await shot("login");
    await click(".login-submit");
    await page.waitForSelector(".jv-profile");
    await button("好友");
    await page.waitForSelector(".friend-row[data-playing]");
    await shot("friends");
    await button("好友申请");
    await button("接受");
    await page.keyboard.press("Escape");
    await button("我的玩家页面");
    await page.waitForSelector(".profile-history");
    assert.equal(await page.locator(".friends-panel").count(), 0);
    await shot("account");
    await page.keyboard.press("Escape");
    await page.fill('[aria-label="搜索游戏"]', "五子");
    await click('[data-game-card="gomoku"]');
    await button("加入愿望单");
    await shot("detail");
    assert.doesNotMatch(await page.locator(".joyverse").textContent(), /下载/);
    await button("进入游戏");
    await page.waitForSelector('[data-game-lobby="gomoku"]');
    await shot("lobby");
    await click(".lobby-create");
    await click("[data-add-bot]");
    await button("我准备好了");
    await shot("waiting");
    await button("开始游戏");
    await page.waitForSelector("[data-demo-match]");
    await shot("match");
    await button("查看结算");
    await shot("results");
    await button("返回房间");
    await button("离开房间");
    await page.waitForSelector('[data-game-lobby="gomoku"]');
    await click('[data-nav="library"]');
    await button("收藏");
    assert.equal(await page.locator("[data-game-card]").count(), 1);
    await shot("library");
    await click('[data-nav="settings"]');
    await button("控制器设置");
    await page.waitForSelector(".controller-settings .controller-key");
    await shot("controls");
    await page.keyboard.press("Escape");
    await button("游戏许愿池");
    await page.waitForSelector(".wish-modal");
    await shot("wishes");
    await page.keyboard.press("Escape");
    await context.close();
  }
  assert.deepEqual(report.external, []);
  assert.deepEqual(report.errors, []);
  verifyPalette(report);
  report.passed = true;
  console.log(
    "Offline checks",
    report.checks.length,
    "external requests",
    report.external.length,
  );
} finally {
  await browser.close();
  await writeFile(
    path.join(output, "result.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  await rm(temporary, { recursive: true, force: true });
}
