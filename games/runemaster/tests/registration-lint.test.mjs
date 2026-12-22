import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const temporary = path.join(root, ".local/runemaster/registration-lint");

test("shared Go lint accepts server modules at the composition root and rejects game implementation imports", () => {
  mkdirSync(temporary, { recursive: true });
  const cache = path.join(root, ".local/runemaster/go-build");
  const modules = path.join(root, ".local/runemaster/go-mod");
  const scratch = path.join(temporary, "tmp");
  for (const directory of [cache, modules, scratch]) mkdirSync(directory, { recursive: true });
  const modfile = path.join(temporary, "lint.mod");
  writeFileSync(modfile, "module composition-lint\n\ngo 1.26.0\n");
  const source = (name) => `package games\n\nimport target "github.com/k0ngk0ng/wire-board/games/${name}"\n\nvar Modules = target.Module\n`;
  const cases = [
    { file: "games/registry.go", source: source("runemaster/server"), expectedPackage: "games" },
    { file: "games/registry.go", source: source("chess/server"), expectedPackage: "games" },
    { file: "games/registry.go", source: source("runemaster/engine"), expectedPackage: "games" },
    { file: "games/other.go", source: source("runemaster/server"), expectedPackage: "games" },
    { file: "games/runemaster/server/module.go", source: source("chess/server").replace("package games", "package runemaster"), expectedPackage: "runemaster" },
  ];
  const result = spawnSync("go", ["run", `-modfile=${modfile}`, "games/cs16/build/lint_go.go"], {
    cwd: root,
    encoding: "utf8",
    input: JSON.stringify(cases),
    env: { ...process.env, GOTOOLCHAIN: "local", GOTELEMETRY: "off", GOCACHE: cache, GOMODCACHE: modules, GOTMPDIR: scratch, TMPDIR: scratch },
  });
  assert.equal(result.status, 0, result.stderr);
  const findings = JSON.parse(result.stdout);
  assert.deepEqual(findings[0], []);
  assert.deepEqual(findings[1], []);
  for (const issues of findings.slice(2)) assert.ok(issues.includes("no-cross-game-import"));
});
