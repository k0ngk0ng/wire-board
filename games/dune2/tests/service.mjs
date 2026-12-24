import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { opening } from "./opening.mjs";

export async function checkService(a, b, out, prefix, requests, downloads) {
  const { page, state } = a;
  const playing = requests.length,
    loaded = downloads.length;
  await Promise.all([
    opening(a, 0, out, true, false),
    opening(b, 1, out, true, false),
  ]);
  const playback = await page.evaluate(() =>
    window.dunePlayback.filter((p) => p.src),
  );
  const names = ["select", "building", "spending", "countdown", "trenching"];
  const clips = names.map((n) => prefix + "/dune2/audio/" + n + ".flac");
  for (const path of clips) {
    const response = requests.filter((r) => r.path === path);
    assert(
      response.some((r) => r.status === 200),
      path,
    );
    assert(
      path.endsWith("trenching.flac")
        ? response.some(
            (r) => r.range === "bytes=0-" && r.worker && r.status === 206,
          )
        : requests
            .slice(playing)
            .some((r) => r.path === path && r.worker && r.status === 200),
      path,
    );
  }
  assert(
    requests.every((r) => r.path.startsWith(prefix + "/") && r.status < 400),
  );
  assert(
    playback.some(
      (p) =>
        p.src === prefix + "/dune2/audio/trenching.flac" &&
        p.duration > 90 &&
        !p.loop,
    ),
    JSON.stringify(playback),
  );
  assert(
    playback.some(
      (p) =>
        p.src === prefix + "/dune2/audio/complete.flac" &&
        p.duration > 1 &&
        p.duration < 2,
    ),
  );
  const ranges = await page.evaluate(
    async (paths) =>
      Promise.all(
        paths.map(async (path) => {
          const r = await fetch(path, { headers: { Range: "bytes=0-3" } });
          return { path, status: r.status, header: await r.text() };
        }),
      ),
    clips,
  );
  assert(ranges.every((r) => r.status === 206 && r.header === "fLaC"));
  const data = (await state()).game.data;
  const tray = page.locator(".dune-board");
  const map = page.locator("[data-map]");
  const tap = async (x, y, button = "left") => {
    const box = await map.boundingBox();
    await map.click({
      position: { x: (box.width * x) / 320, y: (box.height * y) / 224 },
      button,
    });
  };
  await tap(72, 103);
  await page.locator("[data-selected=wind]").waitFor();
  const supply = page.locator('[aria-label*="用电 30 / 发电 50"]');
  await supply.waitFor();
  await page.screenshot({ path: resolve(out, "power.png") });
  await supply.click();
  await page.getByRole("button", { name: "维修", exact: true }).click();
  await page.locator('[aria-label*="用电 30 / 发电 100"]').waitFor();
  await tap(95, 55);
  assert.equal(await supply.count(), 0);
  const orders = () =>
    page.evaluate(() => window.dunePaints.inputs.filter((e) => e.order).length);
  const count = await orders();
  const home = data.players[0].home;
  const enemy = data.players[1].home;
  const aim = async (page, x, y, touch = false) => {
    const radar = page.locator("[data-radar]");
    const b = await radar.boundingBox();
    const position = { x: (b.width * x) / 64, y: (b.height * y) / 64 };
    if (touch) await radar.tap({ position });
    else await radar.click({ position });
  };
  await aim(page, home.x + 5.5, home.y + 2.5);
  const bounds = await map.boundingBox();
  await page.mouse.move(bounds.x + 12, bounds.y + 12);
  await page.waitForTimeout(100);
  await map.screenshot({ path: resolve(out, "ridge.png") });
  const park = async () => {
    const guest = b.page;
    const map = guest.locator("[data-map]");
    const box = await map.boundingBox();
    const point = async (x, y) => {
      const radar = guest.locator("[data-radar]");
      await radar.evaluate((el) =>
        el.addEventListener(
          "pointerdown",
          (e) => {
            const b = el.getBoundingClientRect();
            window.camera = {
              x: Math.max(5, Math.min(59, ((e.clientX - b.x) * 64) / b.width)),
              y: Math.max(
                3.5,
                Math.min(60.5, ((e.clientY - b.y) * 64) / b.height),
              ),
            };
          },
          { once: true },
        ),
      );
      await aim(guest, x, y, true);
      const at = await guest.evaluate(() => window.camera);
      await map.tap({
        position: {
          x: box.width * (0.5 + (x - at.x) / 10),
          y: box.height * (0.5 + (y - at.y) / 7),
        },
      });
    };
    for (let n = 0; n < 220; n++) {
      const unit = (await b.state()).game.data.units.find(
        (u) => u.owner === 1 && u.kind === "harvester",
      );
      if (unit?.mode === "mining") {
        await point(unit.x + 0.5, unit.y + 0.5);
        await guest.locator("[data-selected=harvester]").waitFor();
        await point(enemy.x + 3.5, enemy.y + 1.5);
        await guest.waitForFunction(() =>
          window.dunePaints.inputs.some((e) => e.order),
        );
        return;
      }
      await guest.waitForTimeout(100);
    }
    throw Error("guest truck did not start harvesting");
  };
  const truck = async () =>
    (await state()).game.data.units.find(
      (u) => u.owner === 0 && u.kind === "harvester",
    );
  const waitFor = async (condition, limit = 220) => {
    for (let n = 0; n < limit; n++) {
      const data = (await state()).game.data;
      if (condition(data)) return data;
      await page.waitForTimeout(100);
    }
    throw Error(
      "timeout: " +
        condition +
        " " +
        JSON.stringify((await state()).game.data.units),
    );
  };
  await Promise.all([
    park(),
    waitFor((d) =>
      d.units.some((u) => u.kind === "harvester" && u.mode === "mining"),
    ),
  ]);
  const find = async () => {
    const pos = await truck();
    await aim(page, pos.x + 0.5, pos.y + 0.5);
    await page.waitForTimeout(90);
    await tap(160, 112);
    await page.locator("[data-selected=harvester]").waitFor();
  };
  await find();
  await tap(110, 70, "right");
  assert.equal(await tray.getAttribute("data-count"), "0");
  assert.equal(await orders(), count);
  await find();
  const box = await map.boundingBox();
  const drag = async () => {
    await page.mouse.move(box.x + box.width * 0.34, box.y + box.height * 0.32);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * 0.62, box.y + box.height * 0.66, {
      steps: 5,
    });
    await page.mouse.up();
    await page.locator("[data-selected=harvester]").waitFor();
  };
  await drag();
  await tap(110, 70, "right");
  assert.equal(await tray.getAttribute("data-count"), "0");
  assert.equal(await orders(), count);
  await drag();
  await tap(110, 70);
  await page.waitForFunction(
    (n) => window.dunePaints.inputs.filter((e) => e.order).length === n + 1,
    count,
  );
  assert.equal(await tray.getAttribute("data-count"), "1");
  const menu = page.locator('[aria-label*="采集车 · 指令"]');
  const arm = async () => {
    await menu.click();
    await page.getByRole("button", { name: "移动", exact: true }).click();
  };
  await arm();
  await tap(110, 70, "right");
  assert.equal(await orders(), count + 1);
  await arm();
  await tap(115, 105);
  await page.waitForFunction(
    (n) => window.dunePaints.inputs.filter((e) => e.order).length === n + 2,
    count,
  );
  await aim(page, enemy.x + 2.5, enemy.y + 0.5);
  await tap(160, 112);
  await page.waitForFunction(
    (n) => window.dunePaints.inputs.filter((e) => e.order).length === n + 3,
    count,
  );
  await page.keyboard.press("k");
  await page.locator('[data-count="0"].dune-board').waitFor();
  const encounter = await waitFor(
    (d) =>
      ["yard", "harvester"].every((k) =>
        d.units.some((u) => u.owner === 1 && u.kind === k),
      ),
    430,
  );
  await aim(page, enemy.x + 1.5, enemy.y + 0.5);
  await page.mouse.move(box.x + box.width * 0.09, box.y + box.height * 0.09);
  await page.waitForTimeout(580);
  await page.screenshot({ path: resolve(out, "enemy.png") });
  const bars = await map.evaluate((el) => {
    const scale = el.width / 320;
    const data = el
      .getContext("2d")
      .getImageData(0, 0, el.width, el.height).data;
    const counts = new Set();
    for (let y = 0; y < 224; y++) {
      let w = 0;
      for (let x = 0; x < 320; x++) {
        const i = (y * el.width + x) * scale * 4;
        if (data[i] === 0 && data[i + 1] === 238 && data[i + 2] === 0) w++;
        else {
          if (w >= 10) counts.add(w);
          w = 0;
        }
      }
    }
    return [...counts];
  });
  assert(
    bars.includes(46) && bars.includes(22),
    JSON.stringify({ bars, enemy: encounter.units }),
  );
  assert.equal(downloads.length, loaded);
  assert(loaded >= clips.length, "missing worker download trace");
  const sent = await orders(),
    beforeReload = requests.length;
  await page.reload();
  await page.locator(".dune-board[data-tick] [data-map]").waitFor();
  await page.waitForFunction(
    (path) =>
      window.dunePlayback.some((p) => p.src === path && p.duration > 90),
    prefix + "/dune2/audio/trenching.flac",
  );
  assert(
    requests
      .slice(beforeReload)
      .some(
        (r) =>
          r.path.endsWith("trenching.flac") && r.status === 206 && r.worker,
      ),
  );
  assert(
    requests.every(
      (r) => r.path.startsWith(prefix + "/dune2/audio/") && r.status < 400,
    ),
  );
  writeFileSync(
    resolve(out, "service.json"),
    JSON.stringify(
      {
        prefix,
        playing,
        playback,
        ranges,
        home,
        bars,
        enemy: encounter.units.filter((u) => u.owner === 1),
        orders: sent,
        loaded,
        networkDuringPlay: downloads.length - loaded,
        afterReload: requests.length - beforeReload,
      },
      null,
      2,
    ),
  );
}
