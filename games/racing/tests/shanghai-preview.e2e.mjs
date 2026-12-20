import assert from "node:assert/strict";
import { mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const dir = path.join(root, ".local/racing/shanghai");
const evidence = path.join(dir, "evidence");
const scratch = path.join(dir, "tmp", "browser-" + process.pid);
await Promise.all([evidence, scratch].map((folder) => mkdir(folder, { recursive: true })));
const index = path.join(dir, "index.html");
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_CORE || "playwright-core");
const report = { views: [], errors: [], requests: [], passed: false };
let context;
try {
  const html = await readFile(index);
  report.sha256 = createHash("sha256").update(html).digest("hex");
  assert(!(await readdir(dir)).some((file) => file.endsWith(".glb")));
  process.env.TMPDIR = scratch;
  context = await chromium.launchPersistentContext(path.join(scratch, "profile"), {
    headless: true,
    executablePath: process.env.CHROMIUM,
    args: [
      "--enable-unsafe-swiftshader",
      "--use-angle=swiftshader",
      "--use-gl=angle",
      "--disable-breakpad",
      "--disable-crash-reporter",
      "--disable-background-networking",
    ],
    viewport: { width: 1600, height: 960 },
    hasTouch: true,
    offline: true,
    env: { ...process.env, HOME: scratch, XDG_CACHE_HOME: scratch, TMPDIR: scratch },
  });
  const page = context.pages()[0];
  page.on("pageerror", (error) => report.errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" || /GL_INVALID|INVALID_OPERATION/.test(message.text()))
      report.errors.push(message.text());
  });
  page.on("request", (req) => {
    if (/^https?:/.test(req.url())) report.requests.push(req.url());
  });
  await page.goto(pathToFileURL(index).href);
  await page.waitForSelector("#scene[data-ready]", { timeout: 30000 });
  const stats = await page.locator("#scene").evaluate((node) => JSON.parse(node.dataset.ready));
  report.stats = stats;
  assert.equal(stats.lengthMm, 5451000);
  assert.equal(stats.joinMm, 0);
  assert.equal(stats.left, 7);
  assert.equal(stats.right, 9);
  assert.equal(stats.widthMinMm, 13000);
  assert.equal(stats.widthMaxMm, 15000);
  assert.equal(stats.elevationMm, 6740);
  assert.equal(stats.wings, 2);
  assert.equal(stats.canopies, 26);
  assert.equal(stats.gates, 33);
  assert(stats.triangles > 50000 && stats.triangles < 1800000);
  const capture = async (name) => {
    await page.evaluate(
      () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))),
    );
    const measured = await page.evaluate(() => {
      const canvas = document.querySelector("#scene");
      const frame = document.createElement("canvas");
      frame.width = 64;
      frame.height = 36;
      const ctx = frame.getContext("2d");
      ctx.drawImage(canvas, 0, 0, 64, 36);
      const bytes = ctx.getImageData(0, 0, 64, 36).data;
      const samples = new Set();
      for (let at = 0; at < bytes.length; at += 4)
        samples.add((bytes[at] >> 3) * 1024 + (bytes[at + 1] >> 3) * 32 + (bytes[at + 2] >> 3));
      const visible = [...document.querySelectorAll("button,input")].filter(
        (node) => node.offsetWidth && node.getBoundingClientRect().width > 0 && node.closest("dialog") === null,
      );
      const clipped = visible
        .filter((node) => {
          const box = node.getBoundingClientRect();
          return (
            Math.floor(box.left) < 0 ||
            Math.ceil(box.right) > innerWidth ||
            Math.floor(box.top) < 0 ||
            Math.ceil(box.bottom) > innerHeight
          );
        })
        .map((node) => node.id || node.textContent);
      return { colors: samples.size, clipped, view: canvas.dataset.view, width: innerWidth, height: innerHeight };
    });
    const buffer = await page.screenshot({ path: path.join(evidence, name + ".jpg"), quality: 94 });
    report.views.push({ name, ...measured, sha256: createHash("sha256").update(buffer).digest("hex") });
    assert(measured.colors > 35, JSON.stringify(measured));
    assert.deepEqual(measured.clipped, []);
  };
  for (const view of ["straight", "grid", "snail", "esses", "bank", "hairpin", "overview"]) {
    await page.locator('button[data-view="' + view + '"]').click();
    await capture(view);
    assert.equal(report.views.at(-1).view, view);
  }
  await page.mouse.move(825, 410);
  await page.mouse.down();
  await page.mouse.move(980, 450, { steps: 4 });
  await page.mouse.up();
  await page.mouse.wheel(0, -280);
  await capture("orbit");
  assert.notEqual(report.views.at(-1).sha256, report.views.at(-2).sha256);
  await page.locator("#reset").click();
  await page.locator("#play").click();
  await page.waitForFunction(() => Number(document.getElementById("position").value) > 5);
  await page.locator("#play").click();
  const slider = page.locator("#position");
  const previous = await slider.inputValue();
  await page.waitForTimeout(200);
  assert.equal(await slider.inputValue(), previous);
  await slider.fill("5448");
  await page.locator("#play").click();
  await page.waitForFunction(() => Number(document.getElementById("position").value) < 100);
  await page.locator("#play").click();
  await slider.fill("132");
  await capture("onboard");
  await page.locator("#info").click();
  assert(await page.locator("dialog").isVisible());
  await page.keyboard.press("Escape");
  for (const [width, height, view] of [
    [320, 700, "straight"],
    [844, 390, "snail"],
    [768, 1024, "overview"],
  ]) {
    await page.setViewportSize({ width, height });
    await page.locator('button[data-view="' + view + '"]').tap();
    await capture(view + "-" + width);
    assert.equal(report.views.at(-1).view, view);
  }
  assert.deepEqual(report.errors, []);
  assert.deepEqual(report.requests, []);
  report.passed = true;
} finally {
  await context?.close();
  await rm(scratch, { recursive: true, force: true });
  await writeFile(path.join(evidence, "report.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report));
}
