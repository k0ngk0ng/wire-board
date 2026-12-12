import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {createHash} from "node:crypto";
import {existsSync} from "node:fs";
import {mkdir, readFile, writeFile} from "node:fs/promises";
import {createServer} from "node:http";
import {createRequire} from "node:module";
import path from "node:path";
import {fileURLToPath} from "node:url";
import {promisify} from "node:util";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const isolated = process.argv.includes("--isolated");
const base = path.join(root, ".local/dota/assets");
const candidate = isolated ? path.join(root, ".local/dota/validation/jakiro/isolated") : base;
const out = path.join(root, ".local/dota/validation/ability-splats", isolated ? "isolated" : "registered");
await mkdir(path.join(out,"profile"), {recursive:true});
const env = {...process.env, AGENT_BROWSER_NO_VERSION_CHECK: "1"};
for (const [key, folder] of Object.entries({
  HOME: "home", TMPDIR: "tmp", XDG_CONFIG_HOME: "config", XDG_CACHE_HOME: "cache",
  AGENT_BROWSER_SOCKET_DIR: "sockets",
})) {
  const dir = path.join(out, folder);
  await mkdir(dir, {recursive: true});
  env[key] = key === "AGENT_BROWSER_SOCKET_DIR" ? path.relative(root, dir) : dir;
}
const run = async (...args) => (await promisify(execFile)("agent-browser", args, {cwd: root, env, timeout: 120000})).stdout.trim();
const session = await run("session", "id", "--scope", "worktree", "--prefix", "abilitysplat");
const browser = (...args) => run("--session", session, "--profile", path.join(out, "profile"), ...args);
const report = {passed: false, nativeRuntimeObserved: false, isolated, scope: "Live browser Match, controlled initial placement, encoded cast, Three.js terrain and same-frame framebuffer comparison"};
const sha = bytes => createHash("sha256").update(bytes).digest("hex");
let server;
try {
  const manifest = JSON.parse(await readFile(path.join(candidate, "manifest.json")));
  const data = JSON.parse(await readFile(path.join(candidate, "combat.json")));
  const def = data.abilities.A0O6.ubersplat;
  const texture = manifest.assets[def.texture];
  report.texture = texture;
  report.model = manifest.assets["effects\\icepath.mdx"];
  assert.equal(texture.sha256, "02b983de2a334fa409e13f0a8b3f75ba3d8728cb3c4d8d9e54014c494525b055");
  assert.equal(report.model.sha256, "2bb87859bbfbe445689360099fd66d7f8c1e13e665827a5905dbe6e84b9fb657");
  const require = createRequire(path.join(root, "web/package.json"));
  const plugins = isolated ? [{name: "isolated-jakiro", setup(build) {
    build.onLoad({filter: /hero-kits\/registry\.mjs$/}, async entry => {
      let contents = await readFile(entry.path, "utf8");
      if (!/\bjakiro:\s*jakiroKit\b/.test(contents))
        contents = 'import {jakiroKit} from "./jakiro.mjs";\n' + contents.replace("export const heroKeys=", "kits.jakiro=jakiroKit;\nexport const heroKeys=");
      return {contents, loader: "js"};
    });
  }}] : [];
  const built = await require("esbuild").build({
    entryPoints: [path.join(root, "games/dota/tests/ability_splats_scene.mjs")],
    nodePaths: [path.join(root, "web/node_modules")], bundle: true,
    format: "esm", target: "chrome110", write: false, plugins,
  });
  report.bundleSha256 = sha(built.outputFiles[0].contents);
  const assets = new Set(Object.values(manifest.assets).map(value => value.file));
  const pages = new Map([
    ["/", [await readFile(path.join(root, "games/dota/web/index.html")), "text/html"]],
    ["/style.css", [await readFile(path.join(root, "games/dota/web/style.css")), "text/css"]],
    ["/client.js", [built.outputFiles[0].contents, "text/javascript"]],
    ["/manifest.json", [Buffer.from(JSON.stringify(manifest)), "application/json"]],
    ["/combat.json", [Buffer.from(JSON.stringify(data)), "application/json"]],
    ["/scene.json", [await readFile(path.join(base, "scene.json")), "application/json"]],
    ["/scene.w3x", [await readFile(path.join(base, "scene.w3x")), "application/octet-stream"]],
  ]);
  let downloads = 0;
  server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, "http://localhost");
      let entry = pages.get(url.pathname);
      const name = url.pathname.slice(9);
      if (!entry && url.pathname.startsWith("/objects/") && assets.has(name)) {
        downloads++;
        const overlay = path.join(candidate, name);
        entry = [await readFile(existsSync(overlay) ? overlay : path.join(base, name)), "application/octet-stream"];
      }
      if (!entry) {
        response.writeHead(404);
        response.end();
        return;
      }
      response.writeHead(200, {"Content-Type": entry[1], "Content-Length": entry[0].length});
      response.end(entry[0]);
    } catch (error) {
      response.writeHead(500);
      response.end(String(error));
    }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  await browser("set", "viewport", "1280", "960");
  await browser("open", "http://127.0.0.1:" + server.address().port);
  await browser("wait", "--fn", "window.splatState !== undefined", "--timeout", "90000");
  const evaluate = async source => JSON.parse(await browser("eval", source, "--json")).data.result;
  report.initial = await evaluate("window.splatState");
  assert.equal(report.initial.ready, true, report.initial.error);
  report.downloads = downloads;
  for (const phase of ["initial", "active", "destroy", "restore", "cleanup"]) {
    report[phase] = await evaluate("window.splatChecks." + phase + "()");
    assert.equal(report[phase].passed, true, report[phase].error);
    if (phase !== "cleanup") await browser("screenshot", path.join(out, phase + ".png"));
  }
  report.lateDownloads = downloads - report.downloads;
  assert.equal(report.lateDownloads, 0);
  report.passed = true;
} catch (error) {
  report.error = error.stack ?? String(error);
  if (server) report.diagnostics = (await browser("console").catch(() => "")).slice(-2000);
  process.exitCode = 1;
} finally {
  if (server) {
    await browser("close").catch(() => {});
    server.close();
    server.closeAllConnections();
  }
  await writeFile(path.join(out, "result.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report));
}
