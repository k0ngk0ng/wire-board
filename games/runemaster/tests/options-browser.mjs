import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const require = createRequire(new URL("../../../web/package.json", import.meta.url));
const { build } = require("esbuild");
const execute = promisify(execFile);
const output = path.join(root, ".local/runemaster/refinement/options-ui");
const temporary = path.join(output, "temporary");
const environment = { ...process.env, TMPDIR: path.join(temporary, "tmp"), AGENT_BROWSER_PROFILE: path.join(temporary, "profile"), AGENT_BROWSER_SOCKET_DIR: path.join(output, "s"), AGENT_BROWSER_NO_VERSION_CHECK: "1", AGENT_BROWSER_EXECUTABLE_PATH: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", AGENT_BROWSER_ARGS: `--disable-breakpad,--disable-crash-reporter,--disable-component-update,--no-first-run,--no-default-browser-check,--disk-cache-dir=${path.join(temporary, "cache")}` };
const report = { passed: false, scope: "Actual RuneMaster options, actual Lobby creation and platform Modal in Chrome; catalog, player profile and saves rendering are isolated", checks: [], screenshots: [] };
let server;
let opened = false;
async function browser(...args) {
  const result = await execute("agent-browser", ["--session", "o", ...args, "--json"], { cwd: root, env: environment, timeout: 30000, maxBuffer: 4 << 20 });
  const parsed = JSON.parse(result.stdout);
  assert.equal(parsed.success, true, JSON.stringify(parsed));
  return parsed.data;
}
const evaluate = async source => (await browser("eval", "-b", Buffer.from(source).toString("base64"))).result;
function check(name, condition, detail) {
  report.checks.push({ name, passed: Boolean(condition), detail });
  assert.ok(condition, name);
}
async function waitFor(expression) {
  for (let attempt = 0; attempt < 50; attempt++) {
    const value = await evaluate(expression);
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error(`condition timed out ${expression}`);
}
async function screenshot(name) {
  await evaluate("Promise.all(document.getAnimations().filter(animation=>animation.effect?.target?.closest?.('[role=dialog]')).map(animation=>animation.finished.catch(()=>null)))");
  const file = path.join(output, name + ".png");
  await browser("screenshot", file);
  report.screenshots.push(path.relative(root, file));
}
async function mountLobby(kind) {
  await evaluate(`window.renderLobby(${JSON.stringify(kind)})`);
  await waitFor(`Boolean(document.querySelector('[data-game-lobby="'+${JSON.stringify(kind)}+'"]'))`);
}
async function openConfiguration() {
  await browser("click", ".lobby-create");
  await waitFor("Boolean(document.querySelector('[role=dialog] select[aria-label=\"难度\"]'))");
}
try {
  for (const directory of [output, temporary, environment.TMPDIR, environment.AGENT_BROWSER_PROFILE, environment.AGENT_BROWSER_SOCKET_DIR]) await mkdir(directory, { recursive: true });
  const entry = path.join(temporary, "harness.tsx");
  await writeFile(entry, `import React,{useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Lobby} from ${JSON.stringify(path.join(root, "web/src/ui/game-lobby.tsx"))};
import game from ${JSON.stringify(path.join(root, "games/runemaster/web/module.tsx"))};
import {OptionsForm} from ${JSON.stringify(path.join(root, "games/runemaster/web/Options.tsx"))};
const root=createRoot(document.querySelector('#root'));
window.creations=[];window.changes=[];window.modules={runemaster:game,quick:{...game,id:'quick',configureOnCreate:false,name:'快捷游戏'}};
window.configuration={enabled:game.configureOnCreate,defaults:game.defaultOptions};
window.renderLobby=kind=>root.render(<Lobby key={kind} kind={kind} state={{rooms:[],saves:[],availableGames:['runemaster','quick']}} busy={false} onCreate={options=>{if(window.createFailure==='false')return false;if(window.createFailure==='throw')throw Error('创建请求暂时不可用');window.creations.push({kind,options})}} onJoin={()=>{}} onWatch={()=>{}} onResumeSave={()=>{}}/>);
function Waiting({initial,disabled}){const [value,setValue]=useState(initial);window.setExternalOptions=setValue;return <form><OptionsForm value={value} capacity={1} disabled={disabled} onChange={next=>{window.changes.push(next);setValue(next)}}/><button type='button' id='blur-target'>完成编辑</button></form>}
window.renderWaiting=(initial={difficulty:'easy',target:500},disabled=false)=>{window.changes=[];root.render(<Waiting key={String(disabled)} initial={initial} disabled={disabled}/>)};
window.renderLobby('runemaster');
`);
  const stubs = new Map([
    [path.join(root, "web/src/game-api/host.tsx"), "export const ModuleCover=()=>null;"],
    [path.join(root, "web/src/game-api/registry.ts"), "export const gameModule=kind=>window.modules[kind];export const gameName=kind=>window.modules[kind]?.name??kind;export const useGameRegistry=()=>0;export const gameLoaded=()=>true;export const loadGame=async kind=>window.modules[kind];"],
    [path.join(root, "web/src/profiles.tsx"), "export const PlayerName=({children})=>children;"],
    [path.join(root, "web/src/ui/saved-games.tsx"), "export const SavedGames=()=>null;"],
    [path.join(root, "games/rail/web/rail-expansions.ts"), "export const railMapNames={};"],
    [path.join(root, "games/runemaster/web/Board.tsx"), "export const Board=()=>null;"],
    [path.join(root, "games/runemaster/web/media.ts"), "export const gameResources=()=>[];"],
    [path.join(root, "games/runemaster/web/presentation.ts"), "export const createRoomPresentation=()=>({});"],
  ]);
  await build({ entryPoints: [entry], bundle: true, outfile: path.join(temporary, "app.js"), platform: "browser", format: "esm", jsx: "automatic", nodePaths: [path.join(root, "web/node_modules")], logLevel: "silent", plugins: [{ name: "isolate-unrelated-renderers", setup(builder) { builder.onLoad({ filter: /\.[jt]sx?$/ }, args => stubs.has(args.path) ? { contents: stubs.get(args.path), loader: "tsx" } : null); } }] });
  const stylesheet = (await Promise.all(["web/src/style.css", "web/src/ui/lobby-theme.css", "web/src/ui/platform.css"].map(file => readFile(path.join(root, file), "utf8")))).join("\n");
  const theme = await readFile(path.join(root, "web/src/ui/theme.css"), "utf8");
  const application = await readFile(path.join(temporary, "app.js"));
  const bundledCSS = await readFile(path.join(temporary, "app.css"), "utf8").catch(() => "");
  server = createServer((request, response) => {
    const css = request.url?.endsWith(".css");
    const file = request.url === "/app.js" ? application : request.url === "/app.css" ? stylesheet + bundledCSS : css ? theme : "<!doctype html><html><head><meta name=viewport content='width=device-width,initial-scale=1'><link rel=stylesheet href=/app.css></head><body><div id=root></div><script type=module src=/app.js></script></body></html>";
    response.writeHead(200, { "Content-Type": request.url === "/app.js" ? "text/javascript" : css ? "text/css" : "text/html" });
    response.end(file);
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  const origin = `http://127.0.0.1:${address.port}`;
  await browser("open", origin);
  opened = true;
  await waitFor("Boolean(document.querySelector('.lobby-create'))");
  check("module-opt-in-and-original-defaults", await evaluate("window.configuration.enabled===true&&window.configuration.defaults.difficulty==='easy'&&window.configuration.defaults.target===500"), {});
  const difficulty = "select[aria-label='难度']";
  const target = "input[aria-label='目标分数']";
  await openConfiguration();
  check("creation-does-not-submit-before-confirm", (await evaluate("window.creations")).length === 0, {});
  check("three-original-difficulty-values", JSON.stringify(await evaluate("[...document.querySelector('[role=dialog] select').options].map(option=>[option.value,option.text])")) === JSON.stringify([["easy", "Easy"], ["normal", "Normal"], ["hard", "Hard"]]), {});
  for (const invalid of ["99", "1000001", "500.5", ""]) {
    await browser("fill", target, invalid);
    await browser("click", "[role=dialog] button[type=submit]");
    check(`invalid-target-rejected-${invalid || "empty"}`, (await evaluate("window.creations")).length === 0 && !(await evaluate("document.querySelector('[role=dialog] input[aria-label=\"目标分数\"]').checkValidity()")), {});
  }
  await browser("fill", target, "100");
  await browser("select", difficulty, "normal");
  await browser("click", "[role=dialog] button[type=submit]");
  await waitFor("!document.querySelector('[role=dialog]')");
  check("minimum-goal-normal-created", JSON.stringify((await evaluate("window.creations")).at(-1)) === JSON.stringify({ kind: "runemaster", options: { difficulty: "normal", target: 100 } }), {});
  await openConfiguration();
  await browser("select", difficulty, "hard");
  await browser("fill", target, "1000000");
  await browser("click", "[role=dialog] button[type=submit]");
  await waitFor("!document.querySelector('[role=dialog]')");
  check("maximum-goal-hard-created", JSON.stringify((await evaluate("window.creations")).at(-1)) === JSON.stringify({ kind: "runemaster", options: { difficulty: "hard", target: 1000000 } }), {});
  const beforeCancel = (await evaluate("window.creations")).length;
  await openConfiguration();
  await browser("press", "Escape");
  await waitFor("!document.querySelector('[role=dialog]')");
  check("cancel-creates-nothing", (await evaluate("window.creations")).length === beforeCancel, {});
  await openConfiguration();
  await browser("fill", target, "700");
  await evaluate("window.createFailure='false'");
  await browser("click", "[role=dialog] button[type=submit]");
  await waitFor("document.querySelector('[role=dialog] form')?.getAttribute('aria-busy')==='false'");
  const falseFailure = await evaluate("(() => {const dialog=document.querySelector('[role=dialog]');const alert=dialog?.querySelector('[role=alert]');return {message:alert?.textContent,visible:!!alert&&alert.getClientRects().length>0,target:dialog?.querySelector('input').value,disabled:dialog?.querySelector('input').disabled}})()");
  check("false-creation-failure-visible-inside-dialog", falseFailure.visible && falseFailure.message === "未能创建房间，请重试" && falseFailure.target === "700" && !falseFailure.disabled && (await evaluate("window.creations")).length === beforeCancel, falseFailure);
  await evaluate("window.createFailure='throw'");
  await browser("click", "[role=dialog] button[type=submit]");
  await waitFor("document.querySelector('[role=dialog] [role=alert]')?.textContent==='创建请求暂时不可用'");
  check("thrown-creation-error-keeps-original-message", await evaluate("document.querySelector('[role=dialog] [role=alert]').getClientRects().length>0"), {});
  await evaluate("window.createFailure=''");
  await browser("click", "[role=dialog] button[type=submit]");
  await waitFor("!document.querySelector('[role=dialog]')");
  check("failed-creation-retains-options-for-successful-retry", JSON.stringify((await evaluate("window.creations")).at(-1)) === JSON.stringify({ kind: "runemaster", options: { difficulty: "easy", target: 700 } }), {});
  await mountLobby("quick");
  await browser("click", ".lobby-create");
  check("other-games-keep-quick-create", !(await evaluate("Boolean(document.querySelector('[role=dialog]'))")) && (await evaluate("window.creations")).at(-1).kind === "quick" && (await evaluate("window.creations.at(-1).options===undefined")), {});
  await evaluate("window.renderWaiting()");
  await waitFor("Boolean(document.querySelector('input[aria-label=\"目标分数\"]'))");
  await browser("fill", target, "1500");
  check("waiting-target-does-not-submit-each-keystroke", (await evaluate("window.changes")).length === 0, {});
  await browser("click", "#blur-target");
  check("waiting-target-submits-on-blur", JSON.stringify(await evaluate("window.changes")) === JSON.stringify([{ difficulty: "easy", target: 1500 }]), {});
  await browser("fill", target, "2300");
  await browser("press", "Enter");
  check("waiting-target-submits-on-enter-once", (await evaluate("window.changes")).length === 2 && (await evaluate("window.changes.at(-1).target")) === 2300, {});
  await browser("select", difficulty, "hard");
  check("changing-difficulty-preserves-target", JSON.stringify((await evaluate("window.changes")).at(-1)) === JSON.stringify({ difficulty: "hard", target: 2300 }), {});
  await evaluate("window.setExternalOptions({difficulty:'normal',target:3456})");
  await waitFor("document.querySelector('input[aria-label=\"目标分数\"]').value==='3456'");
  check("authoritative-option-update-reflected", await evaluate("document.querySelector('select').value==='normal'"), {});
  await evaluate("window.renderWaiting({difficulty:'normal',target:3456},true)");
  await waitFor("document.querySelector('input[aria-label=\"目标分数\"]').disabled");
  check("disabled-options-preserve-authority", await evaluate("document.querySelector('select').disabled"), {});
  for (const device of [{ name: "desktop", width: 1280, height: 800 }, { name: "phone", width: 320, height: 780 }, { name: "pad", width: 768, height: 1024 }]) {
    await browser("set", "viewport", String(device.width), String(device.height));
    await mountLobby("runemaster");
    await openConfiguration();
    const geometry = await evaluate("(() => {const dialog=document.querySelector('[role=dialog]');return {width:innerWidth,documentWidth:document.documentElement.scrollWidth,fields:[...dialog.querySelectorAll('input,select,button')].map(node=>{const rect=node.getBoundingClientRect();return {left:Math.round(rect.left),right:Math.round(rect.right),height:Math.round(rect.height)}})}})()");
    check(`${device.name}-configuration-visible`, geometry.documentWidth <= device.width && geometry.fields.every(field => field.left >= 0 && field.right <= device.width && field.height >= 44), geometry);
    await screenshot(device.name + "-creation");
    await browser("press", "Escape");
  }
  const sources = ["games/runemaster/web/Options.tsx", "games/runemaster/web/module.tsx", "web/src/ui/game-lobby.tsx", "web/src/game-api/module.ts", "web/src/main.tsx"];
  report.sourceSHA256 = Object.fromEntries(await Promise.all(sources.map(async file => [file, createHash("sha256").update(await readFile(path.join(root, file))).digest("hex")])));
  report.passed = true;
} catch (error) {
  report.error = String(error.stack ?? error);
  if (opened) try { await screenshot("failure"); } catch {}
} finally {
  if (opened) try { await browser("close"); } catch {}
  if (server) await new Promise(resolve => server.close(resolve));
  await writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2) + "\n");
  await rm(temporary, { recursive: true, force: true });
  await rm(environment.AGENT_BROWSER_SOCKET_DIR, { recursive: true, force: true });
}
process.stdout.write(JSON.stringify({ passed: report.passed, checks: report.checks.length, report: path.relative(root, path.join(output, "report.json")) }) + "\n");
process.exitCode = report.passed ? 0 : 1;
