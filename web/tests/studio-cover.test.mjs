import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readFile, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, posix } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

function coverTemporaryPrefix(workspace, platform = process.platform) {
  const prefix = (platform === "linux" ? posix.join : join)(
    workspace,
    ".local/_common/c-",
  );
  if (platform === "linux") {
    const socket = posix.join(
      prefix + "123456",
      "com.google.Chrome.123456/SingletonSocket",
    );
    assert.ok(
      Buffer.byteLength(socket) + 1 <= 108,
      "The workspace path exceeds Chrome socket capacity",
    );
  }
  return prefix;
}

test("Chrome socket fits the Linux workspace path", () => {
  const workspace = "/home/runner/work/wire-board/wire-board";
  const socket = posix.join(
    coverTemporaryPrefix(workspace, "linux") + "123456",
    "com.google.Chrome.123456/SingletonSocket",
  );
  assert.ok(Buffer.byteLength(socket) + 1 <= 108);
  assert.ok(socket.startsWith(workspace + "/"));
});

test("Chrome socket accepts its last byte and rejects an overlong workspace", () => {
  const workspace = "/home/runner/work/wire-board/wire-board";
  const socket = posix.join(
    coverTemporaryPrefix(workspace, "linux") + "123456",
    "com.google.Chrome.123456/SingletonSocket",
  );
  const boundary = workspace + "x".repeat(108 - Buffer.byteLength(socket) - 1);
  assert.doesNotThrow(() => coverTemporaryPrefix(boundary, "linux"));
  assert.throws(() => coverTemporaryPrefix(boundary + "x", "linux"), /socket/);
});

test(
  "published covers fit real platform views with a generated PNG",
  { timeout: 120000 },
  async () => {
    const root = fileURLToPath(new URL("../../", import.meta.url));
    const require = createRequire(import.meta.url);
    const playwright =
      process.env.JOYVERSE_PLAYWRIGHT ?? require.resolve("playwright-core");
    const chrome =
      process.env.JOYVERSE_CHROME ?? process.env.AGENT_BROWSER_EXECUTABLE_PATH;
    assert.ok(chrome, "A real Chrome executable is required");
    const base = join(root, ".local/_common/studio/cover-ci");
    await mkdir(base, { recursive: true });
    const prefix = coverTemporaryPrefix(root);
    await mkdir(dirname(prefix), { recursive: true });
    const temporary = await mkdtemp(prefix);
    const output = join(base, "evidence");
    try {
      const run = spawnSync(
        process.execPath,
        ["web/tests/studio-cover-browser.mjs"],
        {
          cwd: root,
          encoding: "utf8",
          timeout: 110000,
          env: {
            ...process.env,
            BROWSER_ENGINE: "chromium",
            COVER_SOURCE: "",
            COVER_FIXTURE: "geometry",
            COVER_EVIDENCE: output,
            JOYVERSE_PLAYWRIGHT: playwright,
            JOYVERSE_CHROME: chrome,
            TMPDIR: temporary,
            TEMP: temporary,
            TMP: temporary,
          },
        },
      );
      assert.equal(run.error, undefined, run.error?.message);
      assert.equal(run.status, 0, run.stdout + run.stderr);
      const report = JSON.parse(
        await readFile(join(output, "chromium/geometry.json"), "utf8"),
      );
      assert.equal(report.fixture, true);
      assert.equal(report.passed, true);
      assert.equal(report.checks.length, 128);
      assert.ok(report.checks.every((row) => row.ok));
      assert.deepEqual(report.errors, []);
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  },
);
