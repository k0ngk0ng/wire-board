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
} finally {
  await browser.close();
  proc.stdin.end();
  await rm(temp, { recursive: true, force: true });
}
