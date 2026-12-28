import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { mkdir, mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
const [binary, folder] = process.argv.slice(2);
const output = resolve(folder);
await mkdir(output, { recursive: true });
const temp = await mkdtemp(join(output, "后台 编辑 "));
const actions = [];
function launch() {
  const child = spawn(resolve(binary), [], {
    cwd: temp,
    stdio: ["pipe", "pipe", "inherit"],
  });
  const messages = createInterface({ input: child.stdout })[
    Symbol.asyncIterator
  ]();
  actions.push(child);
  return async (op, data = {}, expected = true, progress = () => {}) => {
    child.stdin.write(JSON.stringify({ op, ...data }) + "\n");
    for (;;) {
      const line = await messages.next();
      assert.ok(!line.done);
      const result = JSON.parse(line.value);
      if (result.progress) {
        await progress(result.progress);
        continue;
      }
      assert.equal(result.ok, expected, op + " " + (result.error || ""));
      return result;
    }
  };
}
try {
  const a = launch(),
    b = launch();
  const first = await a("create", { source: "turnbased", dir: temp });
  const dir = first.root;
  const newFile = await a("add", { dir, path: "web/boss-notice.test.ts" });
  assert.match(newFile.path, /boss-notice\.test\.ts$/);
  await a("add", { dir, path: "web/boss-notice.test.extra.ts" }, false);
  await writeFile(
    join(dir, newFile.path),
    "import test from 'node:test'\nimport assert from 'node:assert/strict'\ntest('start',()=>assert.equal(1,1))\n",
  );
  const photo = join(temp, "cover.png");
  await writeFile(
    photo,
    Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl2Z+IAAAAASUVORK5CYII=",
      "base64",
    ),
  );
  const asset = await a("image", {
    dir,
    archive: photo,
    license: "MITNC-1.0",
    intent: "cover",
  });
  await a("image", {
    dir,
    archive: photo,
    license: "MITNC-1.0",
    intent: "cover",
  });
  const info = await a("overview", { dir });
  assert.equal(info.spec.cover, asset.path);
  assert.equal(Object.keys(info.spec.artwork).length, 1);
  const phases = [];
  let other;
  const result = await a(
    "check",
    { dir, progress: true },
    true,
    async (step) => {
      assert.ok(
        step.completed >= 0 && step.completed <= step.total && step.label,
      );
      assert.ok(!phases.length || step.completed >= phases.at(-1).completed);
      phases.push(step);
      if (!other) other = await b("create", { dir: temp, source: "blank" });
    },
  );
  assert.ok(
    other &&
      phases.length >= 5 &&
      phases.at(-1).completed === phases.at(-1).total,
  );
  assert.equal(result.digest, info.digest);
  const copy = await a("fork", { dir, archive: temp, base: info.digest });
  assert.notEqual(copy.id, first.id);
  assert.notEqual(copy.root, dir);
  assert.equal(copy.version, "1.0.0");
  assert.equal((await a("overview", { dir })).digest, info.digest);
  assert.deepEqual(
    await readFile(join(copy.root, asset.path)),
    await readFile(photo),
  );
  await a("fork", { dir, archive: temp, base: "0".repeat(64) }, false);
  await writeFile(join(dir, newFile.path), "import fs from 'node:fs';");
  await a("check", { dir }, false);
  const report = {
    passed: true,
    os: process.platform,
    phases,
    independent: true,
    cover: true,
    copy: true,
    tests: true,
  };
  await writeFile(
    join(output, "background.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(JSON.stringify(report));
} finally {
  for (const child of actions) child.stdin.end();
  await rm(temp, { recursive: true, force: true });
}
