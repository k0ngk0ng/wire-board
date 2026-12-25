import assert from "node:assert/strict";
import { resolve } from "node:path";
import { writeFileSync } from "node:fs";
import { media, opening } from "./opening.mjs";

export function observeField() {
  const proto = CanvasRenderingContext2D.prototype;
  const draw = proto.drawImage,
    stroke = proto.strokeRect;
  window.duneScene = {};
  proto.drawImage = function (img, ...a) {
    if (
      this.canvas.matches("[data-map]") &&
      img.src?.endsWith("/effects.png")
    ) {
      const n = a[0] / 32 + (a[1] / 32) * 16;
      if (n >= 218 && n <= 222) {
        const scene = window.duneScene;
        scene.bites ??= [];
        if (!scene.bites.includes(n)) scene.bites.push(n);
      }
    }
    if (this.canvas.matches("[data-map]") && img.src?.includes("/atlas.")) {
      const hd = this.canvas.width > 320;
      if (a[0] === (hd ? 1344 : 672) && a[1] === 0 && a[2] === (hd ? 192 : 64))
        window.duneScene.yard = a.slice(4);
      if (hd ? a[0] === 1920 && a[1] === 384 : a[1] === 1760) {
        const f = this.getTransform();
        window.duneScene.truck = [f.e / (hd ? 4 : 1), f.f / (hd ? 4 : 1)];
      }
    }
    return draw.call(this, img, ...a);
  };
  proto.strokeRect = function (...a) {
    if (this.canvas.matches("[data-map]") && this.strokeStyle === "#a8f9ff")
      window.duneScene.box = a;
    return stroke.apply(this, a);
  };
}
async function touchSelection(page, out) {
  const map = page.locator("[data-map]");
  const board = page.locator(".dune-board");
  const session = await page.context().newCDPSession(page);
  const desktop = page.viewportSize();
  const orders = () =>
    page.evaluate(() => window.dunePaints.inputs.filter((i) => i.order).length);
  const before = await orders();
  const samples = [];
  const count = async () => Number(await board.getAttribute("data-count"));
  const yard = () => page.evaluate(() => window.duneScene.yard);
  const home = await yard();
  await session.send("Emulation.setTouchEmulationEnabled", {
    enabled: true,
    maxTouchPoints: 5,
  });
  try {
    for (const [width, height] of [
      [390, 844],
      [844, 390],
      [768, 1024],
      [1024, 768],
    ]) {
      await page.setViewportSize({ width, height });
      await map.evaluate((el) => el.scrollIntoView({ block: "center" }));
      const area = await map.boundingBox();
      const touch = (type, ...points) =>
        session.send("Input.dispatchTouchEvent", {
          type,
          touchPoints: points.map(([x, y], id) => ({
            x: area.x + (x * area.width) / 320,
            y: area.y + (y * area.height) / 224,
            id: id + 1,
          })),
        });
      const start = width < height ? [58, 35] : [228, 121];
      const end = width < height ? [228, 121] : [58, 35];
      const hold = async () => {
        await page.evaluate(() => {
          window.duneScene.box = null;
        });
        await touch("touchStart", start);
        await touch("touchMove", [start[0] + 1, start[1] + 1]);
        await page.waitForFunction(() => window.duneScene.box, null, {
          timeout: 1800,
        });
      };
      await page.keyboard.press("Space");
      await page.waitForFunction(
        (base) =>
          document.querySelector(".dune-board").dataset.selected === "yard" &&
          base.every((value, index) => window.duneScene.yard[index] === value),
        home,
        { timeout: 1800 },
      );
      const origin = await yard();
      await hold();
      await touch("touchMove", end);
      await page.waitForFunction(
        () => Math.abs(window.duneScene.box?.[2]) > 160,
      );
      const painted = await page.evaluate(() => window.duneScene.box);
      await map.screenshot({
        path: resolve(out, "touch-drag-" + width + ".png"),
      });
      await touch("touchEnd");
      await page.waitForFunction(
        () => document.querySelector(".dune-board").dataset.count === "2",
        null,
        { timeout: 1500 },
      );
      assert.equal(await board.getAttribute("data-selected"), "quad");
      assert.deepEqual(await yard(), origin);
      await hold();
      await touch("touchEnd");
      assert.equal(await count(), 2);
      await hold();
      await touch("touchMove", [111, 74]);
      await touch("touchCancel");
      assert.equal(await count(), 2);
      await touch("touchStart", [130, 70]);
      await touch("touchMove", [165, 91]);
      await page.waitForTimeout(450);
      await touch("touchMove", [183, 97]);
      await touch("touchEnd");
      assert.notDeepEqual(await yard(), origin);
      assert.equal(await count(), 2);
      await hold();
      await touch("touchStart", start, [145, 77]);
      await touch("touchMove", start, width < height ? [190, 103] : [96, 42]);
      await touch("touchEnd");
      await page.waitForFunction(
        (size) => window.duneScene.yard[2] !== size,
        origin[2],
        { timeout: 1600 },
      );
      assert.equal(await count(), 2);
      assert.equal(await orders(), before);
      samples.push({
        width,
        height,
        origin,
        painted,
        selected: await count(),
        zoom: (await yard())[2],
      });
    }
  } finally {
    await session.send("Emulation.setTouchEmulationEnabled", {
      enabled: false,
    });
    await session.detach();
    await page.setViewportSize(desktop);
    await map.scrollIntoViewIfNeeded();
    await page.keyboard.press("Space");
  }
  return samples;
}
export async function checkField(client, out) {
  const { page, state } = client;
  const map = page.locator("[data-map]"),
    board = page.locator(".dune-board");
  const box = await map.boundingBox();
  const point = (x, y) => [
    box.x + (box.width * x) / 320,
    box.y + (box.height * y) / 224,
  ];
  const move = (x, y) => page.mouse.move(...point(x, y));
  const tap = (x, y, button = "left") =>
    page.mouse.click(...point(x, y), { button });
  const drag = async (x, y, x2, y2, button = "left") => {
    await move(x, y);
    await page.mouse.down({ button });
    await page.mouse.move(...point(x2, y2), { steps: 5 });
    await page.mouse.up({ button });
  };
  const scene = () => page.evaluate(() => window.duneScene);
  const recordStop = (event) =>
    map.evaluate((canvas, type) => {
      window.duneScene.stopAt = null;
      canvas.addEventListener(
        type,
        () => {
          window.duneScene.stopAt = window.duneScene.yard.slice(0, 2);
        },
        { once: true },
      );
    }, event);
  const count = async () => Number(await board.getAttribute("data-count"));
  const orders = () =>
    page.evaluate(() => window.dunePaints.inputs.filter((i) => i.order).length);
  const save = (label) =>
    map.screenshot({ path: resolve(out, label + ".png") });
  const records = {};
  const note = (k, v) => {
    records[k] = v;
    writeFileSync(
      resolve(out, "gestures.json"),
      JSON.stringify(records, null, 2),
    );
  };
  const wait = async (f) => {
    for (let n = 0; n < 360; n++) {
      const d = (await state()).game.data;
      if (f(d)) return d;
      await page.waitForTimeout(100);
    }
    throw Error(
      "timeout " + f + " " + JSON.stringify((await state()).game.data.units),
    );
  };
  const reset = async () => {
    await page.keyboard.press("Space");
    await page.waitForTimeout(120);
  };
  await page.waitForFunction(() => window.duneScene.yard);
  const [x, y] = (await scene()).yard;
  await move(318, 105);
  await page.waitForTimeout(440);
  await recordStop("pointermove");
  await move(150, 98);
  await page.waitForTimeout(160);
  const [east] = (await scene()).stopAt;
  note("east", [x, east]);
  note("stopped", (await scene()).yard[0]);
  await reset();
  await move(3, 3);
  await page.waitForTimeout(320);
  await recordStop("pointerleave");
  await page.mouse.move(box.x - 8, box.y + 10);
  await page.waitForTimeout(160);
  note("corner", (await scene()).stopAt);
  note("outside", (await scene()).yard.slice(0, 2));
  await reset();
  await drag(160, 112, 126, 83, "right");
  await page.waitForTimeout(90);
  note("rightPan", { selected: await count(), rect: (await scene()).yard });
  await tap(222, 109, "right");
  note("rightClick", await count());
  await reset();
  await tap(210, 60, "right");
  await opening(client, 0, out, true, false);
  await wait((d) =>
    d.units.some(
      (u) => u.owner === 0 && u.kind === "harvester" && u.mode === "mining",
    ),
  );
  const rec = (await state()).game.data;
  const truck = rec.units.find((u) => u.owner === 0 && u.kind === "harvester");
  const home = rec.players[0].home;
  const radar = page.locator("[data-radar]"),
    rb = await radar.boundingBox();
  await radar.click({
    position: {
      x: (rb.width * (truck.x + 0.5)) / 64,
      y: (rb.height * (truck.y + 0.5)) / 64,
    },
  });
  await page.waitForTimeout(160);
  const [tx, ty] = (await scene()).truck;
  await drag(tx - 3, ty - 3, tx + 3, ty + 3);
  note("smallBox", { count: await count(), paint: (await scene()).box });
  await tap(112, 74, "right");
  note("cancel", { count: await count(), orders: await orders() });
  await drag(tx + 14, ty + 12, tx - 18, ty - 20);
  await tap(94, 81);
  note("leftOrder", { count: await count(), orders: await orders() });
  assert.equal(records.leftOrder.orders, 1);
  assert.equal(records.leftOrder.count, 1);
  await page.getByRole("button", { name: "采集车 · 指令" }).click();
  await page.getByRole("button", { name: "移动", exact: true }).click();
  await drag(176, 132, 145, 98, "right");
  assert.equal(await count(), 1);
  await tap(155, 119, "right");
  assert.equal(await orders(), 1);
  assert.equal(await count(), 1);
  await tap(160, 111, "right");
  assert.equal(await count(), 0);
  assert.equal(await orders(), 1);
  await reset();
  await tap(145, 169);
  await tap(145, 169);
  await page.locator("[data-panel=refinery]").waitFor();
  assert.equal(await page.locator("[data-kind]").count(), 0);
  await save("refinery");
  await tap(217, 120, "right");
  await page.locator("[data-panel=map]").waitFor();
  await page.keyboard.press("b");
  const yard = await page
    .locator("[data-kind]")
    .evaluateAll((a) => a.map((b) => b.dataset.kind));
  note("yard", yard);
  assert(yard.includes("light") && !yard.includes("heavy"));
  await page.locator("[data-kind=light]").click();
  await page.locator("[data-placing=light]").waitFor();
  await tap(204, 44);
  await wait((d) => d.units.some((u) => u.kind === "light" && !u.build));
  await tap(209, 47);
  await tap(209, 47);
  await page.locator("[data-panel=light]").waitFor();
  await save("vehicle");
  assert.equal(await page.locator("[data-kind=harvester]").count(), 1);
  await page.locator("[data-kind=quad]").click();
  const first = await wait((d) =>
    d.units.some((u) => u.queue?.includes("quad")),
  );
  const ready = await wait((d) => d.units.some((u) => u.kind === "quad"));
  const quad = ready.units.find((u) => u.kind === "quad");
  const qx = 137 + (quad.x - home.x) * 32,
    qy = 105 + (quad.y - home.y) * 32;
  note("trained", { ticks: ready.tick - first.tick, quad: [qx, qy] });
  assert(ready.tick - first.tick >= 87);
  await drag(153, 110, qx + 9, qy - 8);
  note("fromBuilding", await board.getAttribute("data-selected"));
  assert.equal(records.fromBuilding, "quad");
  await save("from-building");
  await tap(152, 115, "right");
  await drag(qx + 10, qy - 9, 152, 113);
  assert.equal(await board.getAttribute("data-selected"), "quad");
  await tap(83, 52);
  await wait((d) => d.units.some((u) => u.id === quad.id && u.mode === "move"));
  await tap(155, 107, "right");
  assert.equal(await count(), 0);
  await move(164, 103);
  await page.mouse.wheel(0, 340);
  await page.waitForTimeout(120);
  await drag(141, 109, 119, 96, "right");
  await drag(13, 12, 234, 197);
  note("movingZoomed", await board.getAttribute("data-selected"));
  assert.equal(records.movingZoomed, "quad");
  await save("after-pan-zoom");
  assert(east < x - 12 && records.stopped === east);
  assert(records.corner[0] > x && records.corner[1] > y);
  assert.deepEqual(records.corner, records.outside);
  assert(records.rightPan.rect[0] < x - 24 && records.rightPan.selected === 1);
  assert.equal(records.rightClick, 0);
  assert.equal(records.smallBox.count, 1);
  assert(Math.abs(records.smallBox.paint[2] - 6) < 1.5);
  assert.equal(records.cancel.orders, 0);
  assert.equal(records.cancel.count, 0);
  await reset();
  await tap(213, 52);
  await tap(213, 52);
  await page.locator("[data-kind=quad]").click();
  const pair = await wait(
    (d) =>
      d.units.filter((u) => u.kind === "quad" && u.owner === 0).length === 2,
  );
  const ids = pair.units
    .filter((u) => u.kind === "quad" && u.owner === 0)
    .map((u) => u.id);
  await page.waitForTimeout(240);
  await move(58, 35);
  await page.mouse.down();
  await page.mouse.move(...point(228, 121), { steps: 9 });
  await save("group-drag");
  await page.mouse.up();
  note("groupCount", await count());
  assert.equal(records.groupCount, 2, JSON.stringify(pair.units));
  await save("group");
  note("touch", await touchSelection(page, out));
  await reset();
  await move(146, 100);
  for (let n = 0; n < 19; n++) {
    await page.mouse.wheel(0, 250);
    await page.waitForTimeout(28);
  }
  await page.waitForTimeout(200);
  note("fullWidth", (await scene()).yard[2]);
  assert.equal(records.fullWidth, 10);
  await save("wide");
  await reset();
  await drag(58, 35, 228, 121);
  assert.equal(await count(), 2);
  await radar.click({
    position: { x: (rb.width * 21.5) / 64, y: (rb.height * 29.5) / 64 },
  });
  await tap(160, 112);
  const sent = await wait((d) =>
    ids.every((id) =>
      d.units.some(
        (u) =>
          u.id === id &&
          u.mode === "move" &&
          u.goal?.x === 21 &&
          u.goal?.y === 29,
      ),
    ),
  );
  await move(37, 179);
  const approaching = await wait((d) => d.worms?.length);
  await media(page);
  await save("wake");
  const strike = await wait((d) => d.effects?.some((e) => e.kind === "worm"));
  await page.waitForTimeout(430);
  await save("bite");
  await page.waitForTimeout(990);
  await media(page, resolve(out, "worm.webm"));
  const bites = (await scene()).bites;
  note("sandworm", {
    sent: sent.tick,
    visible: approaching.tick,
    hit: strike.tick,
    frames: bites,
    survivors: strike.units.filter((u) => ids.includes(u.id)).length,
  });
  assert.deepEqual(bites, [218, 219, 220, 221, 222]);
  assert.equal(records.sandworm.survivors, 1);
  note("passed", true);
}
