import { appendFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";

export async function media(page, path) {
  if (!path) {
    return page.evaluate(() => {
      const canvas = document.querySelector("[data-map]");
      const stream = canvas.captureStream(25);
      const capture = new MediaRecorder(stream, {
        mimeType: "video/webm;codecs=vp8",
        videoBitsPerSecond: 4500000,
      });
      const pieces = [];
      capture.ondataavailable = (e) => pieces.push(e.data);
      window.closeMovie = async () =>
        new Promise((done) => {
          capture.onstop = () => {
            stream.getTracks().forEach((t) => t.stop());
            window.movieData = new Blob(pieces);
            done(window.movieData.size);
          };
          capture.stop();
        });
      capture.start(500);
    });
  }
  const length = await page.evaluate(() => window.closeMovie());
  writeFileSync(path, "");
  for (let i = 0; i < length; i += 2097152) {
    const data = await page.evaluate(
      (n) =>
        new Promise((done) => {
          const reader = new FileReader();
          reader.onload = () => done(reader.result.split(",")[1]);
          reader.readAsDataURL(window.movieData.slice(n, n + 2097152));
        }),
      i,
    );
    appendFileSync(path, Buffer.from(data, "base64"));
  }
  await page.evaluate(() => delete window.movieData);
}

export async function opening(client, i, out, tech, record) {
  const { page, state } = client;
  const map = page.locator("[data-map]");
  const click = (item) => (i ? item.tap() : item.click());
  const tap = async (x, y, button = "left") => {
    const b = await map.boundingBox(),
      position = { x: (x * b.width) / 320, y: (y * b.height) / 224 };
    await (i ? map.tap({ position }) : map.click({ position, button }));
  };
  const game = async () => (await state()).game.data;
  const owned = async (kind) =>
    (await game()).units.filter(
      (u) => u.owner === i && (!kind || u.kind === kind),
    );
  const wait = async (predicate, title, tries = 200) => {
    for (let j = 0; j < tries; j++) {
      const data = await game();
      const val = await predicate(
        data.units.filter((u) => u.owner === i),
        data.players[i],
        data,
      );
      if (val) return val;
      await page.waitForTimeout(100);
    }
    await page.screenshot({ path: resolve(out, "fail-" + i + ".png") });
    throw Error(
      title +
        " " +
        i +
        " " +
        JSON.stringify(
          (await owned()).map((u) => [
            u.kind,
            u.x,
            u.y,
            u.mode,
            u.queue,
            u.build,
          ]),
        ),
    );
  };
  assert.deepEqual(
    (await owned()).map((u) => u.kind),
    ["yard"],
  );
  assert.equal((await game()).players[i].credits, 2000);
  await page.screenshot({ path: resolve(out, "opening-" + i + ".png") });
  await tap(150, 110);
  await page.locator("[data-selected=yard]").waitFor();
  await tap(150, 110);
  await page.locator("[data-panel=yard]").waitFor();
  assert.deepEqual(
    await page
      .locator("[data-kind]")
      .evaluateAll((all) => all.map((a) => a.dataset.kind)),
    ["slab", "wind", "tile"],
  );
  await page.screenshot({ path: resolve(out, "production-" + i + ".png") });
  await click(page.locator("[data-kind=wind]"));
  await page.locator("[data-work=wind]").waitFor();
  if (!tech && !i && !record) {
    await page.keyboard.press("b");
    await page.locator("[data-panel=yard]").waitFor();
    for (const label of ["维修", "停止"]) {
      await page.keyboard.press("ArrowRight");
      await page
        .locator('[aria-label="' + label + '"][aria-current=true]')
        .waitFor();
    }
    await page.keyboard.press("j");
    await page.locator('[data-work=""][data-panel=map]').waitFor();
    await page.keyboard.press("l");
    await page.locator("[data-work=wind]").waitFor();
  }
  if (i === 1 && !tech && !record) {
    await page.reload();
    await page.locator(".dune-board[data-tick] [data-map]").waitFor();
    await map.evaluate((el) =>
      el.scrollIntoView({ block: "center", behavior: "instant" }),
    );
    await tap(150, 110);
  }
  await page.locator("[data-placing=wind]").waitFor();
  await tap(150, 110);
  assert.equal(
    await page.locator(".dune-board").getAttribute("data-placing"),
    "wind",
  );
  if (!i) {
    await tap(150, 110, "right");
    await page.locator("[data-placing=wind]").waitFor({ state: "hidden" });
    await click(page.locator('[aria-label*="快捷生产"]'));
    await page.locator("[data-placing=wind]").waitFor();
  }
  await tap(72, 103);
  await wait((us) => us.some((u) => u.kind === "wind" && !u.build), "wind");
  await page.locator("[data-placing=wind]").waitFor({ state: "hidden" });
  await tap(150, 110);
  await page.locator("[data-panel=yard]").waitFor();
  await click(page.locator("[data-kind=refinery]"));
  await page.locator("[data-placing=refinery]").waitFor();
  const offset = i === 2 ? 32 : 0;
  await tap(135 + offset, 168);
  await wait(
    (us) => us.some((u) => u.kind === "refinery" && !u.build),
    "refinery",
  );
  const delivery = await owned("harvester");
  assert.equal(delivery.length, 1);
  assert.equal(delivery[0].mode, "delivery");
  assert.equal((await game()).players[i].credits, 1300);
  assert.equal((await owned("wind"))[0].hp, 200);
  assert.equal((await owned("refinery"))[0].hp, 450);
  await page.locator("[data-placing=refinery]").waitFor({ state: "hidden" });
  if (!i && process.env.DUNE2_PREFIX) {
    const deliveryFrame = async (mode, ticks) => {
      await wait(
        (us) =>
          us.some(
            (u) =>
              u.kind === "harvester" && u.mode === mode && u.bayTicks <= ticks,
          ),
        mode,
      );
      await page.screenshot({ path: resolve(out, mode + ".png") });
    };
    await deliveryFrame("delivery", 13);
    await deliveryFrame("landing", 13);
  }
  if (!i && record) await media(page);
  const first = await wait(
    (us) => us.find((u) => u.kind === "harvester" && u.mode === "exit"),
    "truck",
  );
  assert.equal(first.id, delivery[0].id);
  assert.equal(first.mode, "exit");
  assert.equal(first.dock, (await owned("refinery"))[0].id);
  await wait(
    (us) => us.some((u) => u.kind === "harvester" && !u.dock),
    "released",
  );
  assert.equal((await game()).players[i].harvest, 7);
  if (tech) return;
  const target = await wait(
    (us) => us.find((u) => u.kind === "harvester" && u.goal)?.goal,
    "first spice",
  );
  const bay = (await owned("refinery"))[0];
  const md = process.env.DUNE2_ECONOMY === "md";
  let focus;
  const receipts = [];
  const length = Math.abs(target.y - bay.y) + 3;
  const levels = md
    ? 0
    : length <= 8
      ? 1
      : length <= 9
        ? 2
        : length <= 12
          ? 3
          : 4;
  await click(page.locator("[data-options]"));
  for (let step = 0; step < levels; step++)
    await click(page.locator("[data-zoom-out]"));
  await click(page.locator("[data-resume]"));
  if (!md) {
    const radar = page.locator("[data-radar]");
    const b = await radar.boundingBox();
    const position = {
      x: ((target.x + bay.x + 3) * b.width) / 128,
      y: ((target.y + bay.y + 2) * b.height) / 128,
    };
    if (i) await radar.tap({ position });
    else await radar.click({ position });
  }
  const phases = [];

  let lastIncome = 7;
  await wait(
    async (us, p, data) => {
      const h = us.find((u) => u.kind === "harvester");
      if (!h) return false;
      if (
        md &&
        (!focus ||
          Math.max(Math.abs(h.x - focus.x), Math.abs(h.y - focus.y)) > 2 ||
          (h.mode === "enter" && phases.at(-1)?.mode !== "enter"))
      ) {
        focus = h;
        const radar = page.locator("[data-radar]");
        const b = await radar.boundingBox();
        await radar.click({
          position: {
            x: (b.width * (h.x + 0.5)) / 64,
            y: (b.height * (h.y + 0.5)) / 64,
          },
        });
      }
      if (p.harvest > lastIncome) {
        receipts.push({
          tick: data.tick,
          increment: p.harvest - lastIncome,
          remaining: h.cargo ?? 0,
        });
        assert(["unload", "exit"].includes(h.mode));
        lastIncome = p.harvest;
      }
      if (phases.at(-1)?.mode !== h.mode)
        phases.push({
          tick: data.tick,
          mode: h.mode,
          cargo: h.cargo ?? 0,
          earned: p.harvest - 7,
        });
      return p.harvest >= 707 && h.mode === "mining";
    },
    "refinery cycle",
    md ? 3800 : 450,
  );
  if (!i && record) await media(page, resolve(out, "harvest.webm"));
  if (md) {
    const first = (m) => phases.find((p) => p.mode === m).tick;
    assert(first("return") - first("mining") > 500);
    assert(first("exit") - first("unload") >= 548);
    assert.equal(receipts.length, 100);
    assert(
      receipts.every((r, i) => r.increment === 7 && r.remaining === 99 - i),
    );
  }
  for (const phase of [
    "mining",
    "return",
    "enter",
    "unload",
    "exit",
    "harvest",
  ])
    assert(
      phases.some((p) => p.mode === phase),
      JSON.stringify(phases),
    );
  const paints = await page.evaluate(() => window.dunePaints);
  assert(
    paints.phases.length === 3 && paints.dust >= 3 && paints.bay > 1,
    JSON.stringify([paints.phases, paints.dust, paints.bay]),
  );
  writeFileSync(
    resolve(out, "cycle-" + i + ".json"),
    JSON.stringify({ phases, receipts, paints }, null, 2),
  );
  await click(page.locator("[data-options]"));
  await click(page.getByRole("button", { name: "重置视角", exact: true }));
  await click(page.locator("[data-resume]"));
}
