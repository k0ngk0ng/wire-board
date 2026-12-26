import assert from "node:assert/strict";
import { createHash, createPublicKey, sign, verify } from "node:crypto";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const publicKey = createPublicKey({
  key: Buffer.from(
    "MCowBQYDK2VwAyEAhlFGCAk2AQ6rfmrbxIw+fD4vN3wzWJ32VcIYnvZv7gk=",
    "base64",
  ),
  format: "der",
  type: "spki",
});
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const git = (...args) =>
  execFileSync("git", args, {
    cwd: root,
    encoding: "utf8",
    maxBuffer: 131072,
  }).trim();
const browser = [
  "local-native-e2e",
  "local-simulation-e2e",
  "field-correction.test",
];

export function sealMessage(proof) {
  return Buffer.from("wire-board/pal/clean-v1\n" + JSON.stringify(proof));
}

export function validateProof(proof, expected) {
  const { elapsedMS, passed, logSHA256, sourceCoreSHA256, ...binding } = proof;
  assert.deepEqual(binding, expected);
  assert.equal(passed, true);
  assert.ok(
    Number.isSafeInteger(elapsedMS) && elapsedMS > 0 && elapsedMS <= 1800000,
  );
  assert.match(logSHA256, /^[0-9a-f]{64}$/);
  assert.match(sourceCoreSHA256, /^[0-9a-f]{64}$/);
  return proof;
}

export function verifyNote(ticket, expected, key) {
  assert.deepEqual(Object.keys(ticket).sort(), ["proof", "signature"]);
  assert.ok(
    verify(
      null,
      sealMessage(ticket.proof),
      key,
      Buffer.from(ticket.signature, "base64"),
    ),
  );
  return validateProof(ticket.proof, expected);
}

function specification(sha, base) {
  const plan = JSON.parse(
    execFileSync("python3", ["-B", "games/pal/build/check-ci.py", "--plan"], {
      cwd: base,
      encoding: "utf8",
    }),
  );
  const assets = join(base, "games/pal/assets");
  const authority = read(join(assets, "authority-release.json"));
  const source = readFileSync(join(assets, "source-manifest.json"));
  assert.equal(sha256(source), authority.sourceManifestSHA256);
  const catalog = read(join(assets, "server-release.json"));
  const publication = catalog.catalogs[catalog.current];
  assert.equal(publication.cdnVerified, true);
  assert.equal(
    publication.files["authority.zip"].sha256,
    authority.archiveSHA256,
  );
  const cases = plan.checks.flatMap((group) =>
    group.tests.map((name) => group.package + "/" + name),
  );
  return {
    sha,
    plan: sha256(JSON.stringify(plan)),
    originals: plan.preparedOriginalCount,
    authority: authority.archiveSHA256,
    resource: authority.resourceID,
    publication: catalog.current,
    core: publication.currentCore,
    tests: [...cases, ...browser].sort(),
  };
}

function attest(base, sha, elapsedMS) {
  const expected = specification(sha, base);
  const ci = join(base, ".local/pal/ci");
  const report = read(join(ci, "result.json"));
  const download = read(join(base, ".local/pal/verification/download.json"));
  assert.equal(download.passed, true);
  assert.equal(download.results.length, expected.originals);
  assert.ok(download.results.every((file) => file.cached && file.verified));
  const tests = report.checks.flatMap((check) => {
    const native = check.package === "browser-native";
    const labels = native ? Object.keys(check.passed) : check.passed;
    const label = native
      ? labels[0]
      : check.package === "./internal/server"
        ? "platform-http"
        : check.package.split("/").at(-1);
    if (native) assert.deepEqual(check.passed, { [label]: "pass" });
    assert.equal(
      check.logSHA256,
      sha256(readFileSync(join(ci, label + ".log"))),
    );
    return native ? labels : labels.map((name) => check.package + "/" + name);
  });
  const runtime = report.productionBundle;
  assert.equal(runtime.passed, true);
  assert.equal(runtime.identity.profile, "original-98");
  assert.equal(runtime.identity.buildID, expected.core);
  assert.equal(runtime.identity.purpose, "campaign");
  assert.equal(
    report.sourceManifestSHA256,
    sha256(readFileSync(join(base, "games/pal/assets/source-manifest.json"))),
  );
  const proof = validateProof(
    {
      ...expected,
      authority: report.authoritySHA256,
      resource: runtime.identity.resourceID,
      publication: report.serverPublicationID,
      core: report.nativeSHA256,
      tests: tests.sort(),
      elapsedMS,
      passed: report.passed,
      logSHA256: sha256(readFileSync(join(ci, "result.json"))),
      sourceCoreSHA256: report.sourceCoreSHA256,
    },
    expected,
  );
  const secret = readFileSync(join(root, ".local/pal/signing/ci-ed25519.pem"));
  const ticket = {
    proof,
    signature: sign(null, sealMessage(proof), secret).toString("base64"),
  };
  verifyNote(ticket, expected, publicKey);
  const output = join(root, ".local/pal/verification/clean", sha);
  mkdirSync(output, { recursive: true });
  writeFileSync(join(output, "proof.json"), JSON.stringify(ticket) + "\n", {
    flag: "wx",
  });
}

function verifyCommit(sha) {
  if (process.env.GITHUB_ACTIONS === "true") {
    assert.equal(sha, process.env.GITHUB_SHA);
    execFileSync(
      "git",
      [
        "fetch",
        "--no-tags",
        "origin",
        "refs/notes/pal-clean:refs/notes/pal-clean",
      ],
      { cwd: root, timeout: 90000 },
    );
  }
  const signed = JSON.parse(git("notes", "--ref=pal-clean", "show", sha));
  const proof = verifyNote(signed, specification(sha, root), publicKey);
  const dir = join(root, ".local/pal/ci");
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "verified-source.json"),
    JSON.stringify(signed, null, 2) + "\n",
  );
  console.log(
    JSON.stringify({
      passed: true,
      sha,
      tests: proof.tests.length,
      verifiedLocalProof: proof.logSHA256,
    }),
  );
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const sha = git("rev-parse", "HEAD");
  if (process.argv[2] === "verify") verifyCommit(sha);
  else if (
    process.argv[2] === "attest" &&
    process.env.GITHUB_ACTIONS !== "true" &&
    sha === process.argv[3]
  ) {
    const base = resolve(process.argv[4]);
    assert.ok(base.startsWith(join(root, ".local/pal/tmp/clean-")));
    attest(base, sha, Number(process.argv[5]));
  } else throw Error("Invalid clean verification command");
}
