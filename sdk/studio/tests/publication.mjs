import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
const { chromium } = await import(
  pathToFileURL(process.env.JOYVERSE_PLAYWRIGHT)
);
const [base, phase] = process.argv.slice(2);
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
assert.ok(["standalone", "review", "bound"].includes(phase));
const out = resolve("../../.local/_common/studio/results/publication");
await mkdir(out, { recursive: true });
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.JOYVERSE_CHROME,
});
const results = [];
async function run(desktop, legacy = false) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 980 },
  });
  if (desktop)
    await context.addInitScript(() =>
      Object.defineProperty(window, "joyverseDesktop", { value: {} }),
    );
  const auth = legacy
    ? ["login", { name: "老玩家", password: "test-password-123" }]
    : phase === "review"
      ? ["login", { name: "Inspector", password: "reviewer-test-1234" }]
      : [
          "register",
          {
            name: desktop ? "桌面玩家" : "网页玩家",
            password: "private-test-1234",
            invite: "test-invite",
          },
        ];
  const response = await context.request.post(base + "/api/" + auth[0], {
    data: auth[1],
  });
  assert.ok(response.ok());
  const page = await context.newPage();
  const id = phase + (legacy ? "-original" : desktop ? "-desktop" : "-web");
  const requests = [];
  const errors = [];
  context.on("request", (r) => {
    const path = new URL(r.url()).pathname;
    if (
      path.startsWith("/studio-games/") ||
      path.startsWith("/starfort/") ||
      path.includes("/assets/module-")
    )
      requests.push(path);
  });
  page.on("pageerror", (e) => errors.push(e.name));
  page.setDefaultTimeout(16000);
  const state = async () =>
    (await (await context.request.get(base + "/api/state")).json()).room;
  const shot = async (name) =>
    page.screenshot({ path: join(out, id + "-" + name + ".png") });
  try {
    if (phase === "review") {
      await page.goto(base + "/#sdk");
      await page.locator("[data-studio-home]").waitFor();
      await page.locator('[data-studio="records"]').click();
      const row = page
        .locator("[data-digest]")
        .filter({ has: page.locator("[data-approve]") });
      await row.waitFor();
      await shot("pending");
      const response = page.waitForResponse((r) =>
        r.url().includes("/api/studio/review/"),
      );
      await row.locator("[data-approve]").click();
      assert.equal((await response).status(), 200);
      results.push({ id, approved: true });
      return;
    }
    const store = await (await context.request.get(base + "/api/store")).json();
    const [game] = store.studioGames;
    const kind = game.kind;
    assert.equal(game.meta.version, "1.0.2");
    assert.equal(kind, phase === "bound" ? "starfort" : "ugc_" + game.meta.id);
    assert.equal(
      store.availableGames.filter((k) =>
        [kind, "ugc_" + game.meta.id].includes(k),
      ).length,
      1,
    );
    if (legacy) {
      await page.goto(base + "/#library");
      await page.locator('[data-desktop-game-download="starfort"]').click();
      await page
        .locator("[data-sf-countdown]")
        .first()
        .waitFor({ timeout: 40000 });
      await page.locator("[data-game-loading]").waitFor({ state: "hidden" });
      assert.equal(await page.locator("[data-studio-frame]").count(), 0);
      const original = await state();
      assert.equal(original.kind, "starfort");
      assert.ok(!original.game.data.digest && original.game.data.epoch);
      await shot("resumed");
      results.push({ id, kind, original: true, ready: true });
      return;
    }
    await page.goto(base + "/#game/" + kind);
    await page.locator('[data-purchase-game="' + kind + '"]').click();
    await page.locator('[data-desktop-game-download="' + kind + '"]').click();
    const play = page.locator('[data-enter-game="' + kind + '"]');
    await play.waitFor({ timeout: 40000 });
    const manifest = await (
      await context.request.get(base + "/api/games/" + kind + "/content")
    ).json();
    assert.ok(manifest.version.startsWith("1.0.2+"));
    assert.equal(manifest.build, game.digest);
    assert.ok(requests.some((p) => p.endsWith("/game.json")));
    await shot("installed");
    await page.evaluate(async () => {
      for (const name of await caches.keys()) await caches.delete(name);
    });
    const network = await context.newCDPSession(page);
    await network.send("Network.enable");
    await network.send("Network.clearBrowserCache");
    await network.send("Network.setCacheDisabled", { cacheDisabled: true });
    const before = requests.length;
    await play.click();
    await page.locator(".lobby-create").click();
    await page.locator(".waiting-layout").waitFor();
    const room = await state();
    const command = async (type, enabled) => {
      const latest = await state();
      const res = await context.request.post(base + "/api/rooms/" + room.id, {
        data: {
          type,
          enabled,
          nonce: crypto.randomUUID(),
          version: latest.version,
        },
        headers: { "X-Game-Revision": manifest.revision },
      });
      assert.ok(res.ok(), type + " " + res.status());
    };
    if (!room.seats[0].ready) await command("ready");
    await command("start");
    const frame = page.frameLocator("[data-studio-frame]");
    const ready = frame.locator("[data-sf-ready]");
    await ready.waitFor();
    await page.locator("[data-game-loading]").waitFor({ state: "hidden" });
    const opened = await state();
    assert.equal(opened.game.data.digest, game.digest);
    assert.equal(opened.kind, kind);
    assert.ok(!opened.loading);
    await shot("ready");
    const move = page.waitForResponse(
      (r) =>
        r.request().method() === "POST" &&
        r.url().endsWith("/rooms/" + room.id) &&
        r.request().postDataJSON()?.type === "action",
    );
    await ready.click();
    assert.equal((await move).status(), 200);
    assert.ok((await state()).version > opened.version);
    await command("autoplay", true);
    await command("autoplay", false);
    assert.ok(!(await state()).seats[0].autoPlay);
    assert.deepEqual(requests.slice(before), []);
    assert.deepEqual(errors, []);
    results.push({
      id,
      kind,
      version: manifest.version,
      digest: game.digest,
      ready: true,
      action: true,
      reclaimed: true,
      lateTransfers: requests.length - before,
    });
  } catch (e) {
    await shot("failed");
    console.log(
      "state",
      id,
      page.url().split("#").at(-1),
      await page
        .locator("[role=alert], .game-loading-content")
        .allTextContents(),
      errors,
    );
    throw e;
  } finally {
    await context.close();
  }
}
try {
  await run(false);
  if (phase === "bound") {
    await run(true);
    await run(false, true);
  }
  await writeFile(
    join(out, phase + ".json"),
    JSON.stringify({ passed: true, results }, null, 2) + "\n",
  );
} finally {
  await browser.close();
}
