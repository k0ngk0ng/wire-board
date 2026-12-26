import assert from "node:assert/strict";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { pathToFileURL } from "node:url";
const { chromium } = await import(
  pathToFileURL(process.env.JOYVERSE_PLAYWRIGHT)
);
const lab = resolve(".local/_common/studio");
const output = join(lab, "results/launcher");
await mkdir(output, { recursive: true });
let address = "";
for (let attempt = 0; attempt < 100 && !address; attempt++) {
  address = (
    await readFile(join(lab, "tmp/local-url"), "utf8").catch(() => "")
  ).trim();
  if (!address) await new Promise((done) => setTimeout(done, 100));
}
assert.match(address, /^http:\/\/127\.0\.0\.1:\d+\/start\/[a-f0-9]{64}$/);
const base = new URL(address).origin;
const browser = await chromium.launch({
  executablePath: process.env.JOYVERSE_CHROME,
  headless: true,
});
const report = {
  passed: false,
  os: process.platform,
  browser: browser.version(),
};
try {
  const other = await browser.newPage();
  assert.equal((await other.request.get(base + "/control")).status(), 403);
  assert.equal((await other.request.post(base + "/bootstrap")).status(), 403);
  const page = await browser.newPage({
    viewport: { width: 1440, height: 960 },
  });
  await page.goto(address);
  await page.locator("[data-build]").waitFor();
  await page.screenshot({ path: join(output, "start.png") });
  assert.equal(
    (
      await page.request.post(base + "/bootstrap", {
        headers: { Origin: "https://example.invalid" },
      })
    ).status(),
    403,
  );
  const boot = page.waitForResponse(
    (r) => r.url() === base + "/bootstrap" && r.request().method() === "POST",
  );
  await page.locator("[data-build]").click();
  assert.equal((await boot).status(), 303);
  await page.locator("[data-role=creator]").waitFor({ timeout: 300000 });
  await page.screenshot({ path: join(output, "ready.png") });
  const openRole = async (name) => {
    const opening = page.waitForEvent("popup");
    await page.locator("[data-role=" + name + "]").click();
    const view = await opening;
    await view.locator('[data-template="gomoku"]').waitFor({ timeout: 20000 });
    return view;
  };
  const editor = await openRole("creator");
  await editor.locator('[data-template="gomoku"] .st-cover').click();
  await editor.locator('[data-spec="title"]').fill("联机验收样例");
  await editor.locator('[data-studio="check"]').click();
  await editor
    .locator('[data-studio-state="checked"]')
    .waitFor({ timeout: 150000 });
  await editor.locator('[data-studio="preview"]').click();
  const frame = editor.frameLocator("[data-studio-frame]");
  await frame.locator('[data-gomoku-cell="112"]').click({ timeout: 15000 });
  await frame.locator("[data-gomoku-confirm]").click();
  await frame.locator('[data-gomoku-cell="112"] .gomoku-stone').waitFor();
  await editor.screenshot({ path: join(output, "preview.png") });
  await editor.locator('[data-studio="back-editor"]').click();
  await editor.locator('[data-studio="submit"]').click();
  await editor
    .locator('[data-studio-state="pending"]')
    .waitFor({ timeout: 150000 });
  await editor.close();
  const reviewer = await openRole("reviewer");
  await reviewer.locator('[data-studio="records"]').click();
  const record = reviewer.locator('[data-status="pending"]');
  report.digest = await record.getAttribute("data-digest");
  await reviewer.locator("[data-approve]").click();
  await record.waitFor({ state: "detached" });
  await reviewer.close();
  const author = await openRole("creator");
  await author.locator('[data-studio="records"]').click();
  await author
    .locator('[data-status="published"][data-digest="' + report.digest + '"]')
    .waitFor();
  await author.screenshot({ path: join(output, "published.png") });
  await author.close();
  report.passed = true;
} finally {
  const pages = browser.contexts().flatMap((c) => c.pages());
  const control = pages.find((p) => p.url() === base + "/control");
  if (control) {
    if (!report.passed)
      await control.screenshot({ path: join(output, "failure.png") });
    await control
      .locator("[data-stop]")
      .click({ timeout: 2000 })
      .catch(() => {});
  }
  await writeFile(
    join(output, "result.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  await browser.close();
  console.log(JSON.stringify(report));
}
