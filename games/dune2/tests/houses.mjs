import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
export async function checkHouses(clients, out, errors) {
  const targets = ["sonic", "devastator", "deviator"],
    summary = [];
  const plan = [
    ["light", 2, 0],
    ["wind", -4, 0],
    ["heavy", -5, -2],
    ["wind", -4, 2],
    ["high", -2, 2],
    ["starport", 3, 2],
    ["wind", -4, 4],
    ["palace", -5, -5],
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
      const clamp = (p, w, n) => Math.max(w / 36, Math.min(n - w / 36, p));
      const point = (x, y) => ({
        x:
          width *
          (0.5 +
            ((home.x + x + 0.5 - clamp(home.x + 1.25, 320, 42)) * 18) / 320),
        y:
          height *
          (0.5 +
            ((home.y + y + 0.35 - clamp(home.y + 0.75, 224, 32)) * 18) / 224),
      });
      const hit = (x, y) => action(canvas, point(x, y));
      const wait = async (predicate, step) => {
        for (let n = 0; n < 95; n++) {
          const d = (await state()).game.data;
          if (predicate(d)) return d;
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
      const [hx, hy] = house === "harkonnen" ? [3, -4] : [-5, -5];
      for (const [k, dx, dy] of plan) {
        const x = k === "palace" ? hx : dx,
          y = k === "palace" ? hy : dy;
        if (i) {
          await action(page.locator("[data-options]"));
          await action(page.locator("[data-dune-build]"));
        } else await page.keyboard.press("b");
        await page.locator("[data-panel=yard]").waitFor();
        if (
          k === "palace" &&
          house === "ordos" &&
          !(await page.locator('[data-kind="palace"]').count())
        )
          await action(page.locator('[aria-label="下一行"]'));
        await action(page.locator('[data-kind="' + k + '"]'));
        await page.locator('[data-placing="' + k + '"]').waitFor();
        if (i === 1 && k === "light") {
          await hit(3, 2);
          assert.equal(
            await page.locator(".dune-board").getAttribute("data-placing"),
            k,
          );
          await hit(3, -5);
          assert.equal(
            await page.locator(".dune-board").getAttribute("data-placing"),
            k,
          );
        }
        for (let attempt = 0; attempt < 8; attempt++) {
          await hit(x, y);
          await page.waitForTimeout(185);
          if (!(await page.locator('[data-placing="' + k + '"]').count()))
            break;
        }
        await wait(
          (d) =>
            d.units.some(
              (u) =>
                u.kind === k &&
                u.owner === i &&
                u.x === home.x + x &&
                u.y === home.y + y &&
                !u.build,
            ),
          k,
        );
      }
      await hit(-4, -2);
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
      await hit(-4, -2);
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
      await hit(hx, hy + 1);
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
      summary[i] = {
        house,
        items,
        special: targets[i],
        produced: produced.tick,
        power,
        used: fired.tick,
        player: fired.players[i],
        viewport: page.viewportSize(),
        input: i ? "touch" : "mouse",
      };
      console.log(house, items, power);
    }),
  );
  assert.deepEqual(errors, []);
  writeFileSync(resolve(out, "houses.json"), JSON.stringify(summary, null, 2));
  console.log("PASS three houses");
}
