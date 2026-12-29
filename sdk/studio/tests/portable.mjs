import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";

const { chromium } = await import(
  pathToFileURL(resolve(process.env.JOYVERSE_PLAYWRIGHT))
);
const base = resolve(process.argv[2]);
const evidence = resolve(process.argv[3]);
const hash = (data) => createHash("sha256").update(data).digest("hex");
const kit = JSON.parse(await readFile(join(base, "kit.json"), "utf8"));
const raw = await readFile(
  join(base, "Joyverse-Studio-" + kit.version + ".zip"),
);
assert.equal(hash(raw), kit.sha256);
assert.equal(raw.length, kit.bytes);
await mkdir(evidence, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.JOYVERSE_CHROME,
  args: [
    "--disable-background-networking",
    "--disable-component-update",
    "--no-default-browser-check",
    "--disable-sync",
  ],
});
try {
  const page = await browser.newPage({
    viewport: { width: 1366, height: 860 },
    offline: true,
  });
  const requests = [];
  page.on("request", (r) => {
    if (/^https?:/.test(r.url())) requests.push(r.url());
  });
  await page.goto(pathToFileURL(join(base, "Studio.html")).href);
  await page.locator('[data-template="gomoku"]').waitFor({ timeout: 8000 });
  assert.equal(await page.title(), "乐境工作室");
  assert.equal(await page.locator(".st-head h1").innerText(), "工作室");
  assert.equal(
    await page.locator(".st-version").innerText(),
    "v" + kit.version,
  );
  assert.doesNotMatch(
    await page.locator(".studio").textContent(),
    /便携|完整版/,
  );
  const templates = await page.locator("[data-template]").count();
  assert.equal(templates, 43);
  const oldGame = page.locator('[data-template="catan"]');
  assert.match(await oldGame.innerText(), /源码工程/);
  assert.match(
    await oldGame.locator("[data-download]").getAttribute("aria-label"),
    /源码工程/,
  );
  await oldGame.locator(".st-cover").click();
  await page.locator('[data-file="games/catan/web/module.tsx"]').click();
  assert.ok((await page.locator("[data-code]").inputValue()).length > 0);
  assert.equal(await page.locator('[data-studio="submit"]').count(), 0);
  await page.reload();
  await page.locator('[data-template="gomoku"]').waitFor();
  const archive = page.waitForEvent("download");
  await page.locator('[data-template="gomoku"] [data-download]').click();
  const project = await readFile(await (await archive).path());
  const catalog = JSON.parse(
    await readFile(join(base, "catalog.json"), "utf8"),
  );
  assert.equal(
    hash(project),
    catalog.find((item) => item.source === "gomoku").digest,
  );
  await page.locator("[data-import-project]").setInputFiles({
    name: "开发 工程.zip",
    mimeType: "application/zip",
    buffer: project,
  });
  await page.locator('[data-spec="title"]').fill("本机测试");
  await page.locator('[data-spec="id"]').fill("test_desktop");
  await page.locator('[data-file="games/gomoku/web/Board.tsx"]').click();
  const input = page.locator("[data-code]");
  await input.fill((await input.inputValue()).replaceAll("空点", "新位置"));
  await page.locator('[data-file="games/gomoku/server/module.go"]').click();
  await input.fill(
    (await input.inputValue()).replaceAll("无禁手规则", "新玩法"),
  );
  await page.locator('[data-studio="prompt"]').click();
  await page.locator("[data-goal]").fill("同时测试鼠标点击和触屏操作");
  const prompt = await page.locator("[data-prompt]").inputValue();
  assert.ok(
    prompt.includes("鼠标点击") &&
      prompt.includes("Board.tsx") &&
      prompt.includes("module.go"),
  );
  await page.screenshot({ path: join(evidence, "prompt.png") });
  await page.locator('[data-studio="back-editor"]').click();
  const exported = page.waitForEvent("download");
  await page.locator('[data-studio="export"]').click();
  const output = await readFile(await (await exported).path());
  assert.notEqual(hash(project), hash(output));
  await page.getByRole("button", { name: "我的游戏" }).click();
  await page.getByText("本机测试", { exact: true }).waitFor({ timeout: 5000 });
  await page.getByRole("button", { name: "打开", exact: true }).click();
  assert.ok((await input.inputValue()).includes("新玩法"));
  await page.getByRole("button", { name: "新建游戏", exact: true }).click();
  await page.locator('[data-template="blank"] button').first().click();
  await page.locator('[data-studio="settings"]').click();
  await page
    .locator('[data-spec="brief"]')
    .fill("只实现选定玩法，非法动作不得推进回合。");
  await page
    .locator('[data-spec="guide"]')
    .fill("双方依次操作，先完成目标者获胜。");
  await page.locator('[data-spec="description"]').fill("双人对战");
  await page.locator('[data-studio="save-settings"]').click();
  await page.locator('[data-studio="prompt"]').click();
  assert.match(
    await page.locator("[data-prompt]").inputValue(),
    /非法动作不得推进回合/,
  );
  await page.locator('[data-studio="back-editor"]').click();
  await page.locator('[data-studio="versions"]').click();
  await page.locator('[data-studio="snapshot"]').click();
  await page.locator('[data-studio="restore"]').first().waitFor();
  await page.locator('[data-studio="restore"]').first().click();
  await page.locator('[data-file="AGENTS.md"]').click();
  assert.match(await input.inputValue(), /先写测试/);
  await page.locator('[data-studio="settings"]').click();
  assert.match(
    await page.locator('[data-spec="brief"]').inputValue(),
    /非法动作不得推进回合/,
  );
  await page.screenshot({ path: join(evidence, "blank.png") });
  for (const [width, height] of [
    [320, 720],
    [390, 844],
    [844, 390],
    [820, 1180],
    [1180, 820],
  ]) {
    await page.setViewportSize({ width, height });
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page.waitForTimeout(220);
    await page.screenshot({ path: join(evidence, "config-" + width + ".png") });
  }
  assert.equal(requests.length, 0);
  const result = {
    os: process.platform,
    browser: browser.version(),
    package: kit.sha256,
    templates,
    original: hash(project),
    modified: hash(output),
    draft: true,
    network: requests.length,
    passed: true,
  };
  await writeFile(
    join(evidence, "result.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
}
