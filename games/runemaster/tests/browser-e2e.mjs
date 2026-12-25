import assert from "node:assert/strict";
import { execFile, execFileSync, spawn } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { verifyMenuActions, verifyResponsiveSwap, verifySpiritPalette } from "./refinement-browser.mjs";

const execute = promisify(execFile);
const root = fileURLToPath(new URL("../../..", import.meta.url));
const variant = process.env.RUNEMASTER_BROWSER_VARIANT ?? "local";
assert.match(variant, /^[a-z][a-z0-9-]*$/);
const out = path.join(root, ".local/runemaster/verification", variant === "local" ? "browser" : `browser-${variant}`);
const temporary = path.join(root, ".local/runemaster/browser-temp");
const cache = path.join(root, ".local/runemaster/cache");
const site = path.resolve(root, process.env.RUNEMASTER_WEB_DIR ?? ".local/runemaster/site");
const session = "rune-followup-e2e";
const socketDirectory = path.resolve(root, process.env.RUNEMASTER_BROWSER_SOCKET_DIR ?? ".local/runemaster/s");
const sharedGitDirectory = path.resolve(root, execFileSync("git", ["rev-parse", "--git-common-dir"], { cwd: root, encoding: "utf8" }).trim());
const taskDirectory = path.resolve(sharedGitDirectory, "../.local/runemaster");
const socketRelative = path.relative(taskDirectory, socketDirectory);
assert.ok(socketRelative !== ".." && !socketRelative.startsWith(`..${path.sep}`) && !path.isAbsolute(socketRelative), "browser socket must remain inside this game's workspace artifacts");
const report = { passed: false, variant, scope: "Real authenticated Wire Board HTTP and SQLite with compiled web app and Chrome trusted mouse, keyboard and CDP touch", checks: [], devices: [], screenshots: [] };

async function freePort() {
  return new Promise((resolve, reject) => {
    const listener = net.createServer();
    listener.on("error", reject);
    listener.listen(0, "127.0.0.1", () => {
      const address = listener.address();
      const port = typeof address === "object" && address ? address.port : 0;
      listener.close(() => resolve(port));
    });
  });
}

function check(name, passed, detail) {
  report.checks.push({ name, passed: Boolean(passed), detail });
  assert.ok(passed, `${name} ${JSON.stringify(detail)}`);
}

function bestMove(board, columns, previous) {
  const directions = [[1, 0], [0, 1], [1, 1], [1, -1]];
  const rankBoard = cells => {
    let score = 0;
    for (let i = 0; i < cells.length; i++) {
      for (const [dx, dy] of directions) {
        const x = i % columns;
        const y = Math.floor(i / columns);
        const beforeX = x - dx;
        const beforeY = y - dy;
        if (beforeX >= 0 && beforeX < columns && beforeY >= 0 && beforeY * columns + beforeX < cells.length && cells[beforeY * columns + beforeX].color === cells[i].color) continue;
        let length = 0;
        let spirits = 0;
        for (let nextX = x, nextY = y; nextX >= 0 && nextX < columns && nextY >= 0 && nextY * columns + nextX < cells.length && cells[nextY * columns + nextX].color === cells[i].color; nextX += dx, nextY += dy) {
          length++;
          spirits += cells[nextY * columns + nextX].spirit ? 1 : 0;
        }
        if (length >= 4) score += 100000 + length * 10000 + spirits * 20000;
        else if (length === 3) score += 250;
        else if (length === 2) score += 8;
      }
    }
    return score;
  };
  let best;
  for (let a = 0; a < board.length; a++) {
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const x = a % columns + dx;
        const y = Math.floor(a / columns) + dy;
        const b = y * columns + x;
        if (x < 0 || x >= columns || y < 0 || b >= board.length || b <= a || board[a].frozen || board[b].frozen || board[a].color === board[b].color) continue;
        const next = board.slice();
        [next[a], next[b]] = [next[b], next[a]];
        const signature = next.map(cell => cell.color).join("");
        const rank = rankBoard(next) - (previous.get(signature) ?? 0) * 10000;
        if (!best || rank > best.rank) best = { a, b, rank, signature };
      }
    }
  }
  assert.ok(best, "visible board has no legal neighboring exchange");
  previous.set(best.signature, (previous.get(best.signature) ?? 0) + 1);
  return best;
}

function neutralMove(board, columns, diagonal) {
  const hasMatch = cells => cells.some((stone, index) => [[1, 0], [0, 1], [1, 1], [1, -1]].some(([dx, dy]) => {
    const x = index % columns;
    const y = Math.floor(index / columns);
    return [1, 2, 3].every(step => {
      const nextX = x + dx * step;
      const nextY = y + dy * step;
      const next = nextY * columns + nextX;
      return nextX >= 0 && nextX < columns && nextY >= 0 && next < cells.length && !cells[next].frozen && cells[next].color === stone.color;
    });
  }));
  for (let a = 0; a < board.length; a++) {
    for (const dx of diagonal ? [-1, 1] : [1]) {
      const x = a % columns + dx;
      const b = a + dx + (diagonal ? columns : 0);
      if (x < 0 || x >= columns || b >= board.length || board[a].frozen || board[b].frozen) continue;
      const next = board.slice();
      [next[a], next[b]] = [next[b], next[a]];
      if (!hasMatch(next)) return { a, b };
    }
  }
  throw new Error("initial board lacks neutral gesture verification move");
}

async function run() {
  assert.ok(path.relative(root, site) && !path.relative(root, site).startsWith(".."), "browser site must remain inside workspace");
  const imageManifest = JSON.parse(await readFile(path.join(root, "games/runemaster/assets/media-manifest.json"), "utf8"));
  const audioManifest = JSON.parse(await readFile(path.join(root, "games/runemaster/assets/audio-manifest.json"), "utf8"));
  const originalMusic = audioManifest.entries.find(entry => entry.id === "Music_02");
  assert.ok(originalMusic?.durationMs, "original Music_02 duration metadata absent");
  report.originalMusic = { id: originalMusic.id, durationMs: originalMusic.durationMs, sha256: originalMusic.sha256 };
  await rm(temporary, { recursive: true, force: true });
  for (const directory of [out, temporary, path.join(root, ".local/runemaster/tmp"), path.join(root, ".local/runemaster/go-build"), path.join(root, ".local/runemaster/go-mod"), path.join(cache, "telemetry"), path.join(temporary, "profile"), path.join(temporary, "downloads"), socketDirectory]) await mkdir(directory, { recursive: true });
  const environment = {
    ...process.env,
    GOTOOLCHAIN: "local",
    GOMODCACHE: path.join(root, ".local/runemaster/go-mod"),
    GOCACHE: path.join(root, ".local/runemaster/go-build"),
    GOTMPDIR: path.join(root, ".local/runemaster/tmp"),
    TMPDIR: path.join(root, ".local/runemaster/tmp"),
    GOTELEMETRY: "off",
    TEST_TELEMETRY_DIR: path.join(cache, "telemetry"),
    XDG_CACHE_HOME: path.join(temporary, "xdg-cache"),
    XDG_CONFIG_HOME: path.join(temporary, "xdg-config"),
    AGENT_BROWSER_EXECUTABLE_PATH: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    AGENT_BROWSER_PROFILE: path.join(temporary, "profile"),
    AGENT_BROWSER_SOCKET_DIR: socketDirectory,
    AGENT_BROWSER_NO_VERSION_CHECK: "1",
    AGENT_BROWSER_ARGS: `--disable-breakpad,--disable-crash-reporter,--disable-component-update,--no-first-run,--no-default-browser-check,--disk-cache-dir=${path.join(temporary, "chrome-cache")}`,
  };
  const harness = path.join(temporary, "serve_rune.go");
  await writeFile(harness, `package main

import (
  "log"
  "net/http"
  "os"
  runemaster "github.com/k0ngk0ng/wire-board/games/runemaster/server"
  "github.com/k0ngk0ng/wire-board/internal/gameapi"
  "github.com/k0ngk0ng/wire-board/internal/server"
)

func main() {
  application, err := server.New(server.Config{DataDir: os.Args[1], InviteCode: "rune-browser-invite", AdminUsername: "符文浏览器验收", AdminPassword: "rune-browser-password", ClientLoading: true, Modules: []gameapi.Module{runemaster.Module()}}, os.DirFS(os.Args[3]))
  if err != nil { log.Fatal(err) }
  defer application.Close()
  log.Fatal(http.ListenAndServe(os.Args[2], application.Handler()))
}
`);
  const binary = path.join(temporary, "serve_rune");
  await execute("go", ["build", "-mod=readonly", "-o", binary, harness], { cwd: root, env: environment, timeout: 120000 });
  await readFile(path.join(site, "index.html"));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  const server = spawn(binary, [path.join(temporary, "database"), `127.0.0.1:${port}`, site], { cwd: root, env: environment, stdio: ["ignore", "pipe", "pipe"] });
  let serverLog = "";
  server.stderr.on("data", chunk => { serverLog += String(chunk); });
  let socket;
  let attached;
  let serial = 0;
  const pending = new Map();
  const transfers = [];
  const requests = new Map();
  const requestedURLs = new Map();
  const workerTargets = new Set();
  const workerSessions = new Set();
  const resourceErrors = [];
  const browser = async (...args) => {
    let result;
    try {
      result = await execute("agent-browser", ["--session", session, ...args, "--json"], { cwd: root, env: environment, timeout: 40000, maxBuffer: 4 << 20 });
    } catch (error) {
      throw new Error(`agent-browser ${args[0]} failed ${error.stdout ?? ""} ${error.stderr ?? ""}`);
    }
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.success, true, JSON.stringify(parsed));
    return parsed.data;
  };
  const evaluate = async code => (await browser("eval", "-b", Buffer.from(code).toString("base64"))).result;
  const waitFor = async (expression, timeout = 20000) => {
    const until = Date.now() + timeout;
    while (Date.now() < until) {
      const result = await evaluate(expression);
      if (result) return result;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    throw new Error(`browser condition timed out ${expression}`);
  };
  const cdp = (method, params = {}, target = attached) => new Promise((resolve, reject) => {
    const id = ++serial;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} timeout`)); }, 10000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params, ...(target ? { sessionId: target } : {}) }));
  });
  const state = () => evaluate("fetch('/api/state').then(r=>r.json())");
  const current = async () => (await state()).room;
  const idle = () => waitFor("(() => {const stage=document.querySelector('[data-runemaster-ready=\"true\"][data-runemaster-animating=\"false\"]');return !!stage&&(stage.getAttribute('data-runemaster-phase')!=='playing'||!!stage.querySelector('[data-runemaster-cell][aria-disabled=\"false\"]'))})()");
  const settledImages = () => waitFor("(() => {const stage=document.querySelector('[data-runemaster-phase]');if(!stage)return false;const images=[...stage.querySelectorAll('img')];return images.length>0&&images.every(image=>image.complete&&image.naturalWidth>0)?{count:images.length,decoded:true}:false})()");
  const collectResourceErrors = async phase => {
    const observed = await evaluate("window.runeResourceErrors??[]");
    resourceErrors.push(...observed.map(error => ({ phase, ...error })));
    await evaluate("window.runeResourceErrors=[]");
    const gameErrors = resourceErrors.filter(error => error.game || error.kind === "audio");
    report.resourceErrors = resourceErrors;
    check(`${phase}-original-resource-errors-zero`, gameErrors.length === 0, gameErrors);
  };
  const clickNamed = async pattern => {
    const selector = await evaluate(`(() => { const scope=document.querySelector('.rm-menu-dialog')||document;const b=[...scope.querySelectorAll('button')].find(e=>new RegExp(${JSON.stringify(pattern)}).test(e.getAttribute('aria-label')||e.textContent||''));if(!b)return null;b.setAttribute('data-rune-test-button','target');return '[data-rune-test-button="target"]';})()`);
    assert.ok(selector, `button not found ${pattern}`);
    await browser("scrollintoview", selector);
    await browser("click", selector);
    await evaluate("document.querySelector('[data-rune-test-button]')?.removeAttribute('data-rune-test-button')");
  };
  const center = index => evaluate(`(() => {const r=document.querySelector('[data-runemaster-cell="${index}"]').getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)};})()`);
  const centerPair = (a, b) => evaluate(`(() => {const first=document.querySelector('[data-runemaster-cell="${a}"]');first.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});const point=e=>{const r=e.getBoundingClientRect();return {x:Math.round(r.x+r.width/2),y:Math.round(r.y+r.height/2)}};return [point(first),point(document.querySelector('[data-runemaster-cell="${b}"]'))];})()`);
  const mouseSwap = async (a, b) => {
    const [start, end] = await centerPair(a, b);
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...start });
    await cdp("Input.dispatchMouseEvent", { type: "mousePressed", ...start, button: "left", clickCount: 1 });
    await cdp("Input.dispatchMouseEvent", { type: "mouseMoved", ...end, button: "left", buttons: 1 });
    await cdp("Input.dispatchMouseEvent", { type: "mouseReleased", ...end, button: "left", clickCount: 1 });
  };
  const touch = (type, points) => cdp("Input.dispatchTouchEvent", { type, touchPoints: points.map(point => ({ radiusX: 5, radiusY: 5, force: 1, ...point })) });
  const touchSwap = async (a, b) => {
    const [start, end] = await centerPair(a, b);
    await touch("touchStart", [{ id: 1, ...start }]);
    await touch("touchMove", [{ id: 1, ...end }]);
    await touch("touchEnd", []);
  };
  const screen = async name => {
    const destination = path.join(out, name + ".png");
    const viewport = await evaluate("({x:Math.round(scrollX),y:Math.round(scrollY),width:innerWidth,height:innerHeight})");
    const capture = await cdp("Page.captureScreenshot", { format: "png", fromSurface: true, captureBeyondViewport: false, clip: { ...viewport, scale: 1 } });
    const png = Buffer.from(capture.data, "base64");
    const dimensions = { width: png.readUInt32BE(16), height: png.readUInt32BE(20) };
    assert.deepEqual(dimensions, { width: viewport.width, height: viewport.height }, "native screenshot dimensions differ from device viewport");
    await writeFile(destination, png);
    report.screenshotDimensions ??= [];
    report.screenshotDimensions.push({ path: path.relative(root, destination), ...dimensions, viewport });
    report.screenshots.push(path.relative(root, destination));
  };
  const command = async kind => evaluate(`(async()=>{const s=await fetch('/api/state').then(r=>r.json());const q=await fetch('/api/rooms/'+s.room.id,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({type:${JSON.stringify(kind)},version:s.room.version,nonce:'rune-browser-'+crypto.randomUUID()})});if(!q.ok)throw Error(await q.text());return q.json();})()`);
  const observeWorkers = async () => {
    const activeTargets = await cdp("Target.getTargets", {}, null);
    for (const active of activeTargets.targetInfos.filter(item => item.type === "service_worker" && item.url.startsWith(base))) {
      if (workerTargets.has(active.targetId) && workerSessions.size > 0) continue;
      const workerSession = (await cdp("Target.attachToTarget", { targetId: active.targetId, flatten: true }, null)).sessionId;
      workerTargets.add(active.targetId);
      await cdp("Network.enable", {}, workerSession);
      workerSessions.add(workerSession);
    }
  };
  try {
    for (let attempt = 0; attempt < 100; attempt++) {
      try { if ((await fetch(base + "/healthz")).ok) break; } catch {}
      if (attempt === 99) throw new Error(`local server did not start ${serverLog}`);
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    await browser("open", base);
    await browser("set", "viewport", "1280", "900");
    const endpoint = await browser("get", "cdp-url");
    const socketURL = typeof endpoint === "string" ? endpoint : endpoint.url ?? endpoint.cdpUrl ?? endpoint.value;
    socket = new WebSocket(socketURL);
    await new Promise((resolve, reject) => { socket.onopen = resolve; socket.onerror = reject; });
    socket.onmessage = ({ data }) => {
      const message = JSON.parse(String(data));
      const networkIdentity = `${message.sessionId ?? "browser"}:${message.params?.requestId}`;
      if (message.method === "Network.requestWillBeSent") requestedURLs.set(networkIdentity, message.params.request.url);
      if (message.method === "Network.loadingFailed") {
        report.requestFailures ??= [];
        report.requestFailures.push({ url: requestedURLs.get(networkIdentity), error: message.params.errorText, blocked: message.params.blockedReason, cors: message.params.corsErrorStatus });
      }
      if (message.method === "Target.attachedToTarget" && ["service_worker", "worker"].includes(message.params.targetInfo.type)) {
        const workerSession = message.params.sessionId;
        workerTargets.add(message.params.targetInfo.targetId);
        void cdp("Network.enable", {}, workerSession).then(() => workerSessions.add(workerSession)).catch(error => {
          report.workerNetworkErrors ??= [];
          report.workerNetworkErrors.push(String(error));
        });
      }
      if (message.method === "Runtime.exceptionThrown") {
        report.errors ??= [];
        report.errors.push(message.params.exceptionDetails?.exception?.description ?? message.params.exceptionDetails?.text ?? "browser exception");
      }
      if (message.method === "Network.responseReceived") {
        const response = message.params.response;
        requests.set(networkIdentity, { url: response.url, cached: response.fromDiskCache || response.fromServiceWorker || response.fromPrefetchCache, mime: response.mimeType, worker: workerSessions.has(message.sessionId) });
        if (response.status >= 400) {
          report.requestFailures ??= [];
          report.requestFailures.push({ url: response.url, status: response.status, resident: response.headers["X-Wire-Board-Resident"] ?? response.headers["x-wire-board-resident"], worker: workerSessions.has(message.sessionId) });
        }
      }
      if (message.method === "Network.loadingFinished") {
        const record = requests.get(`${message.sessionId ?? "browser"}:${message.params.requestId}`);
        if (record && /^https?:/.test(record.url) && /^(?:image|audio)\//.test(record.mime) && !record.cached && message.params.encodedDataLength > 0) transfers.push({ ...record, bytes: Math.round(message.params.encodedDataLength) });
      }
      const entry = pending.get(message.id);
      if (!entry) return;
      pending.delete(message.id);
      clearTimeout(entry.timer);
      if (message.error) entry.reject(new Error(message.error.message)); else entry.resolve(message.result);
    };
    const targets = await cdp("Target.getTargets", {}, undefined);
    const target = targets.targetInfos.find(item => item.type === "page" && item.url.startsWith(base));
    assert.ok(target, "Chrome page target absent");
    attached = (await cdp("Target.attachToTarget", { targetId: target.targetId, flatten: true }, undefined)).sessionId;
    await cdp("Network.enable");
    await cdp("Page.enable");
    await cdp("Runtime.enable");
    await cdp("Target.setAutoAttach", { autoAttach: true, waitForDebuggerOnStart: false, flatten: true, filter: [{ type: "service_worker" }, { type: "worker" }, { exclude: true }] }, null);
    const mediaObservation = "window.runeAudioSources=[];window.runeAudioContexts=[];if(window.AudioBufferSourceNode){const start=AudioBufferSourceNode.prototype.start;AudioBufferSourceNode.prototype.start=function(...args){window.runeAudioSources.push({at:Math.round(performance.now()),time:Math.round(this.context.currentTime*1000),state:this.context.state,frames:this.buffer?.length??0});return start.apply(this,args)}}if(window.AudioContext){const create=AudioContext.prototype.createMediaStreamDestination;AudioContext.prototype.createMediaStreamDestination=function(...args){const node=create.apply(this,args);window.runeAudioContexts.push({context:this,stream:node.stream});return node}}window.runeMediaEvents=[];for(const kind of ['playing','timeupdate','error'])document.addEventListener(kind,e=>{if(e.target instanceof HTMLMediaElement){const media=e.target;const source=media.currentSrc||media.src;window.runeMediaEvents.push({type:e.type,currentTime:Math.round(media.currentTime*1000),durationMs:Number.isFinite(media.duration)?Math.round(media.duration*1000):0,music:media.hasAttribute('data-platform-music'),spatial:media.hasAttribute('data-platform-spatial'),source:source.startsWith('blob:')?'blob':source?new URL(source,location.href).pathname.split('/').at(-1):'stream',volumeMilli:Math.round(media.volume*1000),paused:media.paused,muted:media.muted,error:media.error?.code??0})}},true)";
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: mediaObservation });
    await evaluate(mediaObservation);
    const resourceObservation = "window.runeResourceErrors=[];document.addEventListener('error',e=>{const node=e.target;const image=node instanceof HTMLImageElement;const svg=node instanceof SVGImageElement;const audio=node instanceof HTMLMediaElement;if(!image&&!svg&&!audio)return;const source=image?node.currentSrc||node.src:svg?node.href.baseVal:node.currentSrc||node.src;window.runeResourceErrors.push({kind:audio?'audio':svg?'svg-image':'image',source,code:audio?node.error?.code??0:0,game:!!node.closest('[data-runemaster-phase]')||source.includes('/runemaster/')||source.includes('/bga/runemaster/')})},true)";
    await cdp("Page.addScriptToEvaluateOnNewDocument", { source: resourceObservation });
    await evaluate(resourceObservation);
    await waitFor("[...document.querySelectorAll('button')].some(b=>(b.getAttribute('aria-label')||b.textContent||'').trim()==='登录')");
    await clickNamed("^登录$");
    await browser("fill", "input[name=name]", "符文浏览器验收");
    await browser("fill", "input[name=password]", "rune-browser-password");
    await browser("click", "button[type=submit]");
    await waitFor("!document.querySelector('input[name=password]') && fetch('/api/state').then(r=>r.json()).then(s=>!!s.user)");
    await waitFor("!!document.querySelector('[data-game-card=runemaster]')");
    await browser("scrollintoview", "[data-game-card=runemaster]");
    await browser("click", "[data-game-card=runemaster]");
    await waitFor("!!document.querySelector('[data-enter-game=runemaster]')");
    await browser("click", "[data-enter-game=runemaster]");
    await waitFor("!!document.querySelector('[data-game-lobby=runemaster] .lobby-create')", 60000);
    await browser("click", "[data-game-lobby=runemaster] .lobby-create");
    await waitFor("!!document.querySelector('[role=dialog] [aria-label=难度]')&&!!document.querySelector('[role=dialog] [aria-label=目标分数]')");
    await browser("select", "[role=dialog] [aria-label=难度]", "normal");
    await browser("fill", "[role=dialog] [aria-label=目标分数]", "1300");
    await browser("press", "Tab");
    await browser("click", "[role=dialog] button[type=submit]");
    await waitFor("[...document.querySelectorAll('button')].some(b=>b.textContent.includes('开始游戏'))");
    check("creation-options-persisted", (await current()).options.difficulty === "normal" && (await current()).options.target === 1300, {});
    check("waiting-room-no-fullscreen", !(await evaluate("[...document.querySelectorAll('button')].some(b=>(b.getAttribute('aria-label')||'')==='全屏')")), {});
    await screen("waiting-room");
    await observeWorkers();
    check("resident-service-worker-network-observed", workerSessions.size > 0, { workers: workerSessions.size });
    const allDevices = [{ name: "desktop", width: 1280, height: 900, touch: false, difficulty: "normal", target: 10000 }, { name: "phone-portrait", width: 320, height: 780, touch: true, difficulty: "hard", target: 5000 }, { name: "phone-landscape", width: 844, height: 390, touch: true, difficulty: "easy", target: 500 }, { name: "pad-portrait", width: 768, height: 1024, touch: true, difficulty: "normal", target: 1200 }, { name: "pad-landscape", width: 1024, height: 768, touch: true, difficulty: "hard", target: 1000 }];
    const requested = process.env.RUNEMASTER_BROWSER_DEVICES?.split(",").filter(Boolean);
    if (requested) assert.ok(requested.every(name => allDevices.some(device => device.name === name)), "unknown browser device filter");
    const devices = requested ? allDevices.filter(device => requested.includes(device.name)) : allDevices;
    for (let deviceIndex = 0; deviceIndex < devices.length; deviceIndex++) {
      const device = devices[deviceIndex];
      if (deviceIndex > 0) await command("rematch");
      await cdp("Emulation.setDeviceMetricsOverride", { width: device.width, height: device.height, deviceScaleFactor: 1, mobile: device.touch });
      await cdp("Emulation.setTouchEmulationEnabled", { enabled: device.touch, maxTouchPoints: 5 });
      await browser("select", "[aria-label=难度]", device.difficulty);
      await waitFor(`fetch('/api/state').then(r=>r.json()).then(s=>s.room.options.difficulty===${JSON.stringify(device.difficulty)})`);
      await waitFor("!document.querySelector('[aria-label=目标分数]').disabled");
      await browser("fill", "[aria-label=目标分数]", String(device.target));
      await browser("press", "Tab");
      await waitFor(`fetch('/api/state').then(r=>r.json()).then(s=>s.room.options.target===${device.target})`);
      await clickNamed("开始游戏");
      await idle();
      const configured = (await current()).game.data;
      check(`${device.name}-custom-goal-and-native-difficulty`, configured.target === device.target && configured.difficulty === device.difficulty && configured.lives === (device.difficulty === "hard" ? 1 : 3), { target: configured.target, difficulty: configured.difficulty, lives: configured.lives });
      check(`${device.name}-mode-hud-uses-selected-original-image`, await evaluate(`document.querySelector('.rm-mode-label').alt===${JSON.stringify(device.difficulty.toUpperCase())}`), {});
      check(`${device.name}-settled-original-images-decoded`, (await settledImages()).decoded, {});
      if (deviceIndex === 0) {
        await observeWorkers();
        if (variant === "cdn" || variant.endsWith("-cdn")) {
          const cold = transfers.filter(entry => entry.worker && /^https:/.test(entry.url) && entry.url.includes("/bga/runemaster/"));
          check("cold-original-cdn-media-network-observed", cold.length > 0, { downloads: cold.length, bytes: cold.reduce((sum, entry) => sum + entry.bytes, 0) });
        }
      }
      await evaluate("window.runeTrustedInputs=[];for(const kind of ['pointerdown','pointerup','pointercancel','keydown','contextmenu','selectstart'])document.addEventListener(kind,e=>window.runeTrustedInputs.push({type:e.type,trusted:e.isTrusted,pointerType:e.pointerType||'',key:e.key||''}),true)");
      await evaluate("window.runeAnimationStates=[];new MutationObserver(()=>window.runeAnimationStates.push(document.querySelector('[data-runemaster-phase]')?.getAttribute('data-runemaster-animating'))).observe(document.querySelector('[data-runemaster-phase]'),{attributes:true,attributeFilter:['data-runemaster-animating']})");
      const baseline = transfers.length;
      let room = await current();
      const before = room.game.data.moves;
      const diagonalMove = neutralMove(room.game.data.board, room.game.data.columns, true);
      if (device.touch) await touchSwap(diagonalMove.a, diagonalMove.b); else await mouseSwap(diagonalMove.a, diagonalMove.b);
      await waitFor(`fetch('/api/state').then(r=>r.json()).then(s=>s.room.game.data.moves>${before})`);
      await idle();
      check(`${device.name}-diagonal-native-exchange`, (await current()).game.data.moves === before + 1, { from: diagonalMove.a, to: diagonalMove.b });
      const firstAnimation = await evaluate("window.runeAnimationStates");
      check(`${device.name}-first-swap-presented`, firstAnimation.includes("true"), firstAnimation);
      const refinementHarness = { cdp, socket, evaluate, waitFor, current, centerPair, check, idle, screen, clickNamed, browser };
      if (["desktop", "phone-portrait"].includes(device.name)) {
        const candidate = neutralMove((await current()).game.data.board, 5, false);
        report.motion ??= [];
        report.motion.push(await verifyResponsiveSwap(refinementHarness, device, candidate, device.touch ? 1000 : 300, false));
        const refusal = neutralMove((await current()).game.data.board, 5, false);
        report.motion.push(await verifyResponsiveSwap(refinementHarness, device, refusal, 300, true));
      }

      if (!device.touch) {
        const captureStarted = await evaluate("(() => {const output=document.querySelector('audio[data-platform-spatial]');if(!output?.srcObject||!MediaRecorder.isTypeSupported('audio/webm;codecs=opus'))return false;const recorder=new MediaRecorder(output.srcObject,{mimeType:'audio/webm;codecs=opus'});window.runeCapture={recorder,chunks:[],keys:JSON.parse(output.dataset.spatialVoices||'[]').map(v=>v.key)};const observer=new MutationObserver(()=>window.runeCapture.keys.push(...JSON.parse(output.dataset.spatialVoices||'[]').map(v=>v.key)));observer.observe(output,{attributes:true,attributeFilter:['data-spatial-voices']});window.runeCapture.observer=observer;recorder.ondataavailable=e=>{if(e.data.size)window.runeCapture.chunks.push(e.data)};recorder.start(50);return {volumeMilli:Math.round(output.volume*1000),muted:output.muted,paused:output.paused,state:output.dataset.spatialState}})()");
        check("original-transient-output-capture-started", captureStarted && captureStarted.volumeMilli > 0 && !captureStarted.muted && !captureStarted.paused && captureStarted.state === "playing", captureStarted);
        await browser("click", "[data-runemaster-cell='0']");
        await browser("press", "Escape");
        await waitFor("window.runeCapture.chunks.reduce((bytes,chunk)=>bytes+chunk.size,0)>256");
        const keyboardRoom = await current();
        const count = keyboardRoom.game.data.moves;
        const keyboardMove = neutralMove(keyboardRoom.game.data.board, keyboardRoom.game.data.columns, false);
        await browser("focus", "[data-runemaster-cell='0']");
        await browser("press", "Escape");
        for (let step = 0; step < 7; step++) await browser("press", "Home");
        for (let step = 0; step < Math.floor(keyboardMove.a / keyboardRoom.game.data.columns); step++) await browser("press", "ArrowDown");
        for (let step = 0; step < keyboardMove.a % keyboardRoom.game.data.columns; step++) await browser("press", "ArrowRight");
        await browser("press", "Enter");
        await browser("press", "ArrowRight");
        await browser("press", "Enter");
        await waitFor(`fetch('/api/state').then(r=>r.json()).then(s=>s.room.game.data.moves>${count})`);
        await idle();
        check("desktop-keyboard-exchange", (await current()).game.data.moves === count + 1, {});
        await waitFor("window.runeCapture.chunks.length>1");
        const recording = await evaluate("new Promise(resolve => {const capture=window.runeCapture;capture.recorder.onstop=async()=>{capture.observer.disconnect();const bytes=new Uint8Array(await new Blob(capture.chunks,{type:'audio/webm'}).arrayBuffer());let value='';for(const byte of bytes)value+=String.fromCharCode(byte);const output=document.querySelector('audio[data-platform-spatial]');resolve({base64:btoa(value),keys:[...new Set([...capture.keys,...JSON.parse(output?.dataset.spatialVoices||'[]').map(v=>v.key)])],mime:capture.recorder.mimeType,chunkBytes:capture.chunks.map(chunk=>chunk.size)})};capture.recorder.stop()})");
        const encoded = path.join(out, "original-transient-output.webm");
        const decoded = path.join(out, "original-transient-output.pcm");
        await writeFile(encoded, Buffer.from(recording.base64, "base64"));
        await execute("ffmpeg", ["-hide_banner", "-loglevel", "error", "-y", "-i", encoded, "-f", "s16le", "-acodec", "pcm_s16le", "-ac", "1", "-ar", "48000", decoded], { cwd: root, env: environment, timeout: 15000 });
        const pcm = await readFile(decoded);
        let peak = 0;
        let nonZeroSamples = 0;
        for (let offset = 0; offset + 1 < pcm.length; offset += 2) {
          const sample = Math.abs(pcm.readInt16LE(offset));
          peak = Math.max(peak, sample);
          if (sample > 0) nonZeroSamples++;
        }
        report.transientCapture = { mime: recording.mime, chunkBytes: recording.chunkBytes, keys: recording.keys, peak, nonZeroSamples, frames: Math.floor(pcm.length / 2), encoded: path.relative(root, encoded), decoded: path.relative(root, decoded) };
        check("original-transient-native-output-nonzero", peak > 0 && nonZeroSamples > 0 && recording.keys.some(key => key.startsWith("runemaster-wavRune")), report.transientCapture);
        await collectResourceErrors("desktop-before-refresh");
        const stable = (await current()).game.data;
        await browser("reload");
        await idle();
        await settledImages();
        const restored = (await current()).game.data;
        check("desktop-refresh-preserves-board-and-event", JSON.stringify(stable) === JSON.stringify(restored), { revision: restored.revision, event: restored.event.id });
        await evaluate("window.runeTrustedInputs=[];for(const kind of ['pointerdown','pointerup','pointercancel','keydown'])document.addEventListener(kind,e=>window.runeTrustedInputs.push({type:e.type,trusted:e.isTrusted,pointerType:e.pointerType||'',key:e.key||''}),true)");
      }
      if (device.name === "phone-portrait") {
        const touchRoom = await current();
        const nextDiagonal = neutralMove(touchRoom.game.data.board, touchRoom.game.data.columns, true);
        await centerPair(nextDiagonal.a, nextDiagonal.b);
        const first = await center(nextDiagonal.a);
        const other = await center(20);
        const destination = await center(nextDiagonal.b);
        const count = (await current()).game.data.moves;
        await touch("touchStart", [{ id: 1, ...first }]);
        await touch("touchStart", [{ id: 1, ...first }, { id: 2, ...other }]);
        await touch("touchMove", [{ id: 1, ...destination }, { id: 2, ...other }]);
        await touch("touchEnd", [{ id: 2, ...other }]);
        await touch("touchEnd", []);
        await waitFor(`fetch('/api/state').then(r=>r.json()).then(s=>s.room.game.data.moves>${count})`);
        await idle();
        check("phone-multitouch-single-owner", (await current()).game.data.moves === count + 1, {});
        const stable = (await current()).game.data.moves;
        await touch("touchStart", [{ id: 3, ...first }]);
        await touch("touchCancel", []);
        await idle();
        check("phone-cancel-does-not-swap", (await current()).game.data.moves === stable, {});
        await touch("touchStart", [{ id: 4, ...first }]);
        await new Promise(resolve => setTimeout(resolve, 700));
        await touch("touchEnd", []);
        check("phone-long-press-no-selection", await evaluate("!String(getSelection())"), {});
      }
      if (["desktop", "phone-portrait"].includes(device.name)) {
        await verifyMenuActions(refinementHarness, device);
        await evaluate("window.runeTrustedInputs=[];for(const kind of ['pointerdown','pointerup','pointercancel','keydown','contextmenu','selectstart'])document.addEventListener(kind,e=>window.runeTrustedInputs.push({type:e.type,trusted:e.isTrusted,pointerType:e.pointerType||'',key:e.key||''}),true)");
      }
      const beforeMenu = (await current()).game.data;
      await clickNamed("^游戏菜单$");
      await waitFor("!!document.querySelector('[role=dialog][aria-label=\"RuneMaster 游戏菜单\"]')");
      check(`${device.name}-original-menu-opened`, true, {});
      await clickNamed("^继续游戏$");
      await waitFor("!document.querySelector('[role=dialog][aria-label=\"RuneMaster 游戏菜单\"]')");
      await idle();
      check(`${device.name}-menu-preserves-game`, (await current()).game.data.moves === beforeMenu.moves, {});
      await clickNamed("^提示$");
      await waitFor("fetch('/api/state').then(r=>r.json()).then(s=>s.room.game.data.hint.length===2)");
      await idle();
      check(`${device.name}-original-hint-operated`, (await current()).game.data.hint.length === 2, {});
      const geometry = await evaluate("(() => {const b=document.querySelector('[data-runemaster-phase]');const r=b.getBoundingClientRect();const cells=[...b.querySelectorAll('[data-runemaster-cell]')].map(e=>{const x=e.getBoundingClientRect();return {x:Math.round(x.x),y:Math.round(x.y),w:Math.round(x.width),h:Math.round(x.height),right:Math.round(x.right)}});return {viewport:innerWidth,document:document.documentElement.scrollWidth,board:{width:Math.round(r.width),height:Math.round(r.height)},cells,alerts:[...document.querySelectorAll('[role=alert]')].map(e=>e.textContent)}})()");
      check(`${device.name}-visible-board`, geometry.cells.length === 35 && geometry.document <= device.width + 1 && geometry.cells.every(cell => cell.w >= 24 && cell.h >= 24 && cell.x >= 0 && cell.right <= device.width + 1) && geometry.alerts.length === 0, geometry);
      const artGeometry = await evaluate("(() => {const stage=document.querySelector('.rm-stage').getBoundingClientRect();const footerElement=document.querySelector('.rm-footer-art');const footer=footerElement.getBoundingClientRect();const headers=[...document.querySelectorAll('.rm-stage-number,.rm-mode-label')].map(e=>Math.round(e.getBoundingClientRect().bottom));const stones=[...document.querySelectorAll('.rm-stone-art')].map(e=>{const r=e.getBoundingClientRect();const parent=e.closest('.rm-stone');return {left:Math.round(r.left),right:Math.round(r.right),top:Math.round(r.top),bottom:Math.round(r.bottom),row:Number(parent.style.getPropertyValue('--rm-row')),glow:parent.classList.contains('rm-stone-spirit')}});return {stageLeft:Math.round(stage.left),stageRight:Math.round(stage.right),footerTop:Math.round(footer.top),footerBackground:getComputedStyle(footerElement).backgroundImage,headerBottom:Math.max(...headers),stones}})()");
      const bottomStones = artGeometry.stones.filter(stone => stone.row === 6 && !stone.glow);
      const topStones = artGeometry.stones.filter(stone => stone.row === 0 && !stone.glow);
      check(`${device.name}-original-stones-clear-hud-and-footer`, artGeometry.stones.length === 35 && bottomStones.length > 0 && topStones.length > 0 && artGeometry.stones.every(stone => stone.left >= artGeometry.stageLeft - 1 && stone.right <= artGeometry.stageRight + 1) && bottomStones.every(stone => stone.bottom <= artGeometry.footerTop + 1) && topStones.every(stone => stone.top >= artGeometry.headerBottom), artGeometry);
      check(`${device.name}-original-wood-footer`, artGeometry.footerBackground === "none", { background: artGeometry.footerBackground });
      await screen(device.name + "-game");
      await clickNamed("^全屏$");
      await waitFor("!!document.querySelector('[data-room-fullscreen]')");
      const fullscreenGeometry = await evaluate("(() => {const surface=document.querySelector('[data-room-fullscreen]');const cells=[...surface.querySelectorAll('[data-runemaster-cell]')].map(e=>{const r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),right:Math.round(r.right),bottom:Math.round(r.bottom)}});const spirit=surface.querySelector('[data-runemaster-spirit]');const game=surface.querySelector('.runemaster-board');const stage=surface.querySelector('.rm-stage');const bounds=e=>{const r=e.getBoundingClientRect();return {x:Math.round(r.x),y:Math.round(r.y),width:Math.round(r.width),height:Math.round(r.height),right:Math.round(r.right),bottom:Math.round(r.bottom),centerX:Math.round(r.x+r.width/2),centerY:Math.round(r.y+r.height/2)}};return {cells,width:innerWidth,height:innerHeight,game:bounds(game),stage:bounds(stage),background:getComputedStyle(game).backgroundColor,spirit:spirit?.getAttribute('aria-label')||spirit?.textContent,score:surface.querySelector('[data-runemaster-score]')?.textContent}})()");
      check(`${device.name}-fullscreen-hud-and-board`, fullscreenGeometry.cells.length === 35 && fullscreenGeometry.cells.every(cell => cell.x >= 0 && cell.y >= 0 && cell.right <= fullscreenGeometry.width + 1 && cell.bottom <= fullscreenGeometry.height + 1) && fullscreenGeometry.spirit && fullscreenGeometry.score, fullscreenGeometry);
      check(`${device.name}-fullscreen-background-and-centering`, Math.abs(fullscreenGeometry.game.height - fullscreenGeometry.height) <= 1 && fullscreenGeometry.background === "rgb(8, 6, 4)" && Math.abs(fullscreenGeometry.stage.centerX - fullscreenGeometry.game.centerX) <= 1 && Math.abs(fullscreenGeometry.stage.centerY - fullscreenGeometry.game.centerY) <= 1 && fullscreenGeometry.stage.x >= fullscreenGeometry.game.x && fullscreenGeometry.stage.y >= fullscreenGeometry.game.y && fullscreenGeometry.stage.right <= fullscreenGeometry.game.right + 1 && fullscreenGeometry.stage.bottom <= fullscreenGeometry.game.bottom + 1, fullscreenGeometry);
      await screen(device.name + "-fullscreen");
      if (!device.touch) { await browser("press", "Escape"); check(`${device.name}-escape-preserves-fullscreen`, await evaluate("!!document.querySelector('[data-room-fullscreen]')"), {}); }
      await clickNamed("^退出全屏$");
      await waitFor("!document.querySelector('[data-room-fullscreen]')");
      await clickNamed("^声音控制$");
      const initialMute = await evaluate("document.querySelector('[data-sound-mute]')?.getAttribute('aria-pressed')");
      if (initialMute !== "true") await clickNamed("^静音$");
      const muteState = await waitFor("(() => {const pressed=document.querySelector('[data-sound-mute]')?.getAttribute('aria-pressed');const silent=[...document.querySelectorAll('audio')].every(a=>a.paused||a.muted||a.volume===0);return pressed==='true'&&silent?{pressed,silent}:false})()");
      check(`${device.name}-platform-mute`, muteState.pressed === "true" && muteState.silent, muteState);
      await clickNamed("^取消静音$");
      await clickNamed("^声音控制$");
      const previous = new Map();
      let decisions = 0;
      while (decisions < 250) {
        room = await current();
        if (room.game.finished) break;
        if (room.game.data.phase === "retry") {
          await clickNamed("^继续挑战$");
          await waitFor("fetch('/api/state').then(r=>r.json()).then(s=>s.room.game.data.phase==='playing')");
          await idle();
          previous.clear();
          decisions++;
          continue;
        }
        const move = bestMove(room.game.data.board, room.game.data.columns, previous);
        if (device.touch) {
          await touchSwap(move.a, move.b);
        } else {
          await browser("click", `[data-runemaster-cell="${move.a}"]`);
          await browser("click", `[data-runemaster-cell="${move.b}"]`);
        }
        const count = room.game.data.moves;
        await waitFor(`fetch('/api/state').then(r=>r.json()).then(s=>s.room.game.finished||s.room.game.data.moves>${count})`);
        await idle();
        await settledImages();
        decisions++;
      }
      room = await current();
      const inputs = await evaluate("window.runeTrustedInputs");
      check(`${device.name}-full-game`, room.game.finished && ["won", "lost"].includes(room.game.data.phase) && decisions > 0, { decisions, phase: room.game.data.phase, score: room.game.data.score, spirit: room.game.data.spirit });
      report.spiritColors ??= [];
      report.spiritColors.push(...await verifySpiritPalette(refinementHarness, imageManifest, device));
      check(`${device.name}-trusted-inputs`, inputs.some(input => input.trusted && input.pointerType === (device.touch ? "touch" : "mouse")), inputs);
      check(`${device.name}-no-in-play-media-downloads`, transfers.length === baseline, { newDownloads: transfers.slice(baseline) });
      await settledImages();
      await collectResourceErrors(device.name);
      await screen(device.name + "-result");
      report.devices.push({ ...device, decisions, final: room.game.data, inputs, geometry });
    }
    report.mediaEvents = await evaluate("window.runeMediaEvents");
    report.workerNetworkSessions = workerSessions.size;
    const musicOutput = report.mediaEvents.filter(event => event.music && event.durationMs === originalMusic.durationMs && event.volumeMilli > 0 && !event.muted);
    check("original-music-native-output-advanced", musicOutput.some(event => event.type === "playing") && musicOutput.some(event => event.currentTime > 100), { original: report.originalMusic, events: musicOutput });
    report.passed = true;
  } catch (error) {
    report.error = String(error.stack ?? error);
    try {
      report.failureAudio = await evaluate("({players:[...document.querySelectorAll('audio')].map(a=>({music:a.hasAttribute('data-platform-music'),paused:a.paused,muted:a.muted,volumeMilli:Math.round(a.volume*1000),time:Math.round(a.currentTime*1000)})),preferences:localStorage.getItem('runemaster-audio-v1'),nativeSources:window.runeAudioSources,contexts:window.runeAudioContexts?.map(item=>({state:item.context.state,time:Math.round(item.context.currentTime*1000),tracks:item.stream.getAudioTracks().map(track=>({muted:track.muted,enabled:track.enabled,state:track.readyState}))})),recording:window.runeCapture?{state:window.runeCapture.recorder.state,chunks:window.runeCapture.chunks.map(chunk=>chunk.size)}:null})");
      await screen("failure");
      await writeFile(path.join(out, "failure-dom.txt"), await evaluate("document.body.innerText"));
    } catch {}
    throw error;
  } finally {
    await writeFile(path.join(out, "report.json"), JSON.stringify(report, null, 2) + "\n");
    await writeFile(path.join(out, "media-transfers.json"), JSON.stringify(transfers, null, 2) + "\n");
    await writeFile(path.join(out, "server.log"), serverLog);
    try { await browser("close"); } catch {}
    socket?.close();
    for (const entry of pending.values()) clearTimeout(entry.timer);
    if (server.exitCode === null && server.signalCode === null) {
      server.kill("SIGTERM");
      await new Promise(resolve => server.once("exit", resolve));
    }
    if (report.passed) {
      await rm(temporary, { recursive: true, force: true });
      for (const file of ["failure.png", "failure-dom.txt"]) await rm(path.join(out, file), { force: true });
      await rm(path.join(root, ".local/runemaster/s/rune-e2e.target"), { force: true });
    }
  }
}

run().catch(error => {
  process.stderr.write(String(error.stack ?? error) + "\n");
  process.exitCode = 1;
});
