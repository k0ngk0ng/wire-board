import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { strict as assert } from "node:assert";
const { chromium } = await import(
  process.env.PLAYWRIGHT_CORE ??
    resolve(
      ".local/tools/rea/7.2.0/node_modules/rea-agents/node_modules/playwright-core/index.mjs",
    )
);
const root = resolve(".local/dune2/parity");
mkdirSync(resolve(root, "evidence"), { recursive: true });
const results = JSON.parse(
  readFileSync(resolve(root, "verification.json"), "utf8"),
);
const origins = [{ mine: 300, enter: 3250, leave: 10300, fire: 10350 }];
for (const edition of ["classic", "remastered"]) {
  const report = results.reports[edition];
  const phases = report.original.phases;
  const when = (mode) =>
    (phases.find((r) => r.mode === mode).tick - phases[0].tick) * 160;
  origins.push({
    mine: when("mining") + 4000,
    enter: when("enter") - 2000,
    leave: when("exit") - 2000,
    fire: Math.max(
      1800,
      report.combat.find((e) => e.kind === "siege").ms - 250,
    ),
  });
}
const browser = await chromium.launch({
  headless: true,
  executablePath: process.env.CHROME,
});
try {
  const page = await browser.newPage({
    viewport: { width: 1366, height: 920 },
  });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(pathToFileURL(root + "/index.html").href);
  for (const key of ["mine", "enter", "leave", "fire"]) {
    await page.locator("[data-mode=" + key + "]").click();
    await page.locator("#play").click();
    await page.waitForTimeout(750);
    const clips = await page.locator("video").evaluateAll((vs) =>
      vs.map((v) => ({
        path: v.src.split("/").slice(-3).join("/"),
        duration: v.duration,
        position: v.currentTime,
        error: v.error?.message,
      })),
    );
    console.log(key, clips);
    assert.equal(clips.length, 3);
    for (const [i, clip] of clips.entries()) {
      assert(!clip.error);
      const advance = Math.round(clip.position * 1000) - origins[i][key];
      assert(
        advance >= 150 && advance <= 1500,
        JSON.stringify({ i, key, advance }),
      );
      const name = key === "fire" ? "combat" : i ? "harvest" : "refinery";
      assert(clip.path.includes(name + ".mp4"));
    }
    await page
      .locator("video")
      .evaluateAll((vs) => vs.forEach((v) => v.pause()));
    await page.waitForTimeout(350);
    await page.screenshot({
      path: root + "/evidence/compare-" + key + ".png",
      fullPage: true,
    });
  }
  for (const key of ["A8", "A9", "H8", "H9", "O8", "O9"]) {
    await page.locator("#scene").selectOption(key);
    await page.waitForFunction(() =>
      ["source", "copy"].every(
        (id) => document.getElementById(id).naturalWidth === 320,
      ),
    );
    assert(
      await page
        .locator("#source")
        .evaluate((el, k) => el.getAttribute("src").endsWith(k + ".png"), key),
    );
  }
  await page.locator("#speed").selectOption("0.25");
  assert(
    await page
      .locator("video")
      .evaluateAll((vs) => vs.every((v) => v.playbackRate === 0.25)),
  );
  assert.equal(await page.locator("#income tbody tr").count(), 3);
  await page.locator("#trace").waitFor();
  assert.equal(await page.locator("#trace option").count(), 32);
  let locations = 0;
  for (let i = 0; i < 32; i++) {
    await page.locator("#trace").selectOption(String(i));
    const samples = await page
      .locator("#positions tr")
      .evaluateAll((lines) =>
        lines.map((r) => [...r.cells].map((c) => c.textContent)),
      );
    assert(samples.length > 0);
    for (const row of samples) {
      assert.equal(row[1], row[2]);
      assert.equal(row[3], row[4]);
      locations++;
    }
  }
  assert.equal(locations, 189);
  await page.locator("#trace").selectOption("22");
  await page
    .locator("#physics")
    .screenshot({ path: root + "/evidence/trajectory.png" });
  console.log("PASS 32 flights, 189 positions and headings");
  for (const key of ["complete", "earning", "command", "trenching"]) {
    await page.locator("#sound").selectOption(key);
    await page.waitForFunction(
      (k) => {
        const a = document.getElementById("sample");
        return (
          a.currentSrc.endsWith("/" + k + ".flac") &&
          a.readyState >= 2 &&
          a.currentTime > 0
        );
      },
      key,
      { timeout: 4500 },
    );
  }
  console.log("PASS 6 pairs and audio controls");
  await page.setViewportSize({ width: 390, height: 844 });
  assert(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  assert.deepEqual(errors, []);
  console.log("PASS desktop and phone");
} finally {
  await browser.close();
}
