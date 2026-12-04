import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { mkdir, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const root = fileURLToPath(new URL("../../..", import.meta.url));
const outDir = path.join(root, ".local/football/verification");
const tmpDir = path.join(root, ".local/football/tmp-browser");

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const address = srv.address();
      const port = typeof address === "object" && address ? address.port : 0;
      srv.close(() => resolve(port));
    });
  });
}

async function waitHealth(baseUrl, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/healthz`);
      if (res.ok) return;
    } catch {
    }
    await new Promise(r => setTimeout(r, 120));
  }
  throw new Error("server failed to start");
}

async function run() {
  await mkdir(outDir, { recursive: true });
  await rm(tmpDir, { recursive: true, force: true });
  await mkdir(tmpDir, { recursive: true });
  const dataDir = path.join(tmpDir, "d");
  const profileDir = path.join(tmpDir, "p");
  const socketDir = path.join(root, ".local/football/s");
  await mkdir(dataDir, { recursive: true });
  await mkdir(profileDir, { recursive: true });
  await mkdir(socketDir, { recursive: true });

  const port = await findFreePort();
  const harnessGo = path.join(tmpDir, "serve_football.go");
  await writeFile(
    harnessGo,
    `package main

import (
	"log"
	"net/http"
	"os"

	"github.com/k0ngk0ng/wire-board/games"
	football "github.com/k0ngk0ng/wire-board/games/football/server"
	"github.com/k0ngk0ng/wire-board/internal/gameapi"
	"github.com/k0ngk0ng/wire-board/internal/server"
)

func main() {
	mod := football.Module()
	mod.Controls = games.ControllerDefinitionFor("football")
	app, err := server.New(server.Config{
		ClientLoading: true,
		Modules:       []gameapi.Module{mod},
		DataDir:       os.Args[1],
		InviteCode:    "fb-browser-invite",
		AdminUsername: "绿茵测试主帅",
		AdminPassword: "football-browser-pass",
	}, os.DirFS("web/dist"))
	if err != nil {
		log.Fatal(err)
	}
	defer app.Close()
	log.Fatal(http.ListenAndServe(os.Args[2], app.Handler()))
}
`,
  );

  const harnessBin = path.join(tmpDir, "serve_football");
  await execute("go", ["build", "-o", harnessBin, harnessGo], { cwd: root, timeout: 60000 });
  const serverProc = spawn(harnessBin, [dataDir, `127.0.0.1:${port}`], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverLog = "";
  serverProc.stderr.on("data", chunk => {
    serverLog += String(chunk);
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  const session = "fb";
  const env = {
    ...process.env,
    AGENT_BROWSER_EXECUTABLE_PATH: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    AGENT_BROWSER_PROFILE: profileDir,
    AGENT_BROWSER_SOCKET_DIR: socketDir,
    AGENT_BROWSER_NO_VERSION_CHECK: "1",
    AGENT_BROWSER_ARGS: "--mute-audio,--disable-breakpad,--disable-crash-reporter",
  };

  let socket;
  let attached;
  let ordinal = 0;
  const pending = new Map();

  const browser = async (...args) => {
    const result = await execute("agent-browser", ["--session", session, ...args, "--json"], {
      cwd: root,
      env,
      timeout: 35000,
      maxBuffer: 4 << 20,
    });
    const parsed = JSON.parse(result.stdout);
    assert.equal(parsed.success, true, JSON.stringify(parsed));
    return parsed.data;
  };

  const evaluate = async code =>
    (await browser("eval", "-b", Buffer.from(code).toString("base64"))).result;

  const waitFor = async (expr, timeoutMs = 15000) => {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      const value = await evaluate(expr);
      if (value) return value;
      await new Promise(r => setTimeout(r, 120));
    }
    throw new Error(`waitFor timed out: ${expr}`);
  };

  const cdp = (method, params = {}, sessionId = attached) =>
    new Promise((resolve, reject) => {
      const id = ++ordinal;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`${method} timeout`));
      }, 10000);
      pending.set(id, { resolve, reject, timer });
      socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
    });

  const sendKey = (type, code, key, keyCode) =>
    cdp("Input.dispatchKeyEvent", { type, code, key, windowsVirtualKeyCode: keyCode });

  const report = {
    passed: false,
    scope: "Real compiled Wire Board server + web/dist + real Chrome CDP browser E2E on desktop, fullscreen, and 320px mobile touch emulation",
    checks: [],
    metrics: {},
    screenshots: {},
  };

  const recordCheck = (name, ok, detail) => {
    report.checks.push({ name, passed: Boolean(ok), detail });
    assert.ok(ok, `${name}: ${JSON.stringify(detail)}`);
  };

  try {
    await waitHealth(baseUrl);
    await browser("open", baseUrl);
    await browser("set", "viewport", "1280", "820");

    const cdpEndpoint = await browser("get", "cdp-url");
    const wsUrl = typeof cdpEndpoint === "string" ? cdpEndpoint : (cdpEndpoint.url ?? cdpEndpoint.cdpUrl ?? cdpEndpoint.value);
    socket = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      socket.onopen = () => resolve();
      socket.onerror = err => reject(err);
    });
    const wsDeltaSizes = [];
    const wsFullSizes = [];
    socket.onmessage = ({ data }) => {
      const msg = JSON.parse(String(data));
      if (msg.method === "Network.webSocketFrameReceived") {
        const text = msg.params?.response?.payloadData;
        if (typeof text === "string" && text.startsWith("{")) {
          try {
            const parsed = JSON.parse(text);
            if (parsed.type === "game" && parsed.game?.kind === "football") {
              const bytes = Buffer.byteLength(text, "utf8");
              if (parsed.game?.data?.schema === 2) wsDeltaSizes.push(bytes);
              else if (parsed.game?.data?.schema === 1) wsFullSizes.push(bytes);
            }
          } catch {}
        }
        return;
      }
      const entry = pending.get(msg.id);
      if (!entry) return;
      clearTimeout(entry.timer);
      pending.delete(msg.id);
      if (msg.error) entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      else entry.resolve(msg.result);
    };
    const targets = await cdp("Target.getTargets", {}, undefined);
    const pageTarget = targets.targetInfos.find(t => t.type === "page" && t.url.startsWith(baseUrl)) ?? targets.targetInfos.find(t => t.type === "page");
    attached = (await cdp("Target.attachToTarget", { targetId: pageTarget.targetId, flatten: true }, undefined)).sessionId;
    await cdp("Network.enable");

    await waitFor(`!!document.querySelector('input[name="name"]')`);
    await evaluate(`(() => {
      const nameInput = document.querySelector('input[name="name"]');
      const passInput = document.querySelector('input[name="password"]');
      const setVal = (el, val) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setVal(nameInput, '绿茵测试主帅');
      setVal(passInput, 'football-browser-pass');
      document.querySelector('button.login-submit, button[type="submit"]')?.click();
      return true;
    })()`);

    await waitFor(`[...document.querySelectorAll('button')].some(b => /创建房间/.test(b.textContent || ''))`);
    await evaluate(`(() => {
      const btn = [...document.querySelectorAll('button')].find(b => /创建房间/.test(b.textContent || ''));
      btn?.click();
      return true;
    })()`);

    const coverCheck = await waitFor(`(() => {
      const card = [...document.querySelectorAll('button, [role="button"]')].find(el => /绿茵足球/.test(el.textContent || ''));
      const img = card?.querySelector('img');
      if (!img || !img.complete || img.naturalWidth === 0) return false;
      return { naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight, src: img.getAttribute('src') };
    })()`);
    recordCheck("cover-rendered", coverCheck.naturalWidth === 480 && coverCheck.naturalHeight === 285, coverCheck);

    await evaluate(`(() => {
      const card = [...document.querySelectorAll('button, [role="button"]')].find(el => /绿茵足球/.test(el.textContent || ''));
      card?.click();
      return true;
    })()`);

    await waitFor(`!!document.querySelector('.fb-options')`);
    const waitingCheck = await evaluate(`(() => {
      const selects = [...document.querySelectorAll('.fb-options select')].map(s => ({
        label: s.getAttribute('aria-label'),
        value: s.value,
        options: [...s.options].map(o => ({ value: o.value, text: o.textContent?.trim() })),
      }));
      const fsBtn = [...document.querySelectorAll('button')].find(b => /全屏/.test(b.getAttribute('aria-label') || b.textContent || ''));
      return { selects, hasFullscreenInWaiting: Boolean(fsBtn) };
    })()`);
    const speedSel = waitingCheck.selects.find(s => s.label === "游戏速度");
    const diffSel = waitingCheck.selects.find(s => s.label === "电脑难度");
    const otSel = waitingCheck.selects.find(s => s.label === "平局规则");
    recordCheck(
      "waiting-room-options-and-no-fullscreen",
      waitingCheck.selects.length === 5 &&
        !waitingCheck.hasFullscreenInWaiting &&
        speedSel?.value === "50" &&
        Boolean(diffSel?.options.some(o => o.text === "简单") && diffSel?.options.some(o => o.text === "普通") && diffSel?.options.some(o => o.text === "困难")) &&
        Boolean(otSel?.options.some(o => o.value === "penalties")),
      waitingCheck,
    );
    await browser("screenshot", path.join(outDir, "waiting-room.png"));
    report.screenshots.waitingRoom = ".local/football/verification/waiting-room.png";

    await evaluate(`(() => {
      const addBot = [...document.querySelectorAll('button')].find(b => /添加电脑/.test(b.textContent || ''));
      addBot?.click();
      return true;
    })()`);
    await waitFor(`document.body.textContent.includes('电脑 1')`);
    await evaluate(`(() => {
      const readyBtn = [...document.querySelectorAll('button')].find(b => /我准备好了|^准备$/.test((b.textContent || '').trim()));
      readyBtn?.click();
      return true;
    })()`);
    await waitFor(`(() => {
      const startBtn = [...document.querySelectorAll('button')].find(b => /开始游戏/.test(b.textContent || ''));
      return !!(startBtn && !startBtn.disabled);
    })()`);
    await evaluate(`(() => {
      const startBtn = [...document.querySelectorAll('button')].find(b => /开始游戏/.test(b.textContent || ''));
      startBtn?.click();
      return true;
    })()`);

    await waitFor(`(() => {
      const canvas = document.querySelector('canvas.fb-canvas');
      return !!(canvas && canvas.__footballFrame && canvas.__footballFrame.enabled && canvas.__footballFrame.controllerReady && canvas.__footballFrame.phase !== 'countdown');
    })()`, 20000);

    const mediaBeforePlay = await evaluate(`performance.getEntriesByType('resource').filter(r => /\\.(png|webp|wav|mp3|ogg|flac)$/i.test(r.name)).length`);
    await browser("click", "canvas.fb-canvas");
    await sendKey("keyDown", "KeyS", "s", 83);
    await new Promise(r => setTimeout(r, 140));
    await sendKey("keyUp", "KeyS", "s", 83);
    await new Promise(r => setTimeout(r, 420));
    await sendKey("keyDown", "ArrowRight", "ArrowRight", 39);
    await sendKey("keyDown", "KeyE", "e", 69);
    await new Promise(r => setTimeout(r, 420));
    await sendKey("keyUp", "KeyE", "e", 69);
    await sendKey("keyDown", "KeyA", "a", 65);
    await new Promise(r => setTimeout(r, 220));
    const chargeBarCheck = await evaluate(`(() => {
      const chargeEl = document.querySelector('.fb-charge');
      const stageRect = document.querySelector('.fb-stage')?.getBoundingClientRect();
      const radarRect = document.querySelector('.fb-radar')?.getBoundingClientRect();
      const cRect = chargeEl?.getBoundingClientRect();
      return {
        visible: Boolean(chargeEl && cRect && cRect.width > 60),
        text: chargeEl?.textContent?.trim() ?? '',
        chargeRect: cRect ? { x: Math.round(cRect.x), y: Math.round(cRect.y), bottom: Math.round(cRect.bottom), w: Math.round(cRect.width), h: Math.round(cRect.height) } : null,
        stageBottom: stageRect ? Math.round(stageRect.bottom) : 0,
        stageMidY: stageRect ? Math.round(stageRect.top + stageRect.height / 2) : 0,
        radarRight: radarRect ? Math.round(radarRect.right) : 0,
      };
    })()`);
    await sendKey("keyUp", "KeyA", "a", 65);
    await sendKey("keyDown", "KeyD", "d", 68);
    await new Promise(r => setTimeout(r, 180));
    await sendKey("keyUp", "KeyD", "d", 68);
    await sendKey("keyUp", "ArrowRight", "ArrowRight", 39);
    await new Promise(r => setTimeout(r, 320));

    const playSnapshot = await evaluate(`(() => {
      const canvas = document.querySelector('canvas.fb-canvas');
      const score = document.querySelector('[data-football-score]')?.textContent?.trim() ?? '';
      const sb = document.querySelector('.fb-scoreboard');
      const sbRect = sb?.getBoundingClientRect();
      const sbStyle = sb ? getComputedStyle(sb) : null;
      const radarEl = document.querySelector('.fb-radar');
      const radarRect = radarEl?.getBoundingClientRect();
      const radarStyle = radarEl ? getComputedStyle(radarEl) : null;
      const keysHintCount = document.querySelectorAll('.fb-keys-hint').length;
      const stageRect = document.querySelector('.fb-stage')?.getBoundingClientRect();
      const touchVisible = getComputedStyle(document.querySelector('.fb-touch')).display !== 'none';
      const metrics = canvas?.__footballMetrics;
      const latencies = (metrics?.responses ?? []).map(r => Math.round((r.visibleAt - r.inputAt) * 100) / 100);
      const mediaNow = performance.getEntriesByType('resource').filter(r => /\\.(png|webp|wav|mp3|ogg|flac)$/i.test(r.name)).length;
      const spatialEl = document.querySelector('[data-platform-spatial]');
      const spatialBuffers = Number(spatialEl?.dataset?.spatialBuffers ?? 0);
      const spatialDecodedBytes = Number(spatialEl?.dataset?.spatialDecodedBytes ?? 0);
      const spatialState = spatialEl?.dataset?.spatialState ?? '';
      return {
        frame: canvas?.__footballFrame ?? null,
        score,
        scoreboardRect: sbRect ? { x: Math.round(sbRect.x), y: Math.round(sbRect.y), w: Math.round(sbRect.width), h: Math.round(sbRect.height) } : null,
        scoreboardColor: sbStyle ? { color: sbStyle.color, bg: sbStyle.backgroundColor } : null,
        radarRect: radarRect ? { x: Math.round(radarRect.x), y: Math.round(radarRect.y), w: Math.round(radarRect.width), h: Math.round(radarRect.height) } : null,
        radarOpacity: radarStyle ? Number(radarStyle.opacity) : 1,
        keysHintCount,
        stageRect: stageRect ? { w: Math.round(stageRect.width), h: Math.round(stageRect.height) } : null,
        touchVisibleOnDesktop: touchVisible,
        frameCount: metrics?.frames?.length ?? 0,
        nativeInputs: metrics?.inputs ?? [],
        responseLatenciesMs: latencies,
        mediaNow,
        spatialBuffers,
        spatialDecodedBytes,
        spatialState,
      };
    })()`);
    recordCheck(
      "desktop-live-play-and-prediction",
      playSnapshot.frameCount > 10 &&
        !playSnapshot.touchVisibleOnDesktop &&
        playSnapshot.keysHintCount === 0 &&
        playSnapshot.scoreboardRect &&
        playSnapshot.scoreboardRect.w > 120 &&
        playSnapshot.radarRect &&
        playSnapshot.radarRect.w >= 116 &&
        playSnapshot.radarRect.w <= 200 &&
        playSnapshot.radarOpacity <= 0.75 &&
        (!chargeBarCheck.visible ||
          (chargeBarCheck.chargeRect &&
            chargeBarCheck.chargeRect.y > chargeBarCheck.stageMidY + 80 &&
            chargeBarCheck.stageBottom - chargeBarCheck.chargeRect.bottom <= 40)) &&
        playSnapshot.frame?.phase === "play" &&
        playSnapshot.frame?.playerCount === 22 &&
        playSnapshot.frame?.staminaBarCount === 22 &&
        playSnapshot.frame?.hasReferee === true &&
        playSnapshot.frame?.appliedSeq >= 1 &&
        playSnapshot.responseLatenciesMs.length >= 1 &&
        playSnapshot.spatialBuffers >= 1 &&
        playSnapshot.spatialDecodedBytes > 0 &&
        playSnapshot.mediaNow === mediaBeforePlay,
      { ...playSnapshot, chargeBarCheck, mediaBeforePlay },
    );
    report.metrics.desktop = playSnapshot;
    const wsDeltaAvg = wsDeltaSizes.length > 0 ? Math.round(wsDeltaSizes.reduce((a, b) => a + b, 0) / wsDeltaSizes.length) : 0;
    const wsDeltaMax = wsDeltaSizes.length > 0 ? Math.max(...wsDeltaSizes) : 0;
    const wsFullMax = wsFullSizes.length > 0 ? Math.max(...wsFullSizes) : 0;
    report.metrics.websocket = { deltaFrames: wsDeltaSizes.length, fullFrames: wsFullSizes.length, deltaAvgBytes: wsDeltaAvg, deltaMaxBytes: wsDeltaMax, fullMaxBytes: wsFullMax };
    recordCheck(
      "websocket-sparse-delta-payload",
      wsDeltaSizes.length >= 10 && wsDeltaAvg > 0 && wsDeltaAvg < 1400 && wsDeltaMax < 2200 && (wsFullMax === 0 || wsDeltaAvg * 4 < wsFullMax),
      report.metrics.websocket,
    );

    await browser("screenshot", path.join(outDir, "desktop-match.png"));
    report.screenshots.desktopMatch = ".local/football/verification/desktop-match.png";

    await browser("set", "viewport", "1760", "980");
    await new Promise(r => setTimeout(r, 250));
    const wideDesktopRadar = await evaluate(`(() => {
      const r = document.querySelector('.fb-radar')?.getBoundingClientRect();
      const s = document.querySelector('.fb-stage')?.getBoundingClientRect();
      return { radarW: r ? Math.round(r.width) : 0, stageW: s ? Math.round(s.width) : 0 };
    })()`);
    recordCheck(
      "desktop-radar-scales-proportionally",
      wideDesktopRadar.stageW > (playSnapshot.stageRect?.w ?? 0) && wideDesktopRadar.radarW > (playSnapshot.radarRect?.w ?? 0) + 25,
      { base: playSnapshot.radarRect, wide: wideDesktopRadar },
    );
    await browser("set", "viewport", "1280", "820");
    await new Promise(r => setTimeout(r, 200));

    await evaluate(`(() => {
      const fsBtn = [...document.querySelectorAll('button')].find(b => /全屏/.test(b.getAttribute('aria-label') || ''));
      fsBtn?.click();
      return true;
    })()`);
    await waitFor(`!!document.querySelector('[data-room-fullscreen]')`, 5000);
    await new Promise(r => setTimeout(r, 350));
    await browser("screenshot", path.join(outDir, "desktop-fullscreen.png"));
    report.screenshots.desktopFullscreen = ".local/football/verification/desktop-fullscreen.png";
    const fsInfo = await evaluate(`(() => {
      const surface = document.querySelector('[data-room-fullscreen]');
      const sb = document.querySelector('.fb-scoreboard');
      const exitBtn = [...document.querySelectorAll('button')].find(b => /退出/.test(b.getAttribute('aria-label') || b.textContent || ''));
      const sbRect = sb?.getBoundingClientRect();
      const exRect = exitBtn?.getBoundingClientRect();
      const overlap = sbRect && exRect ? !(sbRect.right < exRect.left || exRect.right < sbRect.left || sbRect.bottom < exRect.top || exRect.bottom < sbRect.top) : false;
      return { active: Boolean(surface), mode: surface?.getAttribute('data-room-fullscreen') ?? '', overlap };
    })()`);
    recordCheck("fullscreen-active-no-scoreboard-overlap", fsInfo.active && !fsInfo.overlap, fsInfo);

    await sendKey("keyDown", "Escape", "Escape", 27);
    await sendKey("keyUp", "Escape", "Escape", 27);
    await waitFor(`!document.querySelector('[data-room-fullscreen]')`, 5000);
    recordCheck("fullscreen-escape-exit", true, { exited: true });

    await evaluate(`(() => {
      const rulesBtn = [...document.querySelectorAll('button')].find(b => /玩法速查/.test(b.getAttribute('aria-label') || b.textContent || ''));
      rulesBtn?.click();
      return true;
    })()`);
    const rulesText = await waitFor(`(() => {
      const dlg = document.querySelector('[role="dialog"], dialog[open]');
      return dlg && /绿茵/.test(dlg.textContent || '') ? dlg.textContent : false;
    })()`, 5000);
    recordCheck(
      "rules-modal-matches-game",
      /11v11/.test(rulesText) &&
        /越位/.test(rulesText) &&
        /头球/.test(rulesText) &&
        /回传/.test(rulesText) &&
        /5 张红牌/.test(rulesText) &&
        /蓄力/.test(rulesText) &&
        /游戏速度/.test(rulesText) &&
        /点球大战/.test(rulesText) &&
        /切人/.test(rulesText) &&
        /体力/.test(rulesText) &&
        /手抛/.test(rulesText),
      { length: rulesText.length },
    );
    await evaluate(`(() => {
      const closeBtn = document.querySelector('[role="dialog"] button[aria-label="关闭"], dialog[open] button');
      closeBtn?.click();
      return true;
    })()`);

    const inspectTouchViewport = async (name, width, height, minBtnPx, minStickPx, shotFile, expectRadar = false) => {
      await browser("set", "viewport", String(width), String(height));
      await cdp("Emulation.setDeviceMetricsOverride", {
        width,
        height,
        deviceScaleFactor: 2,
        mobile: true,
      });
      await cdp("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
      await cdp("Emulation.setEmitTouchEventsForMouse", { enabled: true, configuration: "mobile" });
      await evaluate(`document.querySelector('.fb-stage')?.scrollIntoView({ block: 'center' }); true`);
      await new Promise(r => setTimeout(r, 420));

      const metrics = await evaluate(`(() => {
        const parseAlpha = bg => {
          const m = /rgba\\(\\s*\\d+\\s*,\\s*\\d+\\s*,\\s*\\d+\\s*,\\s*([0-9.]+)\\s*\\)/.exec(bg || '');
          if (m) return Number(m[1]);
          return bg && bg !== 'transparent' ? 1 : 0;
        };
        const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
        const sb = document.querySelector('.fb-scoreboard')?.getBoundingClientRect();
        const radarEl = document.querySelector('.fb-radar');
        const radarVisible = Boolean(radarEl && getComputedStyle(radarEl).display !== 'none');
        const radar = radarVisible ? radarEl.getBoundingClientRect() : null;
        const bannerEl = document.querySelector('.fb-banner');
        const bannerHiddenOnTouch = !bannerEl || getComputedStyle(bannerEl).display === 'none';
        const tickerEl = document.querySelector('.fb-mobile-ticker');
        const tickerVisible = Boolean(tickerEl && getComputedStyle(tickerEl).display !== 'none');
        const ticker = tickerVisible ? tickerEl.getBoundingClientRect() : null;
        const rectsOverlap = (a, b) => Boolean(a && b && !(a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top));
        const hudOverlap = rectsOverlap(sb, radar);
        const canvas = document.querySelector('canvas.fb-canvas')?.getBoundingClientRect();
        const stage = document.querySelector('.fb-stage')?.getBoundingClientRect();
        const tickerAtBottom = Boolean(ticker && stage && ticker.height >= 20 && ticker.top >= stage.bottom - 1 && ticker.left >= -1 && ticker.right <= window.innerWidth + 1 && !rectsOverlap(stage, ticker));
        const touchEl = document.querySelector('.fb-touch');
        const touchVisible = touchEl ? getComputedStyle(touchEl).display !== 'none' : false;
        const buttons = [...document.querySelectorAll('.fb-touch-btn')].map(b => {
          const r = b.getBoundingClientRect();
          const st = getComputedStyle(b);
          return {
            id: b.dataset.touch,
            label: (b.textContent || '').trim(),
            x: Math.round(r.x),
            y: Math.round(r.y),
            right: Math.round(r.right),
            bottom: Math.round(r.bottom),
            w: Math.round(r.width),
            h: Math.round(r.height),
            bgAlpha: parseAlpha(st.backgroundColor),
          };
        });
        const byId = Object.fromEntries(buttons.map(b => [b.id, b]));
        const topRowOrder = Boolean(byId.switch && byId.through && byId.sprint && byId.switch.x < byId.through.x && byId.through.x < byId.sprint.x);
        const bottomRowOrder = Boolean(byId.shoot && byId.pass && byId.loft && byId.shoot.x < byId.pass.x && byId.pass.x < byId.loft.x && Math.abs(byId.shoot.y - byId.loft.y) <= 2);
        const rowsStacked = Boolean(byId.switch && byId.shoot && byId.shoot.y > byId.switch.bottom);
        const stickRect = document.querySelector('.fb-stick')?.getBoundingClientRect();
        const minBtnLeft = buttons.length ? Math.min(...buttons.map(b => b.x)) : 0;
        const stickClear = Boolean(stickRect && stickRect.right <= minBtnLeft - 4);
        const allInsideStage = Boolean(stage && stickRect && stickRect.left >= stage.left - 1 && stickRect.bottom <= stage.bottom + 1 && buttons.every(b => b.right <= stage.right + 1 && b.bottom <= stage.bottom + 1));
        const buttonsTranslucent = buttons.length === 6 && buttons.every(b => b.bgAlpha > 0 && b.bgAlpha <= 0.35);
        const selectionEmpty = (window.getSelection()?.toString() ?? '') === '';
        return {
          overflow,
          innerWidth: window.innerWidth,
          innerHeight: window.innerHeight,
          scrollWidth: document.documentElement.scrollWidth,
          stageRect: stage ? { w: Math.round(stage.width), h: Math.round(stage.height), bottom: Math.round(stage.bottom) } : null,
          scoreboardInside: sb ? sb.left >= 0 && sb.right <= window.innerWidth + 1 : false,
          radarVisible,
          radarRect: radar ? { x: Math.round(radar.x), y: Math.round(radar.y), w: Math.round(radar.width), h: Math.round(radar.height), bottom: Math.round(radar.bottom) } : null,
          bannerHiddenOnTouch,
          tickerVisible,
          tickerRect: ticker ? { y: Math.round(ticker.y), h: Math.round(ticker.height), bottom: Math.round(ticker.bottom) } : null,
          tickerAtBottom,
          hudOverlap,
          canvasHeight: canvas ? Math.round(canvas.height) : 0,
          touchVisible,
          topRowOrder,
          bottomRowOrder,
          rowsStacked,
          stickClear,
          allInsideStage,
          buttonsTranslucent,
          stickRect: stickRect ? { x: Math.round(stickRect.x), y: Math.round(stickRect.y), w: Math.round(stickRect.width), h: Math.round(stickRect.height) } : null,
          buttons,
          selectionEmpty,
        };
      })()`);

      const sizeOk =
        metrics.buttons.length === 6 &&
        metrics.buttons.every(b => b.w >= minBtnPx && b.h >= minBtnPx) &&
        Boolean(metrics.stickRect && metrics.stickRect.w >= minStickPx && metrics.stickRect.h >= minStickPx);
      const radarOk =
        !expectRadar ||
        (metrics.radarVisible &&
          metrics.radarRect &&
          metrics.radarRect.w >= 64 &&
          metrics.radarRect.w <= 112 &&
          !metrics.hudOverlap);

      recordCheck(
        name,
        !metrics.overflow &&
          metrics.scoreboardInside &&
          metrics.canvasHeight >= 220 &&
          metrics.touchVisible &&
          metrics.bannerHiddenOnTouch &&
          metrics.tickerVisible &&
          metrics.tickerAtBottom &&
          metrics.topRowOrder &&
          metrics.bottomRowOrder &&
          metrics.rowsStacked &&
          metrics.stickClear &&
          metrics.allInsideStage &&
          metrics.buttonsTranslucent &&
          !metrics.hudOverlap &&
          radarOk &&
          sizeOk &&
          metrics.selectionEmpty,
        { minBtnPx, minStickPx, expectRadar, ...metrics },
      );
      await browser("screenshot", path.join(outDir, shotFile));
      report.screenshots[name] = `.local/football/verification/${shotFile}`;
      return metrics;
    };

    await inspectTouchViewport("mobile-320px-touch-and-no-overflow", 320, 667, 50, 96, "mobile-320.png");

    const touchTargets = await evaluate(`(() => {
      const shootBtn = document.querySelector('[data-touch="shoot"]');
      const stickEl = document.querySelector('.fb-stick');
      if (!shootBtn || !stickEl) return null;
      const sr = shootBtn.getBoundingClientRect();
      const kr = stickEl.getBoundingClientRect();
      return {
        shootX: Math.round(sr.left + sr.width / 2),
        shootY: Math.round(sr.top + sr.height / 2),
        stickX: Math.round(kr.left + kr.width / 2),
        stickY: Math.round(kr.top + kr.height / 2),
      };
    })()`);
    assert.ok(touchTargets, "missing touch targets");
    await cdp("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [{ x: touchTargets.stickX, y: touchTargets.stickY, id: 1 }],
    });
    await cdp("Input.dispatchTouchEvent", {
      type: "touchMove",
      touchPoints: [{ x: touchTargets.stickX + 26, y: touchTargets.stickY, id: 1 }],
    });
    await cdp("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: [
        { x: touchTargets.stickX + 26, y: touchTargets.stickY, id: 1 },
        { x: touchTargets.shootX, y: touchTargets.shootY, id: 2 },
      ],
    });
    await new Promise(r => setTimeout(r, 120));
    const activeDuringHold = await evaluate(`(() => ({
      shootActive: Boolean(document.querySelector('[data-touch="shoot"]')?.classList.contains('active')),
      selectionEmpty: (window.getSelection()?.toString() ?? '') === '',
    }))()`);
    await cdp("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [{ x: touchTargets.shootX, y: touchTargets.shootY, id: 2 }],
    });
    await new Promise(r => setTimeout(r, 80));
    const afterShootRelease = await evaluate(`Boolean(document.querySelector('[data-touch="shoot"]')?.classList.contains('active'))`);
    await cdp("Input.dispatchTouchEvent", {
      type: "touchEnd",
      touchPoints: [],
    });
    recordCheck(
      "touch-multitouch-stick-and-shoot",
      activeDuringHold.shootActive && activeDuringHold.selectionEmpty && !afterShootRelease,
      { activeDuringHold, afterShootRelease },
    );

    await inspectTouchViewport("mobile-390px-touch-enlarged", 390, 844, 60, 116, "mobile-390.png");
    await inspectTouchViewport("mobile-landscape-844x390-touch", 844, 390, 60, 120, "mobile-landscape.png");
    const tabletPortrait = await inspectTouchViewport("tablet-820x1180-touch-enlarged", 820, 1180, 78, 156, "tablet-ipad.png", true);
    const tabletLandscape = await inspectTouchViewport("tablet-landscape-1024x768-touch", 1024, 768, 78, 156, "tablet-landscape.png", true);
    recordCheck(
      "tablet-radar-scales-proportionally",
      Boolean(
        tabletPortrait.radarRect &&
          tabletLandscape.radarRect &&
          tabletPortrait.radarRect.w <= 88 &&
          tabletLandscape.radarRect.w <= 108 &&
          tabletLandscape.radarRect.w > tabletPortrait.radarRect.w + 10,
      ),
      { portrait: tabletPortrait.radarRect, landscape: tabletLandscape.radarRect },
    );

    report.passed = true;
  } catch (error) {
    report.error = String(error);
    report.serverLog = serverLog.slice(-2000);
    throw error;
  } finally {
    await writeFile(path.join(outDir, "browser-e2e.json"), JSON.stringify(report, null, 2) + "\n");
    try {
      socket?.close();
    } catch {
    }
    try {
      await execute("agent-browser", ["--session", session, "close"], { cwd: root, env, timeout: 10000 });
    } catch {
    }
    serverProc.kill("SIGTERM");
    await rm(tmpDir, { recursive: true, force: true });
    await rm(socketDir, { recursive: true, force: true });
  }
  console.log(JSON.stringify(report, null, 2));
  process.exit(0);
}

run().catch(error => {
  console.error(error);
  process.exit(1);
});
