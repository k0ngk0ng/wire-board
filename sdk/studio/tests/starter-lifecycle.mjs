import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const common = execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8" }).trim();
const workspace = dirname(resolve(root, common));
const task = resolve(process.env.KAKUTOU_LATENCY_ROOT ?? join(workspace, ".local/kakutou/latency"));
assert.equal(task, join(workspace, ".local/kakutou/latency"));
const label = process.argv[2] ?? "current";
assert.match(label, /^[a-z][a-z0-9-]*$/);
const scratch = join(task, "tmp/starter-lifecycle-" + process.pid);
const output = join(task, "evidence/starter-lifecycle", label);
const marker = join(task, "evidence/wasi-perf/quiet.json");
const id = randomUUID();
const hash = (value) => createHash("sha256").update(value).digest("hex");
const report = { passed: false, scope: "actual template React Board, paintRace and source-matched Go browser Wasm; controlled snapshot failures; lifecycle functional E2E, excludes StudioFrame and formal fluency certification", source: {}, cases: [] };
let browser, server;
await mkdir(scratch, { recursive: true });
await mkdir(output, { recursive: true });
assert.equal(JSON.parse(await readFile(marker, "utf8")).active, false);
const claim = { active: true, owner: "sync_compare", scope: "template lifecycle red/green functional", id, untilUTC: new Date(Date.now() + 90000).toISOString() };
await writeFile(marker + "." + id, JSON.stringify(claim));
await rename(marker + "." + id, marker);
try {
  const material = resolve(process.env.STUDIO_LIFECYCLE_COMPILED ?? join(task, "tmp/fluency-fixtures/v3/compiled/normal"));
  assert.ok(material.startsWith(task + "/"));
  const compiled = JSON.parse(await readFile(join(material, "compiled.json"), "utf8"));
  const archive = await readFile(join(material, "source.zip"));
  assert.equal(hash(archive), compiled.digest);
  const { unzipSync } = await import(pathToFileURL(join(workspace, "web/node_modules/fflate/esm/index.mjs")).href);
  const { default: ts } = await import(pathToFileURL(join(workspace, "web/node_modules/typescript/lib/typescript.js")).href);
  const files = unzipSync(archive);
  for (const name of ["client.go", "module.go"]) {
    const current = await readFile(join(root, "sdk/studio/starters/realtime/server", name + ".in"));
    assert.deepEqual(Buffer.from(files["games/realtime/server/" + name]), current);
    report.source[name] = hash(current);
  }
  const board = Buffer.from(compiled.board, "base64").toString("utf8");
  const syntax = ts.createSourceFile("compiled-board.js", board, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const runtime = syntax.statements[1].getText(syntax);
  assert.ok(runtime.includes("globalThis.Go"));
  const program = Buffer.from(compiled.browser, "base64");
  report.material = { source: compiled.digest, toolchain: compiled.toolchain, browser: hash(program) };
  for (const name of ["module.tsx", "scene.ts", "paint.ts"]) report.source[name] = hash(await readFile(join(root, "sdk/studio/starters/realtime/web", name)));
  const { build } = await import(pathToFileURL(join(workspace, "web/node_modules/esbuild/lib/main.js")).href);
  const built = await build({ entryPoints: [join(root, "sdk/studio/tests/starter-lifecycle.tsx")], outdir: scratch, bundle: true, write: false, format: "esm", platform: "browser", jsx: "automatic", nodePaths: [join(workspace, "web/node_modules")], define: { "process.env.NODE_ENV": '"production"' } });
  const entry = built.outputFiles.find((file) => file.path.endsWith(".js")).contents;
  server = createServer((request, response) => {
    const path = new URL(request.url, "http://127.0.0.1").pathname;
    if (path === "/") { response.setHeader("Content-Type", "text/html"); response.end('<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div><script src="/runtime.js"></script><script type="module" src="/entry.js"></script>'); }
    else if (path === "/runtime.js") { response.setHeader("Content-Type", "text/javascript"); response.end(runtime); }
    else if (path === "/entry.js") { response.setHeader("Content-Type", "text/javascript"); response.end(entry); }
    else if (path === "/browser.wasm") { response.setHeader("Content-Type", "application/wasm"); response.end(program); }
    else { response.statusCode = 404; response.end(); }
  });
  await new Promise((accept) => server.listen(0, "127.0.0.1", accept));
  const origin = "http://127.0.0.1:" + server.address().port;
  const playwright = process.env.STUDIO_LIFECYCLE_PLAYWRIGHT ?? process.env.JOYVERSE_PLAYWRIGHT;
  assert.ok(playwright, "STUDIO_LIFECYCLE_PLAYWRIGHT or JOYVERSE_PLAYWRIGHT is required");
  const { chromium } = await import(playwright);
  const browserEnv = { ...process.env, TMPDIR: scratch, XDG_CACHE_HOME: join(scratch, "cache"), XDG_CONFIG_HOME: join(scratch, "config") };
  for (const key of Object.keys(browserEnv)) if (/TOKEN|SECRET|PASSWORD|COOKIE|SESSION|ACCESS_KEY/i.test(key)) delete browserEnv[key];
  await Promise.all([mkdir(browserEnv.XDG_CACHE_HOME, { recursive: true }), mkdir(browserEnv.XDG_CONFIG_HOME, { recursive: true })]);
  browser = await chromium.launch({ headless: true, executablePath: process.env.UI_CHROME ?? "/Users/jason/Library/Caches/ms-playwright/chromium_headless_shell-1223/chrome-headless-shell-mac-arm64/chrome-headless-shell", env: browserEnv, args: ["--disable-background-networking", "--disable-crash-reporter", "--mute-audio"] });
  async function check(name, mode, action) {
    const page = await browser.newPage({ viewport: { width: 960, height: 800 }, hasTouch: true });
    page.setDefaultTimeout(2000);
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    const item = { name, passed: false, errors };
    try {
      await page.goto(origin + "/?mode=" + mode);
      await action(page);
      assert.deepEqual(errors, []);
      assert.deepEqual(await page.evaluate(() => window.lifecycle.trace.runtimeErrors), []);
      item.passed = true;
    } catch (error) { item.error = error.message; }
    finally {
      item.trace = await page.evaluate(() => window.lifecycle?.status()).catch(() => undefined);
      await page.screenshot({ path: join(output, name + ".png") });
      report.cases.push(item);
      await page.close();
    }
  }
  const ready = (page, count) => page.waitForFunction((value) => window.lifecycle.trace.ready.length === value, count, { timeout: 1800 });
  const retry = async (page, frame) => { await page.waitForTimeout(1100); await page.evaluate((value) => window.lifecycle.push(value), frame); };
  await check("paused-picture-reuse", "valid", async (page) => {
    await ready(page, 1);
    await page.evaluate(() => window.lifecycle.pause(true));
    await page.waitForFunction(() => window.lifecycle.status().enabled.every(value => !value));
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const before = await page.evaluate(() => window.lifecycle.status());
    await page.waitForTimeout(140);
    const held = await page.evaluate(() => window.lifecycle.status());
    assert.equal(held.paints.length, before.paints.length, "paused frames must reuse the existing actual canvas");
    assert.equal(held.pixel, before.pixel);
    assert.equal(held.ready.length, 1);
    assert.equal(held.rules.filter(entry => entry.op === "advance").length, before.rules.filter(entry => entry.op === "advance").length);
    await page.evaluate(() => { window.lifecycle.pause(false); window.lifecycle.startUpdates(); });
    await page.waitForFunction(() => window.lifecycle.status().enabled.every(Boolean));
    await page.locator("canvas").focus();
    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(80);
    await page.keyboard.up("ArrowRight");
    const resumed = await page.evaluate(() => window.lifecycle.status());
    assert.ok(resumed.paints.length > held.paints.length);
    assert.ok(resumed.paints.slice(held.paints.length).some(paint => paint.pixel !== held.pixel));
    assert.equal(resumed.ready.length, 1);
    assert.equal(resumed.maximumPaintsPerRAF, 1);
  });
  await check("first-failure-recovery", "transient", async (page) => {
    await page.waitForFunction(() => window.lifecycle.trace.requests.length === 1);
    await retry(page, 6);
    await ready(page, 1);
    await page.evaluate(() => window.lifecycle.startUpdates());
    await page.locator("button[data-direction=right]").waitFor({ state: "visible" });
    await page.waitForFunction(() => window.lifecycle.status().enabled.every(Boolean));
    const before = await page.evaluate(() => ({ paints: window.lifecycle.trace.paints.length, pixel: window.lifecycle.status().pixel }));
    await page.locator("canvas").focus();
    await page.keyboard.down("ArrowRight");
    await page.waitForTimeout(80);
    await page.keyboard.up("ArrowRight");
    const target = await page.locator("button[data-direction=right]").boundingBox();
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ id: 1, x: Math.round(target.x + target.width / 2), y: Math.round(target.y + target.height / 2) }] });
    await page.waitForTimeout(80);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(80);
    const state = await page.evaluate(() => window.lifecycle.status());
    assert.deepEqual(state.failures, []);
    assert.equal(state.ready.length, 1);
    assert.equal(state.ready[0].paint.epoch, "lifecycle-1");
    assert.ok(state.paints.length > before.paints + 5);
    assert.ok(state.paints.slice(before.paints).some((paint) => paint.pixel !== before.pixel));
    assert.ok(state.paints.at(-1).frame > state.ready[0].paint.frame);
    assert.ok(state.native.some((event) => event.type === "keydown" && event.trusted));
    assert.ok(state.native.some((event) => event.type === "pointerdown" && event.pointerType === "touch" && event.trusted));
    assert.ok(state.inputs.some((input) => input.buttons === 1));
    assert.equal(state.inputs.at(-1).buttons, 0);
    assert.equal(state.maximumPaintsPerRAF, 1);
  });
  await check("new-epoch-recovery", "epoch", async (page) => {
    await ready(page, 1);
    await page.evaluate(() => window.lifecycle.switchEpoch());
    await page.waitForFunction(() => window.lifecycle.trace.requests.some((entry) => entry.epoch === "lifecycle-2"));
    await page.waitForTimeout(70);
    assert.equal(await page.evaluate(() => window.lifecycle.trace.ready.length), 1);
    await retry(page, 6);
    await ready(page, 2);
    const state = await page.evaluate(() => window.lifecycle.status());
    assert.deepEqual(state.failures, []);
    assert.equal(state.ready[1].paint.epoch, "lifecycle-2");
    assert.notEqual(state.ready[1].paint.pixel, state.ready[0].paint.pixel);
    assert.ok(state.rules.some((entry) => entry.op === "restore" && entry.epoch === "lifecycle-2"));
    assert.ok(state.ready[1].atMS >= state.ready[1].paint.atMS);
    assert.equal(state.maximumPaintsPerRAF, 1);
  });
  await check("continuous-failure", "persistent", async (page) => {
    await page.waitForFunction(() => window.lifecycle.trace.requests.length === 1);
    await page.waitForTimeout(2200);
    const state = await page.evaluate(() => window.lifecycle.status());
    assert.deepEqual(state.failures, []);
    assert.equal(state.ready.length, 0);
    assert.equal(state.paints.length, 0);
    assert.equal(state.requests.length, 3);
    assert.match(state.alert, /temporary snapshot failure/);
    assert.ok(state.requests.every((entry, index) => !index || entry.atMS - state.requests[index - 1].atMS >= 1000));
  });
  await check("pending-dispose", "pending", async (page) => {
    await page.waitForFunction(() => window.lifecycle.status().pending === 1);
    await page.evaluate(() => { window.lifecycle.unmount(); window.lifecycle.finishPending(); });
    await page.waitForTimeout(120);
    const state = await page.evaluate(() => window.lifecycle.status());
    assert.equal(state.canvas, false);
    assert.equal(state.paints.length, 0);
    assert.equal(state.ready.length, 0);
    assert.deepEqual(state.failures, []);
    assert.equal(state.rules.filter((entry) => entry.op === "restore").length, 0);
  });
  await check("ready-dispose", "valid", async (page) => {
    await ready(page, 1);
    await page.evaluate(() => window.lifecycle.startUpdates());
    await page.waitForTimeout(120);
    const before = await page.evaluate(() => { window.lifecycle.unmount(); return window.lifecycle.status(); });
    await page.keyboard.press("ArrowRight");
    await page.waitForTimeout(120);
    const state = await page.evaluate(() => window.lifecycle.status());
    assert.equal(state.canvas, false);
    assert.equal(state.paints.length, before.paints.length);
    assert.equal(state.ready.length, 1);
    assert.deepEqual(state.failures, []);
    assert.equal(state.inputs.length, before.inputs.length);
    assert.equal(state.rules.filter((entry) => entry.op === "dispose").length, 1);
  });
  report.passed = report.cases.every((item) => item.passed);
} catch (error) { report.error = error.message; }
finally {
  if (browser) await browser.close();
  if (server) await new Promise((accept) => server.close(accept));
  await writeFile(join(output, "result.json"), JSON.stringify(report, null, 2) + "\n");
  await rm(scratch, { recursive: true, force: true });
  const current = JSON.parse(await readFile(marker, "utf8"));
  if (current.id === id) await writeFile(marker, JSON.stringify({ ...claim, active: false, releasedUTC: new Date().toISOString() }));
}
process.stdout.write(JSON.stringify({ passed: report.passed, error: report.error, cases: report.cases.map(({ name, passed, error }) => ({ name, passed, error })), source: report.source, output }) + "\n");
if (!report.passed) process.exitCode = 1;
