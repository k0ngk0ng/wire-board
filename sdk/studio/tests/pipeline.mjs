import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
const policy = (text) => {
  for (const key of [
    "workflow_dispatch:",
    "schedule:",
    "runs-on: ubuntu-24.04",
    "contents: read",
    "persist-credentials: false",
    "cache: false",
    "STUDIO_ACTIONS_TOKEN",
    "refs/heads/main",
    "timeout-minutes: 30",
    "PUBLIC_ORIGIN",
    "TestStudioPipeline",
  ])
    if (!text.includes(key)) return false;
  return !/pull_request|self-hosted|upload-artifact|actions\/cache|secrets\.(?!STUDIO_ACTIONS_TOKEN)|write-all|write:|contents: write|set -x|--privileged|continue-on-error/.test(
    text,
  );
};
const source = await readFile(".github/workflows/studio-verify.yml", "utf8");
assert.ok(policy(source));
for (const pattern of [
  "pull_request",
  "self-hosted",
  "actions/upload-artifact",
  "secrets.STUDIO_TOKEN",
  "set -x",
  "--privileged",
  "contents: write",
  "actions/cache",
])
  assert.ok(!policy(source + "\n" + pattern));
for (const field of [
  "refs/heads/main",
  "cache: false",
  "persist-credentials: false",
])
  assert.ok(!policy(source.replaceAll(field, "")));
console.log(JSON.stringify({ passed: true, checks: 12 }));
