import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";

const out = resolve(".local/dune2/map-retirement/browser");
mkdirSync(out, { recursive: true });
const origin = readFileSync(resolve(".local/dune2/parity/tmp/network/url"), "utf8");
const { chromium } = await import(process.env.PLAYWRIGHT_CORE ?? resolve(".local/tools/rea/7.2.0/node_modules/rea-agents/node_modules/playwright-core/index.mjs"));
const browser = await chromium.launch({ executablePath: process.env.CHROME, headless: true });
const results = [];
try {
  const clients = [];
  for (let seat = 0; seat < 2; seat++) {
    const context = await browser.newContext({ viewport: seat ? { width: 320, height: 780 } : { width: 1366, height: 880 }, hasTouch: !!seat });
    const post = async (path, data) => {
      const response = await context.request.post(origin + path, { data });
      assert(response.ok(), await response.text());
      return response.json();
    };
    await post(seat ? "/api/register" : "/api/login", { name: seat ? "地图访客" : "沙丘验收", password: "arrakis-test-2026", ...(seat ? { invite: "dune2-test" } : {}) });
    const state = async () => (await (await context.request.get(origin + "/api/state")).json()).room;
    const command = async (type) => {
      const room = await state();
      return post("/api/rooms/" + room.id, { version: room.version, type, nonce: crypto.randomUUID() });
    };
    clients.push({ page: await context.newPage(), post, state, command });
  }
  const [host, guest] = clients;
  const { id } = await host.post("/api/rooms", { kind: "dune2", capacity: 2, name: "原版地图验收" });
  await guest.post("/api/rooms/" + id, { type: "join", version: (await host.state()).version, nonce: crypto.randomUUID() });
  assert.equal((await host.state()).options.map, "arrakis8");
  for (const c of clients) await c.page.goto(origin);
  for (const [seat, c] of clients.entries()) {
    const cards = c.page.locator("[data-dune-map]");
    await cards.first().waitFor();
    assert.deepEqual(await cards.evaluateAll((nodes) => nodes.map((n) => n.dataset.duneMap)), ["arrakis8", "arrakis17", "arrakis27"]);
    assert.deepEqual(await cards.allTextContents(), ["中央矿带64 × 64", "南北沙海64 × 64", "三角高地64 × 64"]);
    assert.equal(await c.page.locator("[data-dune-map][aria-pressed=true]").getAttribute("data-dune-map"), "arrakis8");
    assert.equal(await cards.first().isDisabled(), !!seat);
    await c.page.screenshot({ path: resolve(out, seat + "-maps.png"), fullPage: true });
  }
  for (const map of ["arrakis17", "arrakis27", "arrakis8"]) {
    await host.page.locator("[data-dune-map=" + map + "]").click();
    for (const c of clients) await c.page.locator("[data-dune-map=" + map + "][aria-pressed=true]").waitFor();
    assert.equal((await host.state()).options.map, map);
    results.push({ map, synchronized: true });
  }
  for (const c of clients) await c.command("ready");
  await host.command("start");
  for (const [seat, c] of clients.entries()) {
    await c.page.waitForFunction(() => Number(document.querySelector(".dune-board")?.dataset.tick) > 2);
    const data = (await c.state()).game.data;
    assert.equal(data.map, "arrakis8");
    assert.equal(data.terrain.length, 4096);
    assert.equal(Buffer.from(data.known, "base64").length, 512);
    assert.equal(data.units.filter((u) => u.owner === seat).length, 1);
    const terrain = await c.page.evaluate(() => performance.getEntriesByType("resource").map((r) => new URL(r.name).pathname).filter((name) => /arrakis[0-9]+\.png$/.test(name)));
    assert.deepEqual([...new Set(terrain)], ["/dune2/arrakis8.png"]);
    await c.page.screenshot({ path: resolve(out, seat + "-started.png"), fullPage: true });
  }
  writeFileSync(resolve(out, "result.json"), JSON.stringify({ passed: true, results, dimensions: [64, 64], default: "arrakis8", devices: ["desktop", "320px touch simulation"] }, null, 2));
  console.log("PASS original map selection", JSON.stringify(results));
} finally {
  await browser.close();
}
