import { checkDelivery, delayLink } from "./delivery.mjs";
import { monitor } from "./paint.mjs";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { checkHouses } from "./houses.mjs";
import { opening, media } from "./opening.mjs";
import { checkField, observeField } from "./controls.mjs";
import { checkExpansion } from "./expansion.mjs";
import { checkService } from "./service.mjs";
const checkControls = process.env.DUNE2_CONTROLS === "1";
const prefix = process.env.DUNE2_PREFIX ? "/" + process.env.DUNE2_PREFIX : "";
assert(["", "/bga", "/_media"].includes(prefix));
const originalEconomy = process.env.DUNE2_ECONOMY === "md";
const tech = !prefix && process.env.DUNE2_TECH === "1";
const battlefield = process.env.DUNE2_MAP ?? "arrakis8";
const duel =
  !prefix && !originalEconomy && process.env.DUNE2_MAP === "arrakis8";
const humanThird = tech || duel;
const capacity = prefix || (process.env.DUNE2_MAP && !humanThird) ? 2 : 3;
const base = resolve(".local/dune2");
const out = resolve(
  base,
  "parity",
  checkControls
    ? "evidence/controls"
    : prefix
      ? "evidence/controls/room"
      : process.env.DUNE2_ENCOUNTER === "1"
        ? "evidence/encounter"
        : "results",
  process.env.DUNE2_EDITION === "classic" ? "classic" : "remastered",
  prefix
    ? prefix.slice(1)
    : originalEconomy
      ? "economy"
      : tech
        ? "technology"
        : (process.env.DUNE2_MAP ?? "mixed"),
);
mkdirSync(out, { recursive: true });
const { chromium } = await import(
  process.env.PLAYWRIGHT_CORE ??
    resolve(
      ".local/tools/rea/7.2.0/node_modules/rea-agents/node_modules/playwright-core/index.mjs",
    )
);
const group = process.env.DUNE2_SUITE ?? "";
assert(["", "technology", "classic", "remastered", "network"].includes(group));
const signal = group ? resolve(base, "parity", "tmp", group) : base;
const origin = readFileSync(resolve(signal, "url"), "utf8");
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
const link =
  !prefix && !tech && !process.env.DUNE2_MAP
    ? await delayLink(origin)
    : undefined;
try {
  const clients = [];
  const requests = [],
    downloads = [];
  for (const [i, name] of (humanThird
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
    if (prefix && !i)
      context.on("request", (r) => {
        if (r.serviceWorker() && r.url().endsWith(".flac"))
          downloads.push(new URL(r.url()).pathname);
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
    await page.addInitScript(monitor);
    if (checkControls || battlefield === "rift")
      await page.addInitScript(observeField);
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
              src: this.currentSrc.endsWith(".flac")
                ? new URL(this.currentSrc).pathname
                : undefined,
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
    page.on("requestfailed", (r) => {
      const url = new URL(r.url());
      if (url.pathname.startsWith("/dune2/"))
        console.error(name, url.pathname, r.failure()?.errorText);
    });
    page.on("response", (r) => {
      if (prefix && !i && r.url().endsWith(".flac")) {
        requests.push({
          path: new URL(r.url()).pathname,
          status: r.status(),
          worker: r.fromServiceWorker(),
          range: r.request().headers().range,
          error: r.headers()["x-wire-board-resident"],
        });
        writeFileSync(
          resolve(out, "requests.json"),
          JSON.stringify(requests, null, 2),
        );
      }
      if (r.status() >= 400) {
        console.log(r.status(), r.url());
        errors.push(r.url());
      }
    });
    page.on("console", (m) => {
      if (m.type() === "error") console.error(m.text().slice(0, 160));
    });
    page.setDefaultTimeout(48000);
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
    capacity,
    name: "厄拉科斯",
  });
  await b.post("/api/rooms/" + id, {
    type: "join",
    version: (await a.state()).version,
    nonce: crypto.randomUUID(),
  });
  if (humanThird)
    await clients[2].post("/api/rooms/" + id, {
      type: "join",
      version: (await a.state()).version,
      nonce: crypto.randomUUID(),
    });
  else if (capacity === 3) await a.command("add_bot");
  assert.equal((await a.state()).options.houses.length, capacity);
  for (const c of clients)
    await c.page.goto(c === b && link ? link.origin : origin);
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
  const pace = a.page.locator("[data-dune-economy]");
  assert.equal(await pace.inputValue(), "md");
  assert(await b.page.locator("[data-dune-economy]").isDisabled());
  for (const value of originalEconomy ? ["fast", "md"] : ["fast"]) {
    await pace.selectOption(value);
    await Promise.all(
      clients.map((c) =>
        c.page.waitForFunction(
          (v) => document.querySelector("[data-dune-economy]")?.value === v,
          value,
        ),
      ),
    );
  }
  const maps = ["rift", "arrakis8", "arrakis17", "arrakis27"];
  const cards = a.page.locator("[data-dune-map]");
  assert.deepEqual(
    await cards.evaluateAll((nodes) => nodes.map((n) => n.dataset.duneMap)),
    maps,
  );
  assert.deepEqual(await cards.allTextContents(), [
    "裂谷沙海128 × 128",
    "中央矿带64 × 64",
    "南北沙海64 × 64",
    "三角高地64 × 64",
  ]);
  assert.equal(
    await a.page
      .locator("[data-dune-map][aria-pressed=true]")
      .getAttribute("data-dune-map"),
    "rift",
  );
  assert(await b.page.locator("[data-dune-map]").first().isDisabled());
  for (const key of [...maps, battlefield]) {
    const el = a.page.locator('[data-dune-map="' + key + '"]');
    if (key === "rift") await el.locator("canvas").waitFor();
    else await el.locator("img").evaluate((im) => im.decode());
    assert((await el.locator(".dune-map-preview").boundingBox()).width >= 110);
    if ((await el.getAttribute("aria-pressed")) !== "true") await el.click();
    await Promise.all(
      clients.map((c) =>
        c.page
          .locator('[data-dune-map="' + key + '"][aria-pressed=true]')
          .waitFor(),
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
    await page
      .waitForFunction(
        (edition) =>
          document.querySelector(".dune-board")?.dataset.edition === edition &&
          Number(document.querySelector(".dune-board")?.dataset.tick) > 2,
        edition,
      )
      .catch(async (error) => {
        await page.screenshot({ path: resolve(out, "load-failure.png") });
        const room = await a.state();
        console.error(
          room.status,
          room.loading,
          room.game?.data?.tick,
          await page
            .locator("body")
            .innerText()
            .then((s) => s.slice(-280)),
        );
        throw error;
      });
    assert.equal(
      await page
        .locator(".dune-console,.dune-wallet,.dune-shortcuts,.dune-grid")
        .count(),
      0,
    );
    assert.equal(await page.locator("[data-dune-edition]").count(), 0);
    assert.equal(await page.locator("[data-dune-map]").count(), 0);
    assert.equal(await page.locator("[data-dune-economy]").count(), 0);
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
    assert.deepEqual(
      atlases,
      paths.map((p) => prefix + p),
    );
    assert(resources.includes(prefix + "/dune2/effects.png"));
    const matched = resources.filter((n) => /arrakis[0-9]+[.]png/.test(n));
    assert.deepEqual(
      [...new Set(matched)],
      battlefield === "rift" ? [] : [prefix + "/dune2/" + battlefield + ".png"],
    );
    for (const name of [
      "trenching",
      "command",
      "turbulence",
      "music",
      "lego",
      "spending",
      "earning",
      "drop",
      "multi",
      "reporting",
      "complete",
      "acknowledged",
      "cannon",
    ])
      assert(
        resources.includes(prefix + "/dune2/audio/" + name + ".flac"),
        name,
      );
    loaded.push(atlases);
  }
  const movie = !prefix && !!process.env.DUNE2_MAP;
  if (battlefield === "rift") {
    await checkExpansion(clients, out, edition);
    assert.deepEqual(errors, []);
  } else if (prefix) {
    if (checkControls) await checkField(a, out);
    else await checkService(a, b, out, prefix, requests, downloads);
    assert.deepEqual(errors, []);
    console.log("PASS", edition, prefix);
  } else
    await Promise.all(
      clients
        .slice(0, movie ? 1 : clients.length)
        .map((c, i) => opening(c, i, out, tech, movie)),
    );
  if (movie && battlefield !== "rift") {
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
    const home = (await a.state()).game.data.players[0].home;
    const waitFor = async (fn, limit = 450) => {
      for (let i = 0; i < limit; i++) {
        const d = (await a.state()).game.data;
        if (fn(d)) return;
        await page.waitForTimeout(100);
      }
      throw Error("Timed out on " + fn.toString());
    };
    const build = async (k, x, y, cost) => {
      await waitFor((d) => d.players[0].credits >= cost);
      await page.locator("[data-options]").click();
      await page.locator("[data-dune-build]").click();
      await page.locator("[data-kind=" + k + "]").click();
      await page.locator("[data-placing=" + k + "]").waitFor();
      await pointer(137 + x * 32, 105 + y * 32);
      await waitFor((d) =>
        d.units.some(
          (u) =>
            u.owner === 0 &&
            u.kind === k &&
            u.x === home.x + x &&
            u.y === home.y + y &&
            !u.build,
        ),
      );
      await page
        .locator("[data-placing=" + k + "]")
        .waitFor({ state: "hidden" });
    };
    if (battlefield === "arrakis8" && !originalEconomy) {
      await build("light", 2, -2, 400);
      await build("outpost", -2, -2, 400);

      await waitFor((d) => d.players[0].credits >= 600);
      await pointer(209, 45);
      await page.locator("[data-selected=light]").waitFor();
      await pointer(209, 45);
      await page.locator("[data-kind=siege]").click();
      await waitFor((d) =>
        d.units.some((u) => u.owner === 0 && u.kind === "siege"),
      );
    }
    await drag(16, 18, 237, 212, "left");
    await page.waitForTimeout(140);
    await page.screenshot({ path: resolve(out, "mouse.png") });
    if (battlefield === "arrakis8" && !originalEconomy) {
      await page.locator("[data-options]").click();
      await page.locator("[data-dune-army]").click();
      await page.locator("[data-selected=siege]").waitFor();
      await page.getByRole("button", { name: "攻城坦克 · 指令" }).click();
      await page.getByRole("button", { name: "进攻", exact: true }).click();
      const end = (await a.state()).game.data.players[1].home;
      const radar = page.locator("[data-radar]");
      const box = await radar.boundingBox();
      await radar.click({
        position: {
          x: ((end.x + 1) * box.width) / 64,
          y: ((end.y + 1) * box.height) / 64,
        },
      });
      await pointer(160, 112);
      await waitFor(
        (d) =>
          d.units.some(
            (u) =>
              u.owner === 0 &&
              u.kind === "siege" &&
              Math.max(Math.abs(u.x - end.x), Math.abs(u.y - end.y)) <= 7,
          ),
        750,
      );
      await page.locator("[data-options]").click();
      await page.locator("[data-zoom-out]").click();
      await page.locator("[data-resume]").click();
      await radar.click({
        position: {
          x: ((end.x + 1) * box.width) / 64,
          y: ((end.y + 3.5) * box.height) / 64,
        },
      });
      await page.mouse.move(...at(32, 24));
      await media(page);
      const events = new Map();
      const start = Date.now();
      do {
        const d = (await a.state()).game.data;
        for (const e of d.effects ?? []) {
          if (!events.has(e.id) && ["siege", "explosion"].includes(e.kind))
            events.set(e.id, { ...e, ms: Date.now() - start });
        }
        await page.waitForTimeout(125);
      } while (Date.now() - start < 17500);
      await media(page, resolve(out, "combat.webm"));
      const log = Array.from(events.values());
      for (const e of log.filter((event) => event.kind === "siege")) {
        assert.equal(Math.ceil(e.track.length / 6), e.flight);
        assert.deepEqual(e.track.slice(0, 2), e.line.slice(0, 2));
        assert.deepEqual(e.track.slice(-3, -1), e.line.slice(2));
      }
      writeFileSync(resolve(out, "impacts.json"), JSON.stringify(log, null, 2));
      assert(
        log.filter(
          (e) => e.kind === "siege" && e.ammo === 23 && e.line?.length === 4,
        ).length >= 2,
        JSON.stringify(log),
      );
      assert(
        log.filter((e) => e.kind === "explosion" && e.line?.length === 2)
          .length >= 2,
        JSON.stringify(log),
      );
      const draws = await page.evaluate(() => window.dunePaints);
      assert(
        draws.shots > 0 && draws.bursts > 0 && draws.flashes > 0,
        JSON.stringify([draws.shots, draws.bursts, draws.flashes]),
      );
      writeFileSync(resolve(out, "combat.json"), JSON.stringify(draws));
      await waitFor(
        (d) =>
          d.units.some(
            (u) => u.owner === 1 && u.kind === "yard" && u.hp <= 120,
          ),
        1250,
      );
      await media(page);
      await waitFor((d) => d.players[1].out, 400);
      await page.waitForTimeout(3600);
      await media(page, resolve(out, "destroy.webm"));
      const debris = (await a.state()).game.data.ruins;
      const cells = Object.entries(debris).filter(
        ([n]) =>
          Math.abs((Number(n) % 64) - end.x) <= 1 &&
          Math.abs(Math.floor(Number(n) / 64) - end.y) <= 1,
      );
      const painted = await page.evaluate(() => window.dunePaints.rubble);
      assert(
        cells.length > 0 && painted > 0,
        JSON.stringify({ cells, painted, debri: debris }),
      );
      await page.screenshot({ path: resolve(out, "ruins.png") });
      writeFileSync(
        resolve(out, "ruins.json"),
        JSON.stringify({ cells, painted }),
      );
    }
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
    const music = JSON.parse(
      readFileSync(resolve(base, "campaign/evidence/sounds.json")),
    )[battlefield === "arrakis17" ? "command" : "trenching"];
    assert(
      playback.some(
        (e) =>
          !e.loop &&
          Math.abs(
            Math.round(e.duration * 1000) -
              Math.round((music.frames * 1000) / music.rate),
          ) <= 1,
      ),
      JSON.stringify(playback.slice(0, 5)),
    );
    assert(
      playback.some((p) => p.duration > 90 && !p.loop),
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
        { battlefield, edition, capacity, playback, loaded, mouse: true },
        null,
        2,
      ),
    );
    console.log("PASS mouse", battlefield, edition);
  } else if (tech) await checkHouses(clients, out, errors);
  else if (!prefix && battlefield !== "rift") {
    await Promise.all(
      clients.map(async ({ page, state }, i) => {
        const use = (item) => (i ? item.tap() : item.click());
        await use(page.locator("[data-options]"));
        await use(page.locator("[data-dune-build]"));
        await use(page.locator("[data-kind=light]"));
        await page.locator("[data-placing=light]").waitFor();
        const map = page.locator("[data-map]");
        const box = await map.boundingBox();
        const position = {
          x: (box.width * (i ? 201 : 73)) / 320,
          y: (box.height * 41) / 224,
        };
        const hit = () => (i ? map.tap({ position }) : map.click({ position }));
        for (let step = 0; step < 20; step++) {
          await hit();
          await page.waitForTimeout(210);
          if (!(await page.locator("[data-placing=light]").count())) break;
        }
        await page.locator("[data-placing=light]").waitFor({ state: "hidden" });
        await hit();
        await page
          .locator('[data-selected=light][data-building-ticks="0"]')
          .waitFor();
        await hit();
        await page.locator("[data-panel=light]").waitFor();
        if (i) {
          const factory = (data) =>
            data.units.find((u) => u.owner === i && u.kind === "light");
          const before = (await state()).game.data;
          assert.equal(factory(before).hp, 400);
          await use(page.getByRole("button", { name: "维修", exact: true }));
          let after = before;
          while (after.tick - before.tick < 120 && factory(after).hp < 800) {
            await page.waitForTimeout(120);
            after = (await state()).game.data;
          }
          assert.equal(factory(after).hp, 800);
          assert(after.tick - before.tick >= 104);
          await hit();
        }
        await use(page.locator("[data-kind=quad]"));
        await page.locator("[data-work=quad]").waitFor();
        await page.locator('[data-selected=light][data-work=""]').waitFor();
        const trained = (await state()).game.data;
        assert(
          trained.units.some((u) => u.owner === i && u.kind === "quad"),
          JSON.stringify(trained.units),
        );
      }),
    );
    await checkDelivery(clients, link.delay, out);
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
      else await page.locator("[data-map]").click({ position: { x, y } });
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
  link?.stop();
}
