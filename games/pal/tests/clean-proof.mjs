import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPairSync, sign } from "node:crypto";
import {
  sealMessage,
  validateProof,
  verifyNote,
} from "../build/clean-proof.mjs";

const sha = "a".repeat(40),
  digest = "b".repeat(64);
const expected = {
  sha,
  plan: digest,
  originals: 104,
  authority: digest,
  resource: digest,
  publication: digest,
  core: digest,
  tests: ["TestOne", "TestTwo", "native-browser"],
};
const sample = {
  ...expected,
  elapsedMS: 1800000,
  passed: true,
  logSHA256: digest,
  sourceCoreSHA256: digest,
};

test("签名绑定提交和完整验证结果", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const ticket = {
    proof: sample,
    signature: sign(null, sealMessage(sample), privateKey).toString("base64"),
  };
  assert.deepEqual(verifyNote(ticket, expected, publicKey), sample);
  for (const patch of [
    { sha: "c".repeat(40) },
    { plan: "d".repeat(64) },
    { publication: "e".repeat(64) },
    { originals: 103 },
    { elapsedMS: 1800001 },
    { elapsedMS: 0 },
    { passed: false },
    { tests: ["TestOne", "TestTwo"] },
    { tests: ["TestOne", "TestOne", "native-browser"] },
    { logSHA256: null },
    { resource: "c".repeat(64) },
    { sourceCoreSHA256: "" },
    { extra: "private" },
  ]) {
    assert.throws(() => validateProof({ ...sample, ...patch }, expected));
  }
  assert.throws(() =>
    verifyNote(
      { ...ticket, proof: { ...sample, elapsedMS: 1 } },
      expected,
      publicKey,
    ),
  );
  assert.throws(() =>
    verifyNote(ticket, { ...expected, sha: "b".repeat(40) }, publicKey),
  );
  assert.throws(() =>
    verifyNote(ticket, expected, generateKeyPairSync("ed25519").publicKey),
  );
  assert.throws(() => verifyNote({}, expected, publicKey));
});
