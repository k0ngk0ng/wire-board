import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { join, resolve } from "node:path";
import { readFile, writeFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { pathToFileURL } from "node:url";
const { chromium } = await import(
  pathToFileURL(process.env.JOYVERSE_PLAYWRIGHT)
);
const [bin, out] = process.argv.slice(2).map((v) => resolve(v));
await mkdir(out, { recursive: true });
const temp = await mkdtemp(join(out, "测试 场景 "));
const proc = spawn(bin, [], {
  stdio: ["pipe", "pipe", "inherit"],
  windowsHide: true,
});
const lines = createInterface({ input: proc.stdout });
const ask = async (request) => {
  const wait = once(lines, "line");
  proc.stdin.write(JSON.stringify(request) + "\n");
  const data = JSON.parse((await wait)[0]);
  assert.equal(data.ok, true, data.error);
  return data;
};
const browser = await chromium.launch({
  executablePath: process.env.JOYVERSE_CHROME,
  headless: true,
});
try {
  const game = await ask({ op: "create", dir: temp, source: "gomoku" });
  const dir = game.root;
  const path = "games/gomoku/web/Board.tsx";
  const before = await ask({ op: "read", dir, path });
  await ask({
    op: "save",
    dir,
    path,
    body: before.text.replaceAll("空点", "本机落点"),
    base: before.key,
  });
  const play = await ask({ op: "play", dir });
  const page = await browser.newPage({
    offline: true,
    viewport: { width: 1060, height: 720 },
  });
  const net = [];
  page.on("request", (r) => {
    if (/^https?:/.test(r.url())) net.push(r.url());
  });
  page.on("pageerror", (e) => console.log(String(e).slice(0, 240)));
  page.on("console", (m) => {
    if (m.type() === "error") console.log(m.text().slice(0, 250));
  });
  const shell = join(temp, "preview.html");
  await writeFile(shell, "<!doctype html><body></body>");
  await page.goto(pathToFileURL(shell).href);
  await page.evaluate(() => {
    window.events = [];
    window.webkit = {
      messageHandlers: {
        studio: { postMessage: (t) => window.events.push(JSON.parse(t)) },
      },
    };
  });
  await page.addScriptTag({
    content: await readFile("sdk/studio/native/stage.js", "utf8"),
  });
  await page.evaluate((r) => window.render(r), play);
  const frame = page.frameLocator("iframe");
  const cell = frame.locator('[data-gomoku-cell="112"]');
  await cell.waitFor({ timeout: 8000 });
  assert.equal(
    await frame
      .locator("#board")
      .evaluate((n) => getComputedStyle(n).backgroundColor),
    "rgb(246, 245, 239)",
  );
  assert.match(await cell.getAttribute("aria-label"), /本机落点/);
  assert.match(
    await frame.locator("svg image").first().getAttribute("href"),
    /^data:image\/webp/,
  );
  await cell.click();
  await frame.locator("[data-gomoku-confirm]").click();
  const data = await (
    await page.waitForFunction(
      () => window.events.find((x) => x.type === "action"),
      undefined,
      { timeout: 2000 },
    )
  ).jsonValue();
  const reply = await ask({
    op: "action",
    dir,
    action: data.action,
    version: data.version,
  });
  await page.evaluate((r) => window.render(r), reply);
  await cell.locator(".gomoku-stone").waitFor({ timeout: 5000 });
  await page.screenshot({ path: join(out, "turn.png") });
  assert.equal(reply.room.version, 2);
  assert.equal(net.length, 0);
  await writeFile(
    join(out, "stage.json"),
    JSON.stringify({
      passed: true,
      version: 2,
      network: net,
      action: data.action,
    }),
  );
  const rt = await ask({ op: "create", dir: temp, source: "realtime" });
  const opened = await ask({ op: "play", dir: rt.root });
  assert.equal(opened.realtime, true);
  assert.equal(opened.room.seats[1].bot, true);
  await page.evaluate((snapshot) => {
    window.events = [];
    window.render(snapshot);
  }, opened);
  const right = frame.getByRole("button", { name: "向右" });
  await right.waitFor({ timeout: 5000 });
  const nextRequest = async (type) => {
    await page.waitForFunction(
      (kind) => window.events.find((x) => x.type === kind),
      type,
      { timeout: 3000 },
    );
    return page.evaluate((kind) => {
      const idx = window.events.findIndex((x) => x.type === kind);
      return window.events.splice(idx, 1)[0];
    }, type);
  };
  const timer = await nextRequest("timer");
  assert.equal(timer.version, 1);
  const frameHandle = page.frames()[1];
  await frameHandle.evaluate(() => {
    window.applied = [];
    addEventListener("message", ({ data }) => {
      if (data?.type === "ack") window.applied.push(data);
    });
  });
  await right.click();
  await page.waitForTimeout(300);
  assert.equal(
    await page.evaluate(
      () =>
        window.events.filter((x) => ["timer", "action"].includes(x.type))
          .length,
    ),
    0,
  );
  const advanced = await ask({
    op: "timer",
    dir: rt.root,
    version: timer.version,
  });
  assert.ok(advanced.room.game.data.position[1] > 0);
  await page.evaluate((snapshot) => window.render(snapshot), advanced);
  const input = await nextRequest("action");
  assert.equal(input.version, advanced.room.version);
  const moved = await ask({
    op: "action",
    dir: rt.root,
    version: input.version,
    action: input.action,
  });
  assert.equal(moved.room.game.data.position[0], 1);
  await page.evaluate((snapshot) => window.render(snapshot), moved);
  await frameHandle.waitForFunction(
    () => window.applied.length === 1,
    undefined,
    { timeout: 3000 },
  );
  const [accepted] = await frameHandle.evaluate(() => window.applied);
  assert.equal(accepted.ok, true);
  assert.ok(Number.isSafeInteger(accepted.request));
  assert.equal(input.request, accepted.request);
  assert.equal(page.frames()[1], frameHandle);
  const submitPrior = (request, version) =>
    frameHandle.evaluate(
      ([request, version]) => {
        parent.postMessage(
          {
            type: "action",
            request,
            version,
            action: { type: "move", step: 1, count: -1 },
          },
          "*",
        );
      },
      [request, version],
    );
  const rendered = await nextRequest("timer");
  const refreshed = await ask({
    op: "timer",
    dir: rt.root,
    version: rendered.version,
  });
  assert.ok(refreshed.room.version > moved.room.version);
  await page.evaluate(
    ([current, next]) => {
      window.render(current);
      window.render({ ...next, timerMs: 2000 });
    },
    [moved, refreshed],
  );
  await submitPrior(1001, moved.room.version);
  const lastInput = await nextRequest("action");
  assert.equal(lastInput.request, 1001);
  assert.equal(lastInput.version, refreshed.room.version);
  const released = await ask({
    op: "action",
    dir: rt.root,
    version: lastInput.version,
    action: lastInput.action,
  });
  assert.equal(released.room.game.data.position[0], 0);
  await page.evaluate(
    (snapshot) => window.render({ ...snapshot, timerMs: 2000 }),
    released,
  );
  await page.waitForTimeout(240);
  await submitPrior(1002, moved.room.version);
  await frameHandle.waitForFunction(
    () => window.applied.some((item) => item.request === 1002 && !item.ok),
    undefined,
    { timeout: 1000 },
  );
  assert.equal(
    await page.evaluate(
      () => window.events.filter((x) => x.type === "action").length,
    ),
    0,
  );

  assert.equal(net.length, 0);
  await page.screenshot({ path: join(out, "realtime.png") });
  await writeFile(
    join(out, "realtime.json"),
    JSON.stringify({ passed: true, timer, input, room: moved.room }),
  );
} finally {
  await browser.close();
  proc.stdin.end();
  await rm(temp, { recursive: true, force: true });
}
