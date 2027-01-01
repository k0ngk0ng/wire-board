import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";

const selected = "inputs.exercise || steps.gate.outputs.ready == 'true'";
const generation = "v${{ github.run_id }}${{ github.run_attempt }}";
const fixture = ".local/kakutou/latency/tmp/fluency-fixtures/" + generation;
const evidence = ".local/kakutou/latency/evidence/ci-" + generation;
const studioCommand =
  'go test -json -p=1 -count=1 -timeout=15m -run "^(TestStudioFluencyCompileFixtures|TestStudioFluencyRunnerE2E|TestFluencyE2E.*)$" ./internal/studio';
const pipelineCommand =
  'go test -json -p=1 -count=1 -timeout=15m -run "^TestStudioPipeline$" ./internal/server';
const deadline =
  "timeout --signal=TERM --kill-after=10s 15m bash -e -o pipefail -c '";
const sequence =
  deadline +
  "\n            " +
  studioCommand +
  "\n            " +
  pipelineCommand +
  '\n          \' 2>&1 | tee "$evidence/go-test.jsonl"';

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
  if (
    !gate.includes("if: ${{ !inputs.exercise }}") ||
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
      "if: steps.gate.outputs.ready == 'true' && !inputs.exercise",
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
    "if: inputs.exercise",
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
    sequence,
  ])
    if (!exercise.includes(key)) return false;
  if ((exercise.match(/\bgo test\b/g) ?? []).length !== 2) return false;
  for (const key of [
    "if: always() && inputs.exercise",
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
  if (
    !cleanup.includes("if: always() && (" + selected + ")") ||
    !cleanup.includes(
      ".local/_common/studio/tmp .local/_common/studio/runner .local/_common/studio/cache",
    )
  )
    return false;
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
  ["if: ${{ !inputs.exercise }}", "if: always()"],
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
    studioCommand + "\n            " + pipelineCommand,
    pipelineCommand + "\n            " + studioCommand,
  ],
  [
    studioCommand + "\n            " + pipelineCommand,
    studioCommand.replace(
      " ./internal/studio",
      " ./internal/studio ./internal/server",
    ),
  ],
  [pipelineCommand, pipelineCommand + "\n            " + pipelineCommand],
  ["set -o pipefail", ""],
  ['2>&1 | tee "$evidence/go-test.jsonl"', ">/dev/null 2>&1"],
  ["if: always() && inputs.exercise", "if: success() && inputs.exercise"],
  ["include-hidden-files: true", "include-hidden-files: false"],
  [fixture + "/", ".local/_common/studio/"],
  ["retention-days: 7", "retention-days: 1"],
  [
    "if: steps.gate.outputs.ready == 'true' && !inputs.exercise",
    "if: inputs.exercise",
  ],
];
for (const [before, after] of replacements) {
  assert.ok(source.includes(before), before);
  assert.ok(!policy(source.replace(before, after)), before);
}
for (const injected of [
  "      - name: Export production token\n        env:\n          STUDIO_ACTIONS_TOKEN: ${{ secrets.STUDIO_ACTIONS_TOKEN }}\n",
  "      - name: Extra upload\n        uses: actions/upload-artifact@v4\n",
  "      - name: Consume production queue\n        run: worker --queue\n",
])
  assert.ok(!policy(source + injected));
console.log(
  JSON.stringify({
    passed: true,
    checks: 1 + forbidden.length + replacements.length + 3,
  }),
);
