import { build } from "../../../web/node_modules/esbuild/lib/main.js";
const bundle = await build({
  entryPoints: ["games/dune2/web/state.ts"],
  format: "esm",
  bundle: true,
  write: false,
});
const { tech, validSite, limit, magnify } = await import(
  "data:text/javascript;base64," +
    Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
export async function checkHouses(clients, out, errors) {
  const targets = ["sonic", "devastator", "deviator"],
    summary = [];
  const plan = [
    "light",
    "wind",
    "outpost",
    "heavy",
    "wind",
    "high",
    "starport",
    "wind",
    "palace",
  ];
  await Promise.all(
    clients.map(async ({ page, state }, i) => {
      const { home, house } = (await state()).game.data.players[i];
      const canvas = page.locator("[data-map]");
      const action = async (locator, position) =>
        i ? locator.tap({ position }) : locator.click({ position });
      const { width, height } = await canvas.boundingBox();
      await action(page.locator("[data-options]"));
      for (let n = 0; n < 3; n++) await action(page.locator("[data-zoom-out]"));
      await action(page.locator("[data-resume]"));
      const camera = {
        x: home.x + 39 / 32,
        y: home.y + 23 / 32,
        w: 320,
        h: 224,
        tile: 32,
        map: (await state()).game.data.map,
      };
      limit(camera);
      for (let n = 0; n < 3; n++) magnify(camera, 0.83);
      const point = (x, y) => ({
        x: width * (0.5 + ((x + 0.5 - camera.x) * camera.tile) / 320),
        y: height * (0.5 + ((y + 0.5 - camera.y) * camera.tile) / 224),
      });
      const hit = (x, y) => action(canvas, point(x, y));
      function site(d, k) {
        const candidates = [];
        for (let y = home.y - 7; y <= home.y + 7; y++)
          for (let x = home.x - 8; x <= home.x + 8; x++) {
            const p = point(x, y);
            if (
              p.x < width * 0.04 ||
              p.y < height * 0.04 ||
              p.x > width * 0.82 ||
              p.y > height * 0.96 ||
              (p.x > width * 0.73 && p.y > height * 0.62)
            )
              continue;
            if (
              x <= home.x + 3 &&
              x + tech[k].w > home.x - 1 &&
              y <= home.y + 4 &&
              y + tech[k].h > home.y + 2
            )
              continue;
            if (validSite(d, i, k, { x, y }))
              candidates.push({
                x,
                y,
                score: (x - home.x) ** 2 + (y - home.y) ** 2,
              });
          }
        return candidates.sort((a, b) => a.score - b.score)[0];
      }
      const wait = async (predicate, step) => {
        for (let n = 0; n < 520; n++) {
          const d = (await state()).game.data;
          if (predicate(d)) {
            await page.waitForFunction(
              (tick) =>
                Number(document.querySelector(".dune-board")?.dataset.tick) >=
                tick,
              d.tick,
            );
            return d;
          }
          await page.waitForTimeout(125);
        }
        await page.screenshot({
          path: resolve(out, "failure-" + house + ".png"),
        });
        const d = (await state()).game.data;
        throw Error(
          house +
            " timeout " +
            step +
            " " +
            JSON.stringify(
              d.units
                .filter((u) => u.owner === i)
                .map((u) => [u.kind, u.x - home.x, u.y - home.y, u.queue]),
            ),
        );
      };
      const placed = {};
      for (const k of plan) {
        await wait((d) => d.players[i].credits >= tech[k].cost, "credits " + k);
        if (i) {
          await action(page.locator("[data-options]"));
          await action(page.locator("[data-dune-build]"));
        } else await page.keyboard.press("b");
        await page.locator("[data-panel=yard]").waitFor();
        const item = page.locator("[data-kind=" + k + "]");
        const next = page.locator('[aria-label="下一行"]');
        for (
          let j = 0;
          j < 3 && !(await item.count()) && (await next.count());
          j++
        )
          await action(next);
        await action(item);
        await page.locator("[data-placing=" + k + "]").waitFor();
        if (i === 1 && k === "light") {
          await hit(home.x, home.y);
          assert.equal(
            await page.locator(".dune-board").getAttribute("data-placing"),
            k,
          );
        }
        let location;
        for (let attempt = 0; attempt < 8; attempt++) {
          const d = (await state()).game.data;
          location = site(d, k);
          assert(location, house + " no site " + k);
          await hit(location.x, location.y);
          await page.waitForTimeout(260);
          if (!(await page.locator("[data-placing=" + k + "]").count())) break;
        }
        await wait(
          (d) =>
            d.units.some(
              (u) =>
                u.kind === k &&
                u.owner === i &&
                u.x === location.x &&
                u.y === location.y &&
                !u.build,
            ),
          k,
        );
        placed[k] = location;
        if (k === "wind") {
          const station = () => hit(location.x, location.y);
          await station();
          await page.locator("[data-selected=wind]").waitFor();
          await station();
          await page.locator("[data-panel=wind]").waitFor();
          await action(page.getByRole("button", { name: "维修", exact: true }));
          await wait(
            (d) =>
              d.units.some(
                (u) =>
                  u.owner === i &&
                  u.kind === k &&
                  u.x === location.x &&
                  u.y === location.y &&
                  u.hp === tech.wind.hp,
              ),
            "repair power",
          );
        }
      }
      await wait(
        (d) => d.players[i].credits >= tech[targets[i]].cost,
        "armour",
      );
      const { x: hx, y: hy } = placed.palace;
      const openFactory = () => hit(placed.heavy.x, placed.heavy.y);
      await openFactory();
      await page
        .locator('[data-selected="heavy"]')
        .waitFor()
        .catch(async (e) => {
          await page.screenshot({
            path: resolve(out, "failure-" + house + ".png"),
          });
          console.error(
            house,
            await page
              .locator(".dune-board")
              .evaluate((el) => ({ ...el.dataset })),
          );
          throw e;
        });
      await openFactory();
      await page.waitForTimeout(250);
      const factory = (await state()).game.data.units.find(
        (u) => u.kind === "heavy" && u.owner === i,
      );
      assert(
        !factory.repair && !factory.queue?.length,
        house + " panel tap triggered a command",
      );
      await page.locator("[data-panel=heavy]").waitFor();
      const items = await page
        .locator("[data-kind]")
        .evaluateAll((nodes) => nodes.map((el) => el.dataset.kind));
      assert.deepEqual(
        items.filter((k) => targets.includes(k)),
        [targets[i]],
      );
      if (!i) await page.locator('[data-kind="' + targets[i] + '"]').hover();
      await page.waitForTimeout(100);
      await page.screenshot({ path: resolve(out, house + "-factory.png") });
      await action(page.locator('[data-kind="' + targets[i] + '"]'));
      const produced = await wait((d) =>
        d.units.some((u) => u.owner === i && u.kind === targets[i]),
      );
      await hit(hx, hy);
      await page.locator('[data-selected="palace"]').waitFor();
      const power = await page
        .locator("[data-power]")
        .getAttribute("aria-label");
      await page.screenshot({ path: resolve(out, house + "-palace.png") });
      await action(page.locator("[data-power]"));
      await action(canvas, { x: width * 0.66, y: height * 0.26 });
      const fired = await wait((d) =>
        d.units.some(
          (u) => u.owner === i && u.kind === "palace" && u.ready > 0,
        ),
      );
      const cooldown = fired.units.find(
        (u) => u.owner === i && u.kind === "palace",
      ).ready;
      assert.equal(cooldown, [230, 700, 365][i]);
      const dispatch = fired.units.filter(
        (u) => u.owner === i && !produced.units.some((old) => old.id === u.id),
      );
      if (i === 0)
        assert(
          dispatch.length > 0 &&
            dispatch.length <= 5 &&
            dispatch.every(
              (u) => u.kind === "trooper" || u.kind === "troopers",
            ),
        );
      if (i === 1)
        assert(
          fired.effects.some(
            (e) => e.kind === "missile" && e.track?.length > 0,
          ),
        );
      if (i === 2) assert(dispatch.some((u) => u.kind === "saboteur"));
      const ticking = await wait(
        (d) =>
          d.units.some(
            (u) => u.owner === i && u.kind === "palace" && u.ready < cooldown,
          ),
        "palace countdown",
      );
      await page.screenshot({ path: resolve(out, house + "-charge.png") });
      summary[i] = {
        house,
        items,
        special: targets[i],
        produced: produced.tick,
        power,
        used: fired.tick,
        cooldown,
        firstChange: ticking.tick,
        dispatch,
        player: fired.players[i],
        viewport: page.viewportSize(),
        input: i ? "touch" : "mouse",
      };
      console.log(house, items, power);
    }),
  );
  writeFileSync(resolve(out, "powers.json"), JSON.stringify(summary, null, 2));
  if (process.env.DUNE2_ENCOUNTER === "1") {
    const scores = [];
    for (const { page, state } of clients) {
      await page.waitForFunction(
        () =>
          Number(document.querySelector(".dune-board")?.dataset.tick) >= 923,
        undefined,
        { timeout: 105000, polling: 250 },
      );
      const data = (await state()).game.data;
      console.log(
        "Observed music",
        data.map,
        data.tick,
        data.music,
        await page.evaluate(() =>
          window.dunePlayback.filter((p) => p.duration > 40),
        ),
      );
      const length = { 1: 201020, 2: 147640, 3: 150870, 4: 160110, 10: 196520 }[
        data.music.driver
      ];
      assert.notEqual(data.music.driver, 2);
      assert.equal(data.music.since, 921);
      await page.waitForFunction(
        (ms) =>
          window.dunePlayback.some(
            (e) => !e.loop && Math.round(e.duration * 1000) === ms,
          ),
        length,
      );
      const play = await page.evaluate(() =>
        window.dunePlayback.filter((p) => p.duration > 40),
      );
      assert(!play.some((p) => Math.round(p.duration * 1000) === 51220));
      scores.push({ music: data.music, play });
    }
    writeFileSync(resolve(out, "music.json"), JSON.stringify(scores, null, 2));
  }
  assert.deepEqual(errors, []);
  writeFileSync(resolve(out, "houses.json"), JSON.stringify(summary, null, 2));
  console.log("PASS three houses");
}
