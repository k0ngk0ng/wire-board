import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomUUID } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { launchSite, prepareSite } from "./site.mjs";
import { windowsDriver } from "./windows.mjs";
import { stageVersion } from "../scripts/updates.mjs";
import { contentRevision } from "../../sdk/game-version.ts";
import { joinBrowser } from "./peer.mjs";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../../", import.meta.url));
const work = join(root, ".local/_common/desktop-client");
const windows = process.argv.includes("--windows");
const idleOnly = process.argv.includes("--idle-only");
const library = process.argv.includes("--library");
const peer = process.argv.includes("--peer");
const cross = process.argv.includes("--cross");
const updates = idleOnly || process.argv.includes("--updates");
const platform = windows ? "windows-x86_64" : "macos-aarch64";
const app = join(
  work,
  "build/preview",
  platform,
  "0.1.0",
  windows ? "Joyverse/Joyverse.exe" : "Joyverse.app/Contents/MacOS/joyverse",
);
const tmp = join(work, "tmp", randomUUID());
const home = join(tmp, "home");
const out = idleOnly
  ? join(work, "reports", platform, "updates")
  : join(
      root,
      ".local/gomoku/verification/desktop-client",
      platform,
      library ? "library" : cross ? "cross" : peer ? "peer" : "",
    );
const db = join(tmp, "room");
const player = "棋手" + randomUUID().replaceAll("-", "").slice(0, 6);
for (const dir of [home, db, out]) await mkdir(dir, { recursive: true });
const report = {
  platform,
  player,
  idleOnly,
  passed: false,
  sessions: [],
  requests: [],
  screenshots: [],
};
const { publicKey, privateKey } = generateKeyPairSync("ed25519");
const packageKeys = generateKeyPairSync("ed25519");
const signer = packageKeys.publicKey
  .export({ type: "spki", format: "der" })
  .subarray(-32)
  .toString("hex");
const key = publicKey
  .export({ type: "spki", format: "der" })
  .subarray(-32)
  .toString("hex");
let server, client, site, failure, remote, browserPeer, guest;
let invitation;
const stage = (value) =>
  writeFile(
    join(db, "stage.json"),
    JSON.stringify({
      stage: value,
      player,
      updates,
      idleOnly,
      library,
      peer: peer || cross,
      invitation,
    }),
  );
const offer = (version, binary) =>
  stageVersion({
    area: join(db, "updates"),
    channel: "preview",
    privateKey,
    packageKey: packageKeys.privateKey,
    application: join(
      work,
      "build/preview",
      platform,
      binary,
      windows
        ? "Joyverse/Joyverse.exe"
        : "Joyverse.app/Contents/MacOS/joyverse",
    ),
    platform,
    version,
    source: join(
      work,
      "build/preview",
      platform,
      binary,
      windows ? "Joyverse/Joyverse.exe" : "Joyverse.zip",
    ),
  });
const wait = async (name, test, ms = 50000) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (failure) throw failure;
    const result = await test();
    if (result) return result;
    await delay(100);
  }
  throw Error("Timeout: " + name);
};
const capture = async (name) => {
  if (remote) {
    await remote.capture(name);
    report.screenshots.push(name + ".png");
    return;
  }
  const image = join(home, "window.tiff");
  await rm(image, { force: true });
  await writeFile(join(home, "snapshot"), "");
  await wait(
    "window snapshot",
    async () => (await readFile(image).catch(() => [])).length > 256,
    8000,
  );
  await delay(200);
  await exec(
    "/usr/bin/sips",
    ["-s", "format", "png", image, "--out", join(out, name + ".png")],
    { timeout: 5000, env: { ...process.env, TMPDIR: tmp, HOME: home } },
  );
  report.screenshots.push(name + ".png");
};
const start = () => {
  if (remote) return remote.start();
  client = spawn(app, [], {
    env: {
      ...process.env,
      HOME: home,
      CFFIXED_USER_HOME: home,
      TMPDIR: tmp + "/",
      JOYVERSE_SITE: site,
      JOYVERSE_FEED: site,
      JOYVERSE_TEST_HOME: home,
      JOYVERSE_PUBLIC_KEY: key,
      JOYVERSE_SIGNER: signer,
    },
    stdio: ["ignore", "inherit", "inherit"],
  });
  client.on("exit", (code, signal) => {
    if (code !== 0) failure = Error("client stopped " + code + " " + signal);
  });
};
const close = async () => {
  if (remote) return remote.close();
  await writeFile(join(home, "quit"), "");
  await wait(
    "exit",
    async () =>
      client.exitCode !== null &&
      (await readFile(join(home, "quit")).catch(() => null)) === null,
    10000,
  );
  await delay(650);
};
try {
  if (!process.argv.includes("--prepared")) await prepareSite();
  const body = await readFile(app);
  report.application = {
    bytes: body.length,
    sha256: createHash("sha256").update(body).digest("hex"),
  };
  server = await launchSite(db);
  const lines = createInterface({ input: server.stdout });
  lines.on("line", (raw) => {
    if (raw.startsWith("127.")) site = "http://" + raw;
    else if (raw.startsWith("get ")) report.requests.push(raw.slice(4));
    else if (raw.startsWith("{")) {
      const event = JSON.parse(raw);
      if (event.step === "check-stage") return;
      if (event.step === "registered")
        stage("user").catch((e) => {
          failure = e;
        });
      event.requestCount = report.requests.length;
      report.sessions.push(event);
      console.log(
        event.step,
        event.session,
        event.version,
        event.serviceWorker,
        event.visible,
        event.focused,
      );
      if (event.step === "failure") failure = Error(JSON.stringify(event));
    }
  });
  await wait("site", () => site);
  await stage("guest");
  if (updates && !idleOnly) await offer("0.1.0", "0.1.0");
  if (idleOnly) report.update = await offer("0.1.1", "0.1.1");
  if (windows) {
    remote = windowsDriver(site, key, app, out, signer);
    await remote.prepare();
  }
  await start();
  const step = (name) =>
    wait(name, () => report.sessions.find((row) => row.step === name));
  assert.ok((await step("scrolled")).scroll > 0);
  await capture("header");
  await stage("captured");
  if (updates && !idleOnly) {
    await step("current");
    await capture("updates");
    report.update = await offer("0.1.1", "0.1.1");
    await stage("manual");
    await step("checked");
  }
  if (library) {
    const content = (await step("cleared")).content;
    await capture("downloaded");
    await close();
    assert.ok(content.files.length > 0);
    assert.equal(
      await contentRevision(content.gameId, content.files),
      content.revision,
    );
    const own = new Set(
      content.files.filter((f) => f.owned).map((f) => f.path),
    );
    assert.ok(own.size > 0);
    assert.ok(report.requests.some((v) => own.has(v)));
    const border = report.requests.length;
    await stage("reuse");
    await start();
    const reused = await step("reused");
    assert.deepEqual(new Set(reused.verified), own);
    const misses = report.requests.slice(border).filter((v) => own.has(v));
    assert.deepEqual(misses, []);
    report.reuse = {
      version: content.version,
      objects: own.size,
      requests: misses,
    };
    await step("vacant");
    await close();
    const previous = await readFile(
      join(work, "tmp/site/gomoku/v1/audio/place.wav"),
    );
    const updated = Buffer.from(previous);
    updated[updated.length - 1] ^= 1;
    await writeFile(join(db, "new-place.wav"), updated);
    const before = report.requests.length;
    await stage("delta");
    await start();
    const install = await step("updated");
    const changed = install.content;
    assert.equal(
      await contentRevision(changed.gameId, [...changed.files].reverse()),
      changed.revision,
    );
    assert.notEqual(changed.version, content.version);

    const downloads = report.requests.slice(before).filter((p) => own.has(p));
    assert.deepEqual(downloads, ["/gomoku/v1/audio/place.wav"]);
    assert.ok(install.versionLabel.includes(changed.revision.slice(0, 12)));
    report.delta = {
      version: changed.version,
      bytes: updated.length,
      downloads,
    };
    await close();
    const manifest = JSON.parse(
      await readFile(join(work, "tmp/site/game-load-manifest.json")),
    );
    assert.ok(manifest.gameVersions.gomoku);
    manifest.gameVersions.gomoku = "1.2.3";
    await writeFile(join(db, "version.json"), JSON.stringify(manifest));
    const bumpStart = report.requests.length;
    await stage("bump");
    await start();
    await step("bumped");
    assert.deepEqual(
      report.requests.slice(bumpStart).filter((p) => own.has(p)),
      [],
    );
    report.versionOnly = {
      version: manifest.gameVersions.gomoku,
      downloads: [],
    };
  } else if (!idleOnly) {
    if (cross) {
      assert.ok(!windows && !peer && !updates);
      invitation = (await step("invite")).room;
      await stage("cross");
      guest = windowsDriver(
        site,
        key,
        join(work, "build/preview/windows-x86_64/0.1.0/Joyverse/Joyverse.exe"),
        out,
        signer,
      );
      await guest.prepare();
      await guest.start();
    }
    if (peer)
      browserPeer = await joinBrowser(
        site,
        (await step("invite")).room,
        tmp,
        out,
      );
    const played = await step("played");
    const nativeRounds = report.sessions.filter(
      (s) => s.step === "display-full",
    );
    assert.ok(nativeRounds.length >= 2);
    assert.ok(
      nativeRounds.every(
        (row) =>
          row.display.active &&
          row.display.width === row.display.screenWidth &&
          row.display.height === row.display.screenHeight,
      ),
    );
    if (cross) {
      const second = await step("windows-played");
      assert.equal(played.room, second.room);
      assert.ok(second.cells.includes(played.index));
      assert.ok(played.cells.includes(second.index));
      assert.notEqual(played.index, second.index);
      await guest.capture("windows-board");
    }
    if (peer) report.browser = await browserPeer.verify(played);
    assert.equal(played.session, "busy");
    assert.equal(played.version, "0.1.0");
    assert.equal(played.serviceWorker, true);
    assert.ok(played.connections >= 1);
    const sealed = await step("sealed");
    const afterSeal = report.requests
      .slice(sealed.requestCount, played.requestCount)
      .filter((p) => !p.startsWith("/api/"));
    assert.deepEqual(afterSeal, []);
    await capture("board");

    await close();
    await stage("restored");
    await start();
    const restored = await step("restored");
    assert.equal(restored.room, played.room);
    assert.equal(restored.version, "0.1.0");
    const result = await step("finished");
    assert.equal(result.status, "finished");
    if (peer) await browserPeer.finish();
    if (cross) {
      const second = await step("windows-finished");
      assert.equal(second.status, "finished");
      assert.equal(second.room, played.room);
      assert.ok(result.winner);
      assert.equal(second.winner, result.winner);
      await guest.close();
    }
    await capture("result");
    if (updates) {
      await stage("leave");
    }
  }
  if (updates) {
    await step("safe-exit");
    await capture("update");
  }
  await close();
  if (updates) {
    assert.ok(report.sessions.some((event) => event.step === "prepared"));
    assert.ok(
      report.requests.some((path) => path.endsWith(report.update.name)),
    );
    await stage("update");
    await start();
    assert.equal((await step("update")).version, "0.1.1");
    report.invalid = await offer("0.1.2", "0.1.0");
    await step("bad-ready");
    await close();
    await stage("rollback");
    await start();
    assert.equal((await step("rollback")).version, "0.1.1");
    await close();
  }
  report.passed = true;
} finally {
  if (browserPeer) await browserPeer.close();
  if (guest) await guest.cleanup();
  if (!report.passed && client?.exitCode === null)
    await capture("diagnostic").catch(console.error);
  if (client?.exitCode === null) client.kill();
  if (!report.passed && remote) await remote.diagnostics().catch(console.error);
  if (server?.exitCode === null) server.kill();
  if (!report.passed) console.log(report.requests.slice(-16));
  await writeFile(
    join(out, report.passed ? "result.json" : "attempt.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  if (client?.exitCode === null) await delay(500);
  await rm(tmp, { recursive: true, force: true, maxRetries: 3 });
  if (remote) await remote.cleanup();
}
