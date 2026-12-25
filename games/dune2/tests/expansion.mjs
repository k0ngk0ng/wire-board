import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

export async function checkExpansion(clients, out, edition) {
  const results = [];
  for (const [seat, { page, state }] of clients.entries()) {
    const map = page.locator("[data-map]");
    const enter = (locator) => (seat ? locator.tap() : locator.click());
    const data = async () => (await state()).game.data;
    const first = await data();
    assert.equal(first.terrain.length, 128 * 128);
    assert.equal(Buffer.from(first.known, "base64").length, 2048);
    assert.equal(first.units.length, 1);
    const home = first.players[seat].home;
    const click = async (x, y) => {
      const area = await map.boundingBox();
      const position = {
        x: ((137 + 32 * x) * area.width) / 320,
        y: ((105 + 32 * y) * area.height) / 224,
      };
      await (seat ? map.tap({ position }) : map.click({ position }));
    };
    const picture = async (name) =>
      map.screenshot({ path: resolve(out, seat + "-" + name + ".png") });
    await picture("opening");
    const placed = [];
    for (const [kind, dx, dy, amount] of [
      ["slab", -2, 0, 4],
      ["tile", -1, -1, 1],
      ["slab", 1, 1, 3],
      ["slab", 1, 0, 1],
      ["slab", 2, 0, 2],
    ]) {
      await enter(page.locator("[data-options]"));
      await enter(page.locator("[data-dune-build]"));
      assert.deepEqual(
        await page
          .locator("[data-kind]")
          .evaluateAll((items) => items.map((x) => x.dataset.kind)),
        ["slab", "wind", "tile"],
      );
      if (!placed.length) await picture("production");
      await enter(page.locator("[data-kind=" + kind + "]"));
      await page.locator("[data-placing=" + kind + "]").waitFor();
      const before = await data();
      if (!placed.length) {
        await click(0, 0);
        assert.equal(Object.keys((await data()).base).length, 0);
      }
      await click(dx, dy);
      await page
        .locator('[data-placing=""][data-work=""]')
        .waitFor({ timeout: 4000 });
      const after = await data();
      const added = Object.keys(after.base).filter((key) => !before.base[key]);
      assert.equal(added.length, amount);
      for (const key of added) {
        const corner =
          (Number(key) % 128) -
          home.x -
          dx +
          2 * (Math.floor(Number(key) / 128) - home.y - dy) +
          1;
        assert.equal(after.slabs?.[key], kind === "slab" ? corner : undefined);
      }
      placed.push(added.length);
    }
    await page.mouse.move(0, 0);
    await page.waitForTimeout(750);
    await picture("foundation");
    if (edition === "remastered") {
      const crossing = await map.evaluate((canvas) => {
        const g = canvas.getContext("2d");
        const scale = canvas.width / 320;
        const x = 89 * scale;
        const y = 121 * scale;
        return [
          g.getImageData(x - 32, y, 64, 1),
          g.getImageData(x, y - 32, 1, 64),
        ].map((line) =>
          Math.max(...line.data.filter((channel, i) => i % 4 !== 3)),
        );
      });
      assert.ok(
        crossing.every((value) => value <= 50),
        "uninterrupted slab seams " + crossing,
      );
    }
    const before = await data();
    assert.equal(Object.keys(before.slabs).length, 10);
    assert.equal(Object.keys(before.base).length, 11);
    await page.reload();
    await page.waitForSelector("[data-terrain=rift] [data-map]");
    await page.waitForFunction(
      () => !document.querySelector("[data-game-loading]"),
    );
    assert.deepEqual((await data()).slabs, before.slabs);
    await picture("restored");
    if (!seat) {
      await map.hover();
      for (let i = 0; i < 26; i++) await page.mouse.wheel(0, 100);
      await page.waitForFunction(() => window.duneScene.yard?.[2] === 5, null, {
        timeout: 3000,
      });
      await picture("full-width");
      await page.keyboard.press("Space");
      await page.waitForFunction(
        () => window.duneScene.yard?.[2] === 64,
        null,
        { timeout: 3000 },
      );
    }
    if (seat) {
      for (const [width, height] of [
        [844, 390],
        [768, 1024],
        [1024, 768],
      ]) {
        await page.setViewportSize({ width, height });
        await map.scrollIntoViewIfNeeded();
        await picture("touch-" + width);
      }
    }
    const radar = page.locator("[data-radar]");
    const box = await radar.boundingBox();
    const position = { x: box.width - 2, y: box.height - 2 };
    await (seat ? radar.tap({ position }) : radar.click({ position }));
    await page.waitForTimeout(120);
    await picture("corner");
    await click(0, 0);
    assert.equal(
      await page.locator(".dune-board").getAttribute("data-selected"),
      "",
    );
    results.push({
      seat,
      home,
      placed,
      tiles: Object.keys(before.base).length,
    });
  }
  writeFileSync(
    resolve(out, "expansion.json"),
    JSON.stringify({ passed: true, edition, results }, null, 2) + "\n",
  );
  console.log("PASS", edition, JSON.stringify(results));
}
