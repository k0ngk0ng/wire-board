import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { checkHouses } from "./houses.mjs";
const tech = process.env.DUNE2_TECH === "1";
const battlefield = process.env.DUNE2_MAP ?? "skirmish";
const base = resolve(".local/dune2");
const out = resolve(
  base,
  "results",
  process.env.DUNE2_EDITION === "classic" ? "classic" : "remastered",
  battlefield === "skirmish" ? "" : battlefield,
);
mkdirSync(out, { recursive: true });
const { chromium } = await import(
  process.env.PLAYWRIGHT_CORE ??
    resolve(
      ".local/tools/rea/7.2.0/node_modules/rea-agents/node_modules/playwright-core/index.mjs",
    )
);
const origin = readFileSync(resolve(base, "url"), "utf8");
const browser = await chromium.launch({
  headless: true,
  executablePath:
    process.env.CHROME ??
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  args: [
    "--disable-background-networking",
    "--no-first-run",
    "--disable-dev-shm-usage",
  ],
});
const results = [],
  errors = [];
try {
  const clients = [];
  for (const [i, name] of (tech
    ? ["沙丘验收", "沙丘客人", "沙丘友人"]
    : ["沙丘验收", "沙丘客人"]
  ).entries()) {
    const context = await browser.newContext({
      viewport:
        i === 1
          ? { width: 390, height: 844 }
          : i === 2
            ? { width: 1024, height: 768 }
            : { width: 1366, height: 880 },
      hasTouch: !!i,
    });
    const post = async (path, data) => {
      const r = await context.request.post(origin + path, { data });
      assert(r.ok(), await r.text());
      return r.json();
    };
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
    await post(i ? "/api/register" : "/api/login", {
      name,
      password: "arrakis-test-2026",
      ...(i ? { invite: "dune2-test" } : {}),
    });
    const page = await context.newPage();
    await page.addInitScript(() => {
      performance.setResourceTimingBufferSize(5000);
      window.dunePlayback = [];
      const play = HTMLMediaElement.prototype.play;
      HTMLMediaElement.prototype.play = function () {
        this.addEventListener(
          "playing",
          () =>
            window.dunePlayback.push({
              duration: this.duration,
              loop: this.loop,
              stream: !!this.srcObject,
            }),
          { once: true },
        );
        return play.call(this);
      };
    });
    page.on("pageerror", (e) => {
      errors.push(e.message);
      console.error(e.message);
    });
    page.on("response", (r) => {
      if (r.status() >= 400) {
        console.log(r.status(), r.url());
        errors.push(r.url());
      }
    });
    page.on("console", (m) => {
      if (m.type() === "error") console.error(m.text().slice(0, 160));
    });
    page.setDefaultTimeout(14000);
    clients.push({ page, post, state, command });
  }
  const [a, b] = clients;
  const profiles = await (
    await a.page.context().request.get(origin + "/api/controllers?game=dune2")
  ).json();
  const defaults = profiles.profiles["game:dune2"];
  assert.equal(defaults.keyboard.cancel, "KeyK");
  await a.post("/api/controllers/game:dune2", defaults);
  const { id } = await a.post("/api/rooms", {
    kind: "dune2",
    capacity: 3,
    name: "厄拉科斯",
  });
  await b.post("/api/rooms/" + id, {
    type: "join",
    version: (await a.state()).version,
    nonce: crypto.randomUUID(),
  });
  if (tech)
    await clients[2].post("/api/rooms/" + id, {
      type: "join",
      version: (await a.state()).version,
      nonce: crypto.randomUUID(),
    });
  else await a.command("add_bot");
  for (const c of clients) await c.page.goto(origin);
  await a.page.locator("[data-dune-house]").first().waitFor();
  await b.page.locator("[data-dune-house]").nth(1).selectOption("ordos");
  await a.page.waitForFunction(
    () => document.querySelectorAll("[data-dune-house]")[1]?.value === "ordos",
  );
  await b.page.locator("[data-dune-house]").nth(1).selectOption("harkonnen");
  await a.page.waitForFunction(
    () =>
      document.querySelectorAll("[data-dune-house]")[1]?.value === "harkonnen",
  );
  const edition = process.env.DUNE2_EDITION ?? "remastered";
  const change = async (val) => {
    await a.page.locator("[data-dune-edition]").selectOption(val);
    await Promise.all(
      clients.map((c) =>
        c.page.waitForFunction(
          (val) => document.querySelector("[data-dune-edition]")?.value === val,
          val,
        ),
      ),
    );
  };
  assert.equal(
    await a.page.locator("[data-dune-edition]").inputValue(),
    "remastered",
  );
  assert(await b.page.locator("[data-dune-edition]").isDisabled());
  const mapBox = a.page.locator("[data-dune-map]");
  assert.equal(await mapBox.inputValue(), "skirmish");
  assert(await b.page.locator("[data-dune-map]").isDisabled());
  assert.deepEqual(
    await mapBox
      .locator("option")
      .evaluateAll((nodes) => nodes.map((n) => n.value)),
    ["skirmish", "arrakis8", "arrakis17", "arrakis27"],
  );
  for (const key of ["arrakis8", "arrakis17", "arrakis27", battlefield]) {
    if ((await mapBox.inputValue()) !== key) await mapBox.selectOption(key);
    await Promise.all(
      clients.map((c) =>
        c.page.waitForFunction(
          (key) => document.querySelector("[data-dune-map]")?.value === key,
          key,
        ),
      ),
    );
  }
  const selectionStyles = [];
  for (const { page } of clients) {
    const selector = page.locator("[data-dune-edition]");
    assert(await selector.isVisible());
    const colors = await selector.evaluate((el) => {
      const style = getComputedStyle(el);
      const light = (rgb) =>
        rgb
          .match(/[0-9]+/g)
          .slice(0, 3)
          .reduce((sum, v, i) => {
            const n = Number(v) / 255;
            return (
              sum +
              [0.2126, 0.7152, 0.0722][i] *
                (n <= 0.04045 ? n / 12.92 : Math.pow((n + 0.055) / 1.055, 2.4))
            );
          }, 0);
      const a = light(style.backgroundColor),
        b = light(style.color);
      return {
        foreground: style.color,
        background: style.backgroundColor,
        contrast: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
      };
    });
    assert(colors.contrast >= 4.5, JSON.stringify(colors));
    selectionStyles.push(colors);
  }
  await change("classic");
  if (edition === "remastered") await change(edition);
  assert.equal((await a.state()).options.houses[1], "harkonnen");
  assert.equal((await a.state()).options.map, battlefield);
  assert(
    await b.page.evaluate(() => document.body.scrollWidth <= window.innerWidth),
  );
  await a.page.screenshot({
    path: resolve(out, tech ? "room-three.png" : "room.png"),
  });
  await b.page.screenshot({
    path: resolve(out, tech ? "room-three-phone.png" : "room-phone.png"),
    fullPage: true,
  });
  for (const c of clients) await c.command("ready");
  await a.command("start");
  const loaded = [];
  for (const { page } of clients) {
    await page.waitForFunction(
      (edition) =>
        document.querySelector(".dune-board")?.dataset.edition === edition &&
        Number(document.querySelector(".dune-board")?.dataset.tick) > 2,
      edition,
    );
    assert.equal(
      await page
        .locator(".dune-console,.dune-wallet,.dune-shortcuts,.dune-grid")
        .count(),
      0,
    );
    assert.equal(await page.locator("[data-dune-edition]").count(), 0);
    assert.equal(await page.locator("[data-dune-map]").count(), 0);
    assert.equal(
      await page.locator(".dune-board").getAttribute("data-terrain"),
      battlefield,
    );
    await page
      .locator(".dune-board")
      .evaluate((el) =>
        el.scrollIntoView({ block: "center", behavior: "instant" }),
      );
    const raw = await page
      .locator("[data-map]")
      .evaluate((el) => [el.width, el.height]);
    assert.deepEqual(raw, edition === "classic" ? [320, 224] : [1280, 896]);
    const resources = await page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .map((e) => new URL(e.name).pathname),
    );
    const atlases = Array.from(
      new Set(
        resources.filter((r) =>
          /\/dune2\/(?:remastered\/)?(?:atlas|console)\.(?:png|webp)$/.test(r),
        ),
      ),
    ).sort();
    const paths = ["atlas", "console"].map((n) =>
      edition === "classic"
        ? "/dune2/" + n + ".png"
        : "/dune2/remastered/" + n + ".webp",
    );
    assert.deepEqual(atlases, paths);
    for (const name of [
      "music",
      "battle",
      "reporting",
      "complete",
      "acknowledged",
      "cannon",
    ])
      assert(resources.includes("/dune2/audio/" + name + ".flac"), name);
    loaded.push(atlases);
  }
  if (battlefield !== "skirmish") {
    const page = a.page;
    const canvas = page.locator("[data-map]");
    const screen = await canvas.boundingBox();
    const at = (x, y) => [
      screen.x + (screen.width * x) / 320,
      screen.y + (screen.height * y) / 224,
    ];
    const pointer = (x, y, button = "left") =>
      page.mouse.click(...at(x, y), { button });
    const drag = async (x, y, x2, y2, button) => {
      await page.mouse.move(...at(x, y));
      await page.mouse.down({ button });
      await page.mouse.move(...at(x2, y2), { steps: 12 });
      await page.mouse.up({ button });
    };
    assert.equal((await a.state()).game.data.terrain.length, 4096);
    await pointer(145, 111);
    await pointer(145, 111);
    await page.locator("[data-panel=yard]").waitFor();
    await page.locator("[data-kind=wind]").click();
    await page.locator("[data-placing=wind]").waitFor();
    await pointer(194, 114, "right");
    await page.locator("[data-placing=wind]").waitFor({ state: "hidden" });
    await page.locator('[aria-label*="快捷生产"]').click();
    await page.locator("[data-placing=wind]").waitFor();
    if (battlefield === "arrakis27") await pointer(232, 40);
    else await pointer(72, 170);
    await page.waitForFunction(async () => {
      const s = (await (await fetch("/api/state")).json()).room;
      return (
        s.game.data.units.filter(
          (u) => u.kind === "wind" && u.owner === s.you && !u.build,
        ).length === 2
      );
    });
    await page
      .locator("[data-placing=wind]")
      .waitFor({ state: "hidden" })
      .catch(async (error) => {
        await page.screenshot({ path: resolve(out, "selection-failure.png") });
        const current = await a.state();
        console.log(
          "yard state",
          current.you,
          current.game.data.units.filter(
            (u) => u.owner === current.you && ["yard", "wind"].includes(u.kind),
          ),
        );
        throw error;
      });
    await drag(100, 142, 220, 213, "left");
    await page.waitForTimeout(200);
    await page.locator('[data-count="2"]').waitFor();
    await page.screenshot({ path: resolve(out, "mouse.png") });
    await pointer(235, 140, "right");
    await page.waitForFunction(async () => {
      const d = (await (await fetch("/api/state")).json()).room;
      return d.game.data.units.some(
        (u) => u.owner === d.you && u.mode === "move",
      );
    });
    await page.mouse.move(...at(150, 100));
    await page.mouse.wheel(0, 330);
    await drag(150, 80, 90, 60, "middle");
    await page.locator("[data-radar]").click();
    await page.waitForTimeout(250);
    await page.screenshot({ path: resolve(out, "radar.png") });
    await b.page.reload();
    await b.page.locator('[data-terrain="' + battlefield + '"]').waitFor();
    assert.equal((await b.state()).game.data.map, battlefield);
    const playback = await page.evaluate(() => window.dunePlayback);
    assert(
      playback.some((p) => p.duration > 90 && p.loop),
      JSON.stringify(playback.slice(-5)),
    );
    assert(
      playback.some((p) => p.duration > 1 && p.duration < 2),
      "missing completion voice",
    );
    assert.deepEqual(errors, []);
    writeFileSync(
      resolve(out, "map.json"),
      JSON.stringify(
        { battlefield, edition, playback, loaded, mouse: true },
        null,
        2,
      ),
    );
    console.log("PASS mouse", battlefield, edition);
  } else if (tech) await checkHouses(clients, out, errors);
  else {
    await Promise.all(
      clients.map(async ({ page, state }, i) => {
        const click = async (item) => (i ? item.tap() : item.click());
        const map = page.locator("[data-map]");
        const tap = async (x, y) => {
          const box = await map.boundingBox();
          const p = { x: (x * box.width) / 320, y: (y * box.height) / 224 };
          if (i) await map.tap({ position: p });
          else await map.click({ position: p });
        };
        await tap(150, 115);
        await page.locator("[data-selected=yard]").waitFor();
        await page.screenshot({ path: resolve(out, "yard-" + i + ".png") });
        await tap(150, 115);
        await page.locator("[data-panel=yard]").waitFor();
        await page.screenshot({ path: resolve(out, "tech-" + i + ".png") });
        if (!i) {
          await click(page.locator('[data-kind="light"]'));
          await page.locator('[data-work="light"]').waitFor();
          await page.keyboard.press("b");
          await page.locator("[data-panel=yard]").waitFor();
          await page.locator('[data-exit][aria-current="true"]').waitFor();
          await page.keyboard.press("ArrowRight");
          await page
            .locator('[aria-label="维修"][aria-current="true"]')
            .waitFor();
          await page.keyboard.press("ArrowRight");
          await page
            .locator('[aria-label="停止"][aria-current="true"]')
            .waitFor();
          await page.keyboard.press("j");
          await page.locator('[data-work=""][data-panel="map"]').waitFor();
          await page.keyboard.press("l");
          await page.locator('[data-work="light"]').waitFor();
        } else {
          await click(page.locator('[data-kind="light"]'));
          await page.locator('[data-work="light"]').waitFor();
        }
        await page.screenshot({
          path: resolve(out, "production-" + i + ".png"),
        });
        if (i) {
          await page.reload();
          await page
            .locator(".dune-board[data-edition='" + edition + "'] [data-map]")
            .waitFor();
          await page
            .locator(".dune-board")
            .evaluate((el) =>
              el.scrollIntoView({ block: "center", behavior: "instant" }),
            );
          await tap(150, 115);
          await page.locator('[data-work="light"]').waitFor();
        }
        await page.locator('[data-placing="light"]').waitFor();
        await tap(150, 115);
        assert.equal(
          await page.locator(".dune-board").getAttribute("data-placing"),
          "light",
        );
        await page.screenshot({
          path: resolve(out, "placement-" + i + ".png"),
        });
        await tap(198, 103);
        await page.waitForFunction(async () => {
          const s = (await (await fetch("/api/state")).json()).room;
          return s.game.data.units.some(
            (u) => u.kind === "light" && u.owner === s.you && !u.build,
          );
        });
        await page
          .locator('[data-placing="light"]')
          .waitFor({ state: "hidden" });
        await tap(198, 103);
        await page.locator("[data-selected=light]").waitFor();
        await page
          .locator('[data-selected="light"][data-building-ticks="0"]')
          .waitFor();
        await tap(198, 103);
        await page.locator('[data-panel="light"]').waitFor();
        await page.screenshot({ path: resolve(out, "factory-" + i + ".png") });
        if (i) {
          await click(page.getByRole("button", { name: "维修", exact: true }));
          await page.waitForFunction(async () => {
            const s = (await (await fetch("/api/state")).json()).room;
            return s.game.data.units.some(
              (u) => u.kind === "light" && u.owner === s.you && u.hp === 800,
            );
          });
          await tap(198, 103);
          await page.locator('[data-panel="light"]').waitFor();
        }
        await click(page.locator('[data-kind="quad"]'));
        await page.waitForFunction(async () => {
          const s = (await (await fetch("/api/state")).json()).room;
          return (
            s.game.data.units.filter(
              (u) => u.owner === s.you && u.kind === "quad",
            ).length >= 2
          );
        });
      }),
    );
    await a.page.bringToFront();
    await a.page.keyboard.press("b");
    await a.page.locator('[data-panel="yard"]').waitFor();
    await a.page.keyboard.press("Backspace");
    await a.page.locator('[data-panel="yard"]').waitFor({ state: "hidden" });
    await a.page.keyboard.press("o");
    await a.page.locator("[data-panel=options]").waitFor();
    await a.page.screenshot({ path: resolve(out, "options.png") });
    await a.page.keyboard.press("k");
    await a.page.locator("[data-panel=map]").waitFor();
    await a.page.keyboard.press("b");
    await a.page.locator("[data-panel=yard]").waitFor();
    await a.page.keyboard.press("j");
    await a.page.locator("[data-panel=map]").waitFor();
    await a.page.locator("[data-fullscreen-toggle]").first().click();
    await a.page.locator("[data-room-fullscreen]").waitFor();
    await a.page.waitForTimeout(200);
    const fs = await a.page.locator("[data-map]").boundingBox();
    assert(fs.height > 650);
    await a.page.screenshot({ path: resolve(out, "fullscreen.png") });
    await a.page.locator("[data-fullscreen-toggle]:visible").last().click();
    await a.page.locator("[data-room-fullscreen]").waitFor({ state: "hidden" });
    await a.command("autoplay", { enabled: true });
    await a.page.locator("[data-auto=yes]").waitFor();
    await a.command("autoplay", { enabled: false });
    await a.page.locator("[data-auto=no]").waitFor();
    for (const [i, w, h] of [
      [0, 1366, 880],
      [1, 390, 844],
      [1, 844, 390],
      [1, 768, 1024],
      [1, 1024, 768],
      [1, 320, 680],
    ]) {
      const { page } = clients[i];
      await page.setViewportSize({ width: w, height: h });
      await page
        .locator(".dune-board")
        .evaluate((el) =>
          el.scrollIntoView({ block: "center", behavior: "instant" }),
        );
      await page.waitForTimeout(140);
      const box = await page.locator("[data-map]").boundingBox();
      assert(
        box.width > 180 &&
          box.height > 130 &&
          Math.abs(box.width / box.height - 10 / 7) < 0.01,
      );
      const use = async (locator) => (i ? locator.tap() : locator.click());
      await use(page.locator("[data-options]"));
      await use(page.locator("[data-dune-build]"));
      await page.locator('[data-panel="yard"]').waitFor();
      await page.screenshot({ path: resolve(out, "build-" + w + ".png") });
      await use(page.locator("[data-exit]"));
      await use(page.locator("[data-options]"));
      await use(page.locator("[data-dune-army]"));
      const x = box.width * 0.62,
        y = box.height * 0.68;
      if (i) await page.locator("[data-map]").tap({ position: { x, y } });
      else
        await page
          .locator("[data-map]")
          .click({ position: { x, y }, button: "right" });
      await page.waitForTimeout(120);
      await page.screenshot({ path: resolve(out, "battle-" + w + ".png") });
      results.push({ w, h, box });
    }
    const session = await b.page.context().newCDPSession(b.page);
    const area = await b.page.locator("[data-map]").boundingBox();
    const touch = async (type, dx) =>
      session.send("Input.dispatchTouchEvent", {
        type,
        touchPoints: dx
          ? [
              { id: 1, x: area.x + 110 - dx, y: area.y + 120 },
              { id: 2, x: area.x + 160 + dx, y: area.y + 120 },
            ]
          : [],
      });
    await touch("touchStart", 10);
    await touch("touchMove", 30);
    await touch("touchCancel", 0);
    await b.page.reload();
    await b.page
      .locator(".dune-board[data-edition='" + edition + "'] [data-map]")
      .waitFor();
    for (const c of clients) {
      await c.page.locator("[data-options]").click();
      await c.page.locator("[data-dune-surrender]").click();
      await c.page.locator("[data-dune-confirm]").click();
    }
    await b.page.waitForFunction(
      async () => (await (await fetch("/api/state")).json()).room.game.finished,
    );
    assert.deepEqual((await b.state()).game.winners, [2]);
    assert.deepEqual(errors, []);
    writeFileSync(
      resolve(out, "browser.json"),
      JSON.stringify(
        { edition, results, winners: [2], loaded, selectionStyles },
        null,
        2,
      ),
    );
    console.log("PASS", edition, results.length);
  }
} finally {
  await browser.close();
}
