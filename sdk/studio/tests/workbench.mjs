import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { join, resolve } from "node:path";
import { mkdir, mkdtemp, rm, readFile, writeFile } from "node:fs/promises";
const [binary, output] = process.argv.slice(2).map((p) => resolve(p));
await mkdir(output, { recursive: true });
const tmp = await mkdtemp(join(output, "工程目录 复验 "));
const proc = spawn(binary, [], {
  cwd: tmp,
  stdio: ["pipe", "pipe", "inherit"],
});
const lines = createInterface({ input: proc.stdout })[Symbol.asyncIterator]();
const call = async (op, fields = {}, ok = true) => {
  proc.stdin.write(JSON.stringify({ op, ...fields }) + "\n");
  const row = await lines.next();
  assert.ok(!row.done);
  const data = JSON.parse(row.value);
  assert.equal(data.ok, ok, [op, fields.source, data.error].join(" "));
  return data;
};
const tested = [];
try {
  const { templates } = await call("list");
  assert.equal(templates.length, 43);
  assert.equal(new Set(templates.map((t) => t.source)).size, 43);
  for (const row of templates) {
    const { source } = row;
    const created = await call("create", { dir: tmp, source });
    const dir = created.root;
    assert.ok(
      created.editable.includes("games/" + source + "/web/module.tsx"),
      source,
    );
    assert.ok(
      created.editable.some(
        (p) =>
          p.startsWith("games/" + source + "/server/") && p.endsWith(".go"),
      ),
      source,
    );
    const path = "games/" + source + "/web/module.tsx";
    const initial = await call("read", { dir, path });
    await call("save", {
      dir,
      path,
      base: initial.key,
      body: initial.text + "\n",
    });
    const reopened = await call("open", { dir });
    assert.ok(reopened.changed.includes(path));
    assert.ok(reopened.groups.some((g) => g.files.includes(path)));
    assert.equal(
      reopened.groups.flatMap((g) => g.files).length,
      created.files.length,
    );
    assert.equal(
      new Set(reopened.groups.flatMap((g) => g.files)).size,
      created.files.length,
    );
    assert.equal((await call("read", { dir, path })).text, initial.text + "\n");
    const info = await call("overview", { dir });
    if (row.sourceOnly) {
      assert.ok(info.limitation);
      assert.ok(
        created.files.includes(
          "games/" + source + "/assets/studio-assets.json",
        ),
      );
      const prompt = await call("prompt", { dir, path, goal: "修改规则" });
      assert.ok(prompt.text.includes("studio-assets.json"));
      assert.ok(!prompt.text.includes("--check"));
      await call("check", { dir }, false);
      await call("review", { dir }, false);
      const archive = join(tmp, source + ".zip");
      await call("export", { dir, archive });
      const imported = await call("import", { dir: tmp, archive });
      assert.equal(
        (await call("read", { dir: imported.root, path })).text,
        initial.text + "\n",
      );
    }
    if (["starfort", "gomoku"].includes(source))
      assert.equal(info.coverMode, "template");
    if (["blank", "turnbased"].includes(source))
      assert.equal(info.coverMode, "required");
    tested.push({
      source,
      files: created.files.length,
      editable: created.editable.length,
      sourceOnly: row.sourceOnly,
      coverMode: info.coverMode,
    });
  }
  const { root: dir } = await call("create", { source: "turnbased", dir: tmp });
  const job = await call("startCheck", { dir });
  assert.ok(job.id);
  await call("startCheck", { dir }, false);
  const different = await call("create", { source: "blank", dir: tmp });
  assert.notEqual(different.root, dir);
  await call("cancelCheck", { dir, id: job.id });
  const status = async (id) => {
    for (let i = 0; i < 800; i++) {
      const result = await call("checkStatus", { dir, id });
      if (result.done) return result;
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    throw Error("check timeout");
  };
  assert.ok((await status(job.id)).cancelled);
  const second = await call("startCheck", { dir });
  const final = await status(second.id);
  assert.ok(final.done && final.passed && final.moves > 0);
  assert.equal((await call("overview", { dir })).checked, true);
  const prior = await call("read", { dir, path: "studio.json" });
  await call("save", {
    dir,
    path: "studio.json",
    body: prior.text + "\n",
    base: prior.key,
  });
  assert.equal((await call("overview", { dir })).checked, false);
  const report = {
    passed: true,
    platform: process.platform,
    templates: tested,
    cancel: true,
    retry: true,
    changed: true,
  };
  await writeFile(
    join(output, "workbench.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(
    "passed",
    tested.length,
    "source projects",
    tested.filter((t) => t.sourceOnly).length,
  );
} finally {
  proc.stdin.end();
  await rm(tmp, { recursive: true, force: true });
}
