import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execute = promisify(execFile);
const root = fileURLToPath(new URL("../../..", import.meta.url));
const outDir = path.join(root, ".local/splendor/pokemon-e2e");
const tmpDir = path.join(root, ".local/splendor/tmp-pokemon-e2e");
const localAtlasDir = path.join(root, ".local/splendor/pokemon-atlases");

function findFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = typeof addr === "object" && addr ? addr.port : 0;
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
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error("server failed to start");
}

async function resolveAtlasFiles() {
  const names = [
    "stage1-v1.webp",
    "stage2-v1.webp",
    "stage3-v1.webp",
    "special-v1.webp",
    "backs-v1.webp",
    "balls-v1.webp",
  ];
  const mediaDir = path.join(tmpDir, "media/splendor/pokemon");
  await mkdir(mediaDir, { recursive: true });
  const hasLocal = names.every((n) => existsSync(path.join(localAtlasDir, n)));
  if (hasLocal) {
    for (const n of names) {
      await writeFile(path.join(mediaDir, n), await readFile(path.join(localAtlasDir, n)));
    }
    return path.join(tmpDir, "media");
  }
  const business = JSON.parse(await readFile(path.join(root, ".local/business.json"), "utf8"));
  const external = JSON.parse(await readFile(path.join(root, "assets/external-resources.json"), "utf8")).files;
  for (const n of names) {
    const rec = external[`/splendor/pokemon/${n}`];
    assert.ok(rec, `missing external registry entry for ${n}`);
    const res = await fetch(`${business.CDN_ORIGIN.replace(/\/$/, "")}/${rec.key}`);
    assert.equal(res.status, 200, `failed to fetch ${n} from CDN`);
    await writeFile(path.join(mediaDir, n), Buffer.from(await res.arrayBuffer()));
  }
  return path.join(tmpDir, "media");
}

async function run() {
  await mkdir(outDir, { recursive: true });
  await rm(tmpDir, { recursive: true, force: true });
  await mkdir(tmpDir, { recursive: true });
  const dataDir = path.join(tmpDir, "d");
  const profileDir = path.join(tmpDir, "p");
  const socketDir = path.join(root, ".local/splendor/s");
  await mkdir(dataDir, { recursive: true });
  await mkdir(profileDir, { recursive: true });
  await mkdir(socketDir, { recursive: true });

  const mediaRoot = await resolveAtlasFiles();
  const port = await findFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const manifestRaw = JSON.parse(await readFile(path.join(root, "web/dist/game-load-manifest.json"), "utf8"));
  const pokemonMedia = Object.fromEntries(
    Object.entries(manifestRaw.media || {}).filter(([k]) => k.startsWith("/splendor/pokemon/")),
  );
  assert.equal(Object.keys(pokemonMedia).length, 6, "manifest must list all 6 pokemon atlases");
  const localManifest = JSON.stringify({ ...manifestRaw, media: pokemonMedia });
  const harnessGo = path.join(tmpDir, "serve_splendor.go");
  await writeFile(
    harnessGo,
    `package main

import (
	"log"
	"net/http"
	"os"

	"github.com/k0ngk0ng/wire-board/internal/server"
)

func main() {
	app, err := server.New(server.Config{
		ClientLoading: true,
		DataDir:       os.Args[1],
		InviteCode:    "poke-e2e-invite",
		AdminUsername: "宝可梦训练家",
		AdminPassword: "pokemon-browser-pass",
		AssetsBaseURL: os.Args[3],
	}, os.DirFS("web/dist"))
	if err != nil {
		log.Fatal(err)
	}
	defer app.Close()
	manifest := ${JSON.stringify(localManifest)}
	mux := http.NewServeMux()
	mux.Handle("/bga/", http.StripPrefix("/bga/", http.FileServer(http.Dir(os.Args[4]))))
	mux.HandleFunc("/game-load-manifest.json", func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(manifest))
	})
	mux.Handle("/", app.Handler())
	log.Fatal(http.ListenAndServe(os.Args[2], mux))
}
`,
  );

  const harnessBin = path.join(tmpDir, "serve_splendor");
  await execute("go", ["build", "-o", harnessBin, harnessGo], { cwd: root, timeout: 60000 });
  const serverProc = spawn(harnessBin, [dataDir, `127.0.0.1:${port}`, "https://assets.example.test/bga", mediaRoot], {
    cwd: root,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let serverLog = "";
  serverProc.stderr.on("data", (chunk) => {
    serverLog += String(chunk);
  });

  const session = "poke";
  const env = {
    ...process.env,
    AGENT_BROWSER_EXECUTABLE_PATH: "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    AGENT_BROWSER_PROFILE: profileDir,
    AGENT_BROWSER_SOCKET_DIR: socketDir,
    AGENT_BROWSER_NO_VERSION_CHECK: "1",
    AGENT_BROWSER_ARGS: "--mute-audio,--disable-breakpad,--disable-crash-reporter",
  };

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

  const evaluate = async (code) =>
    (await browser("eval", "-b", Buffer.from(code).toString("base64"))).result;

  const waitFor = async (expr, timeoutMs = 15000) => {
    const until = Date.now() + timeoutMs;
    while (Date.now() < until) {
      const value = await evaluate(expr);
      if (value) return value;
      await new Promise((r) => setTimeout(r, 120));
    }
    throw new Error(`waitFor timed out: ${expr}`);
  };

  const report = { passed: false, checks: [], screenshots: {} };
  const recordCheck = (name, ok, detail) => {
    report.checks.push({ name, passed: Boolean(ok), detail });
    assert.ok(ok, `${name}: ${JSON.stringify(detail)}`);
  };

  try {
    await waitHealth(baseUrl);
    await browser("open", baseUrl);
    await browser("set", "viewport", "1360", "880");

    await waitFor(`!!document.querySelector('input[name="name"]')`);
    await evaluate(`(() => {
      const nameInput = document.querySelector('input[name="name"]');
      const passInput = document.querySelector('input[name="password"]');
      const setVal = (el, val) => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, val);
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      };
      setVal(nameInput, '宝可梦训练家');
      setVal(passInput, 'pokemon-browser-pass');
      document.querySelector('button.login-submit, button[type="submit"]')?.click();
      return true;
    })()`);

    await waitFor(`[...document.querySelectorAll('button')].some(b => /创建房间/.test(b.textContent || ''))`);
    await evaluate(`(() => {
      const btn = [...document.querySelectorAll('button')].find(b => /创建房间/.test(b.textContent || ''));
      btn?.click();
      return true;
    })()`);

    await waitFor(`[...document.querySelectorAll('button, [role="button"]')].some(el => /璀璨宝石/.test(el.textContent || ''))`);
    await evaluate(`(() => {
      const card = [...document.querySelectorAll('button, [role="button"]')].find(el => /璀璨宝石/.test(el.textContent || ''));
      card?.click();
      return true;
    })()`);

    await waitFor(`!!document.querySelector('[data-splendor-option="pokemon"]')`);
    await evaluate(`(() => {
      document.querySelector('[data-splendor-option="pokemon"]')?.click();
      return true;
    })()`);
    await waitFor(`document.querySelector('[data-splendor-option="pokemon"]')?.getAttribute('aria-pressed') === 'true'`);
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

    await waitFor(`!!document.querySelector('.splendor-board.is-pokemon')`, 15000);
    await new Promise((r) => setTimeout(r, 800));

    const boardCheck = await evaluate(`(async () => {
      const board = document.querySelector('.splendor-board.is-pokemon');
      const withArt = Boolean(document.querySelector('.with-artwork'));
      const marketCards = document.querySelectorAll('.market .pokemon-card.has-pokemon-art').length;
      const specialCards = document.querySelectorAll('.pokemon-court .pokemon-card.has-pokemon-art').length;
      const cardSvgs = document.querySelectorAll('.pokemon-card svg').length;
      const rareCount = document.querySelectorAll('.pokemon-court .rarity-rare').length;
      const legCount = document.querySelectorAll('.pokemon-court .rarity-legendary').length;
      const deckBacks = document.querySelectorAll('.market .deck.pokemon-deck.has-pokemon-back').length;
      const deckCounts = [...document.querySelectorAll('.market .deck .deck-count')].map(el => parseInt(el.textContent || '0', 10));
      const ballSprites = document.querySelectorAll('.gem-bank .pokeball-sprite').length;
      const ballSvgs = document.querySelectorAll('.gem-bank .pokeball-svg').length;
      const masterCount = document.querySelector('.gem-bank [data-bank-color="5"] b')?.textContent?.trim();
      const hasNobles = document.querySelectorAll('.noble').length;
      const overflow = document.documentElement.scrollWidth > window.innerWidth + 1;
      const urls = [
        '/bga/splendor/pokemon/stage1-v1.webp',
        '/bga/splendor/pokemon/stage2-v1.webp',
        '/bga/splendor/pokemon/stage3-v1.webp',
        '/bga/splendor/pokemon/special-v1.webp',
        '/bga/splendor/pokemon/backs-v1.webp',
        '/bga/splendor/pokemon/balls-v1.webp',
      ];
      const loaded = await Promise.all(urls.map(async (u) => {
        try {
          const res = await fetch(u);
          if (!res.ok) return { u, status: res.status, w: 0, h: 0 };
          const bmp = await createImageBitmap(await res.blob());
          const out = { u, status: res.status, w: bmp.width, h: bmp.height };
          bmp.close();
          return out;
        } catch (err) {
          return { u, error: String(err), w: 0, h: 0 };
        }
      }));
      return {
        ok: Boolean(board),
        withArt,
        marketCards,
        specialCards,
        cardSvgs,
        rareCount,
        legCount,
        deckBacks,
        deckCounts,
        ballSprites,
        ballSvgs,
        masterCount,
        hasNobles,
        overflow,
        allImagesLoaded: loaded.every(x => x.w > 0 && x.h > 0),
        loaded,
      };
    })()`);
    recordCheck(
      "pokemon-official-artwork-rendered",
      boardCheck.ok &&
        boardCheck.withArt &&
        boardCheck.marketCards === 12 &&
        boardCheck.specialCards === 2 &&
        boardCheck.cardSvgs === 0 &&
        boardCheck.rareCount === 1 &&
        boardCheck.legCount === 1 &&
        boardCheck.deckBacks === 3 &&
        boardCheck.ballSprites === 6 &&
        boardCheck.ballSvgs === 0 &&
        boardCheck.masterCount === "5" &&
        boardCheck.hasNobles === 0 &&
        !boardCheck.overflow &&
        boardCheck.allImagesLoaded,
      boardCheck,
    );

    await browser("screenshot", path.join(outDir, "desktop-pokemon.png"));
    report.screenshots.desktop = ".local/splendor/pokemon-e2e/desktop-pokemon.png";

    await evaluate(`(() => {
      document.querySelector('.pokemon-court .rarity-rare')?.click();
      return true;
    })()`);
    const rareModal = await waitFor(`(() => {
      const panel = document.querySelector('.gem-purchase-panel');
      if (!panel) return false;
      const txt = panel.textContent || '';
      const hasReserve = [...panel.querySelectorAll('button')].some(b => /预留/.test(b.textContent || ''));
      return { txt, hasReserve };
    })()`);
    recordCheck(
      "rare-requires-master-ball-and-cannot-reserve",
      /大师球/.test(rareModal.txt) && !rareModal.hasReserve,
      { hasReserve: rareModal.hasReserve, excerpt: rareModal.txt.slice(0, 140) },
    );
    await evaluate(`(() => {
      document.querySelector('.gem-purchase-panel button[aria-label="关闭"], .modal-close')?.click();
      return true;
    })()`);
    await waitFor(`!document.querySelector('.gem-purchase-panel')`);

    await evaluate(`(() => {
      document.querySelector('.pokemon-court .rarity-legendary')?.click();
      return true;
    })()`);
    const legModal = await waitFor(`(() => {
      const panel = document.querySelector('.gem-purchase-panel');
      if (!panel) return false;
      const txt = panel.textContent || '';
      const hasReserve = [...panel.querySelectorAll('button')].some(b => /预留/.test(b.textContent || ''));
      return { txt, hasReserve };
    })()`);
    recordCheck(
      "legendary-requires-master-ball-and-cannot-reserve",
      /大师球/.test(legModal.txt) && !legModal.hasReserve,
      { hasReserve: legModal.hasReserve, excerpt: legModal.txt.slice(0, 140) },
    );
    await evaluate(`(() => {
      document.querySelector('.gem-purchase-panel button[aria-label="关闭"], .modal-close')?.click();
      return true;
    })()`);
    await waitFor(`!document.querySelector('.gem-purchase-panel')`);

    await evaluate(`(() => {
      const rulesBtn = [...document.querySelectorAll('button')].find(b => /玩法速查/.test(b.getAttribute('aria-label') || b.textContent || ''));
      rulesBtn?.click();
      return true;
    })()`);
    const rulesText = await waitFor(`(() => {
      const dlg = document.querySelector('[role="dialog"], dialog[open]');
      return dlg && /宝可梦/.test(dlg.textContent || '') ? dlg.textContent : false;
    })()`);
    recordCheck(
      "pokemon-rules-modal-accurate",
      /18 分/.test(rulesText) &&
        /免费进化/.test(rulesText) &&
        /先机球/.test(rulesText) &&
        /治愈球/.test(rulesText) &&
        /大师球/.test(rulesText),
      { length: rulesText.length },
    );
    await evaluate(`(() => {
      document.querySelector('[role="dialog"] button[aria-label="关闭"], dialog[open] button')?.click();
      return true;
    })()`);

    await waitFor(`(() => {
      const btn = document.querySelector('.gem-bank [data-bank-color="0"]');
      return Boolean(btn && !btn.disabled);
    })()`, 10000);
    await evaluate(`(() => {
      document.querySelector('.market .pokemon-card')?.click();
      return true;
    })()`);
    await waitFor(`!!document.querySelector('.gem-purchase-panel')`);
    await evaluate(`(() => {
      const reserveBtn = [...document.querySelectorAll('.gem-purchase-panel button')].find(b => /预留/.test(b.textContent || ''));
      reserveBtn?.click();
      return true;
    })()`);
    await waitFor(`(() => {
      const masterCount = document.querySelector('.gem-bank [data-bank-color="5"] b')?.textContent?.trim();
      const reservedCount = document.querySelector('.reserved .pokemon-card');
      return masterCount === '4' && Boolean(reservedCount);
    })()`, 8000);
    recordCheck("reserve-pokemon-grants-master-ball", true, { bankMasterBalls: 4, reservedVisible: true });

    await evaluate(`(() => {
      const fsBtn = [...document.querySelectorAll('button')].find(b => /全屏/.test(b.getAttribute('aria-label') || ''));
      fsBtn?.click();
      return true;
    })()`);
    await waitFor(`!!document.querySelector('[data-room-fullscreen]')`);
    await new Promise((r) => setTimeout(r, 300));
    await browser("screenshot", path.join(outDir, "fullscreen-pokemon.png"));
    report.screenshots.fullscreen = ".local/splendor/pokemon-e2e/fullscreen-pokemon.png";
    await evaluate(`(() => {
      const exitBtn = [...document.querySelectorAll('button')].find(b => /退出/.test(b.getAttribute('aria-label') || b.textContent || ''));
      exitBtn?.click();
      return true;
    })()`);
    await waitFor(`!document.querySelector('[data-room-fullscreen]')`);

    await browser("set", "viewport", "390", "844");
    await new Promise((r) => setTimeout(r, 350));
    const mobileOverflow = await evaluate(`document.documentElement.scrollWidth > window.innerWidth + 1`);
    recordCheck("mobile-390px-no-overflow", !mobileOverflow, { mobileOverflow });
    await browser("screenshot", path.join(outDir, "mobile-pokemon.png"));
    report.screenshots.mobile = ".local/splendor/pokemon-e2e/mobile-pokemon.png";

    report.passed = true;
  } catch (error) {
    report.error = String(error);
    try {
      await browser("screenshot", path.join(outDir, "failure.png"));
      report.debug = await evaluate(`({
        url: location.href,
        boardClass: document.querySelector('.splendor-board')?.className ?? null,
        text: (document.body.textContent || '').slice(0, 600),
      })`);
    } catch {
    }
    report.serverLog = serverLog.slice(-2000);
    throw error;
  } finally {
    await writeFile(path.join(outDir, "report.json"), JSON.stringify(report, null, 2) + "\n");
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

run().catch((error) => {
  console.error(error);
  process.exit(1);
});
