import assert from "node:assert/strict";
import {
  verifyGameVersion,
  planGameUpdate,
  checkSubmission,
} from "../../sdk/game-version.ts";
import { writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
const sample = {
  gameId: "testgame",
  version: "1.2.3",
  revision: "a".repeat(64),
  api: 1,
  protocol: 1,
  saveSchema: 1,
  readableSaves: [1],
};
const fail = (fn, id) => assert.throws(fn, (error) => error.code === id);
const next = { ...sample, version: "1.3.0", revision: "b".repeat(64) };
assert.equal(checkSubmission(undefined, sample), "new");
assert.equal(checkSubmission(sample, { ...sample }), "reuse");
assert.equal(checkSubmission(sample, next), "update");
fail(
  () => checkSubmission(sample, { ...next, version: sample.version }),
  "VERSION_CONFLICT",
);
fail(() => checkSubmission(next, sample), "VERSION_DOWNGRADE");
fail(() => checkSubmission(sample, { ...next, gameId: "other" }), "GAME_ID");
fail(
  () => checkSubmission(sample, { ...next, saveSchema: 2, readableSaves: [2] }),
  "SAVE_COMPATIBILITY",
);
assert.equal(
  checkSubmission(sample, { ...next, saveSchema: 2, readableSaves: [1, 2] }),
  "update",
);
for (const version of ["v2", "1.0", "00.0.1", "-1.0.0", "1.0.0+abc", "1.2.3.4"])
  fail(() => verifyGameVersion({ ...sample, version }), "VERSION_FORMAT");
fail(() => verifyGameVersion({ ...sample, api: 2 }), "HOST_API");
fail(() => verifyGameVersion({ ...sample, protocol: 2 }), "SYNC_PROTOCOL");
fail(
  () => verifyGameVersion({ ...sample, revision: "bad" }),
  "CONTENT_REVISION",
);
const one = {
  path: "/game/a",
  bytes: 4,
  sha256: "a".repeat(64),
  mime: "text/plain",
  encoding: "",
};
const two = { ...one, path: "/game/b", sha256: "b".repeat(64) };
const changed = { ...two, sha256: "c".repeat(64) };
assert.deepEqual(planGameUpdate([one, two], [two, one]).missing, []);
assert.equal(planGameUpdate([one], [{ ...one, path: "/renamed" }]).bytes, 0);
assert.equal(
  planGameUpdate([one], [{ ...one, mime: "application/json" }]).bytes,
  4,
);
assert.equal(planGameUpdate([one], [{ ...one, encoding: "gzip" }]).bytes, 4);
assert.deepEqual(planGameUpdate([one, two], [one, changed]).missing, [changed]);
assert.equal(planGameUpdate([], [one, { ...one, path: "/alias" }]).bytes, 4);
fail(
  () => planGameUpdate([], [one, { ...two, path: one.path }]),
  "OBJECT_PATH",
);
fail(() => planGameUpdate([], [{ ...one, path: "/game/../b" }]), "OBJECT_PATH");
fail(() => planGameUpdate([], [{ ...one, bytes: -1 }]), "OBJECT_METADATA");
const out = fileURLToPath(
  new URL("../../.local/_common/desktop-client/reports/", import.meta.url),
);
await mkdir(out, { recursive: true });
await writeFile(
  out + "sdk.json",
  JSON.stringify({
    passed: true,
    version: sample.version,
    next: next.version,
    unchangedBytes: 0,
    changedBytes: 4,
  }) + "\n",
);
