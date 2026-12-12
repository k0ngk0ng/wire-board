import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
const controls = JSON.stringify({layout: "game", actions: [{id: "item1", label: "物品栏左上", keys: ["Numpad7"]}]});
const cases = [
  ["controls.json", controls, true],
  ["controls.json", "{", false],
  ["control.json", controls, false],
  ["web/controls.json", controls, false],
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
  ["tests/cdn_delivery_e2e.py", "class Results(unittest.TextTestResult):\n def addSuccess(self, test):\n  pass\n", true],
  ["tests/cdn_delivery_e2e.py", "class Other:\n def addSuccess(self, test):\n  pass\n", false],
  ["tests/cdn_delivery_e2e.py", "class Handler(BaseHTTPRequestHandler):\n def do_GET(self):\n  pass\n", true],
  ["tests/cdn_delivery_e2e.py", "class Handler:\n def do_GET(self):\n  pass\n", false],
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
  ["web/board.tsx", "const frameNumber = <div />;", true],
  ["web/board.tsx", "const bad_name = <div />;", false],
  ["web/board.tsx", "const frameNumber = <div />; // comment", false],
  ["server/view.go", "package dota\nvar frameNumber = 1\n", true],
  ["server/view.go", "package dota\nvar bad_name = 1\n", false],
  ["server/view.go", "package dota\n// comment\nvar frameNumber = 1\n", false],
  ["server/generated.go", "package dota\nconst ruleText = "+JSON.stringify("original rule text ".repeat(100000))+"\n", true],
];
for (const [file, input, expected] of cases) {
  const result = spawnSync(
    process.execPath,
    ["games/dota/build/lint.mjs", "--stdin", file],
    { input, encoding: "utf8",timeout:30000 },
  );
  assert.equal(
    result.status === 0,
    expected,
    file + ": " + result.stdout + result.stderr,
  );
}
console.log(JSON.stringify({ passed: true, cases: cases.length }));
