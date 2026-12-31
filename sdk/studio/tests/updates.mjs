import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdir, readFile, writeFile, rm, stat } from "node:fs/promises";
import { join, resolve } from "node:path";
import { setTimeout as pause } from "node:timers/promises";
const [launcher, folder, zip, ticket] = process.argv
  .slice(2)
  .map((p) => resolve(p));
const previous = process.argv[6] ?? "0.9.0";
assert.match(previous, /^\d+\.\d+\.\d+$/);
const os = process.platform === "darwin" ? "macos-aarch64" : "windows-x86_64";
const raw = await readFile(zip);
const info = JSON.parse(await readFile(ticket));
const meta = JSON.parse(Buffer.from(info.payload, "base64"));
assert.equal(meta.platform, os);
assert.equal(meta.product, "studio");
assert.equal(createHash("sha256").update(raw).digest("hex"), meta.sha256);
await mkdir(folder, { recursive: true });
const mark = join(folder, "existing-project.txt");
await writeFile(mark, "preserved");
const calls = [];
let mode = "interrupted";
const server = createServer((req, res) => {
  calls.push([mode, req.url]);
  if (req.url === "/studio/stable/" + os + "/latest.json") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(info));
  } else if (req.url === "/bga/_common/" + meta.sha256 + ".zip") {
    if (mode === "interrupted") {
      res.end(raw.subarray(0, 301));
      return;
    }
    if (mode === "invalid") {
      res.end(Buffer.alloc(raw.length));
      return;
    }
    res.end(raw);
  } else {
    res.writeHead(404);
    res.end();
  }
});
server.listen(61347, "127.0.0.1");
await once(server, "listening");
const stages = [];
async function run(step, version, state) {
  mode = step;
  const dest = join(folder, "update.json");
  await rm(dest, { force: true });
  const child = spawn(launcher, [], {
    cwd: folder,
    env: {
      ...process.env,
      STUDIO_CHECK_DIR: folder,
      STUDIO_WELCOME_CASE: "update",
      STUDIO_UPDATE_TRIAL: step,
    },
    stdio: "ignore",
  });
  const start = Date.now();
  while (!(await stat(dest).catch(() => null))) {
    if (Date.now() - start > 80000)
      throw Error("no report " + step + " exit " + child.exitCode);
    await pause(150);
  }
  const report = JSON.parse(await readFile(dest));
  assert.equal(report.version, version);
  assert.equal(report.state, state);
  assert.ok(
    report.menu && report.automatic && report.protected && report.manual,
  );
  if (state === "ready")
    assert.ok(report.progress && report.target === meta.version);
  stages.push({ step, ...report });
  for (let i = 0; child.exitCode === null && i < 120; i++) await pause(100);
  assert.equal(child.exitCode, 0);
  await pause(450);
}
try {
  await run("interrupted", previous, "failed");
  await run("invalid", previous, "failed");
  await run("download", previous, "ready");
  await run("failboot", previous, "ready");
  await run("activate", meta.version, "current");
  await run("reopen", meta.version, "current");
  assert.equal(
    calls.filter(([step, url]) => step === "reopen" && url.endsWith(".zip"))
      .length,
    0,
  );
  assert.equal(await readFile(mark, "utf8"), "preserved");
  assert.equal(
    calls.some(
      ([, url]) =>
        !url.startsWith("/studio/stable/") && !url.startsWith("/bga/_common/"),
    ),
    false,
  );
  await writeFile(
    join(folder, "updates.json"),
    JSON.stringify(
      { passed: true, platform: os, stages, calls, sha256: meta.sha256 },
      null,
      2,
    ),
  );
  console.log(os, stages.map((item) => item.step).join(" "));
} finally {
  server.closeAllConnections();
  server.close();
}
