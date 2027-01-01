import assert from "node:assert/strict";
import { createHash, createPublicKey, randomBytes, verify } from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { promisify } from "node:util";
import { setTimeout as pause } from "node:timers/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";

const sourceRoot = fileURLToPath(new URL("../../../", import.meta.url));
const run = promisify(execFile);
const digest = (raw) => createHash("sha256").update(raw).digest("hex");
const policyNames = [
  "DownloadRestrictions",
  "SafeBrowsingEnabled",
  "SafeBrowsingProtectionLevel",
  "SafeBrowsingAllowlistDomains",
  "ExemptDomainFileTypePairsFromFileTypeDownloadWarnings",
];
const signatureValid = (value) => typeof value === "string" && /^[A-Za-z0-9+/]{86}==$/.test(value) && Buffer.from(value, "base64").length === 64;

export function validateOrigins(origin, cdn) {
  for (const value of [origin, cdn]) {
    const url = new URL(value);
    assert.equal(url.protocol, "https:", "HTTPS origin required");
    assert.equal(url.origin, value, "Bare origin required");
    assert.equal(url.username + url.password, "", "Origin credentials forbidden");
  }
  return { origin, cdn };
}

export function parseCollectorArguments(args) {
  const values = new Map();
  for (let index = 0; index < args.length; index += 2) {
    assert.ok(["--mode", "--output"].includes(args[index]) && args[index + 1] && !values.has(args[index]), "Invalid or repeated collector option");
    values.set(args[index], args[index + 1]);
  }
  const mode = values.get("--mode") ?? "website";
  assert.ok(["website", "cdn"].includes(mode), "Official website or CDN mode required");
  return { mode, output: values.get("--output") };
}

export function chromeDownloadPlan(mode, origins, target) {
  assert.ok(["website", "cdn"].includes(mode), "Official website or CDN mode required");
  validateOrigins(origins.origin, origins.cdn);
  assert.match(target.sha256, /^[a-f0-9]{64}$/, "Bound final package digest required");
  assert.ok([".dmg", ".zip"].includes(target.extension), "Bound final package type required");
  const finalURL = origins.cdn + "/bga/_common/" + target.sha256 + target.extension;
  return { sourceMode: mode, startURL: mode === "website" ? origins.origin + "/#sdk" : finalURL, finalURL };
}

export function checkDownloadSource(actual, plan, origins, target) {
  assert.equal(typeof actual, "string", "Actual native download source unavailable");
  if (plan.sourceMode === "website" && target.platform === "windows-x86_64") {
    assert.ok(actual.startsWith("blob:") && new URL(actual).origin === origins.origin, "Native Blob download origin differs");
  } else {
    assert.equal(actual, plan.finalURL, "Native final CDN URL differs");
    assert.equal(new URL(actual).origin, origins.cdn, "Native CDN origin differs");
  }
  return true;
}

export function chromeTarget(os, arch, apps, installers, packageKey) {
  const platform = os === "darwin" && arch === "arm64" ? "macos-aarch64" : os === "win32" && arch === "x64" ? "windows-x86_64" : "";
  assert.ok(platform, "Matching native macOS arm64 or Windows x64 required");
  assert.equal(apps?.version, "0.10.0", "Final Studio version required");
  const native = apps.platforms?.[platform];
  assert.equal(native?.version, apps.version, "Mixed native release version");
  assert.match(native?.sha256 ?? "", /^[a-f0-9]{64}$/, "Valid native source SHA-256 required");
  assert.ok(Number.isSafeInteger(native?.bytes) && native.bytes > 0 && native.bytes <= (128 << 20), "Native source byte budget invalid");
  assert.ok(signatureValid(native?.signature), "Native source signature invalid");
  const mac = platform === "macos-aarch64";
  const target = mac ? installers?.apps?.studio : native;
  if (mac) {
    assert.equal(installers.packageKey, packageKey, "Installer trust differs");
    assert.equal(target?.source, native.sha256, "Installer source differs");
    assert.equal(target?.platform, platform, "Installer platform differs");
    assert.equal(target?.file, "Joyverse-Studio-0.10.0-macos-aarch64.dmg", "Final DMG filename required");
  }
  assert.equal(target?.version, apps.version, "Mixed delivered release version");
  assert.match(target?.sha256 ?? "", /^[a-f0-9]{64}$/, "Valid package SHA-256 required");
  assert.ok(Number.isSafeInteger(target?.bytes) && target.bytes > 0 && target.bytes <= (128 << 20), "Package byte budget invalid");
  assert.ok(signatureValid(target?.signature), "Package signature invalid");
  return {
    platform,
    version: apps.version,
    extension: mac ? ".dmg" : ".zip",
    file: mac ? target.file : "Joyverse-Studio-0.10.0-windows-x86_64.zip",
    bytes: target.bytes,
    sha256: target.sha256,
    signature: target.signature,
  };
}

export function chromeArguments(profile, cache) {
  assert.ok(isAbsolute(profile) && isAbsolute(cache), "Absolute isolated paths required");
  return [
    "--user-data-dir=" + profile,
    "--disk-cache-dir=" + cache,
    "--remote-debugging-address=127.0.0.1",
    "--remote-debugging-port=0",
    "--no-first-run",
    "--no-default-browser-check",
    "--window-size=1220,850",
    "about:blank",
  ];
}

export function checkProtection(value) {
  assert.ok(value?.standard === true && value.enhanced === false && value.disabled === false && value.value === 1, "Actual standard protection unverified");
  return true;
}

export function checkPolicies(value) {
  assert.ok(Number.isSafeInteger(value?.rows) && value.rows > 0, "Actual policy table unavailable");
  for (const name of policyNames)
    assert.equal(value.related?.[name]?.notSet, true, "Relevant Chrome policy is set or unknown: " + name);
  return true;
}

export function checkDownload(record, files, target) {
  assert.equal(record?.state, "COMPLETE", "Native download not complete");
  assert.equal(record?.dangerType, "NOT_DANGEROUS", "Native download safety not established");
  assert.ok(record.isDangerous !== true && record.isInsecure !== true, "Chrome warning cannot be bypassed");
  assert.ok([target.file, target.sha256 + target.extension].includes(record.fileName), "Native final filename invalid");
  assert.deepEqual(files, [record.fileName], "Final file missing or download incomplete");
  return record.fileName;
}

export function checkBrowserIdentity(os, native, product) {
  assert.match(product, /^Chrome\/[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$/, "Official stable Chrome product required");
  assert.equal(native?.valid, true, "Browser native signature invalid");
  if (os === "darwin") {
    assert.equal(native.identifier, "com.google.Chrome", "Stable Chrome identifier required");
    assert.equal(native.team, "EQHXZ8M8AV", "Google browser signing team required");
  } else {
    assert.equal(os, "win32", "Native operating system required");
    assert.match(native.signer ?? "", /(?:^|,\s*)(?:CN|O)=Google LLC(?:,|$)/, "Google Authenticode signer required");
    assert.equal(native.stableChannel, true, "Installed Chrome stable channel unverified");
  }
  return true;
}

export function chromeExited(child) {
  return child.exitCode !== null || child.signalCode !== null;
}

export function downloadEvidence(record, target) {
  const word = (value) => typeof value === "string" && /^[A-Z_]{1,64}$/.test(value) ? value : "UNKNOWN";
  return {
    fileName: [target.file, target.sha256 + target.extension].includes(record?.fileName) ? record.fileName : "UNVERIFIED",
    state: word(record?.state),
    dangerType: word(record?.dangerType),
    isDangerous: record?.isDangerous === true,
    isInsecure: record?.isInsecure === true,
  };
}

export function checkOfficialPage(actual, expected, redirected) {
  assert.equal(new URL(actual).origin, expected, "Actual official page origin differs");
  assert.equal(redirected, false, "Official page crossed origins");
  return true;
}

export function releaseOutputPath(task, argument) {
  const base = join(task, "evidence/release");
  const output = resolve(argument ?? join(base, "chrome-0.10.0-" + process.platform));
  assert.ok(within(base, output) && output !== base, "New task release evidence subdirectory required");
  return output;
}

function within(root, path) {
  const local = relative(root, path);
  return local !== ".." && !local.startsWith(".." + sep) && !isAbsolute(local);
}

async function ownedPath(root, path) {
  assert.ok(within(root, path) && path !== root, "Output must be inside the repository");
  let existing = path;
  while (!(await lstat(existing).catch(() => null))) existing = dirname(existing);
  assert.ok(within(root, await realpath(existing)), "Output ancestor escapes the repository");
}

async function nativeIdentity(executable) {
  if (process.platform === "darwin") {
    await run("/usr/bin/codesign", ["--verify", "--deep", "--strict", executable], { timeout: 20000 });
    const result = await run("/usr/bin/codesign", ["-dv", "--verbose=4", executable], { timeout: 20000 });
    return { valid: true, identifier: result.stderr.match(/^Identifier=(.+)$/m)?.[1], team: result.stderr.match(/^TeamIdentifier=(.+)$/m)?.[1] };
  }
  const script = "$ErrorActionPreference='Stop';$p=$env:STUDIO_CHROME_EXECUTABLE;$s=Get-AuthenticodeSignature -LiteralPath $p;$v=(Get-Item -LiteralPath $p).VersionInfo.ProductVersion;$id='{8A69D345-D564-463C-AFF1-A69D9E530F96}';$keys=@('HKLM:\\SOFTWARE\\Google\\Update\\Clients\\','HKLM:\\SOFTWARE\\WOW6432Node\\Google\\Update\\Clients\\','HKCU:\\SOFTWARE\\Google\\Update\\Clients\\');$stable=$false;foreach($root in $keys){$r=Get-ItemProperty -LiteralPath ($root+$id) -ErrorAction SilentlyContinue;if($r -and $r.pv -eq $v -and $r.name -eq 'Google Chrome' -and $r.ap -notmatch 'beta|dev|canary'){$stable=$true}};$stable=$stable -and $p.EndsWith('\\Google\\Chrome\\Application\\chrome.exe',[StringComparison]::OrdinalIgnoreCase);[PSCustomObject]@{valid=($s.Status -eq 'Valid');signer=$s.SignerCertificate.Subject;stableChannel=$stable}|ConvertTo-Json -Compress";
  const result = await run("powershell.exe", ["-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")], {
    timeout: 20000, windowsHide: true, env: { ...process.env, STUDIO_CHROME_EXECUTABLE: executable },
  });
  return JSON.parse(result.stdout.trim());
}

class Connection {
  constructor(socket, onEvent) {
    this.socket = socket;
    this.pending = new Map();
    this.counter = 0;
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(event.data);
      if (message.id) {
        const callback = this.pending.get(message.id);
        if (callback) callback(message);
        this.pending.delete(message.id);
      } else onEvent(message);
    });
  }
  send(method, params = {}, sessionId) {
    return new Promise((resolvePromise, reject) => {
      const id = ++this.counter;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("CDP step timed out"));
      }, 22000);
      this.pending.set(id, (message) => {
        clearTimeout(timer);
        if (message.error) reject(new Error("CDP method failed: " + method));
        else resolvePromise(message.result);
      });
      this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
  async page(url, output) {
    const { targetId } = await this.send("Target.createTarget", { url: "about:blank" });
    const { sessionId } = await this.send("Target.attachToTarget", { targetId, flatten: true });
    const call = (method, params) => this.send(method, params, sessionId);
    await call("Page.enable");
    await call("Network.enable");
    await call("Page.navigate", { url });
    const read = async (expression) => {
      const result = await call("Runtime.evaluate", { expression, returnByValue: true });
      assert.ok(!result.exceptionDetails, "Browser observation failed");
      return result.result?.value;
    };
    const shot = async (name) => {
      await call("Page.bringToFront");
      const { data } = await call("Page.captureScreenshot", { format: "png" });
      await writeFile(join(output, name + ".png"), Buffer.from(data, "base64"), { mode: 0o600 });
    };
    const click = async (selector) => {
      for (let index = 0; index < 150; index++) {
        const pos = await read("(()=>{const b=document.querySelector(" + JSON.stringify(selector) + ");if(!b||b.disabled)return null;const r=b.getBoundingClientRect();return r.width>2&&r.height>2?{x:r.x+r.width/2,y:r.y+r.height/2}:null})()");
        if (pos) {
          for (const type of ["mouseMoved", "mousePressed", "mouseReleased"])
            await call("Input.dispatchMouseEvent", { type, ...pos, button: "left", clickCount: 1 });
          return;
        }
        await pause(200);
      }
      throw new Error("Official download button unavailable");
    };
    return { call, read, shot, click };
  }
}

const securityExpression = `(()=>{const all=[];function walk(root){for(const e of root.querySelectorAll('*')){all.push(e);if(e.shadowRoot)walk(e.shadowRoot)}}walk(document);const get=id=>all.find(e=>e.id===id);const checked=e=>e?e.checked===true||e.getAttribute('aria-checked')==='true':null;return {standard:checked(get('safeBrowsingStandard')),enhanced:checked(get('safeBrowsingEnhanced')),disabled:checked(get('safeBrowsingDisabled')),value:get('safeBrowsingRadioGroup')?.pref?.value}})()`;
const policyExpression = `(()=>{const rows=[];function walk(root){for(const e of root.querySelectorAll('*')){if(e.tagName.includes('POLICY-ROW'))rows.push(e);if(e.shadowRoot)walk(e.shadowRoot)}}walk(document);const related={};for(const row of rows){const texts=Array.from((row.shadowRoot||row).querySelectorAll('*')).map(e=>e.textContent.trim());for(const name of ${JSON.stringify(policyNames)})if(texts.includes(name))related[name]={notSet:texts.some(t=>['Not set.','Not set','未设置','未设置。'].includes(t))}}return {rows:rows.length,related}})()`;
const downloadsExpression = `Array.from(document.querySelector('downloads-manager')?.shadowRoot?.querySelectorAll('downloads-item')||[]).map(e=>({fileName:e.data?.fileName,state:e.data?.state,dangerType:e.data?.dangerType,isDangerous:e.data?.isDangerous,isInsecure:e.data?.isInsecure,url:typeof e.data?.url==='string'?e.data.url:e.data?.url?.url}))`;

async function pollRead(page, expression, accept) {
  for (let index = 0; index < 60; index++) {
    const value = await page.read(expression);
    if (accept(value)) return value;
    await pause(100);
  }
  throw new Error("Actual browser state unavailable");
}

export async function collectChromeRelease(outputArgument, sourceMode = "website") {
  let stage = "configuration";
  let area, child, connection, downloadsPage, securityPage, marker, temporary;
  let launchFailed = false;
  const report = { revision: 1, sourceMode, observed: new Date().toISOString(), passed: false, saved: false };
  const git = await run("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: sourceRoot });
  const repository = dirname(await realpath(git.stdout.trim()));
  const task = join(repository, ".local/kakutou/latency");
  const output = releaseOutputPath(task, outputArgument);
  await ownedPath(repository, output);
  await mkdir(output, { recursive: true, mode: 0o700 });
  assert.equal((await readdir(output)).length, 0, "New empty evidence directory required");
  try {
    assert.notEqual(process.env.GITHUB_ACTIONS, "true", "CDN downloads are a local two-OS gate");
    const origins = validateOrigins(process.env.PUBLIC_ORIGIN, process.env.CDN_ORIGIN);
    const manifestFiles = ["web/src/releases/studio-apps.json", "web/src/releases/mac-installers.json", "web/src/releases/desktop.json"];
    const raw = await Promise.all(manifestFiles.map((name) => readFile(join(sourceRoot, name))));
    const [apps, installers, trust] = raw.map((bytes) => JSON.parse(bytes));
    const target = chromeTarget(process.platform, process.arch, apps, installers, trust.packageKey);
    const plan = chromeDownloadPlan(sourceMode, origins, target);
    const revision = await run("git", ["rev-parse", "HEAD"], { cwd: sourceRoot });
    report.source = revision.stdout.trim();
    report.manifests = Object.fromEntries(manifestFiles.map((name, index) => [name, digest(raw[index])]));
    report.collector = digest(await readFile(fileURLToPath(import.meta.url)));
    report.package = { platform: target.platform, version: target.version, sha256: target.sha256, bytes: target.bytes, file: target.file };
    report.finalURL = plan.finalURL;
    report.origin = sourceMode === "cdn" ? origins.cdn : origins.origin;
    temporary = join(task, "tmp");
    await ownedPath(repository, temporary);
    await mkdir(temporary, { recursive: true, mode: 0o700 });
    temporary = await realpath(temporary);
    area = await mkdtemp(join(temporary, "chrome-release-"));
    marker = randomBytes(16).toString("hex");
    await writeFile(join(area, "owned.json"), marker, { mode: 0o600, flag: "wx" });
    const profile = join(area, "profile"), downloads = join(area, "downloads"), cache = join(area, "cache");
    for (const folder of [join(profile, "Default"), downloads, cache]) await mkdir(folder, { recursive: true, mode: 0o700 });
    await writeFile(join(profile, "Default/Preferences"), JSON.stringify({ download: { default_directory: downloads } }), { mode: 0o600, flag: "wx" });
    const defaultBrowser = process.platform === "darwin" ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" : process.env.PROGRAMFILES ? join(process.env.PROGRAMFILES, "Google/Chrome/Application/chrome.exe") : "";
    assert.ok(process.env.JOYVERSE_CHROME || defaultBrowser, "Installed Chrome executable path required");
    const executable = await realpath(process.env.JOYVERSE_CHROME || defaultBrowser);
    stage = "native-browser-signature";
    const native = await nativeIdentity(executable);
    const args = chromeArguments(profile, cache);
    child = spawn(executable, args, { cwd: area, stdio: "ignore", windowsHide: false, env: { ...process.env, TMPDIR: area, TMP: area, TEMP: area } });
    child.on("error", () => { launchFailed = true; });
    let address;
    for (let index = 0; index < 180; index++) {
      const portFile = await readFile(join(profile, "DevToolsActivePort"), "utf8").catch(() => "");
      const [port, path] = portFile.trim().split(/\r?\n/);
      if (/^[0-9]+$/.test(port) && path?.startsWith("/devtools/browser/")) {
        address = "ws://127.0.0.1:" + port + path;
        break;
      }
      assert.ok(!launchFailed && !chromeExited(child), "Chrome failed to start");
      await pause(170);
    }
    assert.ok(address, "Official Chrome CDP unavailable");
    const socket = new WebSocket(address);
    const expectedUrl = plan.finalURL;
    let response, redirected = false, pageRedirected = false;
    connection = new Connection(socket, (message) => {
      if (message.method === "Network.requestWillBeSent" && message.params.redirectResponse?.url === expectedUrl) redirected = true;
      if (message.method === "Network.requestWillBeSent" && message.params.type === "Document" && message.params.redirectResponse) {
        const before = new URL(message.params.redirectResponse.url).origin;
        const after = new URL(message.params.request.url).origin;
        if (before === origins.origin && after !== origins.origin) pageRedirected = true;
      }
      if (message.method === "Network.responseReceived" && message.params.response.url === expectedUrl) {
        const value = message.params.response;
        response = { status: value.status, contentType: value.mimeType, serviceWorker: value.fromServiceWorker === true, cached: value.fromDiskCache === true };
      }
    });
    await once(socket, "open");
    report.browser = (await connection.send("Browser.getVersion")).product;
    checkBrowserIdentity(process.platform, native, report.browser);
    report.browserIdentity = { valid: true, stable: true, nativeGoogleSignature: true };
    stage = "standard-protection-before";
    securityPage = await connection.page("chrome://settings/security", output);
    report.protectionBefore = await pollRead(securityPage, securityExpression, (value) => value?.value !== undefined && value.standard !== null);
    await securityPage.shot("security-before");
    checkProtection(report.protectionBefore);
    stage = "related-policies";
    const policiesPage = await connection.page("chrome://policy/", output);
    report.policies = await pollRead(policiesPage, policyExpression, (value) => value?.rows > 0);
    await policiesPage.shot("policies");
    checkPolicies(report.policies);
    downloadsPage = await connection.page("chrome://downloads/", output);
    assert.deepEqual(await downloadsPage.read(downloadsExpression), [], "Isolated profile already has downloads");
    let site;
    if (sourceMode === "website") {
      stage = "official-page";
      site = await connection.page(plan.startURL, output);
      await site.click('[data-studio="download"]');
      checkOfficialPage((await site.call("Page.getFrameTree")).frameTree.frame.url, origins.origin, pageRedirected);
      const selector = '[data-studio-os="' + target.platform + '"]';
      const visible = await site.read("(()=>{const e=document.querySelector(" + JSON.stringify(selector) + ");const dialog=e?.closest('dialog');return {version:dialog?.textContent.match(/v[0-9]+\\.[0-9]+\\.[0-9]+/)?.[0],hash:e?.closest('article')?.textContent.includes(" + JSON.stringify(target.sha256) + "),href:e?.tagName==='A'?e.href=== " + JSON.stringify(expectedUrl) + ":true}})()");
      assert.equal(visible?.version, "v" + target.version, "Official page version differs");
      assert.equal(visible?.hash, true, "Official page digest differs");
      assert.equal(visible?.href, true, "Official installer destination differs");
      await site.shot("download-before");
      stage = "native-download";
      await site.click(selector);
    } else {
      stage = "official-cdn-navigation";
      await downloadsPage.shot("download-before");
      await connection.page(plan.startURL, output);
      stage = "native-download";
    }
    let record;
    for (let index = 0; index < 360; index++) {
      const records = await downloadsPage.read(downloadsExpression);
      assert.ok(records.length <= 1, "Unexpected additional native downloads");
      record = records[0];
      if (record) {
        report.download = downloadEvidence(record, target);
        assert.ok(!record.isDangerous && !record.isInsecure && !["DANGEROUS", "INTERRUPTED", "CANCELLED"].includes(record.state), "Native Chrome blocked or interrupted this download");
        assert.ok(record.dangerType === "NOT_DANGEROUS", "Native Chrome warning or unknown safety state");
        if (record.state === "COMPLETE") break;
      }
      await pause(500);
    }
    await downloadsPage.shot("downloads");
    const name = checkDownload(record, (await readdir(downloads)).sort(), target);
    checkDownloadSource(record.url, plan, origins, target);
    report.observedDownloadURL = record.url;
    report.saved = true;
    const saved = join(downloads, name);
    const info = await lstat(saved);
    assert.ok(info.isFile() && !info.isSymbolicLink(), "Native saved file is not regular");
    const bytes = await readFile(saved);
    report.bytes = bytes.length;
    report.sha256 = digest(bytes);
    assert.equal(report.bytes, target.bytes, "Native saved file byte count differs");
    assert.equal(report.sha256, target.sha256, "Native saved file digest differs");
    const key = createPublicKey({ key: Buffer.from(trust.packageKey, "base64"), type: "spki", format: "der" });
    assert.ok(verify(null, bytes, key, Buffer.from(target.signature, "base64")), "Native saved file signature differs");
    assert.ok(response?.status === 200 && !response.serviceWorker && !redirected, "Exact immutable CDN response unverified");
    report.response = response;
    report.signature = true;
    stage = "standard-protection-after";
    report.protectionAfter = await securityPage.read(securityExpression);
    await securityPage.shot("security-after");
    checkProtection(report.protectionAfter);
    report.policiesAfter = await policiesPage.read(policyExpression);
    await policiesPage.shot("policies-after");
    checkPolicies(report.policiesAfter);
    if (site) checkOfficialPage((await site.call("Page.getFrameTree")).frameTree.frame.url, origins.origin, pageRedirected);
    report.officialOrigin = { nativeDownloadSourceMatched: true, websiteMatched: !!site, crossedOrigins: false };
    report.passed = true;
  } catch (error) {
    const reason = String(error.message).split(/\r?\n/)[0].replace(/https?:\/\/[^\s]+/g, "[origin omitted]").slice(0, 180);
    report.failure = { stage, reason };
    await downloadsPage?.shot("downloads-failure").catch(() => {});
    await securityPage?.shot("security-failure").catch(() => {});
  } finally {
    if (connection?.socket.readyState === WebSocket.OPEN) {
      await connection.send("Browser.close").catch(() => {});
      connection.socket.close();
    }
    if (child && !launchFailed && !chromeExited(child)) await Promise.race([once(child, "exit"), pause(5000)]);
    if (child && !launchFailed && !chromeExited(child)) {
      child.kill("SIGTERM");
      await Promise.race([once(child, "exit"), pause(3000)]);
    }
    if (area && (!child || launchFailed || chromeExited(child))) {
      try {
        const info = await lstat(area);
        assert.ok(info.isDirectory() && !info.isSymbolicLink());
        assert.equal(dirname(area), temporary);
        assert.equal(await realpath(temporary), temporary);
        assert.equal(await realpath(area), area);
        assert.equal(await readFile(join(area, "owned.json"), "utf8"), marker);
        await rm(area, { recursive: true, force: true });
        report.cleaned = true;
      } catch {
        report.cleaned = false;
        report.passed = false;
        report.failure = { stage: "cleanup", reason: "Owned isolated directory identity changed; retained it" };
      }
    } else if (area) {
      report.cleaned = false;
      report.passed = false;
      report.failure = { stage: "cleanup", reason: "Owned Chrome has not exited; retained its isolated directory" };
    }
    await writeFile(join(output, "report.json"), JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
  }
  return report;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const options = parseCollectorArguments(process.argv.slice(2));
  const result = await collectChromeRelease(options.output, options.mode);
  process.stdout.write(JSON.stringify({ passed: result.passed, saved: result.saved, sourceMode: result.sourceMode, platform: result.package?.platform, sha256: result.package?.sha256, stage: result.failure?.stage, cleaned: result.cleaned }) + "\n");
  if (!result.passed) process.exitCode = 1;
}
