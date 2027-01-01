import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  readdirSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { runInNewContext } from "node:vm";

const selected = "inputs.exercise || inputs.normal_diagnostic || steps.gate.outputs.ready == 'true'";
const isolated = "inputs.exercise || inputs.normal_diagnostic";
const guarded = "steps.mode.outcome == 'success'";
const queueCondition = "steps.gate.outputs.ready == 'true' && !inputs.exercise && !inputs.normal_diagnostic";
const inputSchema = [
  "    inputs:",
  "      exercise:",
  "        description: Run isolated SDK Fluency and queue acceptance tests",
  "        type: boolean",
  "        default: false",
  "      normal_diagnostic:",
  "        description: Diagnose only the complete normal fixture without review eligibility",
  "        type: boolean",
  "        default: false",
].join("\n");
const guardScript = [
  "import os",
  "values = [os.environ['STUDIO_EXERCISE'], os.environ['STUDIO_NORMAL_DIAGNOSTIC']]",
  "if any(value not in ('true', 'false') for value in values):",
  "    raise SystemExit('invalid verification mode')",
  "if values == ['true', 'true']:",
  "    raise SystemExit('exercise and normal_diagnostic are mutually exclusive')",
].join("\n");
const guardStep = [
  "name: Validate verification mode",
  "        id: mode",
  "        env:",
  "          STUDIO_EXERCISE: ${{ toJSON(inputs.exercise || false) }}",
  "          STUDIO_NORMAL_DIAGNOSTIC: ${{ toJSON(inputs.normal_diagnostic || false) }}",
  "        run: |",
  "          python3 -B - <<'PY'",
  ...guardScript.split("\n").map(line => "          " + line),
  "          PY",
].join("\n");
const metadataScript = [
  "import json",
  "import os",
  "import re",
  "from pathlib import Path",
  "value = os.environ['STUDIO_NORMAL_DIAGNOSTIC']",
  "if value not in ('true', 'false'):",
  "    raise SystemExit('invalid diagnostic mode')",
  "diagnostic = value == 'true'",
  "directory = Path(os.environ['KAKUTOU_LATENCY_ROOT']) / 'evidence' / ('ci-' + os.environ['STUDIO_FLUENCY_GENERATION'])",
  "source = (directory / 'source.txt').read_text().strip()",
  "run_id, attempt = os.environ['GITHUB_RUN_ID'], os.environ['GITHUB_RUN_ATTEMPT']",
  "if not re.fullmatch('[a-f0-9]{40}', source) or not re.fullmatch('[1-9][0-9]*', run_id) or not re.fullmatch('[1-9][0-9]*', attempt):",
  "    raise SystemExit('invalid verification binding')",
  "metadata = {'version': 1, 'mode': 'normal-diagnostic' if diagnostic else 'exercise', 'eligible': not diagnostic, 'source': source, 'runID': int(run_id), 'attempt': int(attempt), 'expectedFixtures': ['normal'] if diagnostic else ['normal', 'broken-input', 'idle-phase', 'unstable-response', 'trial-disabled', 'trial-recovery'], 'expectedConditions': ['normal', 'delayed', 'mixed'], 'expectedRows': 6, 'positivePerRow': 30, 'guardsPerRow': 3}",
  "(directory / 'verification-mode.json').write_text(json.dumps(metadata, sort_keys=True) + '\\n')",
].join("\n");
const generation = "v${{ github.run_id }}${{ github.run_attempt }}";
const fixture = ".local/kakutou/latency/tmp/fluency-fixtures/" + generation;
const evidence = ".local/kakutou/latency/evidence/ci-" + generation;
const cleanupCommand = "node sdk/studio/cleanup.mjs";
const cleanupStep = [
  "name: Remove disposable files",
  "        if: always() && " + guarded + " && (" + selected + ")",
  "        env:",
  "          GOMODCACHE: ${{ github.workspace }}/.local/_common/studio/cache/go-mod",
  "        run: " + cleanupCommand,
].join("\n");
const studioCommand =
  'go test -json -p=1 -count=1 -timeout=15m -run "^(TestStudioFluencyCompileFixtures|TestStudioFluencyRunnerE2E|TestFluencyE2E.*)$" ./internal/studio';
const pipelineCommand =
  'go test -json -p=1 -count=1 -timeout=15m -run "^TestStudioPipeline$" ./internal/server';
const diagnosticCommand =
  'go test -json -p=1 -count=1 -timeout=15m -run "^(TestStudioFluencyCompileFixtures|TestStudioFluencyRunnerE2E)$/^normal$" ./internal/studio';
const deadline =
  "timeout --signal=TERM --kill-after=10s 15m bash -e -o pipefail -c '";
const formalPair = studioCommand + "\n              " + pipelineCommand;
const branches = 'if printenv STUDIO_NORMAL_DIAGNOSTIC | grep -qx true; then\n              ' + diagnosticCommand + "\n            else\n              " + formalPair + "\n            fi";
const sequence = deadline + "\n            " + branches + '\n          \' 2>&1 | tee "$evidence/go-test.jsonl"';

const policy = (text) => {
  for (const key of [
    "workflow_dispatch:",
    "schedule:",
    "runs-on: ubuntu-24.04",
    "contents: read",
    "persist-credentials: false",
    "cache: false",
    "refs/heads/main",
    "timeout-minutes: 30",
  ])
    if (!text.includes(key)) return false;
  if (
    /pull_request|self-hosted|actions\/cache|secrets\.(?!STUDIO_ACTIONS_TOKEN)|write-all|write:|contents: write|set -x|--privileged|continue-on-error/.test(
      text,
    )
  )
    return false;
  if (!text.includes(inputSchema + "\npermissions:")) return false;
  if (!text.includes("group: studio-verify-${{ (inputs.exercise || inputs.normal_diagnostic) && 'test' || 'production' }}")) return false;
  if (/STUDIO_FLUENCY_CASE|inputs\.(?:selector|filter|regex)|strategy:|matrix:/.test(text)) return false;
  if (JSON.stringify(text.slice(text.indexOf("\njobs:\n")).match(/^  [^ \n][^:\n]*:/gm)) !== JSON.stringify(["  verify:"])) return false;
  const steps = text.split(/^      - /m).slice(1);
  const step = (name) => steps.find((value) => value.startsWith(name + "\n"));
  const gate = step("name: Check for queued work");
  const prepare = step(
    "name: Prepare trusted verifier before handling any submission",
  );
  const exercise = step("name: Exercise the queue with an isolated platform");
  const queue = step("name: Verify sealed submissions");
  const artifact = step("name: Preserve isolated acceptance evidence");
  const cleanup = step("name: Remove disposable files");
  if (!gate || !prepare || !exercise || !queue || !artifact || !cleanup)
    return false;
  if (steps[0]?.trimEnd() !== guardStep) return false;
  if (
    !gate.includes("if: ${{ !inputs.exercise && !inputs.normal_diagnostic }}") ||
    gate.includes("EXERCISE")
  )
    return false;
  if (
    !gate.includes("ready = False") ||
    !gate.includes("if token:") ||
    !gate.includes("'/api/studio/ci/ready'")
  )
    return false;
  if (
    !queue.includes(
      "if: " + queueCondition,
    ) ||
    !queue.includes("worker --queue >/dev/null 2>&1")
  )
    return false;
  if (
    steps
      .filter((value) =>
        /secrets\.STUDIO_ACTIONS_TOKEN|vars\.PUBLIC_ORIGIN/.test(value),
      )
      .some((value) => value !== gate && value !== queue)
  )
    return false;
  if (
    steps
      .filter((value) =>
        /STUDIO_ACTIONS_TOKEN|PUBLIC_ORIGIN|--queue|\/api\/studio\/ci\/ready/.test(
          value,
        ),
      )
      .some((value) => value !== gate && value !== queue)
  )
    return false;
  for (const name of [
    "uses: actions/checkout@v4",
    "uses: actions/setup-node@v4",
    "uses: actions/setup-go@v5",
    "uses: ./.github/actions/restore-resources",
    "name: Install verifier web dependencies",
    "name: Prepare trusted verifier before handling any submission",
  ])
    if (!step(name)?.includes("if: " + selected)) return false;
  if (!step("uses: actions/setup-node@v4").includes("node-version: '22'"))
    return false;
  if (
    !step("uses: ./.github/actions/restore-resources").includes("scope: shared")
  )
    return false;
  if (
    !step("name: Install verifier web dependencies").includes(
      "mkdir -p .local/_common/studio/cache/npm",
    ) ||
    !step("name: Install verifier web dependencies").includes(
      "npm --prefix web ci --cache .local/_common/studio/cache/npm --no-audit --no-fund",
    )
  )
    return false;
  for (const key of [
    "set -o pipefail",
    "mkdir -p .local/_common/studio/tmp/go .local/_common/studio/runner .local/_common/studio/cache/go .local/_common/studio/cache/go-mod .local/_common/studio/catalog",
    "export TMPDIR=",
    "export GOTMPDIR=",
    "export GOCACHE=",
    "export GOMODCACHE=",
    "node sdk/studio/tests/pipeline.mjs",
    "python3 -B sdk/studio/image.py",
    "docker image inspect --format '{{.Id}}' joyverse-studio-compiler:1",
  ])
    if (!prepare.includes(key)) return false;
  for (const key of [
    "if: " + isolated,
    "STUDIO_NORMAL_DIAGNOSTIC: ${{ toJSON(inputs.normal_diagnostic || false) }}",
    "KAKUTOU_LATENCY_ROOT: ${{ github.workspace }}/.local/kakutou/latency",
    "STUDIO_FLUENCY_GENERATION: " + generation,
    "STUDIO_FLUENCY_FIXTURE: ${{ github.workspace }}/" + fixture,
    "set -o pipefail",
    'export STUDIO_TEST_IMAGE="$STUDIO_IMAGE"',
    'export STUDIO_CATALOG="$PWD/.local/_common/studio/catalog"',
    'mkdir -p "$STUDIO_FLUENCY_FIXTURE" "$evidence" "$TMPDIR" "$GOTMPDIR" "$STUDIO_CATALOG"',
    "python3 -B sdk/studio/catalog.py --starters",
    'node sdk/studio/tests/fluency-fixtures.mjs "$STUDIO_FLUENCY_GENERATION"',
    'evidence="$KAKUTOU_LATENCY_ROOT/evidence/ci-$STUDIO_FLUENCY_GENERATION"',
    'uname -m > "$evidence/architecture.txt"',
    'test "$(uname -m)" = x86_64',
    'git rev-parse HEAD > "$evidence/source.txt"',
    'echo "$STUDIO_TEST_IMAGE" > "$evidence/image.txt"',
    "python3 -B - <<'PY'\n" + metadataScript.split("\n").map(line => "          " + line).join("\n") + "\n          PY",
    sequence,
  ])
    if (!exercise.includes(key)) return false;
  if ((exercise.match(/\bgo test\b/g) ?? []).length !== 3) return false;
  for (const key of [
    "if: always() && " + guarded + " && (" + isolated + ")",
    "name: studio-sdk-${{ inputs.normal_diagnostic && 'normal-diagnostic' || 'acceptance' }}-" + generation,
    "uses: actions/upload-artifact@v4",
    "include-hidden-files: true",
    "if-no-files-found: warn",
    "retention-days: 7",
    fixture + "/",
    evidence + "/",
    ".local/kakutou/latency/evidence/fluency-fixtures-" + generation + ".json",
    ".local/_common/studio/runner/image-build.log",
  ])
    if (!artifact.includes(key)) return false;
  if (
    steps.filter((value) => value.includes("actions/upload-artifact"))
      .length !== 1 ||
    steps.indexOf(artifact) >= steps.indexOf(cleanup)
  )
    return false;
  if (cleanup.trimEnd() !== cleanupStep) return false;
  return true;
};

const source = await readFile(".github/workflows/studio-verify.yml", "utf8");
assert.ok(policy(source), "isolated acceptance workflow contract");
const forbidden = [
  "pull_request",
  "self-hosted",
  "secrets.STUDIO_TOKEN",
  "set -x",
  "--privileged",
  "contents: write",
  "actions/cache",
  "continue-on-error",
];
for (const pattern of forbidden)
  assert.ok(!policy(source + "\n" + pattern), pattern);
const replacements = [
  ["refs/heads/main", ""],
  ["cache: false", ""],
  ["persist-credentials: false", ""],
  ["runs-on: ubuntu-24.04", "runs-on: ubuntu-latest"],
  ["timeout-minutes: 30", "timeout-minutes: 31"],
  ["if: ${{ !inputs.exercise && !inputs.normal_diagnostic }}", "if: always()"],
  ["ready = False", "ready = True"],
  ["if: " + selected, "if: steps.gate.outputs.ready == 'true'"],
  ["scope: shared", "scope: frontend"],
  ["node-version: '22'", "node-version: '20'"],
  ["npm --prefix web ci", "npm --prefix web install"],
  ["export GOTMPDIR=", "export UNUSED_TMP="],
  ["export STUDIO_TEST_IMAGE=", "export UNUSED_IMAGE="],
  [
    "node sdk/studio/tests/fluency-fixtures.mjs",
    "node sdk/studio/tests/unverified-fixtures.mjs",
  ],
  ["TestStudioFluencyCompileFixtures|", ""],
  ["TestStudioFluencyRunnerE2E|", ""],
  ['"^TestStudioPipeline$"', '"^TestStudioPipelineMissing$"'],
  ["|TestFluencyE2E.*", ""],
  ["-p=1 ", ""],
  ["-timeout=15m", "-timeout=20m"],
  ["./internal/studio", "./internal/studio ./internal/server"],
  [deadline, "bash -e -o pipefail -c '"],
  ["--signal=TERM --kill-after=10s 15m", "--signal=TERM --kill-after=10s 30m"],
  [
    formalPair,
    pipelineCommand + "\n              " + studioCommand,
  ],
  [
    formalPair,
    studioCommand.replace(
      " ./internal/studio",
      " ./internal/studio ./internal/server",
    ),
  ],
  [pipelineCommand, pipelineCommand + "\n              " + pipelineCommand],
  ["set -o pipefail", ""],
  ['2>&1 | tee "$evidence/go-test.jsonl"', ">/dev/null 2>&1"],
  ["if: always() && " + guarded + " && (" + isolated + ")", "if: success() && inputs.exercise"],
  ["include-hidden-files: true", "include-hidden-files: false"],
  [fixture + "/", ".local/_common/studio/"],
  ["retention-days: 7", "retention-days: 1"],
  [cleanupCommand, "rm -rf -- .local/_common/studio/cache"],
  [cleanupCommand, cleanupCommand + " || true"],
  [cleanupCommand, "sudo " + cleanupCommand],
  [cleanupCommand, cleanupCommand + "\n          rm -rf -- ../outside"],
  [
    "GOMODCACHE: ${{ github.workspace }}/.local/_common/studio/cache/go-mod",
    "GOMODCACHE: .local/_common/studio/cache/other",
  ],
  ["if: always() && " + guarded + " && (" + selected + ")", "if: success()"],
  [
    "if: " + queueCondition,
    "if: inputs.exercise",
  ],
  [inputSchema, inputSchema.replace("      normal_diagnostic:\n", "      selector:\n")],
  [inputSchema, inputSchema.replace("without review eligibility\n        type: boolean", "without review eligibility\n        type: string")],
  [inputSchema, inputSchema.replace("without review eligibility\n        type: boolean\n        default: false", "without review eligibility\n        type: boolean\n        default: true")],
  [guardStep, guardStep.replace("values == ['true', 'true']", "values == ['false', 'false']")],
  [guardStep + "\n      - name: Check for queued work", "name: Check for queued work\n      - " + guardStep],
  ["(inputs.exercise || inputs.normal_diagnostic) && 'test'", "inputs.exercise && 'test'"],
  [diagnosticCommand, diagnosticCommand.replace("/^normal$", "")],
  [diagnosticCommand, diagnosticCommand.replace("^normal$", "^normal|delayed$")],
  [diagnosticCommand, diagnosticCommand.replace('"^(TestStudioFluencyCompileFixtures|TestStudioFluencyRunnerE2E)$/^normal$"', '"${{ inputs.selector }}"')],
  ["'eligible': not diagnostic", "'eligible': True"],
  ["'expectedFixtures': ['normal'] if diagnostic", "'expectedFixtures': ['normal', 'broken-input'] if diagnostic"],
  ["'expectedRows': 6", "'expectedRows': 2"],
  ["'positivePerRow': 30", "'positivePerRow': 1"],
  ["'guardsPerRow': 3", "'guardsPerRow': 0"],
  ["'source': source", "'source': 'unbound'"],
  ["name: studio-sdk-${{ inputs.normal_diagnostic && 'normal-diagnostic' || 'acceptance' }}-", "name: studio-sdk-acceptance-"],
];
for (const [before, after] of replacements) {
  assert.ok(source.includes(before), before);
  assert.ok(!policy(source.replace(before, after)), before);
}
for (const injected of [
  "      - name: Export production token\n        env:\n          STUDIO_ACTIONS_TOKEN: ${{ secrets.STUDIO_ACTIONS_TOKEN }}\n",
  "      - name: Extra upload\n        uses: actions/upload-artifact@v4\n",
  "      - name: Consume production queue\n        run: worker --queue\n",
  "      - name: Filter diagnostic network\n        env:\n          STUDIO_FLUENCY_CASE: normal\n",
  "  extra:\n    runs-on: ubuntu-24.04\n    steps: []\n",
])
  assert.ok(!policy(source + injected));
for (const name of ["EXTRA", "_extra", "extra-job", "'EXTRA'", '"extra-job"'])
  assert.ok(!policy(source.replace("jobs:\n", "jobs:\n  " + name + ":\n    runs-on: ubuntu-24.04\n    steps: []\n")), name + " job must be rejected");
const { cleanupStudio } = await import("../cleanup.mjs");
const root = fileURLToPath(new URL("../../../", import.meta.url));
const task = process.env.KAKUTOU_LATENCY_ROOT ?? join(root, ".local/kakutou/latency");
assert.ok(resolve(task).endsWith("/.local/kakutou/latency"));
mkdirSync(join(task, "tmp"), { recursive: true });
const area = mkdtempSync(join(task, "tmp/studio-cleanup-"));
const targets = ["tmp", "runner", "cache", "catalog"];
const writableTree = (target) => {
  const stat = lstatSync(target, { throwIfNoEntry: false });
  if (!stat || stat.isSymbolicLink()) return;
  if (stat.isDirectory()) {
    chmodSync(target, 0o755);
    for (const entry of readdirSync(target)) writableTree(join(target, entry));
  } else chmodSync(target, 0o644);
};
const cleanupFixture = (name) => {
  const workspace = join(area, name, "workspace");
  const studio = join(workspace, ".local/_common/studio");
  const cache = join(studio, "cache/go-mod");
  const module = join(cache, "example.invalid/module@v1.0.0");
  const outside = join(area, name, "outside");
  const evidenceFile = join(workspace, ".local/kakutou/latency/evidence/keep.json");
  const fixtureFile = join(workspace, ".local/kakutou/latency/tmp/fluency-fixtures/keep.json");
  for (const target of targets) mkdirSync(join(studio, target), { recursive: true });
  for (const file of [evidenceFile, fixtureFile, join(outside, "keep.txt")]) {
    mkdirSync(resolve(file, ".."), { recursive: true });
    writeFileSync(file, "preserved\n");
  }
  mkdirSync(join(module, "sub"), { recursive: true });
  writeFileSync(join(module, "sub/file.go"), "package fixture\n");
  chmodSync(join(module, "sub/file.go"), 0o444);
  chmodSync(join(module, "sub"), 0o555);
  chmodSync(module, 0o555);
  writeFileSync(join(studio, "keep.txt"), "preserved\n");
  for (const target of ["tmp", "runner", "catalog"]) writeFileSync(join(studio, target, "keep.txt"), "temporary\n");
  return { workspace, studio, cache, module, outside, evidenceFile, fixtureFile };
};
const cleaner = (item, calls) => (command, args, options) => {
  calls.push({ command, args });
  assert.equal(command, "go");
  assert.deepEqual(args, ["clean", "-modcache"]);
  assert.equal(options.cwd, item.workspace);
  assert.equal(options.env.GOMODCACHE, item.cache);
  writableTree(item.cache);
  rmSync(item.cache, { recursive: true, force: true });
  return { status: 0 };
};
const preserved = (item) => {
  for (const file of [item.evidenceFile, item.fixtureFile, join(item.outside, "keep.txt"), join(item.studio, "keep.txt")])
    assert.equal(readFileSync(file, "utf8"), "preserved\n");
};
let cleanupCases = 0;
let modeCases = 0;
try {
  const steps = source.split(/^      - /m).slice(1);
  const inlinePython = value => {
    const body = value.match(/python3 -B - <<'PY'\n([\s\S]*?)\n          PY/);
    assert.ok(body, "actual inline Python must be present");
    return body[1].replace(/^          /gm, "");
  };
  const actualGuard = inlinePython(steps[0]);
  const actualExercise = steps.find(value => value.startsWith("name: Exercise the queue with an isolated platform\n"));
  const actualMetadata = inlinePython(actualExercise);
  const python = (body, values) => spawnSync("python3", ["-B", "-c", body], { cwd: area, env: { PATH: process.env.PATH, ...values }, encoding: "utf8" });
  const condition = (expression, exercise, diagnostic, ready, outcome) => {
    if (expression === "${{ !inputs.exercise && !inputs.normal_diagnostic }}") return !exercise && !diagnostic;
    if (expression === selected) return exercise || diagnostic || ready;
    if (expression === isolated) return exercise || diagnostic;
    if (expression === queueCondition) return ready && !exercise && !diagnostic;
    if (expression === "always() && " + guarded + " && (" + isolated + ")") return outcome === "success" && (exercise || diagnostic);
    if (expression === "always() && " + guarded + " && (" + selected + ")") return outcome === "success" && (exercise || diagnostic || ready);
    throw Error("unknown verification condition");
  };
  const ifValue = name => steps.find(value => value.startsWith(name + "\n")).match(/^        if: (.*)$/m)[1];
  for (const exercise of [false, true]) for (const diagnostic of [false, true]) {
    const result = python(actualGuard, { STUDIO_EXERCISE: String(exercise), STUDIO_NORMAL_DIAGNOSTIC: String(diagnostic) });
    const valid = !(exercise && diagnostic);
    assert.equal(result.status === 0, valid);
    for (const ready of [false, true]) {
      const outcome = valid ? "success" : "failure";
      assert.equal(valid && condition(ifValue("name: Check for queued work"), exercise, diagnostic, ready, outcome), valid && !exercise && !diagnostic);
      assert.equal(valid && condition(ifValue("uses: actions/checkout@v4"), exercise, diagnostic, ready, outcome), valid && (exercise || diagnostic || ready));
      assert.equal(valid && condition(ifValue("name: Exercise the queue with an isolated platform"), exercise, diagnostic, ready, outcome), valid && (exercise || diagnostic));
      assert.equal(valid && condition(ifValue("name: Verify sealed submissions"), exercise, diagnostic, ready, outcome), valid && ready && !exercise && !diagnostic);
      assert.equal(condition(ifValue("name: Preserve isolated acceptance evidence"), exercise, diagnostic, ready, outcome), valid && (exercise || diagnostic));
      assert.equal(condition(ifValue("name: Remove disposable files"), exercise, diagnostic, ready, outcome), valid && (exercise || diagnostic || ready));
    }
    modeCases++;
  }
  assert.throws(() => condition("inputs.normal_diagnostic || true", false, true, false, "success"), /unknown verification condition/);
  modeCases++;
  for (const invalid of ["", "True", "0", '"true"', "null", "normal", ".*"]) for (const field of ["STUDIO_EXERCISE", "STUDIO_NORMAL_DIAGNOSTIC"]) {
    const values = { STUDIO_EXERCISE: "false", STUDIO_NORMAL_DIAGNOSTIC: "false", [field]: invalid };
    assert.notEqual(python(actualGuard, values).status, 0);
    modeCases++;
  }
  const actualBranches = actualExercise.match(/timeout --signal=TERM --kill-after=10s 15m bash -e -o pipefail -c '\n([\s\S]*?)\n          ' 2>&1/)[1];
  for (const diagnostic of [false, true]) {
    const run = spawnSync("bash", ["-e", "-o", "pipefail", "-c", "go() { printf '%s\\n' \"$*\"; }\n" + actualBranches], { cwd: area, env: { PATH: process.env.PATH, STUDIO_NORMAL_DIAGNOSTIC: String(diagnostic) }, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    const expectedCommands = (diagnostic ? [diagnosticCommand] : [studioCommand, pipelineCommand]).map(value => value.slice(3).replaceAll('"', ""));
    assert.deepEqual(run.stdout.trim().split("\n"), expectedCommands);
    const latency = join(area, "modes", String(diagnostic), ".local/kakutou/latency");
    const directory = join(latency, "evidence/ci-v1232");
    mkdirSync(directory, { recursive: true });
    writeFileSync(join(directory, "source.txt"), "a".repeat(40) + "\n");
    const values = { STUDIO_NORMAL_DIAGNOSTIC: String(diagnostic), KAKUTOU_LATENCY_ROOT: latency, STUDIO_FLUENCY_GENERATION: "v1232", GITHUB_RUN_ID: "123", GITHUB_RUN_ATTEMPT: "2" };
    const written = python(actualMetadata, values);
    assert.equal(written.status, 0, written.stderr);
    assert.deepEqual(JSON.parse(readFileSync(join(directory, "verification-mode.json"), "utf8")), { version: 1, mode: diagnostic ? "normal-diagnostic" : "exercise", eligible: !diagnostic, source: "a".repeat(40), runID: 123, attempt: 2, expectedFixtures: diagnostic ? ["normal"] : ["normal", "broken-input", "idle-phase", "unstable-response", "trial-disabled", "trial-recovery"], expectedConditions: ["normal", "delayed", "mixed"], expectedRows: 6, positivePerRow: 30, guardsPerRow: 3 });
    rmSync(join(directory, "verification-mode.json"));
    for (const change of [{ STUDIO_NORMAL_DIAGNOSTIC: "normal" }, { GITHUB_RUN_ID: "0" }, { GITHUB_RUN_ATTEMPT: "two" }]) {
      assert.notEqual(python(actualMetadata, { ...values, ...change }).status, 0);
      assert.equal(existsSync(join(directory, "verification-mode.json")), false);
      modeCases++;
    }
    writeFileSync(join(directory, "source.txt"), "unknown\n");
    assert.notEqual(python(actualMetadata, values).status, 0);
    assert.equal(existsSync(join(directory, "verification-mode.json")), false);
    modeCases += 2;
  }
  const item = cleanupFixture("readonly");
  const calls = [];
  assert.equal(statSync(item.module).mode & 0o777, 0o555);
  assert.equal(statSync(join(item.module, "sub/file.go")).mode & 0o777, 0o444);
  const run = cleaner(item, calls);
  const first = cleanupStudio(item.workspace, item.cache, run);
  assert.equal(calls.length, 1);
  for (const target of targets) assert.equal(existsSync(join(item.studio, target)), false);
  preserved(item);
  cleanupCases++;
  first.removed.push("../../../../outside");
  const second = cleanupStudio(item.workspace, item.cache, run);
  assert.equal(calls.length, 2);
  assert.deepEqual(second.removed, targets);
  preserved(item);
  cleanupCases++;
  cleanupStudio(item.workspace, item.cache, run);
  assert.equal(calls.length, 3);
  preserved(item);
  cleanupCases++;
  for (const [name, input] of [
    ["unset", () => undefined],
    ["empty", () => ""],
    ["relative", () => ".local/_common/studio/cache/go-mod"],
    ["outside", (item) => item.outside],
    ["adjacent", (item) => item.workspace + "-sibling/.local/_common/studio/cache/go-mod"],
    ["wrong-inside", (item) => join(item.studio, "cache/other")],
  ]) {
    const item = cleanupFixture(name);
    const calls = [];
    assert.throws(() => cleanupStudio(item.workspace, input(item), cleaner(item, calls)), /studio cleanup/);
    assert.equal(calls.length, 0);
    for (const target of targets) assert.ok(existsSync(join(item.studio, target)));
    preserved(item);
    cleanupCases++;
  }
  for (const relative of [".local", join(".local", "_common"), ".local/_common/studio", ".local/_common/studio/cache", ".local/_common/studio/tmp", ".local/_common/studio/runner", ".local/_common/studio/catalog", ".local/_common/studio/cache/go-mod"]) {
    const item = cleanupFixture("symlink-" + cleanupCases);
    const target = join(item.workspace, relative);
    writableTree(target);
    rmSync(target, { recursive: true });
    symlinkSync(item.outside, target, "dir");
    const calls = [];
    assert.throws(() => cleanupStudio(item.workspace, item.cache, cleaner(item, calls)), /studio cleanup/);
    assert.equal(calls.length, 0);
    assert.equal(readFileSync(join(item.outside, "keep.txt"), "utf8"), "preserved\n");
    assert.ok(lstatSync(target).isSymbolicLink());
    cleanupCases++;
  }
  for (const relative of ["cache/go-mod", "runner"]) {
    const item = cleanupFixture("file-" + cleanupCases);
    const target = join(item.studio, relative);
    writableTree(target);
    rmSync(target, { recursive: true });
    writeFileSync(target, "not a directory\n");
    const calls = [];
    assert.throws(() => cleanupStudio(item.workspace, item.cache, cleaner(item, calls)), /studio cleanup/);
    assert.equal(calls.length, 0);
    assert.equal(readFileSync(target, "utf8"), "not a directory\n");
    preserved(item);
    cleanupCases++;
  }
  for (const failure of [{ status: 2 }, { error: new Error("missing Go executable") }]) {
    const item = cleanupFixture("go-failure-" + cleanupCases);
    let calls = 0;
    assert.throws(() => cleanupStudio(item.workspace, item.cache, () => { calls++; return failure; }));
    assert.equal(calls, 1);
    for (const target of targets) assert.ok(existsSync(join(item.studio, target)));
    preserved(item);
    cleanupCases++;
  }
  const denied = cleanupFixture("remove-failure");
  chmodSync(join(denied.studio, "runner"), 0o555);
  const deniedCalls = [];
  assert.throws(() => cleanupStudio(denied.workspace, denied.cache, cleaner(denied, deniedCalls)));
  assert.equal(deniedCalls.length, 1);
  assert.ok(existsSync(join(denied.studio, "catalog")));
  preserved(denied);
  cleanupCases++;
} finally {
  writableTree(area);
  rmSync(area, { recursive: true, force: true });
}
const renderSource = readFileSync(join(root, "sdk/studio/tests/render-sync.mjs"), "utf8");
const workspaceStart = renderSource.indexOf("function browserWorkspace(");
assert.notEqual(workspaceStart, -1, "render-sync requires a controlled browser workspace");
const workspaceSource = renderSource.slice(workspaceStart, renderSource.indexOf("\nconst run =", workspaceStart));
const browserWorkspace = runInNewContext(workspaceSource + ";browserWorkspace;", { assert, realpathSync, relative, isAbsolute, sep });
const browserArea = mkdtempSync(join(task, "tmp/render-sync-path-"));
let browserCases = 0;
try {
  const workspace = join(browserArea, ...Array.from({ length: 5 }, (_, index) => "physical-long-workspace-" + index));
  const directory = join(workspace, ".local/kakutou/latency/tmp/render-sync");
  const outside = join(browserArea, "outside");
  const adjacent = workspace + "-other";
  for (const folder of [directory, outside, adjacent]) mkdirSync(folder, { recursive: true });
  const temporaryBefore = process.env.TMPDIR;
  const actual = browserWorkspace(directory, workspace);
  assert.equal(actual.cwd, realpathSync(directory));
  assert.ok(Buffer.byteLength(actual.cwd) > 200);
  assert.equal(process.env.TMPDIR, temporaryBefore);
  browserCases++;
  const alias = join(browserArea, "alias");
  symlinkSync(workspace, alias, "dir");
  const aliased = browserWorkspace(join(alias, ".local/kakutou/latency/tmp/render-sync"), alias);
  assert.equal(aliased.cwd, actual.cwd);
  browserCases++;
  for (const escaped of [outside, adjacent]) {
    assert.throws(() => browserWorkspace(escaped, workspace), /render-sync browser workspace/);
    browserCases++;
  }
  const escapedAlias = join(workspace, "escape");
  symlinkSync(outside, escapedAlias, "dir");
  assert.throws(() => browserWorkspace(escapedAlias, workspace), /render-sync browser workspace/);
  browserCases++;
  const originalChecker = readFileSync(join(root, "sdk/studio/build/check.mjs"), "utf8");
  const checkerStart = renderSource.indexOf("  const checker = readFileSync(");
  const checkerEnd = renderSource.indexOf('  writeFileSync(join(area, "check.mjs"), checker);', checkerStart);
  assert.ok(checkerStart > 0 && checkerEnd > checkerStart);
  const chrome = join(workspace, "bin/chrome");
  const playwright = join(workspace, "node_modules/playwright-core/index.mjs");
  const checker = runInNewContext(renderSource.slice(checkerStart, checkerEnd) + ";checker;", {
    readFileSync(file) { assert.equal(file, join(workspace, "sdk/studio/build/check.mjs")); return originalChecker; },
    join, root: workspace, pathToFileURL, playwright, chrome, area: directory,
  });
  const launch = /chromium\.launch\((\{[\s\S]*?\n\})\);/;
  const parent = { TMPDIR: directory, GOTMPDIR: join(directory, "go"), SAFE_VALUE: "unchanged" };
  const options = runInNewContext("(" + checker.match(launch)[1] + ")", { process: { env: parent } });
  const originalOptions = runInNewContext("(" + originalChecker.match(launch)[1] + ")", {});
  assert.deepEqual(Array.from(options.args), Array.from(originalOptions.args));
  assert.equal(options.headless, originalOptions.headless);
  assert.equal(options.executablePath, chrome);
  assert.equal(options.env.TMPDIR, ".");
  assert.equal(options.env.GOTMPDIR, parent.GOTMPDIR);
  assert.equal(options.env.SAFE_VALUE, "unchanged");
  assert.equal(parent.TMPDIR, directory);
  assert.ok(checker.includes(pathToFileURL(playwright).href));
  for (const file of ["probe.json", "frame.html"]) assert.ok(checker.includes(join(directory, file)));
  assert.match(renderSource, /cwd:\s*browserRun\.cwd/);
  browserCases++;
} finally {
  rmSync(browserArea, { recursive: true, force: true });
}
console.log(
  JSON.stringify({
    passed: true,
    checks: 1 + forbidden.length + replacements.length + 10,
    cleanupCases,
    browserCases,
    modeCases,
  }),
);
