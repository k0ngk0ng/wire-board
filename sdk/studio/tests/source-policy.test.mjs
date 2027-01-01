import assert from "node:assert/strict";
import { writeFileSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectSources, discoverSources } from "./source-policy.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const task =
  process.env.KAKUTOU_LATENCY_ROOT ?? join(root, ".local/kakutou/latency");
assert.ok(resolve(task).endsWith("/.local/kakutou/latency"));
mkdirSync(join(task, "evidence"), { recursive: true });
const cases = [
  [
    "sdk/studio/tests/browser-build.mjs",
    'writeFileSync("/kit/web/node_modules/typescript/lib/typescript.js", "x");\n',
    false,
    "host-output-directory",
  ],
  [
    "sdk/studio/tests/source-policy.test.mjs",
    'writeFileSync("/tmp/escape", "x");\n',
    false,
    "host-output-directory",
  ],
  [
    "sdk/studio/build/bridge.go.in",
    'package main\nimport game "github.com/k0ngk0ng/wire-board/games/SOURCE_ID/server"\nfunc main(){game.Module()}\n',
    true,
  ],
  [
    "sdk/studio/build/browser-bridge.go.in",
    'package main\nimport "syscall/js"\nfunc main(){js.Global()}\n',
    true,
  ],
  [
    "sdk/studio/build/bridge.go.in",
    'package main\nimport game "github.com/k0ngk0ng/wire-board/games/other/server"\nfunc main(){game.Module()}\n',
    false,
    "template-import",
  ],
  [
    "sdk/studio/build/bridge.go.in",
    "package other\nfunc main(){}\n",
    false,
    "package-directory",
  ],
  [
    "sdk/studio/build/bridge.go.in",
    "package main\nvar wrong_name = 1\n",
    false,
    "camel-case-binding",
  ],
  [
    "sdk/studio/build/bridge.go.in",
    "package main\n// forbidden\nfunc main(){}\n",
    false,
    "no-comments",
  ],
  ["sdk/studio/build/build.mjs", 'const dir = "/tmp/source";\n', true],
  [
    "sdk/studio/build/build.mjs",
    'const dir = "/tmp/escape";\n',
    false,
    "container-path",
  ],
  [
    "sdk/studio/build/build.mjs",
    'const dir = "/tmp/source/../escape";\n',
    false,
    "container-path",
  ],
  [
    "sdk/studio/build/build.mjs",
    'const sourceFile = "/kit/tool/browser-bridge.go.in";\n',
    true,
  ],
  [
    "sdk/studio/build/build.mjs",
    'const sourceFile = "/kit/unknown/file";\n',
    false,
    "container-path",
  ],
  [
    "sdk/studio/build/build.mjs",
    "const wrong_name = 1;\n",
    false,
    "camel-case-binding",
  ],
  [
    "sdk/studio/build/build.mjs",
    "// forbidden\nconst value = 1;\n",
    false,
    "no-comments",
  ],
  [
    "sdk/studio/build/build.mjs",
    'eval("1");\n',
    false,
    "no-dynamic-evaluation",
  ],
  [
    "sdk/studio/native/compile.go",
    'package main\nimport "os"\nfunc compile(){os.MkdirTemp("", "test")}\n',
    false,
    "workspace-temporary-directory",
  ],
  [
    "sdk/studio/native/compile.go",
    'package main\nimport "os"\nfunc compile(){os.MkdirTemp(base, "test")}\n',
    true,
  ],
  [
    "sdk/studio/native/compile.go",
    'package main\nimport "os"\nfunc compile(){os.WriteFile("/tmp/host", nil, 0600)}\n',
    false,
    "host-output-directory",
  ],
  [
    "sdk/studio/native/compile.go",
    'package main\nimport "os"\nfunc compile(){os.TempDir()}\n',
    false,
    "workspace-output-directory",
  ],
  [
    "sdk/studio/native/compile.go",
    'package main\nvar env = "HOME=/tmp/host"\n',
    false,
    "protected-environment",
  ],
  ["sdk/studio/native/toolchain.py", "ROOT = 1\nvalue_name = ROOT\n", true],
  [
    "sdk/studio/native/toolchain.py",
    "# forbidden\nROOT = 1\n",
    false,
    "no-comments",
  ],
  ["sdk/studio/native/toolchain.py", "wrongName = 1\n", false, "python-name"],
  [
    "sdk/studio/native/toolchain.py",
    "import tempfile\nfolder = tempfile.mkdtemp()\n",
    false,
    "workspace-temporary-directory",
  ],
  [
    "sdk/studio/native/toolchain.py",
    "folder = '/tmp/host'\n",
    false,
    "host-output-directory",
  ],
  [
    "sdk/studio/native/toolchain.py",
    "ENV['HOME'] = 'other'\n",
    false,
    "protected-environment",
  ],
  [
    "sdk/studio/native/toolchain.py",
    "LAB = ROOT / '.local/_common/studio/native'\n",
    true,
  ],
  [
    "sdk/studio/native/toolchain.py",
    "LAB = ROOT / '.local/unregistered/output'\n",
    false,
    "local-output-directory",
  ],
  [
    "sdk/studio/other/build.mjs",
    "const value = 1;\n",
    false,
    "source-location",
  ],
  [
    "sdk/studio/native/../build/build.mjs",
    "const value = 1;\n",
    false,
    "source-location",
  ],
];
const rows = inspectSources(cases.map(([file, source]) => ({ file, source })));
for (const [index, row] of rows.entries()) {
  const item = cases[index];
  assert.equal(row.passed, item[2], `${index} ${row.file}: ${row.issues}`);
  if (item[3])
    assert.ok(row.issues.includes(item[3]), `${index}: ${row.issues}`);
}
const production = inspectSources(discoverSources());
assert.deepEqual(
  production.filter((row) => !row.passed),
  [],
);
const result = {
  passed: true,
  cases: rows.map((row, index) => ({
    ...row,
    expectedPass: cases[index][2],
    expectedIssue: cases[index][3],
    matched:
      row.passed === cases[index][2] &&
      (!cases[index][3] || row.issues.includes(cases[index][3])),
  })),
  sources: production,
};
writeFileSync(
  join(task, "evidence/source-policy.json"),
  JSON.stringify(result, null, 2) + "\n",
);
process.stdout.write(
  JSON.stringify({
    passed: true,
    cases: cases.length,
    sources: production.length,
  }) + "\n",
);
