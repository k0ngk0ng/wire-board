import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  unzipSync,
  strFromU8,
} from "../../../web/node_modules/fflate/esm/index.mjs";

const folder = process.env.STUDIO_CATALOG;
const registry = JSON.parse(readFileSync("assets/resources.json")).files;
const catalog = JSON.parse(readFileSync(folder + "/catalog.json"));
const starters = new Set(["blank", "turnbased", "realtime"]);
assert.equal(catalog.length, 14);
for (const source of starters) {
  const row = catalog.find((row) => row.source === source);
  assert.ok(row);
  assert.equal(!!row.limitation, source === "realtime");
}
const hash = (b) => createHash("sha256").update(b).digest("hex");
for (const row of catalog) {
  const bytes = readFileSync(folder + "/" + row.source + ".zip");
  const prefix = "games/" + row.source + "/";
  const files = unzipSync(bytes);
  assert.equal(hash(bytes), row.digest);
  assert.equal(bytes.length, row.bytes);
  assert.ok(
    files[prefix + "web/module.tsx"] &&
      files[prefix + "web/catalog.tsx"] &&
      files[prefix + "server/module.go"],
  );
  assert.ok(files["LICENSE"] && files["docs/THIRD_PARTY.md"]);
  assert.ok(
    files["internal/gameapi/module.go"] && files["web/src/game-api/module.ts"],
  );
  const spec = JSON.parse(strFromU8(files["studio.json"]));
  assert.equal(spec.source, row.source);
  assert.equal(typeof row.limitation, "string");
  if (row.source === "gomoku") assert.equal(row.limitation, "");
  if (row.source === "tabletennis") assert.ok(row.limitation.includes("即时"));
  for (const name of Object.keys(files)) {
    assert.ok(
      !name.split("/").includes(".local") && !name.includes("secrets/"),
    );
    if (name === "studio.json") continue;
    let path = name;
    if (starters.has(row.source)) {
      if (name.startsWith(prefix)) {
        path =
          "sdk/studio/starters/" +
          row.source +
          "/" +
          name.slice(prefix.length) +
          (name.endsWith(".go") ? ".in" : "");
        if (name.endsWith("module_test.go"))
          path = "sdk/studio/starters/harness_test.go.in";
      }
      if (name === "rules/" + row.source + ".md")
        path = "sdk/studio/starters/" + row.source + "/rules.md";
      if (name === "AGENTS.md" || name === "CLAUDE.md")
        path = "sdk/studio/starters/" + name;
    }
    assert.equal(hash(files[name]), hash(readFileSync(path)), name);
  }
  if (starters.has(row.source)) {
    for (const key of [
      "AGENTS.md",
      "CLAUDE.md",
      "rules/" + row.source + ".md",
      prefix + "server/module_test.go",
    ])
      assert.ok(files[key]);
    assert.match(strFromU8(files["AGENTS.md"]), /先写测试/);
    assert.equal(
      Object.keys(files).some(
        (name) => name.startsWith("games/") && !name.startsWith(prefix),
      ),
      false,
    );
  }
  const media = Object.keys(registry).filter((n) => n.startsWith(prefix));
  for (const name of media)
    assert.equal(hash(files[name]), registry[name].sha256);
  assert.equal(row.assets, media.length);
}
for (const id of ["gomoku", "nineball", "xiangqi"])
  assert.ok(catalog.find((x) => x.source === id));
for (const id of ["fortressblue", "pal", "cs16"])
  assert.ok(!catalog.find((x) => x.source === id));
console.log("validated archives", catalog.length);
for (const origin of [
  "",
  "http://example.invalid",
  "https://user@example.invalid",
  "https://example.invalid/download",
]) {
  const probe = spawnSync(
    process.execPath,
    ["sdk/studio/package.mjs", "--release"],
    { env: { ...process.env, PUBLIC_ORIGIN: origin }, encoding: "utf8" },
  );
  assert.notEqual(probe.status, 0);
  assert.ok(probe.stderr.includes("PUBLIC_ORIGIN"));
}
