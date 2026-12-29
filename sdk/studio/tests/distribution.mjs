import assert from "node:assert/strict";
import { createHash, createPublicKey, verify } from "node:crypto";
import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
  unzipSync,
  strFromU8,
} from "../../../web/node_modules/fflate/esm/index.mjs";

const root = resolve(".local/_common/studio/release");
const out = resolve(".local/_common/desktop-client/reports/mac-dmg/site");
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
const player = JSON.parse(await readFile("web/src/releases/desktop.json"));
const installers = JSON.parse(
  await readFile("web/src/releases/mac-installers.json"),
);
const systems = ["macos-aarch64", "windows-x86_64"];
assert.deepEqual(Object.keys(apps.platforms).sort(), systems);
assert.equal(apps.catalog, kit.catalog);
assert.equal(kit.packageKey, trusted);
assert.equal(release.templates.length, 43);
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
  const encoded = Buffer.from(app.ticket.payload, "base64");
  const verifier = createPublicKey({
    key: Buffer.from(player.updateKey, "base64"),
    type: "spki",
    format: "der",
  });
  assert.ok(!verifier.equals(key));
  assert.ok(
    verify(
      null,
      encoded,
      verifier,
      Buffer.from(app.ticket.signature, "base64"),
    ),
  );
  assert.ok(
    !verify(null, encoded, key, Buffer.from(app.ticket.signature, "base64")),
  );
  const update = JSON.parse(encoded);
  assert.deepEqual(
    [
      update.product,
      update.version,
      update.channel,
      update.platform,
      update.sha256,
      update.bytes,
      update.package_signature,
    ],
    [
      "studio",
      apps.version,
      "stable",
      system,
      app.sha256,
      app.bytes,
      app.signature,
    ],
  );
  const program = files[prefix + (mac ? "MacOS/Studio" : "Studio.exe")];
  assert.ok(
    verify(
      null,
      program,
      key,
      Buffer.from(update.application_signature, "base64"),
    ),
  );
  assert.ok(
    !verify(
      null,
      program.subarray(1),
      key,
      Buffer.from(update.application_signature, "base64"),
    ),
  );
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
const disks = new Map();
assert.equal(installers.packageKey, trusted);
for (const [kind, source] of [
  ["player", player],
  ["studio", apps],
]) {
  const item = installers.apps[kind];
  assert.equal(item.version, source.version);
  assert.equal(item.platform, "macos-aarch64");
  assert.equal(item.source, source.platforms[item.platform].sha256);
  const product = kind === "player" ? "Joyverse" : "Joyverse-Studio";
  assert.equal(
    item.file,
    product + "-" + source.version + "-macos-aarch64.dmg",
  );
  const raw = await readFile(
    join(".local/_common/desktop-client/build/installer-candidates", item.file),
  );
  assert.equal(raw.length, item.bytes);
  assert.equal(hash(raw), item.sha256);
  assert.ok(verify(null, raw, key, Buffer.from(item.signature, "base64")));
  assert.ok(
    !verify(null, raw.subarray(1), key, Buffer.from(item.signature, "base64")),
  );
  disks.set("/bga/_common/" + item.sha256 + ".dmg", { item, raw });
}
report.macInstallers = disks.size;
if (process.env.STUDIO_SITE) {
  const base = process.env.STUDIO_SITE;
  assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
  const { chromium } = await import(
    pathToFileURL(process.env.JOYVERSE_PLAYWRIGHT)
  );
  const fixtures = resolve(".local/_common/studio/tmp/site/_common");
  await mkdir(fixtures, { recursive: true });
  const browser = await chromium.launch({
    executablePath: process.env.JOYVERSE_CHROME,
    headless: true,
  });
  const temporary = [];
  try {
    for (const { item, raw } of disks.values()) {
      const path = join(fixtures, item.sha256 + ".dmg");
      await writeFile(path, raw, { flag: "wx" });
      temporary.push(path);
    }
    for (const [name, raw] of objects) {
      const path = join(fixtures, name.split("/").at(-1));
      await writeFile(path, raw, { flag: "wx" });
      temporary.push(path);
    }
    const page = await browser.newPage({
      viewport: { width: 1440, height: 960 },
    });
    let broken = false;
    await page.route("**/bga/_common/*.zip", (route) => {
      const url = new URL(route.request().url());
      const body = objects.get(url.pathname);
      assert.ok(body);
      if (!broken) return route.continue();
      return route.fulfill({
        status: 200,
        contentType: "application/zip",
        body: body.subarray(1),
      });
    });
    await page.goto(base + "/#client");
    await page.locator("[data-client-distribution]").waitFor();
    await page.screenshot({ path: join(out, "player.png") });
    const mac = page.locator('[data-package-link="macos-aarch64"]');
    const verifyLink = async (element, item) => {
      const href = await element.getAttribute("href");
      assert.equal(
        new URL(href, base).pathname,
        "/bga/_common/" + item.sha256 + ".dmg",
      );
      assert.equal(await element.getAttribute("download"), item.file);
      assert.ok(
        (
          await element.locator("xpath=ancestor::article").textContent()
        ).includes(item.sha256),
      );
    };
    await verifyLink(mac, installers.apps.player);
    assert.match(
      await mac.locator("xpath=ancestor::article").innerText(),
      /DMG/,
    );
    const windows = player.platforms["windows-x86_64"];
    assert.ok(
      (
        await page
          .locator('[data-package-link="windows-x86_64"]')
          .getAttribute("href")
      ).endsWith(windows.sha256 + ".zip"),
    );
    const playerSave = page.waitForEvent("download", { timeout: 20000 });
    await mac.click();
    const clientDisk = await playerSave;
    assert.equal(clientDisk.suggestedFilename(), installers.apps.player.file);
    assert.equal(
      hash(await readFile(await clientDisk.path())),
      installers.apps.player.sha256,
    );
    const link = page.locator('a.jv-sdk-link[href="#sdk"]');
    assert.equal(await link.innerText(), "打开工作室");
    await link.click();
    await page.locator('[data-template="gomoku"]').waitFor({ timeout: 14000 });
    const visible = () =>
      page
        .locator("[data-template]")
        .evaluateAll((nodes) => nodes.map((n) => n.dataset.template).sort());
    const original = await (
      await page.request.get(base + "/api/studio/templates")
    ).json();
    const starters = ["blank", "turnbased", "realtime"];
    const registered = release.templates
      .map((t) => t.source)
      .filter((id) => !starters.includes(id))
      .sort();
    assert.equal(original.online, false);
    assert.deepEqual(
      registered.filter((id) => !original.available.includes(id)),
      ["contra", "pal", "redalert"],
    );
    assert.deepEqual(
      await visible(),
      [...original.available, ...starters].sort(),
    );
    assert.equal(await page.locator('[data-studio="download"]').count(), 0);
    report.localRegistered = original.available.length;
    await page.route("**/api/studio/templates", (r) =>
      r.fulfill({ json: { ...original, available: registered } }),
    );
    await page.reload();
    await page.locator('[data-template="redalert"]').waitFor();
    assert.deepEqual(await visible(), [...registered, ...starters].sort());
    report.completeRegistered = registered.length;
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
      const studioMac = page.locator('[data-studio-os="macos-aarch64"]');
      await verifyLink(studioMac, installers.apps.studio);
      assert.match(await studioMac.innerText(), /DMG/);
      assert.ok(
        await page
          .locator("dialog[open]")
          .evaluate((el) => el.scrollWidth <= el.clientWidth),
      );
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
    assert.equal(await page.locator("[data-template]").count(), 43);
    assert.equal(await page.locator('[data-studio="records"]').count(), 0);
    await page.screenshot({ path: join(out, "download.png") });
    for (const platform of systems) {
      await page.locator('[data-studio="download"]').click();
      const saving = page.waitForEvent("download", { timeout: 20000 });
      await page.locator('[data-studio-os="' + platform + '"]').click();
      const file = await saving;
      const isMac = platform === "macos-aarch64";
      assert.equal(
        file.suggestedFilename(),
        isMac
          ? installers.apps.studio.file
          : "Joyverse-Studio-" + apps.version + "-" + platform + ".zip",
      );
      assert.equal(
        hash(await readFile(await file.path())),
        isMac ? installers.apps.studio.sha256 : apps.platforms[platform].sha256,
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
    assert.deepEqual(await visible(), [
      "blank",
      "gomoku",
      "realtime",
      "turnbased",
    ]);
    assert.equal(await page.locator('[data-studio="portable"]').count(), 0);
    assert.equal(await page.locator('[data-studio="download"]').count(), 0);
    report.site = true;
  } finally {
    await browser.close();
    for (const path of temporary) await rm(path, { force: true });
  }
}
await writeFile(
  join(out, "result.json"),
  JSON.stringify(report, null, 2) + "\n",
);
console.log(JSON.stringify(report));
