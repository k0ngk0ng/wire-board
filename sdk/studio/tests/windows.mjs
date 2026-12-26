import { spawn } from "node:child_process";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { writeFile, mkdir } from "node:fs/promises";
import assert from "node:assert/strict";
import { once } from "node:events";
const { chromium } = await import(
  pathToFileURL(process.env.JOYVERSE_PLAYWRIGHT)
);
assert.equal(process.platform, "win32");
const folder = resolve(process.argv[2]);
const evidence = resolve("win-launch");
await mkdir(evidence, { recursive: true });
const application = spawn(join(folder, "Studio-Lab.exe"), [], {
  cwd: folder,
  env: { ...process.env, STUDIO_LAUNCH_TEST: "1" },
  windowsHide: true,
  stdio: ["ignore", "pipe", "pipe"],
});
const exited = once(application, "exit");
let status = "";
application.stdout.on("data", (data) => {
  status += data.toString();
});
const browser = await chromium.launch({
  executablePath: process.env.JOYVERSE_CHROME,
  headless: true,
});
try {
  for (
    let attempt = 0;
    attempt < 120 && !status.trim() && application.exitCode === null;
    attempt++
  )
    await new Promise((resolve) => setTimeout(resolve, 150));
  assert.ok(
    /^http:\/\/127\.0\.0\.1:\d+\/start\/[0-9a-f]{64}$/.test(status.trim()),
    "startup failed",
  );
  const page = await browser.newPage({
    viewport: { width: 1300, height: 800 },
  });
  await page.goto(status.trim());
  await page.locator("[data-build]").click();
  await page.locator("[role=alert]").waitFor({ timeout: 10000 });
  assert.ok(
    (await page.locator("[role=alert]").innerText()).includes("Docker"),
  );
  assert.equal(await page.locator("[data-role]").count(), 0);
  await page.screenshot({ path: join(evidence, "no-docker.png") });
  await page.locator("[data-stop]").click();
  const [code] = await exited;
  assert.equal(code, 0);
  const result = {
    passed: true,
    os: process.platform,
    browser: browser.version(),
    missingDocker: "blocked",
    shutdown: code,
  };
  await writeFile(
    join(evidence, "result.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  console.log(JSON.stringify(result));
} finally {
  await browser.close();
  if (application.exitCode === null) application.kill();
}
