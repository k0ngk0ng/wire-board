import { spawn } from "node:child_process";
import { once } from "node:events";
import { createInterface } from "node:readline";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
const [bin, out] = process.argv.slice(2).map((v) => resolve(v));
await mkdir(out, { recursive: true });
const dir = await mkdtemp(join(out, "模板 测试 "));
const proc = spawn(bin, [], {
  stdio: ["pipe", "pipe", "inherit"],
  windowsHide: true,
});
const lines = createInterface({ input: proc.stdout });
const run = async (request) => {
  const line = once(lines, "line");
  proc.stdin.write(JSON.stringify(request) + "\n");
  return JSON.parse((await line)[0]);
};
const report = [];
try {
  const { templates } = await run({ op: "list" });
  for (const { source, limited } of templates) {
    const result = await run({ op: "create", dir, source });
    const check =
      result.ok && !limited ? await run({ op: "check", dir: result.root }) : {};
    const row = {
      source,
      limited,
      created: result.ok,
      checked: check.ok,
      moves: check.moves,
      error: result.error || check.error,
    };
    report.push(row);
    console.log(JSON.stringify(row));
  }
  assert.equal(report.length, 43);
  assert.ok(report.filter((x) => x.checked).length >= 9);
  for (const id of [
    "gomoku",
    "junqi",
    "nineball",
    "chess",
    "xiangqi",
    "weiqi",
    "turnbased",
    "realtime",
    "blank",
  ])
    assert.ok(report.find((row) => row.source === id)?.checked, id);
  assert.ok(report.every((x) => x.created && (x.limited || x.checked)));
} finally {
  proc.stdin.end();
  await writeFile(join(out, "matrix.json"), JSON.stringify(report, null, 2));
  await rm(dir, { recursive: true, force: true });
}
