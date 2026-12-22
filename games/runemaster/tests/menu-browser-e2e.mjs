import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const output = path.join(root, ".local/runemaster/refinement/menu-tests");
const harness = path.join(output, "harness");
const bundle = path.join(output, "bundle");
const execute = promisify(execFile);
const require = createRequire(new URL("../../../web/package.json", import.meta.url));
const environment = { ...process.env, TMPDIR: path.join(output, "tmp"), AGENT_BROWSER_PROFILE: path.join(output, "profile"), AGENT_BROWSER_SOCKET_DIR: "s", AGENT_BROWSER_NO_VERSION_CHECK: "1", AGENT_BROWSER_EXECUTABLE_PATH: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", AGENT_BROWSER_ARGS: `--disable-breakpad,--disable-crash-reporter,--disable-component-update,--no-first-run,--no-default-browser-check,--disk-cache-dir=${path.join(output, "cache")}` };
const report = { passed: false, scope: "Compiled RuneMaster Menu component fixture with trusted Chrome mouse, keyboard and CDP touch; authoritative room actions and actual audio are covered by integrated game E2E", checks: [], devices: [], screenshots: [] };
for (const directory of [output, harness, environment.TMPDIR, environment.AGENT_BROWSER_PROFILE, path.join(output, "s")]) await mkdir(directory, { recursive: true });
const session = (await execute("agent-browser", ["session", "id", "--scope", "worktree", "--prefix", "rm-menu"], { cwd: output, env: environment })).stdout.trim();
let socket;
let attached;
let serial = 0;
let server;
let started = false;
let touchDevice = false;
const requests = new Map();

function check(name, condition, detail) {
  report.checks.push({ name, passed: Boolean(condition), detail });
  assert.ok(condition, `${name}: ${JSON.stringify(detail)}`);
}

async function browser(...commandArguments) {
  const result = await execute("agent-browser", ["--session", session, ...commandArguments, "--json"], { cwd: output, env: environment, timeout: 30000, maxBuffer: 2 << 20 });
  const value = JSON.parse(result.stdout);
  if (!value.success) throw Error(value.error ?? "Browser operation failed");
  return value.data;
}

function cdp(method, params = {}, sessionId = attached) {
  const id = ++serial;
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { requests.delete(id); reject(Error(`CDP timeout ${method}`)); }, 15000);
    requests.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}

async function evaluate(expression) {
  const value = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
  if (value.exceptionDetails) throw Error(value.exceptionDetails.text);
  return value.result.value;
}

async function waitFor(expression) {
  const end = Date.now() + 10000;
  while (Date.now() < end) {
    const value = await evaluate(expression);
    if (value) return value;
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  throw Error(`Condition timed out ${expression}`);
}

async function button(name) {
  const selector = await waitFor(`(() => {const target=[...document.querySelectorAll('button')].find(element=>!element.disabled&&element.textContent.trim()===${JSON.stringify(name)});if(!target)return '';target.dataset.menuTestAction='true';return '[data-menu-test-action="true"]'})()`);
  if (touchDevice) {
    const position = await evaluate(`(() => {const rectangle=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:Math.round(rectangle.left+rectangle.width/2),y:Math.round(rectangle.top+rectangle.height/2)}})()`);
    await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ id: 1, ...position }] });
    await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  } else await browser("click", selector);
  await evaluate("document.querySelector('[data-menu-test-action]')?.removeAttribute('data-menu-test-action')");
}

async function screenshot(name) {
  const captured = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
  const file = path.join(output, name + ".png");
  await writeFile(file, Buffer.from(captured.data, "base64"));
  report.screenshots.push(path.relative(root, file));
}

try {
  report.sourceSHA256 = {};
  for (const file of ["games/runemaster/web/Menu.tsx", "games/runemaster/web/menu.css", "games/runemaster/tests/menu-browser-e2e.mjs"]) report.sourceSHA256[file] = createHash("sha256").update(await readFile(path.join(root, file))).digest("hex");
  await writeFile(path.join(harness, "index.html"), '<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RuneMaster Menu component fixture</title><div id="root"></div><script type="module" src="/app.tsx"></script></html>');
  await writeFile(path.join(harness, "app.tsx"), `import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Menu} from ${JSON.stringify(path.join(root, "games/runemaster/web/Menu.tsx"))};
import './fixture.css';
window.menuCalls=[];window.menuTouches=[];
document.addEventListener('pointerdown',event=>window.menuTouches.push({trusted:event.isTrusted,pointerType:event.pointerType}),true);
function App(){const [settings,setSettings]=useState({music:7000,effect:9000});const [controls,setControls]=useState({busy:false,canRestart:true,canSave:true,notice:''});window.menuSetControls=value=>setControls(previous=>({...previous,...value}));return <><button id="outside">菜单外按钮</button><div className="menu-test-stage"><Menu {...controls} panelImage="" buttonImage="" musicVolumeBasisPoints={settings.music} effectVolumeBasisPoints={settings.effect} rules={<p>横、竖或斜向四颗同色符石成线消除。</p>} onContinue={()=>window.menuCalls.push({type:'continue'})} onRestart={()=>window.menuCalls.push({type:'restart'})} onSave={()=>window.menuCalls.push({type:'save'})} onMusicVolume={value=>{window.menuCalls.push({type:'music',value});setSettings(previous=>({...previous,music:value}));}} onEffectVolume={value=>{window.menuCalls.push({type:'effect',value});setSettings(previous=>({...previous,effect:value}));}}/></div></>};createRoot(document.getElementById('root')).render(<App/>);`);
  await writeFile(path.join(harness, "fixture.css"), "*{box-sizing:border-box}html,body,#root{margin:0;min-height:100%;background:#080604;color:#fff}#root{display:grid;place-items:center;min-height:100dvh}.menu-test-stage{position:relative;width:min(100vw,calc(100dvh * 2 / 3));aspect-ratio:2 / 3;container-type:inline-size;background:#654020}#outside{position:fixed;left:0;top:0}");
  const { build } = await import(require.resolve("vite"));
  const react = (await import(require.resolve("@vitejs/plugin-react"))).default;
  await build({ configFile: false, root: harness, plugins: [react()], cacheDir: path.join(output, "vite-cache"), resolve: { alias: { react: path.join(root, "web/node_modules/react"), "react-dom": path.join(root, "web/node_modules/react-dom") } }, build: { outDir: bundle, emptyOutDir: true } });
  server = createServer(async (request, response) => {
    const pathname = decodeURIComponent(new URL(request.url ?? "/", "http://127.0.0.1").pathname);
    const file = path.resolve(bundle, "." + (pathname === "/" ? "/index.html" : pathname));
    if (!file.startsWith(bundle + path.sep)) { response.writeHead(400).end(); return; }
    try {
      const bytes = await readFile(file);
      response.setHeader("Content-Type", file.endsWith(".js") ? "application/javascript" : file.endsWith(".css") ? "text/css" : "text/html");
      response.end(bytes);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  await browser("open", origin);
  started = true;
  const endpoint = await browser("get", "cdp-url");
  socket = new WebSocket(typeof endpoint === "string" ? endpoint : endpoint.url ?? endpoint.cdpUrl ?? endpoint.value);
  await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(String(data));
    const request = requests.get(message.id);
    if (!request) return;
    requests.delete(message.id);clearTimeout(request.timer);
    if (message.error) request.reject(Error(message.error.message)); else request.resolve(message.result);
  };
  const targets = await cdp("Target.getTargets", {}, undefined);
  const target = targets.targetInfos.find(item => item.type === "page" && item.url.startsWith(origin));
  assert.ok(target);
  attached = (await cdp("Target.attachToTarget", { targetId: target.targetId, flatten: true }, undefined)).sessionId;
  await cdp("Page.enable");
  await cdp("Runtime.enable");
  for (const device of [{ name: "desktop", width: 1280, height: 900, touch: false }, { name: "phone", width: 320, height: 780, touch: true }, { name: "pad", width: 768, height: 1024, touch: true }]) {
    touchDevice = device.touch;
    await cdp("Emulation.setDeviceMetricsOverride", { width: device.width, height: device.height, deviceScaleFactor: 1, mobile: device.touch });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: device.touch, maxTouchPoints: 5 });
    await browser("open", origin);
    await waitFor("Boolean(document.querySelector('[role=dialog][aria-label=\"RuneMaster 游戏菜单\"]'))");
    check(`${device.name}-continue-initial-focus`, await evaluate("document.activeElement?.textContent.trim()==='继续游戏'"), {});
    const geometry = await evaluate("(() => {const dialog=document.querySelector('[role=dialog]');const bounds=dialog.getBoundingClientRect();return {x:Math.round(bounds.x),y:Math.round(bounds.y),right:Math.round(bounds.right),bottom:Math.round(bounds.bottom),buttons:[...dialog.querySelectorAll('button')].map(button=>{const r=button.getBoundingClientRect();return {width:Math.round(r.width),height:Math.round(r.height)}})}})()");
    check(`${device.name}-visible-touch-targets`, geometry.x >= 0 && geometry.y >= 0 && geometry.right <= device.width && geometry.bottom <= device.height && geometry.buttons.every(rectangle => rectangle.width >= 44 && rectangle.height >= 44), geometry);
    await browser("press", "Shift+Tab");
    check(`${device.name}-backward-focus-trap`, await evaluate("document.activeElement?.textContent.trim()==='玩法速查'"), {});
    await browser("press", "Tab");
    check(`${device.name}-forward-focus-trap`, await evaluate("document.activeElement?.textContent.trim()==='继续游戏'"), {});
    await screenshot(`${device.name}-main`);
    await button("重新开始本局");
    await waitFor("document.activeElement?.textContent.trim()==='取消'");
    check(`${device.name}-restart-needs-confirmation`, (await evaluate("window.menuCalls.filter(call=>call.type==='restart').length")) === 0, {});
    await button("取消");
    check(`${device.name}-cancel-preserves-progress`, (await evaluate("window.menuCalls.filter(call=>call.type==='restart').length")) === 0, {});
    await button("重新开始本局");
    await screenshot(`${device.name}-restart`);
    await button("确认重新开始");
    check(`${device.name}-confirmed-restart`, (await evaluate("window.menuCalls.filter(call=>call.type==='restart').length")) === 1, {});
    await browser("press", "Escape");
    await button("保存并退出");
    check(`${device.name}-save-callback`, (await evaluate("window.menuCalls.filter(call=>call.type==='save').length")) === 1, {});
    await button("声音设置");
    await waitFor("Boolean(document.querySelector('input[aria-label=\"音乐音量\"]'))");
    await browser("focus", "input[aria-label=\"音效音量\"]");
    await browser("press", "Home");
    await browser("press", "ArrowRight");
    check(`${device.name}-effects-integer-basis-points`, (await evaluate("window.menuCalls.filter(call=>call.type==='effect').at(-1)?.value")) === 100, {});
    await browser("focus", "input[aria-label=\"音乐音量\"]");
    await browser("press", "End");
    check(`${device.name}-music-independent-control`, (await evaluate("window.menuCalls.filter(call=>call.type==='music').at(-1)?.value")) === 10000 && (await evaluate("window.menuCalls.filter(call=>call.type==='effect').at(-1)?.value")) === 100, {});
    if (device.touch) {
      const position = await evaluate("(() => {const r=document.querySelector('input[aria-label=\"音乐音量\"]').getBoundingClientRect();return {x:Math.round(r.left+r.width/3),y:Math.round(r.top+r.height/2)}})()");
      await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ id: 1, ...position }] });
      await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      const changed = await waitFor("(() => {const value=window.menuCalls.filter(call=>call.type==='music').at(-1)?.value;return Number.isSafeInteger(value)&&value>1000&&value<9000?value:false})()");
      check(`${device.name}-trusted-touch-slider`, Number.isSafeInteger(changed) && await evaluate("window.menuTouches.some(event=>event.trusted&&event.pointerType==='touch')"), { basisPoints: changed });
    }
    await screenshot(`${device.name}-sound`);
    await browser("press", "Escape");
    check(`${device.name}-escape-returns-from-subpage`, (await evaluate("window.menuCalls.filter(call=>call.type==='continue').length")) === 0 && await evaluate("Boolean([...document.querySelectorAll('button')].find(button=>button.textContent.trim()==='声音设置'))"), {});
    await button("玩法速查");
    check(`${device.name}-rules-visible`, await evaluate("document.querySelector('[role=dialog]').textContent.includes('四颗同色')"), {});
    await browser("press", "Escape");
    await evaluate("window.menuSetControls({busy:true,canRestart:false,canSave:false,notice:'保存失败，请重试'})");
    const permissions = await waitFor("(() => {const all=[...document.querySelectorAll('button')];const restart=all.find(button=>button.textContent.trim()==='重新开始本局');const save=all.find(button=>button.textContent.trim()==='保存并退出');return restart?.disabled&&save?.disabled&&document.querySelector('[role=alert]')?.textContent==='保存失败，请重试'})()");
    check(`${device.name}-permissions-and-visible-error`, permissions, {});
    await evaluate("window.menuSetControls({busy:false,canRestart:true,canSave:true,notice:''})");
    await button("继续游戏");
    check(`${device.name}-continue-button`, (await evaluate("window.menuCalls.filter(call=>call.type==='continue').length")) === 1, {});
    await browser("press", "Escape");
    check(`${device.name}-main-escape-continues`, (await evaluate("window.menuCalls.filter(call=>call.type==='continue').length")) === 2, {});
    report.devices.push(device);
  }
  report.passed = true;
} catch (error) {
  report.error = String([error.stack ?? error, error.stdout, error.stderr].filter(Boolean).join("\n"));
  if (socket) try { await screenshot("failure"); } catch {}
} finally {
  if (started) try { await browser("close"); } catch {}
  socket?.close();
  for (const request of requests.values()) { clearTimeout(request.timer); request.reject(Error("Verification ended")); }
  if (server) await new Promise(resolve => server.close(resolve));
  for (const directory of [harness, bundle, "profile", "tmp", "cache", "s", "vite-cache"]) await rm(path.isAbsolute(directory) ? directory : path.join(output, directory), { recursive: true, force: true });
  if (report.passed) await rm(path.join(output, "failure.png"), { force: true });
  await writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2) + "\n");
}
process.stdout.write(JSON.stringify({ passed: report.passed, checks: report.checks.length, report: path.relative(root, path.join(output, "report.json")) }) + "\n");
process.exitCode = report.passed ? 0 : 1;
