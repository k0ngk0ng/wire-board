import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { readdirSync, existsSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import {
  unzipSync,
  strFromU8,
} from "../../../web/node_modules/fflate/esm/index.mjs";

const folder = process.env.STUDIO_CATALOG;
const registry = JSON.parse(readFileSync("assets/resources.json")).files;
const catalog = JSON.parse(readFileSync(folder + "/catalog.json"));
const starters = new Set(["blank", "turnbased", "realtime"]);
const registered = readdirSync("games").filter((id) =>
  existsSync("games/" + id + "/web/catalog.tsx"),
);
assert.equal(registered.length, 40);
assert.deepEqual(
  catalog.map((t) => t.source).sort(),
  [...registered, ...starters].sort(),
);
for (const source of starters) {
  const row = catalog.find((row) => row.source === source);
  assert.ok(row);
  assert.equal(row.limitation, "");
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
      (row.sourceOnly
        ? Object.keys(files).some(
            (path) =>
              path.startsWith(prefix + "server/") && path.endsWith(".go"),
          )
        : files[prefix + "server/module.go"]),
  );
  assert.ok(files["LICENSE"] && files["docs/THIRD_PARTY.md"]);
  assert.ok(
    files["internal/gameapi/module.go"] &&
      files["internal/gameapi/player_data.go"] &&
      files["web/src/game-api/module.ts"],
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
    if (name === prefix + "assets/studio-assets.json") {
      assert.ok(row.sourceOnly);
      const index = JSON.parse(strFromU8(files[name]));
      assert.equal(index.source, row.source);
      for (const entry of index.omitted)
        assert.ok(!files[entry.name] && entry.sha256.length === 64);
      continue;
    }
    let path = name;
    if (name.startsWith(prefix + "assets/licenses/poker/"))
      path = "web/public/poker/licenses/" + name.split("/").at(-1);
    if (name.startsWith(prefix + "assets/public/poker/"))
      path = "web/public/" + name.slice((prefix + "assets/public/").length);
    if (name.startsWith(prefix + "shared/poker/"))
      path = "web/src/poker/" + name.split("/").at(-1);
    if (name === prefix + "assets/poker-license.md")
      path = "assets/poker/README.md";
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
    if (name === "SKILL.md") {
      const general = readFileSync("sdk/studio/starters/SKILL.md", "utf8");
      const specific = row.source === "realtime" ? readFileSync("sdk/studio/starters/realtime/SKILL.md", "utf8").replace(/^---\n[\s\S]*?\n---\n+/, "").trimStart() : "";
      assert.equal(hash(files[name]), hash(Buffer.from(specific ? general.trimEnd() + "\n\n" + specific : general)), name);
      continue;
    }
    assert.equal(hash(files[name]), hash(readFileSync(path)), name);
  }
  if (starters.has(row.source)) {
    for (const key of [
      "AGENTS.md",
      "SKILL.md",
      "CLAUDE.md",
      "rules/" + row.source + ".md",
      prefix + "server/module_test.go",
    ])
      assert.ok(files[key]);
    assert.match(strFromU8(files["AGENTS.md"]), /先写测试/);
    if (row.source === "realtime") {
      assert.ok(files["SKILL.md"]);
      assert.match(strFromU8(files["SKILL.md"]), /本地完整规则/);
      assert.match(strFromU8(files["SKILL.md"]), /流畅度是正式审核/);
    }
    assert.equal(
      Object.keys(files).some(
        (name) => name.startsWith("games/") && !name.startsWith(prefix),
      ),
      false,
    );
  }
  const media = Object.keys(registry).filter((n) => n.startsWith(prefix));
  if (row.sourceOnly) {
    assert.ok(row.limitation);
    const described = JSON.parse(
      strFromU8(files[prefix + "assets/studio-assets.json"]),
    );
    for (const n of media)
      assert.ok(
        files[n] ||
          described.omitted.some(
            (i) => i.name === n && i.sha256 === registry[n].sha256,
          ),
      );
    assert.ok(
      Object.keys(files).some(
        (n) => n.endsWith("_test.go") || n.includes("/tests/"),
      ),
      row.source,
    );
  } else {
    for (const name of media)
      assert.equal(hash(files[name]), registry[name].sha256);
    if (["doudizhu", "guandan", "shengji"].includes(row.source)) {
      const poker = Object.keys(registry).filter((k) =>
        k.startsWith("web/public/poker/"),
      );
      for (const n of poker)
        assert.equal(
          hash(
            files[
              prefix +
                (n.includes("/licenses/")
                  ? "assets/licenses/poker/" + n.split("/").at(-1)
                  : "assets/public/" + n.slice("web/public/".length))
            ],
          ),
          registry[n].sha256,
        );
      assert.equal(row.assets, media.length + poker.length);
    } else assert.equal(row.assets, media.length);
  }
}
for (const id of ["gomoku", "nineball", "xiangqi"])
  assert.ok(catalog.find((x) => x.source === id));
for (const id of ["fortressblue", "pal", "cs16"])
  assert.ok(catalog.find((x) => x.source === id).sourceOnly);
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
