import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  readFileSync,
  writeFileSync,
  readdirSync,
  mkdirSync,
  rmSync,
} from "node:fs";
import { dirname, resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(fileURLToPath(new URL("../../..", import.meta.url)));
const task =
  process.env.KAKUTOU_LATENCY_ROOT ?? join(root, ".local/kakutou/latency");
assert.ok(resolve(task).endsWith("/.local/kakutou/latency"));
const area = join(task, "tmp/starter-prediction");
const evidence = join(task, "evidence/starter-prediction.json");
mkdirSync(join(area, "server"), { recursive: true });
mkdirSync(dirname(evidence), { recursive: true });
const env = {
  ...process.env,
  GOENV: "off",
  GOTOOLCHAIN: "local",
  GOTELEMETRY: "off",
  GOPROXY: "off",
  GOSUMDB: "off",
  GOCACHE: join(task, "cache/go"),
  TMPDIR: join(area, "tmp"),
  GOTMPDIR: join(area, "tmp"),
};
mkdirSync(env.GOCACHE, { recursive: true });
mkdirSync(env.TMPDIR, { recursive: true });
try {
  const source = join(root, "sdk/studio/starters/realtime/server");
  for (const name of readdirSync(source))
    if (name.endsWith(".go.in"))
      writeFileSync(
        join(area, "server", name.slice(0, -3)),
        readFileSync(join(source, name)),
      );
  writeFileSync(
    join(area, "go.mod"),
    `module github.com/k0ngk0ng/wire-board/starterfixture\n\ngo 1.26.0\n\nrequire github.com/k0ngk0ng/wire-board v0.0.0\n\nreplace github.com/k0ngk0ng/wire-board => ${root}\n`,
  );
  const run = spawnSync("go", ["test", "-json", "-count=1", "./server"], {
    cwd: area,
    env,
    encoding: "utf8",
    timeout: 60000,
    maxBuffer: 4194304,
  });
  const rows = run.stdout
    .split("\n")
    .filter(Boolean)
    .map((line) => JSON.parse(line));
  const results = rows.filter(
    (row) => ["pass", "fail"].includes(row.Action) && row.Test,
  );
  writeFileSync(
    evidence,
    JSON.stringify(
      {
        passed: run.status === 0,
        results,
        output: run.stdout,
        error: run.stderr,
      },
      null,
      2,
    ) + "\n",
  );
  process.stdout.write(
    JSON.stringify({
      passed: run.status === 0,
      tests: results.length,
      results,
      evidence,
    }) + "\n",
  );
  assert.equal(run.status, 0, run.stdout + run.stderr);
} finally {
  rmSync(area, { recursive: true, force: true });
}
