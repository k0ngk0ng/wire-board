import assert from "node:assert/strict";
import { writeFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { runInNewContext } from "node:vm";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { inspectSources, discoverSources } from "./source-policy.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const task =
  process.env.KAKUTOU_LATENCY_ROOT ?? join(root, ".local/kakutou/latency");
assert.ok(resolve(task).endsWith("/.local/kakutou/latency"));
mkdirSync(join(task, "evidence"), { recursive: true });
mkdirSync(join(task, "tmp"), { recursive: true });
const historyArea = mkdtempSync(join(task, "tmp/source-policy-git-"));
const policySource = readFileSync(new URL("./source-policy.mjs", import.meta.url), "utf8");
const historyReader = policySource.slice(policySource.indexOf("function addedLines(file) {"), policySource.indexOf("export function discoverSources()"));
const historyFile = "sdk/studio/native/stage.js";
const git = (directory, args) => {
  const result = spawnSync("git", ["-c", "user.name=SourcePolicyFixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", ...args], { cwd: directory, encoding: "utf8" });
  assert.equal(result.status, 0, "source-policy Git fixture command failed");
  return result.stdout.trim();
};
const changedLines = (directory, base) => {
  const addedLines = runInNewContext(historyReader + ";addedLines;", { spawnSync, root: directory, process: { env: base === undefined ? {} : { SOURCE_POLICY_BASE: base } } });
  return Array.from(addedLines(historyFile));
};
let historyCases = 0;
try {
  const origin = join(historyArea, "origin");
  const shallow = join(historyArea, "shallow");
  mkdirSync(join(origin, "sdk/studio/native"), { recursive: true });
  git(origin, ["init", "--quiet", "--initial-branch=main"]);
  writeFileSync(join(origin, historyFile), "const stageReady = true;\nconst stableValue = 1;\n");
  git(origin, ["add", "."]);
  git(origin, ["commit", "--quiet", "-m", "verified baseline"]);
  const verified = git(origin, ["rev-parse", "HEAD"]);
  writeFileSync(join(origin, historyFile), "const stageReady = true;\nconst wrong_name = 1;\n");
  git(origin, ["commit", "--quiet", "-am", "unverified change"]);
  writeFileSync(join(origin, historyFile), "const stageReady = true;\nconst wrong_name = 1;\nconst addedValue = 2;\n");
  git(origin, ["commit", "--quiet", "-am", "next change"]);
  git(historyArea, ["clone", "--quiet", "--no-local", "--depth=1", origin, shallow]);
  assert.equal(git(shallow, ["rev-parse", "--is-shallow-repository"]), "true");
  assert.throws(() => changedLines(shallow), /bad revision|bad object|ambiguous argument|unknown revision/);
  historyCases++;
  assert.throws(() => changedLines(shallow, verified), /bad revision|bad object|ambiguous argument|unknown revision/);
  historyCases++;
  git(shallow, ["fetch", "--quiet", "--no-tags", "--depth=1", "origin", verified]);
  assert.deepEqual(changedLines(shallow, verified), [2, 3]);
  historyCases++;
  assert.deepEqual(changedLines(origin), [3]);
  historyCases++;
} finally {
  rmSync(historyArea, { recursive: true, force: true });
}
const workflow = readFileSync(join(root, ".github/workflows/build.yml"), "utf8");
const quickWorkflow = workflow.slice(workflow.indexOf("  quick:\n"), workflow.indexOf("  frontend:\n"));
assert.match(quickWorkflow, /actions\/checkout@v4\s+with:\s+fetch-depth: 0/);
assert.match(quickWorkflow, /SOURCE_POLICY_BASE: \$\{\{ needs\.plan\.outputs\.verified_ancestor \}\}/);
if (process.argv.includes("--git-history-only")) {
  process.stdout.write(JSON.stringify({ passed: true, historyCases, trustedQuickBase: true }) + "\n");
  process.exit(0);
}
const cases = [
  ["internal/server/studio_frame_cache.go", "package server\nfunc cachedBodySize() int { return 1 }\n", true],
  ["internal/server/studio_frame_cache.go", "package server\nfunc cached_body_size() int { return 1 }\n", false, "camel-case-binding"],
  ["internal/server/studio_frame_cache_test.go", "package server\n// forbidden\nfunc TestBodySize() {}\n", false, "no-comments"],
  ["sdk/studio/tests/fluency-context-isolation.test.mjs", "const contextReady = true;\n", true],
  ["sdk/studio/tests/fluency-context-isolation.test.mjs", "const context_ready = true;\n", false, "camel-case-binding"],
  ["sdk/studio/tests/fluency_resources.py", "from pathlib import Path\nvalue = Path('/proc').read_text()\n", true],
  ["sdk/studio/tests/fluency_resources.py", "from pathlib import Path\nvalue = Path('/etc/passwd').read_text()\n", false, "host-output-directory"],
  ["sdk/studio/tests/fluency_resources.py", "from pathlib import Path\nvalue = Path('/proc/1/environ').read_text()\n", false, "host-output-directory"],
  ["sdk/studio/tests/fluency_resources.py", "def cpu_snapshot():\n    return 0\n", true],
  ["sdk/studio/tests/fluency_resources.py", "def WrongName():\n    return 0\n", false, "python-name"],
  ["sdk/studio/tests/test_fluency_resources.py", "def test_cpu_snapshot():\n    return 0\n", true],
  ["sdk/studio/tests/fluency-peer-lifecycle.test.mjs", "const peerReady = true;\n", true],
  ["sdk/studio/tests/fluency-peer-lifecycle.test.mjs", "const wrong_name = true;\n", false, "camel-case-binding"],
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
  [
    "sdk/studio/tests/fluency-host-diagnostics.test.mjs",
    'const command = "/kit/fluency-host";\n',
    true,
  ],
  [
    "sdk/studio/tests/fluency-host-diagnostics.test.mjs",
    'writeFileSync("/kit/fluency-host", "x");\n',
    false,
    "host-output-directory",
  ],
  [
    "sdk/studio/tests/fluency-host-diagnostics.test.mjs",
    'const command = "/kit/other";\n',
    false,
    "host-output-directory",
  ],
  [
    "sdk/studio/tests/fluency-stage-diagnostics.test.mjs",
    'const command = "/kit/fluency-host";\n',
    false,
    "host-output-directory",
  ],
  [
    "sdk/studio/tests/fluency-pair-readiness.test.mjs",
    "const permitReady = true;\n",
    true,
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
  historyCases,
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
    historyCases,
    sources: production.length,
  }) + "\n",
);
