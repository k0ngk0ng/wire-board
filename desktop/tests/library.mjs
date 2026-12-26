import assert from "node:assert/strict";
import { readFile, writeFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { launchSite, prepareSite } from "./site.mjs";
const { chromium } = await import(
  pathToFileURL(process.env.JOYVERSE_PLAYWRIGHT)
);
const out = resolve(".local/_common/library/results");
const directory = resolve(".local/_common/library/tmp");
await mkdir(out, { recursive: true });
await mkdir(directory, { recursive: true });
assert.equal(process.env.JOYVERSE_LIBRARY_TEST, "1");
if (!process.argv.includes("--existing")) await prepareSite();
const data = await mkdtemp(join(directory, "state-"));
const app = await launchSite(data);
const lines = createInterface({ input: app.stdout });
const address = (await once(lines, "line"))[0];
assert.match(address, /^127\.0\.0\.1:\d+$/);
const origin = "http://" + address;
const requests = [];
const blockedUpdates = [];
lines.on("line", (line) => {
  if (line.startsWith("get ")) requests.push(line.slice(4));
  if (line.startsWith("blocked ")) blockedUpdates.push(line.slice(8));
});
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.JOYVERSE_CHROME,
});
const report = { checks: [], blockedUpdates, passed: false };
const shot = async (p, name) =>
  p.screenshot({ path: join(out, name + ".png") });
const check = (name, value) => {
  assert.ok(value, name);
  report.checks.push(name);
};
const fresh = async (name, desktop = false, mobile = false, login = false) => {
  const context = await browser.newContext({
    viewport: mobile
      ? { width: 390, height: 844 }
      : { width: 1440, height: 920 },
  });
  if (desktop)
    await context.addInitScript(() =>
      Object.defineProperty(window, "joyverseDesktop", { value: {} }),
    );
  const reply = await context.request.post(
    origin + (login ? "/api/login" : "/api/register"),
    {
      data: {
        name,
        password: "test-password-123",
        ...(login ? {} : { invite: "desktop-only" }),
      },
    },
  );
  assert.ok(reply.ok(), await reply.text());
  const page = await context.newPage();
  page.setDefaultTimeout(14000);
  return page;
};
const state = async (page) =>
  await (await page.request.get(origin + "/api/state")).json();
const download = async (page) => {
  await page.locator('[data-desktop-game-download="gomoku"]').click();
  await page.locator('[data-enter-game="gomoku"]').waitFor({ timeout: 40000 });
};
const button = (p, name) =>
  p.getByRole("button", { name, exact: true }).click();
const assets = () =>
  requests.filter(
    (url) =>
      url.startsWith("/gomoku/") ||
      url.includes("/assets/module-") ||
      url.includes("/assets/resident-worker-") ||
      url === "/asset-cache-worker.js",
  );
const shop = async (p) => {
  await p.goto(origin + "/#game/gomoku");
  await p.locator('[data-purchase-game="gomoku"]').waitFor();
  await p.locator('[data-purchase-game="gomoku"]').click();
  await p.locator('[data-desktop-game-download="gomoku"]').waitFor();
};
try {
  const page = await fresh("新玩家");
  await page.goto(origin + "/#library");
  await page.locator("[data-nav=library][aria-current=page]").waitFor();
  check(
    "fresh account empty",
    (await page.locator("[data-game-card]").count()) === 0,
  );
  await page.goto(origin + "/#lobby/gomoku");
  await page.locator("[data-purchase-game=gomoku]").waitFor();
  check(
    "deep link cannot skip purchase",
    (await page.locator(".lobby-create").count()) === 0,
  );
  await shot(page, "store");
  check(
    "workspace in main navigation",
    (await page.locator('.jv-side nav [data-nav="sdk"]').count()) === 1,
  );
  check(
    "desktop utility links outside store",
    (await page.locator(".jv-side [data-client-link]").count()) === 1 &&
      (await page
        .locator('.jv-side a[data-history-link][href="/releases"]')
        .count()) === 1,
  );
  await page.locator("[data-purchase-game=gomoku]").click();
  await page.locator('[data-desktop-game-download="gomoku"]').waitFor();
  check(
    "free ownership before download",
    (await state(page)).library.join(",") === "gomoku" &&
      assets().length === 0 &&
      page.url().endsWith("#library/gomoku"),
  );
  await shot(page, "pending");
  let unblock;
  const queued = new Promise((resolve) => {
    unblock = resolve;
  });
  await page.route(
    "**/gomoku/v1/images/stone-black.webp",
    async (route) => {
      await queued;
      await route.continue();
    },
    { times: 1 },
  );
  await page.locator('[data-desktop-game-download="gomoku"]').click();
  await button(page, "暂停");
  await page.getByText("继续下载", { exact: true }).waitFor();
  unblock();
  await page.unroute("**/gomoku/v1/images/stone-black.webp");
  let release;
  const paused = new Promise((resolve) => {
    release = resolve;
  });
  await page.route(
    "**/gomoku/v1/images/stone-black.webp",
    async (route) => {
      await paused;
      await route.continue();
    },
    { times: 1 },
  );
  await page.locator('[data-desktop-game-download="gomoku"]').click();
  await page.locator('[data-nav="store"]').click();
  await page.locator('[data-transfer="gomoku"]').waitFor();
  await page.locator('[data-transfer="gomoku"]').click();
  release();
  await page.locator('[data-enter-game="gomoku"]').waitFor();
  check(
    "paused and continued in background",
    page.url().endsWith("#library/gomoku"),
  );
  check(
    "verified file exists",
    assets().some((x) => x.includes("stone-black")),
  );
  check(
    "local resource service active before first launch",
    await page.evaluate(
      () => navigator.serviceWorker.controller?.state === "activated",
    ),
  );
  await shot(page, "installed");
  await page.locator("[data-nav=library]").click();
  await page.locator("[data-game-card=gomoku]").waitFor();
  check(
    "only owned games shown",
    (await page.locator("[data-game-card]").count()) === 1,
  );
  await shot(page, "library");
  await page.locator("[data-game-card=gomoku]").click();
  await page.locator("[data-enter-game=gomoku]").waitFor();
  const second = await fresh("第二位玩家", true);
  await shop(second);
  await download(second);
  await shot(second, "desktop");
  const phone = await fresh("新玩家", false, true, true);
  await phone.goto(origin + "/#library/gomoku");
  await phone.locator("[data-desktop-game-download=gomoku]").waitFor();
  check(
    "second device retains purchase only",
    (await phone.locator("[data-enter-game]").count()) === 0 &&
      (await phone.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      )),
  );
  await shot(phone, "phone");
  await phone.locator("[data-utility-toggle]").click();
  await phone.locator("[data-client-link]").waitFor();
  await shot(phone, "phone-menu");
  await phone.locator("[data-client-link]").click();
  await phone.locator("[data-client-distribution]").waitFor();
  await phone.locator('[data-nav="sdk"]').click();
  await phone.locator("[data-studio-home]").waitFor();
  await phone.locator('[data-template="gomoku"]').waitFor();
  check(
    "human readable project capabilities",
    !(await phone.locator(".st-grid").innerText()).match(
      /沙箱预算|即时同步接口|构建预算|浏览器存储/,
    ),
  );
  await phone.close();
  const corrupt = await page.evaluate(
    async () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open("joyverse-game-library");
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction(["objects", "games"], "readwrite");
          const get = tx.objectStore("games").get("gomoku");
          let name = "";
          get.onsuccess = () => {
            const f = get.result.files.find((item) =>
              item.path.endsWith("/stone-black.webp"),
            );
            if (!f) {
              reject("no stone");
              return;
            }
            name = f.path;
            tx.objectStore("objects").put(
              new Blob([new Uint8Array(f.bytes)], { type: f.mime }),
              JSON.stringify([f.sha256, f.bytes, f.mime, f.encoding]),
            );
          };
          tx.oncomplete = () => resolve(name);
        };
      }),
  );
  const before = assets().length;
  await page.locator("[data-enter-game=gomoku]").click();
  await page.locator("[data-desktop-game-download=gomoku]").waitFor();
  check(
    "corruption blocks start without auto download",
    !page.url().includes("lobby") && assets().length === before,
  );
  await download(page);
  assert.deepEqual(assets().slice(before), [corrupt]);
  report.checks.push("repair transfers one changed object");
  await page.evaluate(async () => {
    for (const k of await caches.keys()) await caches.delete(k);
  });
  const network = await page.context().newCDPSession(page);
  await network.send("Network.enable");
  await network.send("Network.clearBrowserCache");
  await network.send("Network.setCacheDisabled", { cacheDisabled: true });
  const opened = assets().length;
  await page.locator("[data-enter-game=gomoku]").click();
  await page.locator(".lobby-create").click();
  await page.locator(".waiting-layout").waitFor();
  const room = (await state(page)).room;
  await second.goto(origin + "/?room=" + room.id);
  await second.locator("[data-enter-game=gomoku]").waitFor();
  check("invitation waits for library launch", !(await state(second)).room);
  await second.locator("[data-enter-game=gomoku]").click();
  await second.locator(".waiting-layout").waitFor();
  await button(second, "我准备好了");
  await button(page, "我准备好了");
  await button(page, "开始游戏");
  for (const user of [page, second])
    await user.locator('[data-gomoku-cell="112"]').waitFor({ timeout: 30000 });
  for (let i = 0; i < 80 && (await state(page)).room.loading; i++)
    await page.waitForTimeout(150);
  const first = (await state(page)).room.game.data.canPlace ? page : second;
  await first.locator('[data-gomoku-cell="112"]').click();
  await first.locator("[data-gomoku-confirm]").click();
  await first.locator('[data-gomoku-cell="112"] .gomoku-stone').waitFor();
  check(
    "web keeps its fullscreen action",
    (await page.locator("[data-fullscreen-enter]").count()) === 1,
  );
  check(
    "client has no page fullscreen control",
    (await second.locator("[data-fullscreen-toggle]").count()) === 0,
  );
  await shot(first, "game");
  report.afterLaunch = assets().slice(opened);
  check(
    "no game downloads from lobby through play",
    report.afterLaunch.length === 0,
  );
  await network.send("Network.setCacheDisabled", { cacheDisabled: false });
  await network.detach();
  await writeFile(join(data, "block-worker-update"), "1");
  await page.reload();
  await page
    .locator('[data-gomoku-cell="112"] .gomoku-stone')
    .waitFor({ timeout: 30000 });
  check("same device reconnect local", assets().length === opened);
  check(
    "reconnect keeps active local service without worker download",
    await page.evaluate(
      () => navigator.serviceWorker.controller?.state === "activated",
    ),
  );
  await rm(join(data, "block-worker-update"));
  const shopper = await fresh("购物玩家");
  await shopper.goto(origin + "/#game/gomoku");
  await button(shopper, "加入购物车");
  await shopper.goto(origin + "/#game/catan");
  await button(shopper, "加入购物车");
  await shopper.goto(origin + "/#cart");
  await shopper.locator("[data-purchase-cart]").click();
  await shopper.locator('[data-game-card="gomoku"]').waitFor();
  check(
    "free cart checkout",
    (await state(shopper)).library.length === 2 &&
      (await shopper.locator("[data-game-card]").count()) === 2,
  );
  await shopper.goto(origin + "/#game/gomoku");
  await shopper.locator('[data-view-library="gomoku"]').waitFor();
  check(
    "owned store has no launch or purchase",
    (await shopper
      .locator(
        "[data-enter-game],[data-purchase-game],[data-desktop-game-download]",
      )
      .count()) === 0,
  );
  report.passed = true;
} catch (e) {
  for (const [i, ctx] of browser.contexts().entries()) {
    const page = ctx.pages()[0];
    if (page && !page.isClosed()) await shot(page, "failure-" + i);
  }
  throw e;
} finally {
  await browser.close();
  app.kill("SIGTERM");
  await once(app, "exit");
  await rm(data, { recursive: true, force: true });
  await writeFile(
    join(out, "result.json"),
    JSON.stringify({ ...report, requests }, null, 2) + "\n",
  );
  console.log(JSON.stringify(report));
}
