import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { inspectSources } from "./source-policy.mjs";
import {
  chromeArguments,
  chromeTarget,
  checkProtection,
  checkPolicies,
  checkDownload,
  checkBrowserIdentity,
  validateOrigins,
  chromeExited,
  downloadEvidence,
  checkOfficialPage,
  releaseOutputPath,
  parseCollectorArguments,
  chromeDownloadPlan,
  checkDownloadSource,
} from "./chrome-release.mjs";

const hash = "a".repeat(64);
const other = "b".repeat(64);
const signature = Buffer.alloc(64, 7).toString("base64");
const packageKey = Buffer.alloc(44, 4).toString("base64");
const apps = {
  version: "0.10.0",
  platforms: {
    "macos-aarch64": { version: "0.10.0", bytes: 1200, sha256: hash, signature },
    "windows-x86_64": { version: "0.10.0", bytes: 1300, sha256: other, signature },
  },
};
const installers = {
  packageKey,
  apps: {
    studio: {
      file: "Joyverse-Studio-0.10.0-macos-aarch64.dmg",
      platform: "macos-aarch64",
      version: "0.10.0",
      source: hash,
      bytes: 1400,
      sha256: other,
      signature,
    },
  },
};
const clone = (x) => structuredClone(x);
const origins = { origin: "https://site.example.invalid", cdn: "https://cdn.example.invalid" };
const policyNames = [
  "DownloadRestrictions",
  "SafeBrowsingEnabled",
  "SafeBrowsingProtectionLevel",
  "SafeBrowsingAllowlistDomains",
  "ExemptDomainFileTypePairsFromFileTypeDownloadWarnings",
];
const policies = {
  rows: 590,
  related: Object.fromEntries(policyNames.map((name) => [name, { notSet: true }])),
};

test("Mac verifies the installer while Windows verifies the signed native ZIP", () => {
  const mac = chromeTarget("darwin", "arm64", apps, installers, packageKey);
  assert.equal(mac.file, installers.apps.studio.file);
  assert.equal(mac.extension, ".dmg");
  assert.equal(mac.bytes, 1400);
  const win = chromeTarget("win32", "x64", apps, installers, packageKey);
  assert.equal(win.file, "Joyverse-Studio-0.10.0-windows-x86_64.zip");
  assert.equal(win.bytes, 1300);
  assert.equal(win.extension, ".zip");
});

test("wrong platforms, mixed release identities and malformed manifests reject", () => {
  for (const [os, arch] of [["linux", "x64"], ["darwin", "x64"], ["win32", "arm64"]])
    assert.throws(() => chromeTarget(os, arch, apps, installers, packageKey));
  for (const mutate of [
    (a) => { a.version = "0.9.1"; },
    (a) => { a.platforms["windows-x86_64"].version = "0.9.1"; },
    (a) => { a.platforms["windows-x86_64"].sha256 = "unknown"; },
    (a) => { a.platforms["windows-x86_64"].bytes = 1.5; },
    (a) => { a.platforms["windows-x86_64"].bytes = (128 << 20) + 1; },
    (a) => { a.platforms["windows-x86_64"].signature = "invalid"; },
  ]) {
    const a = clone(apps);
    mutate(a);
    assert.throws(() => chromeTarget("win32", "x64", a, installers, packageKey));
  }
  for (const mutate of [
    (i) => { i.packageKey = "different"; },
    (i) => { i.apps.studio.source = other; },
    (i) => { i.apps.studio.file = "Joyverse-Studio-0.10.0-macos-aarch64.zip"; },
    (i) => { i.apps.studio.version = "0.9.1"; },
  ]) {
    const i = clone(installers);
    mutate(i);
    assert.throws(() => chromeTarget("darwin", "arm64", apps, i, packageKey));
  }
  const a = clone(apps), i = clone(installers);
  a.platforms["macos-aarch64"].sha256 = "invalid-source";
  i.apps.studio.source = "invalid-source";
  assert.throws(() => chromeTarget("darwin", "arm64", a, i, packageKey));
});

test("origin configuration admits only HTTPS origins without paths or credentials", () => {
  assert.deepEqual(validateOrigins("https://site.example.invalid", "https://cdn.example.invalid"), {
    origin: "https://site.example.invalid", cdn: "https://cdn.example.invalid",
  });
  for (const origin of ["http://site.example.invalid", "https://site.example.invalid/", "https://user:pass@site.example.invalid", "https://site.example.invalid/path", "https://site.example.invalid?secret=1"])
    assert.throws(() => validateOrigins(origin, "https://cdn.example.invalid"));
});

test("native Chrome launch retains background protection and default download handling", () => {
  const args = chromeArguments(resolve(".local/kakutou/latency/tmp/chrome-test/profile"), resolve(".local/kakutou/latency/tmp/chrome-test/cache"));
  assert.ok(args.includes("--remote-debugging-address=127.0.0.1"));
  assert.ok(args.includes("--remote-debugging-port=0"));
  assert.ok(args.every((x) => !/disable|allow|headless|automation|safe-browsing|safebrowsing|no-sandbox/i.test(x)));
  const source = readFileSync(new URL("./chrome-release.mjs", import.meta.url), "utf8");
  assert.doesNotMatch(source, /Browser\.setDownloadBehavior|Page\.setDownloadBehavior|acceptDownloads|chromium\.launch|launchPersistentContext/);
});

test("actual UI and generated preference must both establish standard protection", () => {
  assert.equal(checkProtection({ standard: true, enhanced: false, disabled: false, value: 1 }), true);
  for (const value of [null, {}, { standard: true }, { standard: false, enhanced: true, disabled: false, value: 2 }, { standard: true, enhanced: false, disabled: false, value: 0 }, { standard: true, enhanced: true, disabled: false, value: 1 }])
    assert.throws(() => checkProtection(value));
});

test("loaded policy table and explicitly unset relevant rows are required", () => {
  assert.equal(checkPolicies(policies), true);
  for (const value of [null, { rows: 0, related: {} }, { rows: 590, related: {} }])
    assert.throws(() => checkPolicies(value));
  const overridden = clone(policies);
  overridden.related.SafeBrowsingProtectionLevel = { notSet: false };
  assert.throws(() => checkPolicies(overridden));
});

test("browser UI completion, safety and native final filename all establish a save", () => {
  const target = chromeTarget("darwin", "arm64", apps, installers, packageKey);
  const record = { state: "COMPLETE", dangerType: "NOT_DANGEROUS", fileName: target.file, isDangerous: false, isInsecure: false };
  assert.equal(checkDownload(record, [target.file], target), target.file);
  for (const mutate of [
    (r) => { r.state = "IN_PROGRESS"; },
    (r) => { r.state = "DANGEROUS"; },
    (r) => { r.dangerType = "UNCOMMON_CONTENT"; },
    (r) => { r.dangerType = 0; },
    (r) => { r.isDangerous = true; },
    (r) => { r.isInsecure = true; },
    (r) => { r.fileName = "archive.zip"; },
    (r) => { r.fileName = "unrelated.dmg"; },
  ]) {
    const r = clone(record);
    mutate(r);
    assert.throws(() => checkDownload(r, [r.fileName], target));
  }
  assert.throws(() => checkDownload(record, [target.file + ".crdownload"], target));
  assert.throws(() => checkDownload(record, [target.file, "unrelated.zip"], target));
  assert.throws(() => checkDownload(null, [], target));
  assert.equal(checkDownload({ ...record, fileName: target.sha256 + target.extension }, [target.sha256 + target.extension], target), target.sha256 + target.extension);
});

test("official stable browser native signatures and product identity are mandatory", () => {
  assert.equal(checkBrowserIdentity("darwin", { valid: true, identifier: "com.google.Chrome", team: "EQHXZ8M8AV" }, "Chrome/159.0.8154.113"), true);
  assert.equal(checkBrowserIdentity("win32", { valid: true, signer: "CN=Google LLC, O=Google LLC, C=US", stableChannel: true }, "Chrome/159.0.8154.113"), true);
  for (const [os, native, product] of [
    ["darwin", { valid: true, identifier: "org.chromium.Chromium", team: "EQHXZ8M8AV" }, "Chrome/159.0.8154.113"],
    ["darwin", { valid: false, identifier: "com.google.Chrome", team: "EQHXZ8M8AV" }, "Chrome/159.0.8154.113"],
    ["win32", { valid: true, signer: "CN=Unknown Company" }, "Chrome/159.0.8154.113"],
    ["win32", { valid: true, signer: "CN=Google LLC" }, "HeadlessChrome/159.0.8154.113"],
    ["win32", { valid: true, signer: "CN=Google LLC", stableChannel: false }, "Chrome/159.0.8154.113"],
  ]) assert.throws(() => checkBrowserIdentity(os, native, product));
});

test("the actual official frame and its redirect history determine the initiator origin", () => {
  assert.equal(checkOfficialPage("https://site.example.invalid/#sdk", "https://site.example.invalid", false), true);
  assert.throws(() => checkOfficialPage("https://other.example.invalid/#sdk", "https://site.example.invalid", false));
  assert.throws(() => checkOfficialPage("https://site.example.invalid/#sdk", "https://site.example.invalid", true));
});

test("signed final CDN objects can be checked before the official page changes version", () => {
  for (const [os, arch] of [["darwin", "arm64"], ["win32", "x64"]]) {
    const target = chromeTarget(os, arch, apps, installers, packageKey);
    const direct = chromeDownloadPlan("cdn", origins, target);
    assert.equal(direct.sourceMode, "cdn");
    assert.equal(direct.startURL, origins.cdn + "/bga/_common/" + target.sha256 + target.extension);
    assert.equal(direct.finalURL, direct.startURL);
    const website = chromeDownloadPlan("website", origins, target);
    assert.equal(website.startURL, origins.origin + "/#sdk");
    assert.equal(website.finalURL, direct.finalURL);
    assert.throws(() => chromeDownloadPlan("github", origins, target));
  }
});

test("native download sources must match the selected official acquisition route", () => {
  const mac = chromeTarget("darwin", "arm64", apps, installers, packageKey);
  const win = chromeTarget("win32", "x64", apps, installers, packageKey);
  const macDirect = chromeDownloadPlan("cdn", origins, mac);
  assert.equal(checkDownloadSource(macDirect.finalURL, macDirect, origins, mac), true);
  assert.equal(checkDownloadSource(macDirect.finalURL, chromeDownloadPlan("website", origins, mac), origins, mac), true);
  assert.equal(checkDownloadSource("blob:https://site.example.invalid/isolated", chromeDownloadPlan("website", origins, win), origins, win), true);
  for (const actual of [null, "https://other.example.invalid/package.dmg", "blob:https://site.example.invalid/isolated", origins.cdn + "/different.dmg"])
    assert.throws(() => checkDownloadSource(actual, macDirect, origins, mac));
  assert.throws(() => checkDownloadSource("blob:https://other.example.invalid/isolated", chromeDownloadPlan("website", origins, win), origins, win));
});

test("CLI route selection is explicit and cannot inject an alternate download URL", () => {
  assert.deepEqual(parseCollectorArguments([]), { mode: "website", output: undefined });
  assert.deepEqual(parseCollectorArguments(["--mode", "cdn", "--output", "/repo/.local/kakutou/latency/evidence/release/direct"]), { mode: "cdn", output: "/repo/.local/kakutou/latency/evidence/release/direct" });
  for (const args of [["--mode", "github"], ["--mode"], ["--url", "https://other.example.invalid"], ["--mode", "cdn", "--mode", "website"], ["--output"]])
    assert.throws(() => parseCollectorArguments(args));
});

test("evidence output remains within the task release evidence area", () => {
  const task = resolve(".local/kakutou/latency");
  assert.equal(releaseOutputPath(task, join(task, "evidence/release/chrome-new")), join(task, "evidence/release/chrome-new"));
  for (const output of [task, join(task, "evidence/release"), resolve("sdk/studio/new-report"), resolve("../elsewhere")])
    assert.throws(() => releaseOutputPath(task, output));
});

test("terminated native Chrome is stopped while a requested kill alone is insufficient", () => {
  assert.equal(chromeExited({ exitCode: null, signalCode: null, killed: true }), false);
  assert.equal(chromeExited({ exitCode: 0, signalCode: null }), true);
  assert.equal(chromeExited({ exitCode: null, signalCode: "SIGTERM" }), true);
});

test("failure records omit unexpected names, URLs and browser fields", () => {
  const target = chromeTarget("win32", "x64", apps, installers, packageKey);
  const result = downloadEvidence({ fileName: "credential-secret.zip", state: "COMPLETE", dangerType: "NOT_DANGEROUS", url: "https://unexpected.example.invalid/private", filePath: "/private/file" }, target);
  assert.equal(result.fileName, "UNVERIFIED");
  assert.equal(result.state, "COMPLETE");
  assert.ok(!JSON.stringify(result).includes("credential"));
  assert.ok(!JSON.stringify(result).includes("https://"));
  assert.ok(!JSON.stringify(result).includes("/private"));
});

test("collector and tests remain in the registered AST naming and no-comment scope", () => {
  const file = "sdk/studio/tests/chrome-release.mjs";
  const chromeWorkspaceFixtures = [
    ["const browserPath = '';\n", true],
    ["const browser_path = '';\n", false],
    ["// forbidden\nconst browserPath = '';\n", false],
    ["eval('1');\n", false],
    ["const folder = '.local/unrelated/output';\n", false],
  ];
  const examples = chromeWorkspaceFixtures.map(([source, expected]) => ({ file, source, expected }));
  const rows = inspectSources(examples);
  for (let index = 0; index < rows.length; index++)
    assert.equal(rows[index].passed, examples[index].expected, JSON.stringify(rows[index]));
  const production = inspectSources(["chrome-release.mjs", "chrome-release.test.mjs"].map((name) => ({
    file: "sdk/studio/tests/" + name,
    source: readFileSync(new URL(name, import.meta.url), "utf8"),
  })));
  assert.deepEqual(production.filter((row) => !row.passed), []);
});
