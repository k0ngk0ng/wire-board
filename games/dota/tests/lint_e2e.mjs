import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
const cases = [
  [
    "research/native/observer.j",
    "function install takes nothing returns nothing\nendfunction\n",
    false,
  ],
  ["web/style.css", ".other-game { color: red; }", false],
  ["web/index.html", '<main class="other-game"></main>', false],
  ["web/world.mjs", "const frameNumber = 1;", true],
  ["web/world.mjs", "const bad_name = 1;", false],
  ["web/world.mjs", "const frame = 1; // comment", false],
  [
    "web/world.mjs",
    "const path = '" + ".local/" + "dota-classic/cache';",
    false,
  ],
  ["web/world.mjs", "const modulePath = 'game.wasm';", false],
  ["other/world.mjs", "const frame = 1;", false],
  ["web/BadName.mjs", "const frame = 1;", false],
  ["build/archive.py", "file_bytes = 1\n", true],
  ["build/archive.py", "fileBytes = 1\n", false],
  ["build/archive.py", "file_bytes = 1 # comment\n", false],
  ["web/style.css", ".dota-game { color: red; }", true],
  ["web/style.css", "/* comment */ .game { color: red; }", false],
  ["web/index.html", "<main></main>", true],
  ["web/index.html", "<!-- comment --><main></main>", false],
  [
    "research/native/observer.j",
    "function WBInstall takes nothing returns nothing\nendfunction\n",
    true,
  ],
  ["research/native/observer.j", "// comment\n", false],
];
for (const [file, input, expected] of cases) {
  const result = spawnSync(
    process.execPath,
    ["games/dota/build/lint.mjs", "--stdin", file],
    { input, encoding: "utf8" },
  );
  assert.equal(
    result.status === 0,
    expected,
    file + ": " + result.stdout + result.stderr,
  );
}
console.log(JSON.stringify({ passed: true, cases: cases.length }));
