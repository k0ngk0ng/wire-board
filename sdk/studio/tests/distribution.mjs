import assert from "node:assert/strict";
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  unzipSync,
  strFromU8,
} from "../../../web/node_modules/fflate/esm/index.mjs";

const root = resolve(".local/_common/studio/release");
const out = join(root, "distribution");
await mkdir(out, { recursive: true });
const release = JSON.parse(await readFile("web/src/releases/studio.json"));
const trusted = JSON.parse(
  await readFile("web/src/releases/desktop.json"),
).packageKey;
const key = createPublicKey({
  key: Buffer.from(trusted, "base64"),
  type: "spki",
  format: "der",
});
const hash = (data) => createHash("sha256").update(data).digest("hex");
const kit = release.kit;
const apps = JSON.parse(await readFile("web/src/releases/studio-apps.json"));
const systems = ["macos-aarch64", "windows-x86_64"];
assert.deepEqual(Object.keys(apps.platforms).sort(), systems);
assert.equal(apps.catalog, kit.catalog);
assert.equal(kit.packageKey, trusted);
assert.equal(release.templates.length, 11);
const objects = new Map();
for (const item of [
  kit,
  ...release.templates,
  ...Object.values(apps.platforms),
]) {
  const digest = item.sha256 ?? item.digest;
  const body = await readFile(join(root, "objects", digest + ".zip"));
  assert.equal(body.length, item.bytes);
  assert.equal(hash(body), digest);
  assert.ok(verify(null, body, key, Buffer.from(item.signature, "base64")));
  assert.ok(
    !verify(null, body.subarray(1), key, Buffer.from(item.signature, "base64")),
  );
  objects.set("/bga/_common/" + digest + ".zip", body);
}
for (const system of systems) {
  const app = apps.platforms[system];
  const files = unzipSync(objects.get("/bga/_common/" + app.sha256 + ".zip"));
  const mac = system === "macos-aarch64";
  const prefix = mac ? "Joyverse Studio.app/Contents/" : "Joyverse Studio/";
  const resources = prefix + "Resources/";
  assert.equal(app.version, apps.version);
  assert.ok(
    !Object.keys(files).some((path) =>
      /\.html?$|\.url$|\.webloc$|\.pem$/i.test(path),
    ),
  );
  assert.ok(
    Object.keys(files).every(
      (path) => !path.startsWith("/") && !path.includes(".."),
    ),
  );
  const binary = files[prefix + (mac ? "MacOS/Studio" : "Studio.exe")];
  assert.equal(
    Buffer.from(binary.subarray(0, mac ? 4 : 2)).toString("hex"),
    mac ? "cffaedfe" : "4d5a",
  );
  for (const name of ["studio-core", "compile", "link"])
    assert.ok(
      files[resources + name + (mac ? "" : ".exe")].length > 1024 * 1024,
    );
  assert.ok(
    files[resources + "LICENSE"] && files[resources + "THIRD_PARTY.md"],
  );
  for (const row of release.templates)
    assert.equal(
      hash(files[resources + "templates/" + row.source + ".zip"]),
      row.digest,
    );
}
const zip = unzipSync(objects.get("/bga/_common/" + kit.sha256 + ".zip"));
const entry = strFromU8(zip["Studio.html"]);
const data = JSON.parse(entry.split('id="library">')[1].split("</script>")[0]);
assert.equal(data.site, process.env.PUBLIC_ORIGIN);
assert.match(data.site, /^https:\/\//);
for (const row of release.templates)
  assert.equal(
    hash(Buffer.from(data.archives[row.source], "base64")),
    row.digest,
  );
const report = {
  signedArchives: objects.size,
  version: apps.version,
  platforms: apps.platforms,
};
if (process.env.STUDIO_SITE) {
  const base = process.env.STUDIO_SITE;
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const { chromium } = await import(
    pathToFileURL(process.env.JOYVERSE_PLAYWRIGHT)
  );
  const browser = await chromium.launch({
    executablePath: process.env.JOYVERSE_CHROME,
    headless: true,
  });
  try {
    const page = await browser.newPage({
      viewport: { width: 1440, height: 960 },
    });
    let broken = false;
    await page.route("**/bga/_common/*.zip", (route) => {
      const url = new URL(route.request().url());
      const body = objects.get(url.pathname);
      assert.ok(body);
      return route.fulfill({
        status: 200,
        contentType: "application/zip",
        body: broken ? body.subarray(1) : body,
      });
    });
    await page.goto(base + "/#client");
    const link = page.locator('a.jv-sdk-link[href="#sdk"]');
    assert.equal(await link.innerText(), "打开工作室");
    await link.click();
    await page.locator('[data-template="gomoku"]').waitFor({ timeout: 14000 });
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 960 });
      const nav = page.locator('[data-nav="sdk"]');
      assert.equal(await nav.innerText(), "工作室");
      assert.equal(await nav.getAttribute("aria-label"), "工作室");
      assert.equal(await page.locator(".st-head h1").innerText(), "工作室");
      assert.equal(
        await page.locator('[data-studio="download"]').innerText(),
        "下载工作室",
      );
      assert.equal(await page.locator('[data-studio="portable"]').count(), 0);
      await page.locator('[data-studio="download"]').click();
      await page.locator("dialog[open] [data-studio-os]").first().waitFor();
      assert.equal(
        await page.locator("dialog[open] [data-studio-os]").count(),
        2,
      );
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      );
      await page.screenshot({ path: join(out, "platforms-" + width + ".png") });
      await page.keyboard.press("Escape");
      assert.doesNotMatch(
        await page.locator(".studio").textContent(),
        /便携|完整版/,
      );
      if (width === 390)
        await page.screenshot({ path: join(out, "mobile.png") });
    }
    assert.equal(await page.locator("[data-template]").count(), 11);
    assert.equal(await page.locator('[data-studio="records"]').count(), 0);
    await page.screenshot({ path: join(out, "download.png") });
    for (const platform of systems) {
      await page.locator('[data-studio="download"]').click();
      const saving = page.waitForEvent("download", { timeout: 20000 });
      await page.locator('[data-studio-os="' + platform + '"]').click();
      const file = await saving;
      assert.equal(
        file.suggestedFilename(),
        "Joyverse-Studio-" + apps.version + "-" + platform + ".zip",
      );
      assert.equal(
        hash(await readFile(await file.path())),
        apps.platforms[platform].sha256,
      );
    }
    broken = true;
    await page.locator('[data-template="gomoku"] [data-download]').click();
    await page
      .locator('[role="alert"]')
      .filter({ hasText: "校验" })
      .waitFor({ timeout: 6000 });
    broken = false;
    await page.locator('[data-template="gomoku"] .st-cover').click();
    await page.locator("[data-code]").waitFor({ timeout: 7000 });
    assert.equal(await page.locator('[data-studio="submit"]').count(), 0);
    await page.locator('[data-studio="prompt"]').click();
    await page.locator("[data-goal]").fill("添加边界测试");
    assert.ok(
      (await page.locator("[data-prompt]").inputValue()).includes("边界测试"),
    );
    await page.route("**/api/studio/templates", (r) =>
      r.fulfill({ json: { online: false, available: ["gomoku"] } }),
    );
    await page.reload();
    await page.locator('[data-template="gomoku"]').waitFor();
    assert.equal(await page.locator("[data-template]").count(), 1);
    assert.equal(await page.locator('[data-studio="portable"]').count(), 0);
    assert.equal(await page.locator('[data-studio="download"]').count(), 0);
    report.site = true;
  } finally {
    await browser.close();
  }
}
await writeFile(
  join(out, "result.json"),
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify(report));
