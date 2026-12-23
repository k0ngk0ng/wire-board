import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

test("fullscreen exit moves with trusted pointers and chat retains the exact brand color", { timeout: 300000 }, async () => {
  const root = fileURLToPath(new URL("../../", import.meta.url));
  const phase = process.env.FULLSCREEN_DRAG_PHASE ?? "acceptance";
  assert.match(phase, /^[a-z][a-z0-9-]*$/);
  const output = path.join(root, ".local/runemaster/ui-controls", phase);
  const temporary = path.join(output, "temporary");
  const execute = promisify(execFile);
  const require = createRequire(new URL("../package.json", import.meta.url));
  const environment = { ...process.env, TMPDIR: path.join(root, ".local/runemaster/tmp"), AGENT_BROWSER_PROFILE: path.join(temporary, "profile"), AGENT_BROWSER_SOCKET_DIR: "s", AGENT_BROWSER_NO_VERSION_CHECK: "1", AGENT_BROWSER_ARGS: `${process.env.GITHUB_ACTIONS === "true" ? "--no-sandbox," : ""}--disable-breakpad,--disable-crash-reporter,--disable-component-update,--no-first-run,--disk-cache-dir=${path.join(temporary, "cache")}` };
  for (const directory of [output, temporary, environment.TMPDIR, environment.AGENT_BROWSER_PROFILE, path.join(output, "s")]) await mkdir(directory, { recursive: true });
  const report = { passed: false, command: "node --test web/tests/fullscreen-drag-browser.test.mjs", scope: "Compiled shared GameFullscreen and Chat with trusted Chrome mouse, keyboard and CDP touch; no game rules or physical-device claim", checks: [], screenshots: [], sources: {} };
  const session = (await execute("agent-browser", ["session", "id", "--scope", "worktree", "--prefix", "rm-drag"], { cwd: output, env: environment })).stdout.trim();
  let server;
  let socket;
  let attached;
  let serial = 0;
  const requests = new Map();
  const browser = async (...commandArguments) => {
    const { stdout } = await execute("agent-browser", ["--session", session, ...commandArguments, "--json"], { cwd: output, env: environment, timeout: 30000, maxBuffer: 4 << 20 });
    const value = JSON.parse(stdout);
    assert.ok(value.success, stdout);
    return value.data;
  };
  const cdp = (method, params = {}, sessionId = attached) => new Promise((resolve, reject) => {
    const id = ++serial;
    const timer = setTimeout(() => { requests.delete(id); reject(Error(`CDP timeout ${method}`)); }, 15000);
    requests.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  const evaluate = async expression => {
    const value = await cdp("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    assert.ok(!value.exceptionDetails, JSON.stringify(value.exceptionDetails));
    return value.result.value;
  };
  const frames = () => evaluate("new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(resolve))))");
  const wait = async expression => {
    for (let attempt = 0; attempt < 100; attempt++) {
      if (await evaluate(expression)) return;
      await new Promise(resolve => setTimeout(resolve, 30));
    }
    throw Error(`Condition timed out ${expression}`);
  };
  const check = (name, passed, detail) => { report.checks.push({ name, passed: !!passed, detail }); assert.ok(passed, `${name}: ${JSON.stringify(detail)}`); };
  const rectangle = selector => evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {left:Math.round(r.left*1000),top:Math.round(r.top*1000),right:Math.round(r.right*1000),bottom:Math.round(r.bottom*1000),width:Math.round(r.width*1000),height:Math.round(r.height*1000)}})()`);
  const center = async selector => { const r = await rectangle(selector); return { x: Math.round((r.left + r.right) / 2000), y: Math.round((r.top + r.bottom) / 2000) }; };
  const capture = async name => {
    const image = await cdp("Page.captureScreenshot", { format: "png", captureBeyondViewport: false });
    const file = path.join(output, name + ".png");
    await writeFile(file, Buffer.from(image.data, "base64"));
    report.screenshots.push(path.relative(root, file));
  };
  const viewport = async (width, height, touch) => {
    await cdp("Emulation.setDeviceMetricsOverride", { width, height, screenWidth: width, screenHeight: height, deviceScaleFactor: 1, mobile: touch });
    await cdp("Emulation.setTouchEmulationEnabled", { enabled: touch, maxTouchPoints: 5 });
    await frames();
  };
  const pointer = async (type, point, touch) => {
    if (touch) await cdp("Input.dispatchTouchEvent", { type: { down: "touchStart", move: "touchMove", up: "touchEnd", cancel: "touchCancel" }[type], touchPoints: type === "up" || type === "cancel" ? [] : [{ id: 1, ...point }] });
    else await cdp("Input.dispatchMouseEvent", { type: { down: "mousePressed", move: "mouseMoved", up: "mouseReleased" }[type], ...point, button: "left", buttons: type === "up" ? 0 : 1, clickCount: type === "move" ? 0 : 1 });
    await frames();
  };
  const activate = async (selector, touch) => { await evaluate(`document.querySelector(${JSON.stringify(selector)}).scrollIntoView({block:"nearest",inline:"nearest"});true`); const point = await center(selector); await pointer("down", point, touch); await pointer("up", point, touch); };
  const color = async name => {
    const value = await evaluate("(()=>{const s=getComputedStyle(document.querySelector('.chat-toggle'));return {background:s.backgroundColor,color:s.color,filter:s.filter,opacity:s.opacity}})()");
    check(name, value.background === "rgb(0, 160, 208)" && value.color === "rgb(18, 18, 18)" && value.filter === "none" && value.opacity === "1", value);
  };
  try {
    for (const file of ["web/src/ui/fullscreen-drag.ts", "web/src/ui/room-fullscreen.tsx", "web/src/ui/room-fullscreen.css", "web/src/ui/platform.css", "web/src/style.css", "web/src/chat.tsx", "web/tests/fullscreen-drag-browser.test.mjs"]) report.sources[file] = createHash("sha256").update(await readFile(path.join(root, file))).digest("hex");
    await writeFile(path.join(temporary, "fixture.tsx"), `import {useEffect,useRef,useState} from 'react';import {createRoot} from 'react-dom/client';import {GameFullscreen} from ${JSON.stringify(path.join(root, "web/src/ui/room-fullscreen.tsx"))};import {Chat} from ${JSON.stringify(path.join(root, "web/src/chat.tsx"))};import ${JSON.stringify(path.join(root, "web/src/style.css"))};import ${JSON.stringify(path.join(root, "web/src/ui/platform.css"))};import ${JSON.stringify(path.join(root, "web/src/ui/launcher.css"))};const probe={mounts:0,actions:0,pointers:[]};window.controlProbe=probe;document.addEventListener('pointerdown',event=>probe.pointers.push({trusted:event.isTrusted,type:event.pointerType,id:event.pointerId}),true);function Board(){const [snapshot,setSnapshot]=useState(0);useEffect(()=>{probe.mounts++;probe.update=()=>setSnapshot(value=>value+1)},[]);return <section data-game-focus tabIndex={-1} onPointerDown={()=>probe.actions++} style={{position:'relative',height:'100%',minHeight:400,background:'#181818',color:'#fff'}}><div data-fullscreen-protected style={{position:'absolute',right:8,top:8,width:120,height:70}}>必要 HUD {snapshot}</div><button data-game-action style={{position:'absolute',left:'45%',top:'45%'}}>游戏动作</button>{snapshot>0&&<button data-snapshot style={{position:'absolute',left:16,bottom:16}}>更新后的菜单</button>}</section>}function App(){const ref=useRef(null);const [ready,setReady]=useState(false);const [target,setTarget]=useState(null);const [actions,setActions]=useState(true);probe.toolbar=setActions;return <main className="joyverse"><header data-platform><input defaultValue="房间"/><button data-enter disabled={!ready} onClick={()=>ref.current.enter()}>全屏</button><button data-normal-save>保存并退出</button></header><GameFullscreen ref={ref} scope="drag-test" enabled onReadyChange={setReady} onChatTargetChange={setTarget} status={<span>进行中</span>} toolbarActions={actions?<button data-autoplay>取消托管</button>:undefined}><Board/></GameFullscreen><Chat room={{id:'drag',you:0,seats:[{id:'player',name:'玩家'}],chat:[]}} userId="player" send={async()=>{}} fullscreenTarget={target}/></main>}createRoot(document.getElementById('root')).render(<App/>);`);
    await require("esbuild").build({ entryPoints: [path.join(temporary, "fixture.tsx")], outfile: path.join(temporary, "fixture.js"), bundle: true, jsx: "automatic", nodePaths: [path.join(root, "web/node_modules")], define: { "process.env.NODE_ENV": '"production"' }, legalComments: "none", loader: { ".svg": "file", ".png": "file", ".webp": "file", ".woff2": "file" } });
    await writeFile(path.join(temporary, "index.html"), '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="fixture.css"><div id="root"></div><div style="height:1600px"></div><script src="fixture.js"></script></html>');
    server = createServer(async (request, response) => {
      const name = new URL(request.url, "http://127.0.0.1").pathname.slice(1) || "index.html";
      if (!/^[a-zA-Z0-9_.-]+$/.test(name)) { response.writeHead(400).end(); return; }
      try { response.writeHead(200, { "Content-Type": name.endsWith(".js") ? "application/javascript" : name.endsWith(".css") ? "text/css" : "text/html" }); response.end(await readFile(path.join(temporary, name))); } catch { response.end(); }
    });
    await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
    const origin = `http://127.0.0.1:${server.address().port}`;
    await browser("open", origin);
    const endpoint = await browser("get", "cdp-url");
    socket = new WebSocket(typeof endpoint === "string" ? endpoint : endpoint.cdpUrl);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    socket.onmessage = ({ data }) => { const value = JSON.parse(String(data)); const request = requests.get(value.id); if (!request) return; requests.delete(value.id); clearTimeout(request.timer); value.error ? request.reject(Error(value.error.message)) : request.resolve(value.result); };
    const { targetInfos } = await cdp("Target.getTargets");
    attached = (await cdp("Target.attachToTarget", { targetId: targetInfos.find(item => item.type === "page" && item.url.startsWith(origin)).targetId, flatten: true })).sessionId;
    for (const device of [{ name: "desktop", width: 1280, height: 900, touch: false }, { name: "phone", width: 320, height: 780, touch: true }, { name: "phone-landscape", width: 844, height: 390, touch: true }, { name: "pad", width: 768, height: 1024, touch: true }]) {
      for (const mode of ["native", "page"]) {
        const name = `${device.name}-${mode}`;
        await cdp("Page.navigate", { url: origin });
        await wait("!!document.querySelector('[data-enter]:not(:disabled)')");
        await viewport(device.width, device.height, device.touch);
        await color(name + "-normal-brand-color");
        await activate(".chat-toggle", device.touch);
        await browser("fill", ".chat-panel textarea", "拖动与全屏切换后保留的草稿");
        await activate('button[aria-label="收起聊天"]', device.touch);
        if (mode === "page") await evaluate("Element.prototype.requestFullscreen=()=>Promise.reject(Error('fallback'));true");
        await evaluate("window.scrollTo(0,120);true");
        await activate("[data-enter]", device.touch);
        await wait(`!!document.querySelector('[data-room-fullscreen="${mode}"]')`);
        check(name + "-draggable-target", await evaluate("document.querySelector('[data-fullscreen-toggle]').hasAttribute('data-fullscreen-draggable')"));
        const initial = await rectangle("[data-fullscreen-toggle]");
        check(name + "-touch-target", initial.width >= 44000 && initial.height >= 44000, initial);
        const start = await center("[data-fullscreen-toggle]");
        const end = { x: Math.round(device.width / 3), y: Math.round(device.height / 2) };
        await pointer("down", start, device.touch);
        await pointer("move", end, device.touch);
        check(name + "-drag-active", await evaluate("document.querySelector('[data-fullscreen-toggle]').hasAttribute('data-fullscreen-dragging')"));
        await pointer("up", end, device.touch);
        check(name + "-drag-does-not-exit", await evaluate("!!document.querySelector('[data-room-fullscreen]')"));
        const moved = await rectangle("[data-fullscreen-toggle]");
        check(name + "-button-follows-pointer", Math.abs(moved.left - initial.left) >= 30000 && Math.abs(moved.top - initial.top) >= 30000, { initial, moved });
        check(name + "-no-game-input-or-remount", await evaluate("window.controlProbe.actions===0&&window.controlProbe.mounts===1&&!document.querySelector('[data-fullscreen-dragging]')"));
        await evaluate("window.controlProbe.update();true");
        await frames();
        check(name + "-snapshot-keeps-position", JSON.stringify(await rectangle("[data-fullscreen-toggle]")) === JSON.stringify(moved), moved);
        await evaluate("window.controlProbe.toolbar(false);true");
        await frames();
        check(name + "-toolbar-change-keeps-exit-position", JSON.stringify(await rectangle("[data-fullscreen-toggle]")) === JSON.stringify(moved), { moved, after: await rectangle("[data-fullscreen-toggle]") });
        await evaluate("window.controlProbe.toolbar(true);true");
        await frames();
        const reservation = await evaluate("(() => {const style=getComputedStyle(document.querySelector('[data-room-fullscreen]'));return {bottom:Math.round(parseFloat(style.getPropertyValue('--game-fullscreen-toolbar-bottom'))*1000),offset:Math.round(parseFloat(style.getPropertyValue('--game-fullscreen-toolbar-offset'))*1000)}})()");
        check(name + "-drag-keeps-game-layout", reservation.bottom <= 80000 && reservation.offset === 0, reservation);
        const lostStart = await center("[data-fullscreen-toggle]");
        await pointer("down", lostStart, device.touch);
        if (device.touch) {
          await cdp("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ id: 1, ...lostStart }, { id: 2, x: lostStart.x + 12, y: lostStart.y + 12 }] });
          await cdp("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ id: 1, ...lostStart }, { id: 2, x: lostStart.x + 32, y: lostStart.y + 22 }] });
          await cdp("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [{ id: 1, ...lostStart }] });
          await frames();
          check(name + "-second-finger-does-not-move", JSON.stringify(await rectangle("[data-fullscreen-toggle]")) === JSON.stringify(moved));
        }
        await evaluate("(() => {const button=document.querySelector('[data-fullscreen-toggle]');for(const event of window.controlProbe.pointers)if(button.hasPointerCapture(event.id))button.releasePointerCapture(event.id)})()");
        await pointer("up", lostStart, device.touch);
        check(name + "-lost-capture-releases", await evaluate("!!document.querySelector('[data-room-fullscreen]')&&!document.querySelector('[data-fullscreen-dragging]')"));
        await capture(name + "-moved");
        await color(name + "-fullscreen-brand-color");
        if (!device.touch) { await browser("hover", ".chat-toggle"); await color(name + "-hover-brand-color"); }

        const chat = await center(".chat-toggle");
        await pointer("down", chat, device.touch);
        await color(name + "-pressed-brand-color");
        const chatEnd = { x: Math.round(device.width / 2), y: Math.round(device.height * 3 / 4) };
        await pointer("move", chatEnd, device.touch);
        await color(name + "-dragged-brand-color");
        await pointer("up", chatEnd, device.touch);
        check(name + "-chat-drag-not-open", await evaluate("!document.querySelector('.chat-panel')"));
        await activate(".chat-toggle", device.touch);
        await wait("!!document.querySelector('.chat-panel textarea')");
        check(name + "-draft-retained", await evaluate("document.querySelector('.chat-panel textarea').value==='拖动与全屏切换后保留的草稿'"));
        await activate('button[aria-label="收起聊天"]', device.touch);
        const cancelStart = await center("[data-fullscreen-toggle]");
        await pointer("down", cancelStart, device.touch);
        await pointer("move", { x: cancelStart.x + 30, y: cancelStart.y + 20 }, device.touch);
        if (device.touch) await pointer("cancel", cancelStart, true);
        else { await evaluate("window.dispatchEvent(new Event('blur'));true"); await pointer("up", cancelStart, false); }
        check(name + "-cancel-releases", await evaluate("!!document.querySelector('[data-room-fullscreen]')&&!document.querySelector('[data-fullscreen-dragging]')"));
        const edgeStart = await center("[data-fullscreen-toggle]");
        const edge = { x: device.width - 1, y: device.height - 1 };
        await pointer("down", edgeStart, device.touch);
        await pointer("move", edge, device.touch);
        await pointer("up", edge, device.touch);
        const bounded = await rectangle("[data-fullscreen-toggle]");
        check(name + "-safe-bounds", bounded.left >= 8000 && bounded.top >= 8000 && bounded.right <= device.width * 1000 - 8000 && bounded.bottom <= device.height * 1000 - 8000, bounded);
        await viewport(device.height, device.width, device.touch);
        const rotated = await rectangle("[data-fullscreen-toggle]");
        check(name + "-rotation-clamps", rotated.left >= 8000 && rotated.top >= 8000 && rotated.right <= device.height * 1000 - 8000 && rotated.bottom <= device.width * 1000 - 8000, rotated);
        check(name + "-cancel-autoplay-retained", await evaluate("!!document.querySelector('[data-autoplay]')"));
        await activate("[data-fullscreen-toggle]", device.touch);
        await wait("!document.querySelector('[data-room-fullscreen]')");
        check(name + "-click-exits-and-restores", await evaluate("!document.querySelector('[data-platform]').inert&&document.documentElement.style.overflow===''&&window.controlProbe.mounts===1&&!!document.querySelector('[data-normal-save]')"));
        await viewport(device.width, device.height, device.touch);
        await activate("[data-enter]", device.touch);
        await wait("!!document.querySelector('[data-room-fullscreen]')");
        await browser("press", "Escape");
        await wait("!document.querySelector('[data-room-fullscreen]')");
        check(name + "-escape-and-trusted-events", await evaluate(`window.controlProbe.mounts===1&&window.controlProbe.pointers.some(event=>event.trusted&&event.type==='${device.touch ? "touch" : "mouse"}')`));
      }
    }
    report.passed = true;
  } catch (error) {
    report.error = error.stack ?? String(error);
    if (socket) try { await capture("failure"); } catch {}
    throw error;
  } finally {
    try { await browser("close"); } catch {}
    socket?.close();
    for (const request of requests.values()) { clearTimeout(request.timer); request.reject(Error("Verification ended")); }
    if (server) await new Promise(resolve => server.close(resolve));
    await rm(temporary, { recursive: true, force: true });
    await rm(path.join(output, "s"), { recursive: true, force: true });
    if (report.passed) await rm(path.join(output, "failure.png"), { force: true });
    await writeFile(path.join(output, "report.json"), JSON.stringify(report, null, 2) + "\n");
  }
});
