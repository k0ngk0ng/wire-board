import assert from "node:assert/strict";
import { writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const origin = process.argv[2];
const out = resolve(".local/nineball/verification/browser");
mkdirSync(out, { recursive: true });
const { chromium } = await import(
  pathToFileURL(resolve(process.env.PLAYWRIGHT_CORE))
);
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  args: [
    "--disable-background-networking",
    "--disable-breakpad",
    "--disable-crash-reporter",
    "--disable-component-update",
    "--no-first-run",
  ],
});
const results = { passed: false, devices: [], errors: [] };
const record = () =>
  writeFileSync(resolve(out, "result.json"), JSON.stringify(results, null, 2));
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function run(label, viewport, hasTouch) {
  const context = await browser.newContext({
    viewport,
    hasTouch,
    isMobile: hasTouch,
    locale: "zh-CN",
  });
  const page = await context.newPage();
  page.setDefaultTimeout(20000);
  const report = { label, viewport, hasTouch, requests: [], screens: [] };
  results.devices.push(report);
  const post = async (path, data) => {
    const r = await context.request.post(origin + "/api/" + path, { data });
    assert.ok(r.ok(), path + " " + (await r.text()));
    return r.json();
  };
  const state = async () =>
    (await (await context.request.get(origin + "/api/state")).json()).room;
  const command = async (type, extra = {}) => {
    const room = await state();
    return post("rooms/" + room.id, {
      type,
      version: room.version,
      nonce: crypto.randomUUID(),
      ...extra,
    });
  };
  const shot = page.locator(".nineball-shoot");
  const table = page.locator(".nineball-table");
  const waitPhase = (phase) =>
    page.locator('.nineball-board[data-phase="' + phase + '"]').waitFor();
  const press = (locator) => (hasTouch ? locator.tap() : locator.click());
  const screen = async (name) => {
    const file = label + "-" + name + ".png";
    await page.screenshot({ path: resolve(out, file) });
    report.screens.push(file);
  };
  const errors = results.errors;
  page.on("pageerror", (e) => errors.push(label + " " + e.message));
  context.on("response", (r) => {
    const u = new URL(r.url());
    if (u.pathname.startsWith("/nineball/") && !r.fromServiceWorker())
      report.requests.push(u.pathname);
    if (u.pathname.includes("nineball") && !r.ok() && r.status() !== 304)
      errors.push(label + " " + r.status() + " " + u.pathname);
  });
  try {
    await post("register", {
      name: "球手" + label,
      password: "nineball-test-only",
      invite: "nineball-local",
    });
    const controls = await (
      await context.request.get(origin + "/api/controllers?game=nineball")
    ).json();
    await post("controllers/game:nineball", controls.profiles["game:nineball"]);
    await page.goto(origin);
    await press(page.locator('[data-game-card="nineball"]').first());
    await press(page.locator('[data-download-game="nineball"]').first());
    await press(page.locator(".lobby-create"));
    await press(page.locator("[data-add-bot]"));
    await press(page.getByRole("button", { name: "我准备好了", exact: true }));
    await press(page.getByRole("button", { name: "开始游戏", exact: true }));
    await waitPhase("aim");
    await page.locator("[data-game-loading]").waitFor({ state: "hidden" });
    await page.waitForFunction(
      () => !document.querySelector(".nineball-shoot")?.disabled,
    );
    await page.waitForFunction(() =>
      [...document.querySelectorAll(".nineball-board img")].every(
        (img) => img.complete && img.naturalWidth,
      ),
    );
    const initial = await state();
    assert.equal(initial.kind, "nineball");
    assert.equal(initial.seats[1].bot, true);
    assert.ok(initial.turnDeadline > Date.now() + 45000);
    report.cold = report.requests.length;
    assert.equal(new Set(report.requests).size, 32);
    await delay(500);
    await screen("opening");
    await press(page.locator("[data-fullscreen-toggle]").first());
    await page.locator("[data-room-fullscreen]").waitFor();
    const check = async () => {
      const v = page.viewportSize();
      for (const element of [
        table,
        shot,
        page.locator(".nineball-power input"),
      ]) {
        const b = await element.boundingBox();
        assert.ok(
          b &&
            b.x >= -1 &&
            b.x + b.width <= v.width + 1 &&
            b.y >= -1 &&
            b.y + b.height <= v.height + 1,
          JSON.stringify({ b, v }),
        );
      }
    };
    await check();
    if (hasTouch) {
      const { x, y, width, height } = await table.boundingBox();
      const c = await context.newCDPSession(page);
      const point = (id, left, top) => ({
        id,
        x: x + width * left,
        y: y + height * top,
      });
      const touch = (type, ...touchPoints) =>
        c.send("Input.dispatchTouchEvent", { type, touchPoints });
      await touch("touchStart", point(1, 0.6, 0.3));
      await touch("touchMove", point(1, 0.6, 0.4));
      await touch("touchStart", point(1, 0.6, 0.4), point(2, 0.3, 0.6));
      await touch("touchEnd", point(1, 0.6, 0.4));
      await touch("touchCancel");
      assert.equal((await state()).game.data.ply, 0);
      await page.touchscreen.tap(x + width * 0.7, y + height * 0.3);
      assert.notEqual(await table.getAttribute("data-angle"), "0");
      await screen("aim");
      await page.setViewportSize({
        width: viewport.height,
        height: viewport.width,
      });
      await delay(350);
      await check();
      await screen("rotated");
    } else {
      await table.click({ position: { x: 400, y: 125 } });
      const angle = await table.getAttribute("data-angle");
      await page.keyboard.press("ArrowRight");
      await page.waitForFunction(
        (old) =>
          document.querySelector(".nineball-table").dataset.angle !== old,
        angle,
      );
      await screen("aim");
    }
    const range = page.locator(".nineball-power input");
    const rect = await range.boundingBox();
    if (hasTouch)
      await page.touchscreen.tap(rect.x + 2, rect.y + rect.height / 2);
    else await page.mouse.click(rect.x + 2, rect.y + rect.height / 2);
    assert.ok(Number(await range.inputValue()) < 10);
    await press(shot);
    await page.waitForFunction(
      () => Number(document.querySelector(".nineball-board")?.dataset.ply) >= 1,
    );
    report.first = (await state()).game.data.last;
    assert.equal(report.first.foul, true);
    await press(
      page.locator("[data-room-fullscreen] [data-fullscreen-toggle]"),
    );
    await page.locator("[data-room-fullscreen]").waitFor({ state: "hidden" });
    await command("autoplay", { enabled: true });
    for (const end = Date.now() + 180000; Date.now() < end;) {
      const r = await state();
      if (r.status === "finished") {
        assert.equal(r.game.winners.length, 1);
        report.finished = {
          ply: r.game.data.ply,
          winners: r.game.winners,
          reason: r.game.data.reason,
        };
        break;
      }
      await delay(500);
    }
    assert.ok(report.finished, "computer did not finish");
    await waitPhase("done");
    await screen("result");
    report.afterReady = report.requests.slice(report.cold);
    assert.deepEqual(report.afterReady, []);
    record();
  } catch (error) {
    await screen("error");
    console.error(
      label,
      (await page.locator("body").innerText()).slice(-750),
      error,
    );
    throw error;
  } finally {
    await context.close();
  }
}
async function twoPlayers() {
  const both = await Promise.all(
    [false, true].map(async (touch) => {
      const context = await browser.newContext({
        viewport: touch
          ? { width: 390, height: 844 }
          : { width: 1280, height: 800 },
        hasTouch: touch,
        isMobile: touch,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      page.setDefaultTimeout(16000);
      page.on("pageerror", (e) => results.errors.push(e.message));
      const post = async (path, data) => {
        const response = await context.request.post(origin + "/api/" + path, {
          data,
        });
        assert.ok(response.ok(), await response.text());
        return response.json();
      };
      const state = async () =>
        (await (await context.request.get(origin + "/api/state")).json()).room;
      await post("register", {
        name: touch ? "摆球方" : "开球方",
        invite: "nineball-local",
        password: "nineball-test-only",
      });
      return { context, page, post, state };
    }),
  );
  const [a, b] = both;
  try {
    const { id } = await a.post("rooms", { kind: "nineball", capacity: 2 });
    const command = async (client, type) =>
      client.post("rooms/" + id, {
        type,
        version: (await a.state()).version,
        nonce: crypto.randomUUID(),
      });
    await command(b, "join");
    for (const client of both) {
      await client.page.goto(origin);
      await client.page.locator(".waiting-layout").waitFor();
      await command(client, "ready");
    }
    await command(a, "start");
    const ready = async (page) => {
      await page.locator(".nineball-board").waitFor();
      await page.locator("[data-game-loading]").waitFor({ state: "hidden" });
      await delay(500);
    };
    await Promise.all(both.map((c) => ready(c.page)));
    const board = a.page.locator(".nineball-table");
    const range = a.page.locator(".nineball-power input");
    await range.press("Home");
    assert.equal(await range.inputValue(), "1");
    await board.focus();
    await a.page.keyboard.press("Enter");
    await b.page.locator('[data-phase="place"]').waitFor();
    assert.ok(await a.page.locator(".nineball-shoot").isDisabled());
    const table = b.page.locator(".nineball-table");
    await table.scrollIntoViewIfNeeded();
    const box = await table.boundingBox();
    await b.page.touchscreen.tap(
      box.x + box.width / 2,
      box.y + (box.height * 1150) / 1600,
    );
    assert.ok(await b.page.locator(".nineball-shoot").isDisabled());
    await b.page.touchscreen.tap(
      box.x + box.width * 0.5,
      box.y + box.height * 0.4,
    );
    await b.page.screenshot({
      path: resolve(out, "two-players-placement.png"),
    });
    await b.page.locator(".nineball-shoot").tap();
    await a.page.locator('[data-ply="2"][data-phase="aim"]').waitFor();
    const before = await a.state();
    assert.equal(before.game.data.turn, 1);
    await b.page.reload();
    await ready(b.page);
    const rejoined = await b.state();
    assert.deepEqual(rejoined.game.data.balls, before.game.data.balls);
    assert.equal(rejoined.turnDeadline, before.turnDeadline);
    await b.page.locator(".nineball-shoot").tap();
    await a.page.locator('[data-phase="rolling"]').waitFor();
    await a.page.screenshot({ path: resolve(out, "two-players-shot.png") });
    await a.page.locator('[data-ply="3"]').waitFor();
    const final = await a.state();
    assert.deepEqual(final.game.data.balls, (await b.state()).game.data.balls);
    assert.notDeepEqual(final.game.data.balls, before.game.data.balls);
    results.twoPlayers = {
      invalidPlacementBlocked: true,
      placed: before.game.data.balls[0],
      reloadKeptDeadline: true,
      shot: final.game.data.last,
    };
  } catch (error) {
    for (const [i, c] of both.entries()) {
      console.error(
        "twoPlayers",
        i,
        (await c.page.locator("body").innerText()).slice(-550),
      );
      await c.page.screenshot({
        path: resolve(out, "dual-error-" + i + ".png"),
      });
    }
    throw error;
  } finally {
    for (const client of both) await client.context.close();
  }
}

try {
  await twoPlayers();
  const cases = [
    ["PC", { width: 1440, height: 900 }, false],
    ["Mobile", { width: 320, height: 680 }, true],
    ["Pad", { width: 820, height: 1180 }, true],
  ];
  const outcomes = await Promise.allSettled(cases.map((args) => run(...args)));
  for (const item of outcomes)
    if (item.status === "rejected") throw item.reason;
  assert.deepEqual(results.errors, []);
  results.passed = true;
} finally {
  record();
  await browser.close();
}
