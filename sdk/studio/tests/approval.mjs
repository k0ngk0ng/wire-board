import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
const { chromium } = await import(
  pathToFileURL(process.env.JOYVERSE_PLAYWRIGHT)
);
const base = process.env.STUDIO_SITE;
assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
const out = resolve(process.argv[2]);
await mkdir(out, { recursive: true });
const entries = JSON.parse(await readFile(join(out, "closed-studio.json")));
const browser = await chromium.launch({
  executablePath: process.env.JOYVERSE_CHROME,
  headless: true,
});
try {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 950 },
  });
  const login = await context.request.post(base + "/api/login", {
    data: { name: "Inspector", password: process.env.STUDIO_REVIEW_PASSWORD },
  });
  assert.ok(login.ok());
  const page = await context.newPage();
  await page.goto(base + "/#sdk");
  await page.locator("[data-studio-home]").waitFor();
  await page.locator('[data-studio="records"]').click();
  const rows = (
    await (await context.request.get(base + "/api/studio/entries")).json()
  ).items;
  for (const entry of entries) {
    const card = page.locator('[data-digest="' + entry.digest + '"]');
    const row = rows.find((item) => item.digest === entry.digest);
    assert.deepEqual(row.report.checks, entry.checks);
    if (row.status === "pending") {
      await card.locator("summary").click();
      await page.screenshot({ path: join(out, "approval.png") });
      const decision = page.waitForResponse((response) =>
        response.url().endsWith("/review/" + entry.digest),
      );
      await card.locator("[data-approve]").click();
      assert.equal((await decision).status(), 200);
    }
    const accepted = await (
      await context.request.get(
        base + "/api/games/ugc_" + row.project + "/content",
      )
    ).json();
    assert.equal(accepted.build, entry.digest);
    entry.kind = "ugc_" + row.project;
  }
  await page.goto(base + "/#store");
  await page.reload();
  for (const entry of entries)
    await page
      .locator('[data-game-card="' + entry.kind + '"]')
      .first()
      .waitFor();
  await page.screenshot({ path: join(out, "published.png") });
  await writeFile(
    join(out, "published.json"),
    JSON.stringify({ passed: true, entries }, null, 2) + "\n",
  );
  console.log("Two independently approved games registered in the store");
} finally {
  await browser.close();
}
