import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as wait } from "node:timers/promises";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const root = fileURLToPath(new URL("../../../", import.meta.url));
const vehicle = process.argv[3];
if (vehicle)
  assert(["model3", "ae86", "evo10", "spyderrs", "octavia", "tesla", "mustang", "veyron"].includes(vehicle));
const base = path.join(root, vehicle ? ".local/racing/cockpits" : ".local/racing/shanghai/game");
const dist = path.join(base, vehicle ? "tmp/dist" : "dist");
const mode = process.argv[2] || "day";
assert(["day", "night"].includes(mode));
const out = path.join(base, "evidence", vehicle || "", mode);
const tmp = path.join(base, "tmp", "browser-" + process.pid);
const caches = { GOCACHE: path.join(root, ".local/go-build"), GOMODCACHE: path.join(root, ".local/go-mod") };
await Promise.all([tmp, out, ...Object.values(caches)].map((p) => mkdir(p, { recursive: true })));
const status = { passed: false, mode, errors: [], shots: [], requests: [], inputs: [] };
const env = {
  ...process.env,
  ...caches,
  GOTELEMETRY: "off",
  GOTOOLCHAIN: "local",
  GOTMPDIR: tmp,
  TMPDIR: tmp,
  WIRE_BOARD_RACING_BROWSER: "1",
  WIRE_BOARD_RACING_BROWSER_OUT: tmp,
  WIRE_BOARD_RACING_BROWSER_DIST: dist,
  WIRE_BOARD_RACING_ASSETS: "",
};
const server = spawn(
  "go",
  ["test", "-count=1", "-timeout=20m", "-run", "^TestRacingBrowserFixture$", "./games/racing/tests"],
  { cwd: root, env, stdio: "inherit" },
);
const closed = new Promise((resolve) => server.on("exit", resolve));
let ctx, page;
async function until(read, ms = 30000) {
  const end = Date.now() + ms;
  while (Date.now() < end && server.exitCode === null) {
    const x = await read();
    if (x) return x;
    await wait(160);
  }
  throw Error("timeout: " + String(read) + " " + JSON.stringify(status.errors));
}
async function snap(name) {
  await page.screenshot({ path: path.join(out, name + ".jpg"), quality: 93 });
  status.shots.push(name);
}
try {
  const origin = await until(() => readFile(path.join(tmp, "url"), "utf8").catch(() => null), 150000);
  assert(/^http:\/\/127\.0\.0\.1:\d+$/.test(origin));
  process.env.TMPDIR = tmp;
  ctx = await chromium.launchPersistentContext(path.join(tmp, "profile"), {
    headless: true,
    executablePath: process.env.CHROMIUM,
    viewport: { width: 1440, height: 940 },
    hasTouch: true,
    env: { ...env, HOME: tmp, XDG_CACHE_HOME: tmp },
    args: [
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "--disable-background-networking",
      "--disable-crash-reporter",
      "--disable-breakpad",
      "--mute-audio",
    ],
  });
  page = ctx.pages()[0];
  if (vehicle) {
    const resources = JSON.parse(await readFile(path.join(root, "assets/resources.json"), "utf8")).files;
    for (const [asset, item] of Object.entries(resources)) {
      if (!asset.startsWith("games/racing/assets/public/racing/v3/previews/")) continue;
      await page.route("**/" + item.key, (request) =>
        request.fulfill({
          path: path.join(root, asset),
          contentType: "image/webp",
          headers: { "Access-Control-Allow-Origin": "*" },
        }),
      );
    }
  }
  page.on("pageerror", (error) => status.errors.push(error.message));
  page.on("console", (msg) => {
    if (/GL_INVALID|INVALID_OPERATION|WebGLProgram: Shader Error/.test(msg.text())) status.errors.push(msg.text());
  });
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (url.pathname.includes("/racing/")) status.requests.push(url.pathname);
  });
  page.on("response", (r) => {
    const url = new URL(r.url());
    if (url.pathname.includes("/racing/") && !r.ok()) status.errors.push(r.status() + " " + url.pathname);
  });
  await page.goto(origin);
  async function api(route, data) {
    const response = await ctx.request.fetch(origin + "/api" + route, {
      method: data ? "POST" : "GET",
      headers: { Origin: origin },
      data,
    });
    assert(response.ok(), route + " " + response.status() + " " + (response.ok() ? "" : await response.text()));
    return response.json();
  }
  const room = async () => (await api("/state")).room;
  const game = async () => (await room()).game?.data;
  async function command(type) {
    const r = await room();
    await api("/rooms/" + r.id, { type, version: r.version, nonce: randomUUID() });
  }
  await api("/login", { name: "赛车验收管理员", password: "racing-browser-test-only" });
  await api("/admin/games/racing", { enabled: true });
  await api("/rooms", { kind: "racing", capacity: 8 });
  await page.reload();
  const trackChoice = page.locator('select[aria-label="赛道"]');
  await trackChoice.waitFor();
  assert.equal(await trackChoice.locator("option").first().getAttribute("value"), "shanghai");
  assert.equal(await trackChoice.inputValue(), "shanghai");
  assert.equal((await room()).options.track, "shanghai");
  await page.locator('select[aria-label="时段"]').selectOption(mode);
  await page.locator('input[aria-label="比赛圈数"]').fill("1");
  await until(() =>
    page
      .locator("[data-racing-preview=track]")
      .evaluate((e) => e.naturalWidth === 384 && e.alt.includes("上海国际赛车场")),
  );
  if (vehicle) {
    await page.locator('select[aria-label="车型"]').selectOption(vehicle);
    await until(async () => (await room()).options.vehicles[0] === vehicle);
    const cars = JSON.parse(await readFile(path.join(root, "games/racing/web/classic-vehicles.json"), "utf8"));
    const expected = cars.find((car) => car.id === vehicle).name;
    await until(() =>
      page
        .locator("[data-racing-preview=vehicle]")
        .evaluate(
          (img, name) => img.complete && img.naturalWidth >= 300 && img.alt === name + "外观缩略图",
          expected,
        ),
    );
  }
  if (vehicle) {
    const own = page.getByLabel("车漆", { exact: true });
    const preview = page.locator("[data-racing-preview=vehicle]");
    const change = async (paint) => {
      const previous = await preview.getAttribute("src");
      await own.selectOption(paint);
      await until(async () => (await room()).options.paints?.[0] === paint);
      await until(() =>
        preview.evaluate((img, src) => img.complete && img.naturalWidth >= 300 && img.src !== src, previous),
      );
    };
    assert.equal(await own.locator("option").count(), 10);
    await change("blue");
    await change("white");
    await page.setViewportSize({ width: 320, height: 780 });
    await own.scrollIntoViewIfNeeded();
    await until(() => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await snap("paint-mobile");
    await page.setViewportSize({ width: 1440, height: 940 });
  }
  await snap("selection");
  assert(!status.requests.some((url) => url.endsWith(".glb")));
  await command("add_bot");
  if (vehicle) {
    const bot = page.locator('[data-waiting-seat="1"] select[data-racing-paint]');
    await bot.selectOption("green");
    await until(async () => (await room()).options.paints?.[1] === "green");
    await snap("paint-bot");
    assert(!status.requests.some((url) => url.endsWith(".glb")));
  }
  await command("ready");
  await command("start");
  await page.waitForSelector("canvas[data-classic]", { timeout: 90000 });
  await until(async () => (await game())?.phase === "racing");
  const initial = await game();
  if (vehicle) {
    assert.deepEqual(initial.options.paints.slice(0, 2), ["white", "green"]);
    status.paints = initial.options.paints;
  }
  const canvas = page.locator("canvas[data-classic]");
  await canvas.scrollIntoViewIfNeeded();
  status.geometry = await canvas.getAttribute("data-geometry");
  assert.equal(initial.track.geometry, status.geometry);
  assert.equal(initial.track.id, "shanghai");
  assert.equal(initial.options.timeOfDay, mode);
  assert.equal(await canvas.getAttribute("data-props-count"), "18");
  const tracks = status.requests.filter((url) => url.includes("/tracks/") && url.endsWith(".glb"));
  assert.equal(tracks.length, 1);
  assert(tracks[0].endsWith(mode === "night" ? "shanghai-night.glb" : "shanghai.glb"));
  const before = status.requests.length;
  await snap("grid");
  await canvas.click();
  await page.keyboard.press("m");
  const map = page.locator(".racing-map-modal .racing-world");
  await map.waitFor();
  await until(async () => Number(await map.getAttribute("data-camera-y")) < -1500);
  await map.hover();
  await page.mouse.wheel(0, 620);
  await until(async () => Math.round(Number(await map.getAttribute("data-scale")) * 100) < 90);
  const mini = page.locator(".racing-map-modal .racing-minimap");
  const thumbnail = await mini.boundingBox();
  await page.mouse.move(thumbnail.x + thumbnail.width / 2, thumbnail.y + thumbnail.height / 2);
  await page.mouse.down();
  await page.mouse.move(thumbnail.x + thumbnail.width * 0.66, thumbnail.y + thumbnail.height * 0.55, { steps: 4 });
  await page.mouse.up();
  await until(async () => (await map.getAttribute("data-follow")) === "false");
  await snap("map");
  await page.getByRole("button", { name: "跟车", exact: true }).click();
  await until(
    async () =>
      (await map.getAttribute("data-follow")) === "true" &&
      Math.round(Number(await map.getAttribute("data-scale")) * 100) === 110,
  );
  await page.locator('.racing-map-modal button[aria-label="关闭"]').click();
  await map.waitFor({ state: "hidden" });
  await canvas.click();
  await page.keyboard.down("w");
  await until(async () => Math.round((await game()).cars[0].speed) > 60);
  await snap("keyboard");
  if (vehicle) {
    assert.equal(await canvas.getAttribute("data-vehicle"), vehicle);
    assert.equal(initial.cars[0].vehicle, vehicle);
    const models = status.requests.filter((url) => url.includes("/cars/") && url.endsWith(".glb"));
    if (["ae86", "model3"].includes(vehicle)) assert(models.some((url) => url.endsWith("/" + vehicle + ".glb")));
    assert(!models.some((url) => !initial.cars.some((car) => url.endsWith("/" + car.vehicle + ".glb"))));
    for (const mode of [1, 2, 3]) {
      await page.keyboard.press("c");
      await until(async () => (await canvas.getAttribute("data-camera-mode")) === String(mode));
    }
    await until(async () =>
      JSON.parse((await canvas.getAttribute("data-cockpit-dynamics")) || "[]").some(
        (item) => item.kind === "steering",
      ),
    );
    await snap("cockpit");
  }
  await page.keyboard.up("w");
  await page.keyboard.press("r");
  await until(async () => (await game()).cars[0].lastReset > 0);
  await wait(2200);
  await page.getByRole("button", { name: "开启托管", exact: true }).click();
  await page.getByRole("button", { name: "取消托管", exact: true }).click();
  const session = await ctx.newCDPSession(page);
  for (const [width, height] of [
    [320, 844],
    [844, 390],
    [768, 1024],
    [1024, 768],
  ]) {
    await page.setViewportSize({ width, height });
    const pedal = page.locator(".racing-throttle");
    await pedal.scrollIntoViewIfNeeded();
    const box = await pedal.boundingBox();
    const target = { id: 1, x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2) };
    const start = (await game()).cars[0];
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [target] });
    await until(async () => {
      const car = (await game()).cars[0];
      return car.seq > start.seq && Math.round(car.throttle * 100) > 70;
    });
    await snap("touch-" + width);
    await session.send("Input.dispatchTouchEvent", {
      type: height > width ? "touchCancel" : "touchEnd",
      touchPoints: [],
    });
    await until(async () => Math.round((await game()).cars[0].throttle * 100) === 0);
    const car = (await game()).cars[0];
    status.inputs.push({ width, height, speed: car.speed, progress: car.progress, seq: car.seq });
  }
  assert.equal(status.requests.slice(before).filter((u) => /\.(glb|png|webp|flac|mp3)$/.test(u)).length, 0);
  await page.setViewportSize({ width: 1440, height: 940 });
  await page.getByRole("button", { name: "开启托管", exact: true }).click();
  await canvas.scrollIntoViewIfNeeded();
  await until(async () => {
    const c = (await game()).cars[0];
    return c.routeIndex > 185 && c.speed > 0;
  }, 65000);
  await snap("first-turn");
  if (!vehicle && mode === "day") {
    await until(async () => {
      const c = (await game()).cars[0];
      return c.progress >= 44900;
    }, 230000);
    await snap("back-straight");
    await until(async () => {
      const data = await game();
      if (data?.cars?.[0]?.finishAt) {
        status.finish = data.cars[0].finishAt;
        return true;
      }
      return false;
    }, 90000);
    await snap("finish");
  }
  assert.deepEqual(status.errors, []);
  status.passed = true;
} catch (error) {
  if (page) {
    console.log((await page.locator("body").innerText()).slice(-700));
    await snap("failure").catch(() => {});
  }
  throw error;
} finally {
  await ctx?.close();
  await writeFile(path.join(tmp, "stop"), "");
  await closed;
  await rm(tmp, { recursive: true, force: true });
  await writeFile(path.join(out, "browser.json"), JSON.stringify(status, null, 2) + "\n");
  console.log(JSON.stringify(status));
}
