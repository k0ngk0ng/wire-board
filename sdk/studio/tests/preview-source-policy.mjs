import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { check } from "../../../desktop/scripts/lint.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const task =
  process.env.KAKUTOU_LATENCY_ROOT ?? join(root, ".local/kakutou/latency");
assert.ok(resolve(task).endsWith("/.local/kakutou/latency"));
const cases = [
  ["sdk/studio/native/Preview.swift", "func restorePreview() {}", true],
  ["sdk/studio/native/Preview.swift", "func Restore_preview() {}", false],
  [
    "sdk/studio/native/Preview.swift",
    "// forbidden\nfunc restorePreview() {}",
    false,
  ],
  ["sdk/studio/native/Preview.swift", "let child = Process()", false],
  ["sdk/studio/native/Preview.cs", "void RestorePreview() {}", true],
  ["sdk/studio/native/Preview.cs", "void restore_preview() {}", false],
  [
    "sdk/studio/native/Preview.cs",
    "// forbidden\nvoid RestorePreview() {}",
    false,
  ],
  ["sdk/studio/native/Preview.cs", "UseShellExecute = true", false],
  ["sdk/studio/native/preview.swift", "func restorePreview() {}", false],
  ["sdk/studio/native/preview.cs", "void RestorePreview() {}", false],
  ["sdk/studio/native/stage.js", "const pendingSync = null", true],
  ["sdk/studio/native/stage.js", "const pending_sync = null", false],
  ["sdk/studio/native/stage.js", "fetch('/api/rooms/test/sync')", false],
  ["sdk/studio/native/stage.js", "eval('1')", false],
];
const examples = cases.map(([file, source, expected]) => {
  const issues = check(file, source);
  assert.equal(!issues.length, expected, `${file}: ${issues}`);
  return { file, expected, issues, passed: expected === !issues.length };
});
const files = [];
for (const file of [
  "sdk/studio/native/Preview.swift",
  "sdk/studio/native/Preview.cs",
  "sdk/studio/native/stage.js",
]) {
  const issues = check(file, await readFile(join(root, file), "utf8"));
  assert.deepEqual(issues, [], file);
  files.push({ file, issues, passed: !issues.length });
}
const output = join(task, "evidence/browser-frame");
await mkdir(output, { recursive: true });
await writeFile(
  join(output, "native-source-policy.json"),
  JSON.stringify({ passed: true, files, examples }, null, 2) + "\n",
);
process.stdout.write(
  JSON.stringify({
    passed: true,
    files: files.length,
    examples: examples.length,
  }) + "\n",
);
