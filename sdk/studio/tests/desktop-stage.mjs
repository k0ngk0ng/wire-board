import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { join, resolve, dirname } from "node:path";
import { existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir, mkdtemp, rm } from "node:fs/promises";
import { pathToFileURL, fileURLToPath } from "node:url";
const root = fileURLToPath(new URL("../../../", import.meta.url));
const { chromium } = await import(
  pathToFileURL(
    process.env.JOYVERSE_PLAYWRIGHT ??
      join(root, "web/node_modules/playwright-core/index.mjs"),
  )
);
const [bin, out] = process.argv.slice(2).map((v) => resolve(v));
await mkdir(out, { recursive: true });
const temp = await mkdtemp(join(out, "测试 场景 "));
const proc = spawn(bin, [], {
  stdio: ["pipe", "pipe", "inherit"],
  windowsHide: true,
});
const lines = createInterface({ input: proc.stdout });
let activePage;
const ask = async (request, fail = false) => {
  const wait = once(lines, "line");
  proc.stdin.write(JSON.stringify(request) + "\n");
  const data = JSON.parse((await wait)[0]);
  assert.equal(data.ok, !fail, data.error);
  return data;
};
const browser = await chromium.launch({
  executablePath:
    process.env.JOYVERSE_CHROME ??
    process.env.AGENT_BROWSER_EXECUTABLE_PATH ??
    [
      process.env.PROGRAMFILES &&
        join(
          process.env.PROGRAMFILES,
          "Google",
          "Chrome",
          "Application",
          "chrome.exe",
        ),
      process.env["PROGRAMFILES(X86)"] &&
        join(
          process.env["PROGRAMFILES(X86)"],
          "Google",
          "Chrome",
          "Application",
          "chrome.exe",
        ),
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
    ]
      .filter(Boolean)
      .find((file) => existsSync(file)),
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
  activePage = page;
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
  const packagedStage = await readFile(join(dirname(bin), "stage.js"), "utf8");
  assert.equal(
    packagedStage.replaceAll("\r\n", "\n"),
    (await readFile("sdk/studio/native/stage.js", "utf8")).replaceAll(
      "\r\n",
      "\n",
    ),
  );
  await page.addScriptTag({ content: packagedStage });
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
  assert.equal(opened.prediction, true);
  assert.equal(opened.room.seats[1].bot, true);
  assert.equal(Object.hasOwn(opened.room.game.data, "position"), false);
  const nextRequest = async (type) => {
    await page.waitForFunction(
      (kind) => window.events.some((item) => item.type === kind),
      type,
      { timeout: 5000 },
    );
    return page.evaluate((kind) => {
      const index = window.events.findIndex((item) => item.type === kind);
      return window.events.splice(index, 1)[0];
    }, type);
  };
  const render = async (snapshot, timerMs = 2000) =>
    page.evaluate(
      ([snapshot, timerMs]) => window.render({ ...snapshot, timerMs }),
      [snapshot, timerMs],
    );
  const snapshot = async (current) =>
    ask({ op: "sync", dir: rt.root, version: current.room.version });
  await page.evaluate((current) => {
    window.events = [];
    window.render({ ...current, timerMs: 0 });
  }, opened);
  const right = frame.getByRole("button", { name: "向右" });
  await right.waitFor({ timeout: 5000 });
  const timer = await nextRequest("timer");
  assert.equal(timer.version, opened.room.version);
  await page.waitForTimeout(100);
  assert.equal(await right.isDisabled(), true);
  assert.equal(
    await page.evaluate(
      () =>
        window.events.filter((item) =>
          ["timer", "action", "sync"].includes(item.type),
        ).length,
    ),
    0,
  );
  let current = await ask({
    op: "timer",
    dir: rt.root,
    version: timer.version,
  });
  assert.ok(current.room.game.data.frame > 0);
  await render(current);
  const initialSync = await nextRequest("sync");
  assert.equal(initialSync.version, current.room.version);
  const initial = await snapshot(current);
  assert.equal(initial.version, current.room.version);
  assert.equal(initial.data.view.epoch, current.room.game.data.epoch);
  assert.deepEqual(initial.data.checkpoint.position.slice(0, 1), [10000]);
  await page.evaluate(
    ([request, value]) => window.previewSynced({ request, ok: true, value }),
    [initialSync.request, initial],
  );
  const frameHandle = page.frames()[1];
  await frameHandle.evaluate(() => {
    window.applied = [];
    window.inputRecords = [];
    window.receivedVersions = [];
    for (const type of [
      "pointerdown",
      "pointerup",
      "pointercancel",
      "lostpointercapture",
    ])
      window.addEventListener(
        type,
        (event) =>
          window.inputRecords.push({
            type,
            at: Math.round(performance.now()),
            disabled: event.target?.disabled,
          }),
        true,
      );
    addEventListener("message", ({ data }) => {
      if (data?.type === "ack") window.applied.push(data);
      if (data?.type === "room")
        window.receivedVersions.push({
          version: data.room.version,
          at: Math.round(performance.now()),
        });
    });
  });
  await page.waitForFunction(() => document.querySelector("iframe") !== null);
  await right.waitFor({ state: "visible" });
  await frameHandle.waitForFunction(
    () => !document.querySelector('[data-direction="right"]').disabled,
    undefined,
    { timeout: 5000 },
  );
  const ownPixel = () =>
    frameHandle.evaluate(() => {
      const image = document
        .querySelector("canvas")
        .getContext("2d")
        .getImageData(0, 54, 512, 1).data;
      const values = [];
      for (let x = 0; x < 512; x++)
        if (
          image[x * 4] === 245 &&
          image[x * 4 + 1] === 191 &&
          image[x * 4 + 2] === 79
        )
          values.push(x);
      return values.length ? values[Math.floor(values.length / 2)] : -1;
    });
  await page.waitForTimeout(60);
  await render(current, 0);
  const renewedTimer = await nextRequest("timer");
  current = await ask({
    op: "timer",
    dir: rt.root,
    version: renewedTimer.version,
  });
  await render(current);
  await frameHandle.waitForFunction(
    (version) => window.receivedVersions.at(-1)?.version === version,
    current.room.version,
    { timeout: 3000 },
  );
  await frameHandle.waitForFunction(
    () => !document.querySelector('[data-direction="right"]').disabled,
    undefined,
    { timeout: 5000 },
  );
  const beforePixel = await ownPixel();
  assert.ok(beforePixel >= 0);
  const box = await right.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  const input = await nextRequest("action");
  assert.equal(input.action.type, "input");
  assert.equal(input.action.buttons, 1);
  assert.equal(input.action.sequence, initial.data.view.sequence + 1);
  assert.equal(input.version, current.room.version);
  await frameHandle.waitForFunction(
    (before) => {
      const image = document
        .querySelector("canvas")
        .getContext("2d")
        .getImageData(0, 54, 512, 1).data;
      const values = [];
      for (let x = 0; x < 512; x++)
        if (
          image[x * 4] === 245 &&
          image[x * 4 + 1] === 191 &&
          image[x * 4 + 2] === 79
        )
          values.push(x);
      return (
        values.length > 0 && values[Math.floor(values.length / 2)] > before
      );
    },
    beforePixel,
    { timeout: 1000 },
  );
  await page.waitForTimeout(300);
  assert.equal(
    await page.evaluate(
      () =>
        window.events.filter((item) => ["timer", "action"].includes(item.type))
          .length,
    ),
    0,
  );
  assert.equal(await frameHandle.evaluate(() => window.applied.length), 0);
  assert.equal(await right.isDisabled(), true);
  const bounded = await frameHandle.evaluate(
    () =>
      JSON.parse(
        studioClientRules(JSON.stringify({ op: "inspect", session: 1 })),
      ).data,
  );
  assert.ok(bounded.frame <= current.room.game.data.frame + 12);
  await page.mouse.up();
  current = await ask({
    op: "action",
    dir: rt.root,
    version: input.version,
    action: input.action,
  });
  assert.equal(current.room.game.data.sequence, input.action.sequence);
  assert.equal(current.room.game.data.applied, 0);
  await render(current);
  const recoverySync = await nextRequest("sync");
  assert.equal(recoverySync.version, current.room.version);
  const recovery = await snapshot(current);
  assert.equal(recovery.data.checkpoint.frame, current.room.game.data.frame);
  assert.equal(recovery.data.view.sequence, input.action.sequence);
  await page.evaluate(
    ([request, value]) => window.previewSynced({ request, ok: true, value }),
    [recoverySync.request, recovery],
  );
  const release = await nextRequest("action");
  assert.equal(release.action.buttons, 0);
  assert.equal(release.action.sequence, input.action.sequence + 1);
  assert.ok(release.action.frame > recovery.data.checkpoint.frame);
  current = await ask({
    op: "action",
    dir: rt.root,
    version: release.version,
    action: release.action,
  });
  await render(current);
  await frameHandle.waitForFunction(
    () => window.applied.length === 2,
    undefined,
    { timeout: 3000 },
  );
  const acknowledged = await frameHandle.evaluate(() => window.applied);
  assert.deepEqual(
    acknowledged.map((item) => item.request),
    [input.request, release.request],
  );
  assert.ok(
    acknowledged.every((item) => item.ok && Number.isSafeInteger(item.request)),
  );
  assert.equal(page.frames()[1], frameHandle);
  const tick = async () => {
    await page.waitForTimeout(60);
    await render(current, 0);
    const item = await nextRequest("timer");
    assert.equal(item.version, current.room.version);
    const next = await ask({
      op: "timer",
      dir: rt.root,
      version: item.version,
    });
    assert.ok(next.room.version > current.room.version);
    current = next;
    await render(current);
    return current;
  };
  for (
    let index = 0;
    current.room.game.data.applied < release.action.sequence && index < 6;
    index++
  )
    await tick();
  const stopped = await snapshot(current);
  assert.equal(stopped.data.checkpoint.applied[0], release.action.sequence);
  assert.equal(stopped.data.checkpoint.buttons[0], 0);
  assert.ok(
    stopped.data.checkpoint.position[0] > initial.data.checkpoint.position[0],
  );
  assert.ok(
    stopped.data.checkpoint.position[1] > initial.data.checkpoint.position[1],
  );
  for (
    let index = 0;
    current.room.game.data.frame <= 130 && index < 50;
    index++
  )
    await tick();
  assert.ok(current.room.game.data.frame > 130);
  assert.equal(
    await page.evaluate(
      () => window.events.filter((item) => item.type === "sync").length,
    ),
    0,
    "regular progress past history retention must not reload complete checkpoints",
  );
  assert.equal(await frame.locator('[role="alert"]').count(), 0);
  assert.equal(page.frames()[1], frameHandle);
  const beforeLeft = await snapshot(current);
  const previous = current;
  await tick();
  await page.evaluate(
    ([previous, next]) => {
      window.render({ ...previous, timerMs: 2000 });
      window.render({ ...next, timerMs: 2000 });
    },
    [previous, current],
  );
  const submitPrior = (request, version, action) =>
    frameHandle.evaluate(
      ([request, version, action]) =>
        parent.postMessage({ type: "action", request, version, action }, "*"),
      [request, version, action],
    );
  const left = {
    type: "input",
    epoch: current.room.game.data.epoch,
    sequence: current.room.game.data.sequence + 1,
    buttons: 2,
    frame: current.room.game.data.frame + 1,
  };
  await submitPrior(1001, previous.room.version, left);
  const lastInput = await nextRequest("action");
  assert.equal(lastInput.request, 1001);
  assert.equal(lastInput.version, current.room.version);
  current = await ask({
    op: "action",
    dir: rt.root,
    version: lastInput.version,
    action: lastInput.action,
  });
  await render(current);
  await tick();
  const leftState = await snapshot(current);
  assert.ok(
    leftState.data.checkpoint.position[0] <
      beforeLeft.data.checkpoint.position[0],
  );
  const neutral = {
    type: "input",
    epoch: current.room.game.data.epoch,
    sequence: current.room.game.data.sequence + 1,
    buttons: 0,
    frame: current.room.game.data.frame + 1,
  };
  await submitPrior(1003, current.room.version, neutral);
  const neutralInput = await nextRequest("action");
  current = await ask({
    op: "action",
    dir: rt.root,
    version: neutralInput.version,
    action: neutralInput.action,
  });
  await render(current);
  await tick();
  const neutralState = await snapshot(current);
  assert.equal(neutralState.data.checkpoint.applied[0], neutral.sequence);
  assert.equal(neutralState.data.checkpoint.buttons[0], 0);
  await page.waitForTimeout(240);
  await submitPrior(1002, previous.room.version, {
    ...neutral,
    sequence: neutral.sequence + 1,
  });
  await frameHandle.waitForFunction(
    () => window.applied.some((item) => item.request === 1002 && !item.ok),
    undefined,
    { timeout: 1000 },
  );
  assert.equal(
    await page.evaluate(
      () => window.events.filter((item) => item.type === "action").length,
    ),
    0,
  );
  assert.equal((await snapshot(current)).data.view.sequence, neutral.sequence);
  assert.equal(net.length, 0);
  assert.equal(
    await page.evaluate(
      () => window.events.filter((item) => item.type === "error").length,
    ),
    0,
  );
  await page.screenshot({ path: join(out, "realtime.png") });
  await rm(join(out, "stage-failure.json"), { force: true });
  await writeFile(
    join(out, "realtime.json"),
    JSON.stringify(
      {
        passed: true,
        protocol: "continuous-60hz",
        coreSha256: createHash("sha256")
          .update(await readFile(bin))
          .digest("hex"),
        stageSha256: createHash("sha256").update(packagedStage).digest("hex"),
        timer,
        initialSync,
        input,
        release,
        acknowledged,
        frame: current.room.game.data.frame,
        historyBoundary: 130,
        checkpointRequests: 2,
        staleRecovery: true,
        normalCheckpointRestarts: 0,
        predictedBeforeACK: true,
        recentAccepted: 1001,
        staleRejected: 1002,
        network: net,
        source: process.env.STUDIO_NATIVE_SOURCE ?? "source-core-preflight",
      },
      null,
      2,
    ),
  );
  await ask({ op: "stop", dir: rt.root });
  await ask({ op: "timer", dir: rt.root, version: current.room.version }, true);
} catch (error) {
  const state = await activePage
    ?.evaluate(() => ({ events: window.events }))
    .catch(() => null);
  const frameState = await activePage
    ?.frames()[1]
    ?.evaluate(() => ({
      inputs: window.inputRecords,
      versions: window.receivedVersions,
      applied: window.applied,
      disabled: document.querySelector('[data-direction="right"]')?.disabled,
      text: document.body.innerText,
      rules:
        typeof studioClientRules === "function"
          ? JSON.parse(
              studioClientRules(JSON.stringify({ op: "inspect", session: 1 })),
            )
          : undefined,
    }))
    .catch(() => null);
  await writeFile(
    join(out, "stage-failure.json"),
    JSON.stringify({ error: String(error), state, frameState }, null, 2),
  );
  throw error;
} finally {
  await browser.close();
  proc.stdin.end();
  await rm(temp, { recursive: true, force: true });
}
