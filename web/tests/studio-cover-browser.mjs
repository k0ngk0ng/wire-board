import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { resolve, join, dirname, sep } from "node:path";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../../", import.meta.url));
const engine = process.env.BROWSER_ENGINE ?? "chromium";
assert.ok(["chromium", "webkit"].includes(engine));
const output = join(resolve(process.env.COVER_EVIDENCE), engine);
const workspace = dirname(
  execFileSync(
    "git",
    ["rev-parse", "--path-format=absolute", "--git-common-dir"],
    { cwd: root, encoding: "utf8" },
  ).trim(),
);
assert.ok(
  [root, workspace].some((base) =>
    output.startsWith(join(base, ".local") + sep),
  ),
);
await mkdir(output, { recursive: true });
const playwright = await import(pathToFileURL(process.env.JOYVERSE_PLAYWRIGHT));
const driver = playwright[engine] ?? playwright.default?.[engine];
assert.ok(driver, "The requested real browser engine is required");
const launchOptions = {
  headless: true,
  executablePath:
    engine === "chromium" ? process.env.JOYVERSE_CHROME : undefined,
};
const fixture = !process.env.COVER_SOURCE;
let image;
if (fixture) {
  assert.equal(process.env.COVER_FIXTURE, "geometry");
  const generator = await driver.launch(launchOptions);
  try {
    const page = await generator.newPage();
    const png = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      canvas.width = 256;
      canvas.height = 240;
      const context = canvas.getContext("2d");
      if (!context) throw Error("Canvas is required for the cover fixture");
      context.fillStyle = "#102840";
      context.fillRect(0, 0, 256, 240);
      context.fillStyle = "#28c8b0";
      context.fillRect(8, 8, 72, 64);
      context.fillRect(176, 168, 72, 64);
      context.fillStyle = "#f87828";
      context.fillRect(176, 8, 72, 64);
      context.fillRect(8, 168, 72, 64);
      context.strokeStyle = "white";
      context.lineWidth = 4;
      context.strokeRect(2, 2, 252, 236);
      return canvas.toDataURL("image/png").split(",")[1];
    });
    image = Buffer.from(png, "base64");
  } finally {
    await generator.close();
  }
} else {
  image = await readFile(resolve(process.env.COVER_SOURCE));
}
const hash = createHash("sha256").update(image).digest("hex");
const bundle = await build({
  stdin: {
    loader: "tsx",
    resolveDir: root,
    contents: `
import {createRoot} from "react-dom/client"
import {registerPublications} from "./web/src/game-api/registry"
import {ModuleWaiting} from "./web/src/game-api/host"
import {GameLoading} from "./web/src/game-api/loading"
import {GameSort} from "./web/src/admin/game-sort"
import {Launcher} from "./web/src/ui/launcher"
import {Lobby} from "./web/src/ui/game-lobby"
import {useCatalog} from "./web/src/ui/launcher-catalog"
import "./web/src/admin.css"
import "./web/src/style.css"
import "./web/src/ui/lobby-theme.css"
import "./web/src/ui/room-waiting.css"
import "./web/src/ui/platform.css"
const user={id:"a",name:"测试玩家",ready:false}
const kind="ugc_sample", name="热血格斗传说"
const room={id:"studio",name:"测试房间",kind,status:"waiting",seats:[user],capacity:4,host:user.id,you:0,version:1,options:{}}
const catalog={id:"sample",source:"realtime",title:name,players:[2,3,4],guide:"控制角色",options:{},description:"18 名格斗家，8 座擂台。",cover:"studio/cover.png"}
const games=[
 {kind,digest:"a".repeat(64),coverDigest:"${hash}",meta:catalog,realtime:true},
 {kind:"ugc_second",digest:"b".repeat(64),meta:{...catalog,id:"second",title:"竖版封面"}},
 {kind:"ugc_original",digest:"c".repeat(64),meta:{...catalog,id:"original",title:"内置对照",source:"gomoku",cover:undefined}}
]
registerPublications(games)
const state={user,availableGames:games.map(g=>g.kind),version:"1",rooms:[room],saves:[]}
const entries=games.map(({kind,meta})=>({kind,name:meta.title,enabled:true}))
const target=createRoot(document.querySelector('#root'))
const no=()=>{}
function Shell({screen}){
 const filters=useCatalog()
 if(screen==="waiting")return <main className="room-page"><ModuleWaiting room={room} host busy={false} command={no}/></main>
 if(screen==="loading")return <GameLoading room={{...room,status:"playing",spectating:true,you:-1}} assets="">{()=>null}</GameLoading>
 if(screen==="admin")return <main className="admin-page"><GameSort games={entries} visibleGames={entries} onDragChange={no} onMove={no}>{()=>null}</GameSort></main>
 return <Launcher state={screen==="owned"?{...state,library:[kind]}:state} catalogControls={filters} friends={[]} wishes={no} controls={no} profile={no} leaderboard={no} openFriends={no} lobby={()=> <Lobby kind={kind} state={state} busy={false} onCreate={()=>window.show("waiting")} onResumeSave={no} onJoin={no} onWatch={no}/>}/>
}
window.show=(screen)=>{
 history.replaceState(null,"","#"+(screen==="owned"?"library/ugc_sample":screen))
 target.render(<Shell key={screen} screen={screen}/>)
}
window.show("store")
`,
  },
  bundle: true,
  write: false,
  outfile: "covers.js",
  format: "iife",
  jsx: "automatic",
  target: "es2022",
  platform: "browser",
  nodePaths: [join(root, "web/node_modules"), join(root, "web/src")],
  loader: {
    ".svg": "dataurl",
    ".woff2": "empty",
    ".woff": "empty",
    ".png": "empty",
  },
  banner: { js: "const emptyCatalogs=()=>({});" },
  define: {
    "import.meta.glob": "emptyCatalogs",
    "import.meta.env": JSON.stringify({
      PROD: false,
      BASE_URL: "/",
      VITE_CDN_ORIGIN: "",
    }),
    "process.env.NODE_ENV": '"production"',
  },
  plugins: [
    {
      name: "asset-worker",
      setup(api) {
        api.onResolve({ filter: /\?worker&url$/ }, ({ path }) => ({
          path,
          namespace: "worker",
        }));
        api.onLoad({ filter: /.*/, namespace: "worker" }, () => ({
          contents: 'export default "/worker.js"',
        }));
      },
    },
  ],
});
const browser = await driver.launch(launchOptions);
const report = {
  engine,
  fixture,
  version: browser.version(),
  image: hash,
  scope: "real UI, local catalog and cover fixture",
  checks: [],
  errors: [],
  passed: false,
};
try {
  for (const touch of [false, true]) {
    const press = touch ? "tap" : "click";
    const page = await browser.newPage({
      viewport: { width: 1440, height: 900 },
      hasTouch: touch,
      isMobile: touch,
    });
    page.setDefaultTimeout(4200);
    page.on("pageerror", (e) => report.errors.push(e.message));
    const portrait = await page.evaluate(() => {
      const c = document.createElement("canvas");
      c.width = 132;
      c.height = 201;
      const ctx = c.getContext("2d");
      ctx.fillStyle = "teal";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.strokeStyle = "white";
      ctx.lineWidth = 8;
      ctx.strokeRect(6, 6, 120, 189);
      return c.toDataURL().split(",")[1];
    });
    await page.route(/^https?:/, (route) => {
      const u = new URL(route.request().url()),
        path = u.pathname;
      if (u.hostname === "127.0.0.1") {
        if (path === "/")
          return route.fulfill({
            contentType: "text/html",
            body: '<!doctype html><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><div id="root"></div>',
          });
        if (
          path === "/api/studio/cover/" + hash ||
          path === "/game-covers/gomoku.png"
        )
          return route.fulfill({ contentType: "image/png", body: image });
        if (path === "/api/studio/cover/" + "b".repeat(64))
          return route.fulfill({
            contentType: "image/png",
            body: Buffer.from(portrait, "base64"),
          });
        if (path === "/api/players/a")
          return route.fulfill({ json: { history: [{ kind: "ugc_sample" }] } });
        if (path === "/game-load-manifest.json")
          return route.fulfill({ json: { build: "fixture", games: {} } });
        if (path.startsWith("/api/")) return route.fulfill({ json: {} });
      }
      report.errors.push(path);
      return route.abort();
    });
    await page.goto("http://127.0.0.1/");
    for (const file of bundle.outputFiles)
      if (file.path.endsWith(".css"))
        await page.addStyleTag({ content: file.text });
    await page.addScriptTag({
      content: bundle.outputFiles.find((f) => f.path.endsWith(".js")).text,
    });
    const inspect = async (label, selector, hidden = false, save = false) => {
      const node = page.locator(selector + " img").first();
      await node.waitFor({ state: "attached" });
      await node.evaluate((el) => el.decode());
      const result = await node.evaluate(async (img) => {
        await new Promise((done) =>
          requestAnimationFrame(() => requestAnimationFrame(done)),
        );
        const bounds = img.parentElement.getBoundingClientRect(),
          box = img.getBoundingClientRect();
        const css = getComputedStyle(img);
        const metrics = (r) =>
          [r.width, r.height].map((n) => Math.round(n * 100) / 100);
        const natural = [img.naturalWidth, img.naturalHeight],
          frame = metrics(bounds),
          visual = metrics(box);
        const fit = css.objectFit,
          centered = css.objectPosition === "50% 50%";
        const visible = frame.every((n) => n > 0);
        const scale = (fit === "cover" ? Math.max : Math.min)(
          box.width / natural[0],
          box.height / natural[1],
        );
        const painted =
          fit === "fill"
            ? visual
            : natural.map((n) => Math.round(scale * n * 100) / 100);
        const fits =
          visible &&
          Math.abs(box.x - bounds.x) < 1 &&
          Math.abs(box.y - bounds.y) < 1 &&
          Math.abs(box.width - bounds.width) < 1 &&
          Math.abs(box.height - bounds.height) < 1;
        return {
          natural,
          frame,
          visual,
          painted,
          fit,
          centered,
          visible,
          fits,
          width: innerWidth,
          height: innerHeight,
        };
      });
      const ok = hidden
        ? !result.visible
        : result.visible &&
          result.fits &&
          result.centered &&
          result.fit === (label === "builtin" ? "cover" : "contain");
      report.checks.push({ label, ok, touch, hidden, ...result });
      if (save && result.visible)
        await page
          .locator(selector)
          .first()
          .screenshot({
            path: join(output, result.width + "-" + label + ".png"),
            animations: "disabled",
          });
    };
    const show = (screen) =>
      page.evaluate((screen) => window.show(screen), screen);
    for (const [width, height] of [
      [1440, 900],
      [1024, 768],
      [868, 628],
      [844, 390],
      [568, 320],
      [320, 660],
      [390, 844],
      [820, 1180],
    ]) {
      if (touch ? width >= 1000 : width < 1000) continue;
      const hiddenHero = height <= 480 && width > height;
      await page.setViewportSize({ width, height });
      await show("store");
      await inspect(
        "store",
        '[data-game-card="ugc_sample"] .cover',
        false,
        true,
      );
      await inspect(
        "portrait",
        '[data-game-card="ugc_second"] .cover',
        false,
        width === 1440,
      );
      await inspect("builtin", '[data-game-card="ugc_original"] .cover');
      await inspect("hero", ".jv-hero .cover", hiddenHero);
      await inspect("rail", ".jv-rail .cover", hiddenHero || width <= 780);
      await inspect("recent", ".jv-side-extra .cover", width <= 990);
      await page.locator('[data-game-card="ugc_sample"]')[press]();
      await inspect("detail", ".jv-detail-layout .cover", false, true);
      await page.locator('[data-nav="library"]')[press]();
      await page.locator(".jv-main .jv-grid").waitFor();
      await inspect("library", '[data-game-card="ugc_sample"] .cover');
      await page.getByRole("button", { name: "列表", exact: true })[press]();
      await inspect("list", '.jv-list [data-game-card="ugc_sample"] .cover');
      await page.evaluate(() =>
        localStorage.setItem("joyverse.cart.a", JSON.stringify(["ugc_sample"])),
      );
      await show("cart");
      await inspect("cart", ".jv-item .cover");
      await show("owned");
      await inspect("owned", '.jv-detail[data-owned="true"] .cover');
      await show("lobby/ugc_sample");
      await inspect("lobby", ".jv-lobby-title .cover", width <= 540);
      await inspect("room-row", ".room-cover .cover", width <= 540);
      await page.locator(".lobby-create")[press]();
      await inspect("waiting", ".waiting-cover .cover", false, true);
      if ([320, 868, 1440].includes(width))
        await page
          .locator(".waiting-layout")
          .screenshot({ path: join(output, width + "-room.png") });
      await show("admin");
      await inspect(
        "admin",
        '[data-game-id="ugc_sample"] .admin-game-cover .cover',
      );
      await show("loading");
      await inspect("loading", ".game-loading-cover .cover");
    }
    await page.close();
  }
  report.passed =
    report.checks.length === 128 &&
    report.checks.every((row) => row.ok) &&
    report.errors.length === 0;
} catch (e) {
  report.errors.push(String(e));
  throw e;
} finally {
  await browser.close();
  await writeFile(
    join(output, "geometry.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  console.log(
    JSON.stringify({
      engine,
      passed: report.passed,
      checks: report.checks.length,
      errors: report.errors,
      failed: report.checks.filter((r) => !r.ok).length,
    }),
  );
}
assert.equal(report.passed, true);
