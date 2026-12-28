import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
const [dir, platform] = process.argv.slice(2);
const raw = await readFile(join(dir, "review.json"), "utf8");
const report = JSON.parse(raw);
assert.equal(report.platform, platform);
assert.equal(report.status, process.argv[4] || "pending");
assert.equal(report.doubleSubmit, false);
assert.equal(report.loggedOut, true);
assert.equal(report.switched, true);
assert.ok(report.stages >= 5);
assert.equal(report.cover, true);
assert.match(report.digest, /^[a-f0-9]{64}$/);
assert.doesNotMatch(raw, /password|wb_session|token/i);
for (const shot of [
  "review-login",
  "review-confirm",
  "review-progress",
  "review-pending",
]) {
  const data = await readFile(join(dir, shot + ".png"));
  assert.equal(data.toString("ascii", 1, 4), "PNG");
  assert.ok(data.length > 9500);
}
console.log(JSON.stringify(report));
