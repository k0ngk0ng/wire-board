import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { opening } from "./opening.mjs";

const out = resolve(
  ".local/dune2/final-map-study/maintenance",
  process.env.DUNE2_EDITION ?? "remastered",
);
mkdirSync(out, { recursive: true });
const origin = readFileSync(
  resolve(".local/dune2/parity/tmp/remastered/url"),
  "utf8",
);
const { chromium } = await import(
  process.env.PLAYWRIGHT_CORE ??
    resolve(
      ".local/tools/rea/7.2.0/node_modules/rea-agents/node_modules/playwright-core/index.mjs",
    )
);
const browser = await chromium.launch({
  executablePath: process.env.CHROME,
  headless: true,
});
const results = [];
try {
  const clients = [];
  for (let seat = 0; seat < 2; seat++) {
    const context = await browser.newContext({
      viewport: seat
        ? { width: 390, height: 844 }
        : { width: 1366, height: 880 },
      hasTouch: !!seat,
    });
    const post = async (path, data) => {
      const r = await context.request.post(origin + path, { data });
      assert(r.ok(), await r.text());
      return r.json();
    };
    await post(seat ? "/api/register" : "/api/login", {
      name: seat ? "维修客人" : "沙丘验收",
      password: "arrakis-test-2026",
      ...(seat ? { invite: "dune2-test" } : {}),
    });
    const state = async () =>
      (await (await context.request.get(origin + "/api/state")).json()).room;
    const command = async (type, fields = {}) => {
      const room = await state();
      return post("/api/rooms/" + room.id, {
        version: room.version,
        type,
        nonce: crypto.randomUUID(),
        ...fields,
      });
    };
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    clients.push({ page, state, post, command });
  }
  const [a, b] = clients;
  const { id } = await a.post("/api/rooms", {
    kind: "dune2",
    capacity: 2,
    name: "维护隔离验收",
  });
  await b.post("/api/rooms/" + id, {
    type: "join",
    version: (await a.state()).version,
    nonce: crypto.randomUUID(),
  });
  for (const c of clients) await c.page.goto(origin);
  await a.page.locator("[data-dune-map=arrakis8]").click();
  await a.page.locator("[data-dune-economy]").selectOption("fast");
  await a.page
    .locator("[data-dune-edition]")
    .selectOption(process.env.DUNE2_EDITION ?? "remastered");
  for (const c of clients) await c.command("ready");
  await a.command("start");
  for (const c of clients) {
    await c.page.waitForFunction(
      () => Number(document.querySelector(".dune-board")?.dataset.tick) > 2,
    );
    await c.page.locator("[data-map]").scrollIntoViewIfNeeded();
  }
  await Promise.all(clients.map((c, i) => opening(c, i, out, true, false)));
  for (const [seat, c] of clients.entries()) {
    const { page, state } = c;
    const map = page.locator("[data-map]");
    const click = (el) => (seat ? el.tap() : el.click());
    const game = async () => (await state()).game.data;
    const wait = async (predicate) => {
      for (let n = 0; n < 240; n++) {
        const data = await game();
        if (predicate(data)) return data;
        await page.waitForTimeout(100);
      }
      throw Error("maintenance state timeout " + predicate);
    };
    const wind = (await game()).units.find(
      (u) => u.owner === seat && u.kind === "wind",
    );
    const area = await map.boundingBox();
    const position = {
      x: (area.width * 72) / 320,
      y: (area.height * 103) / 224,
    };
    await (seat ? map.tap({ position }) : map.click({ position }));
    await page.locator("[data-selected=wind]").waitFor();
    const status = page.getByRole("button", { name: /^风力发电站 · 指令/ });
    await click(status);
    await click(page.getByRole("button", { name: "维修", exact: true }));
    await wait((d) => d.units.find((u) => u.id === wind.id)?.repair);
    await page.getByRole("button", { name: /维修中/ }).waitFor();
    await map.screenshot({ path: resolve(out, seat + "-repair.png") });
    await click(status);
    await click(page.getByRole("button", { name: "停止维修", exact: true }));
    const canceled = await wait(
      (d) => !d.units.find((u) => u.id === wind.id)?.repair,
    );
    assert(canceled.units.find((u) => u.id === wind.id).hp < 400);
    await click(status);
    await click(page.getByRole("button", { name: "维修", exact: true }));
    const fixed = await wait(
      (d) => d.units.find((u) => u.id === wind.id)?.hp === 400,
    );
    await page
      .getByRole("button", { name: /维修中/ })
      .waitFor({ state: "hidden" });
    const sell = page.getByRole("button", {
      name: "出售 风力发电站",
      exact: true,
    });
    assert(await sell.isVisible());
    await map.screenshot({ path: resolve(out, seat + "-sell.png") });
    const before = fixed.players[seat];
    await click(sell);
    const sold = await wait((d) => !d.units.some((u) => u.id === wind.id));
    const after = sold.players[seat];
    const refund =
      after.credits -
      (after.harvest ?? 0) -
      before.credits +
      (before.harvest ?? 0);
    assert.equal(refund, 150);
    assert.equal(await sell.count(), 0);
    await page.reload();
    await page.locator(".dune-board[data-tick] [data-map]").waitFor();
    assert(!(await game()).units.some((u) => u.id === wind.id));
    results.push({
      seat,
      device: seat ? "touch simulation" : "mouse",
      wind: wind.id,
      canceled: canceled.tick,
      fixed: fixed.tick,
      sold: sold.tick,
      refund,
      persisted: true,
    });
    writeFileSync(
      resolve(out, "result.json"),
      JSON.stringify({ passed: true, results }, null, 2),
    );
  }
  console.log("PASS maintenance", JSON.stringify(results));
} catch (e) {
  writeFileSync(
    resolve(out, "failure.json"),
    JSON.stringify({ error: e.message, results }, null, 2),
  );
  throw e;
} finally {
  await browser.close();
}
