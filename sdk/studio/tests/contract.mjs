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
    if (name !== "studio.json")
      assert.equal(hash(files[name]), hash(readFileSync(name)), name);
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
