import assert from "node:assert/strict";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export async function joinBrowser(site, room, tmp, out) {
  const { chromium } = await import(
    pathToFileURL(resolve(process.env.JOYVERSE_PLAYWRIGHT)).href
  );
  const browser = await chromium.launch({
    executablePath: process.env.JOYVERSE_CHROME,
    headless: true,
    args: ["--disable-breakpad", "--disable-crash-reporter", "--mute-audio"],
    env: { ...process.env, TMPDIR: tmp, HOME: tmp, CFFIXED_USER_HOME: tmp },
  });
  try {
    const visitor = await browser.newContext({
      viewport: { width: 1280, height: 800 },
    });
    const reply = await visitor.request.post(site + "/api/register", {
      data: {
        name: "浏览器玩家",
        password: "desktop-local",
        invite: "desktop-only",
      },
    });
    assert.ok(reply.ok());
    const page = await visitor.newPage();
    page.setDefaultTimeout(18000);
    await page.goto(site + "/?room=" + room);
    await page.waitForSelector(".waiting-layout");
    assert.equal(
      await page
        .locator("[data-desktop-update],[data-desktop-game-download]")
        .count(),
      0,
    );
    assert.equal(
      await page.evaluate(() => Object.hasOwn(window, "joyverseDesktop")),
      false,
    );
    await page.getByRole("button", { name: "我准备好了", exact: true }).click();
    await page.waitForSelector(".gomoku-board");
    await page.waitForFunction(
      async () => !(await (await fetch("/api/state")).json()).room.loading,
    );
    await page.waitForSelector(".turn-card.mine");
    const cell = await page.evaluate(() =>
      [80, 81, 82].find((index) =>
        document
          .querySelector('[data-gomoku-cell="' + index + '"]')
          .getAttribute("aria-label")
          .includes("空点"),
      ),
    );
    const selector = '[data-gomoku-cell="' + cell + '"]';
    await page.locator(selector).click();
    if (await page.locator("[data-gomoku-confirm]").isDisabled())
      await page.locator(selector).click();
    await page.locator("[data-gomoku-confirm]").click();
    await page.waitForSelector(selector + " .gomoku-stone");
    return {
      async verify(played) {
        assert.equal(played.room, room);
        await page.waitForSelector(
          '[data-gomoku-cell="' + played.index + '"] .gomoku-stone',
        );
        await page.screenshot({ path: join(out, "browser.png") });
        const current = (
          await (await visitor.request.get(site + "/api/state")).json()
        ).room;
        assert.equal(current.id, room);
        assert.equal(current.seats.length, 2);
        assert.ok(current.seats.every((seat) => !seat.bot));
        return {
          version: browser.version(),
          room,
          cell,
          opponent: played.index,
        };
      },
      async finish() {
        await page.waitForSelector(".match-result-modal");
      },
      async close() {
        await browser.close();
      },
    };
  } catch (reason) {
    await browser.close();
    throw reason;
  }
}
