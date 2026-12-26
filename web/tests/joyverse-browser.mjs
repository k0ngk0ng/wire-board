import { recordPalette, verifyPalette } from "./joyverse-colors.mjs";
import assert from "node:assert/strict";
import { execFile, spawn } from "node:child_process";
import { mkdir, readFile, readdir, rm, writeFile, cp } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { once } from "node:events";
import { gameLoadManifest } from "../scripts/game-load-manifest.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const owned = path.join(root, ".local/_common/joyverse");
const out = path.join(owned, process.argv.includes("--desktop-client") ? "desktop-client" : "verification");
const temporary = path.join(owned, randomUUID());
const dist = path.join(temporary, "dist");
const serve = process.argv.includes("--serve");
const env = {
  ...process.env,
  HOME: temporary,
  GOTOOLCHAIN: "local",
  GOTELEMETRY: "off",
  GOCACHE: path.join(root, ".local/go-build"),
  GOMODCACHE: path.join(root, ".local/go-mod"),
  GOTMPDIR: temporary,
  TMPDIR: temporary,
  XDG_CACHE_HOME: temporary,
};
for (const folder of [out, temporary, dist, env.GOCACHE, env.GOMODCACHE])
  await mkdir(folder, { recursive: true });
const report = {
  passed: false,
  scope:
    "Chromium desktop, tablet and mobile touch emulation, Go, SQLite, WebSocket, Vite production chunks, local resources",
  checks: [],
  screenshots: [],
  errors: [],
  rooms: [],
};
const check = (name, value) => {
  assert.ok(value, name);
  report.checks.push(name);
};
const execute = promisify(execFile);
let backend, browser;
try {
  const source = path.join(temporary, "server.go");
  await writeFile(
    source,
    `package main
import("context";"fmt";"net";"net/http";"os";"github.com/k0ngk0ng/wire-board/internal/production";"github.com/k0ngk0ng/wire-board/internal/server")
func main(){
registry,err:=production.OpenAll(context.Background(),os.DirFS(os.Args[3]),os.DirFS(os.Args[4]))
if err!=nil{panic(err)}
defer registry.Close(context.Background())
app,err:=server.New(server.Config{DataDir:os.Args[1],InviteCode:"joyverse-local",AdminUsername:"Joyverse",AdminPassword:"joyverse-preview",Modules:registry.Modules,ClientLoading:true},os.DirFS(os.Args[2]))
if err!=nil{panic(err)}
defer app.Close()
listener,err:=net.Listen("tcp","127.0.0.1:"+os.Args[5])
if err!=nil{panic(err)}
fmt.Println("http://"+listener.Addr().String())
if err:=http.Serve(listener,app.Handler());err!=nil{panic(err)}
}`,
  );
  const receipt = JSON.parse(
    await readFile(path.join(root, "web/dist/contra-delivery.json"), "utf8"),
  );
  const flags = ["Rules", "Runtime"]
    .map(
      (name) =>
        "-X github.com/k0ngk0ng/wire-board/games/contra/runtime.Compiled" +
        name +
        "BuildID=" +
        receipt[name.toLowerCase() + "BuildID"],
    )
    .join(" ");
  const binary = path.join(temporary, "server");
  await execute("go", ["build", "-ldflags=" + flags, "-o", binary, source], {
    cwd: root,
    env,
  });
  const { build } = await import("vite");
  const fromPublic = path.join(root, ".local/web-public");
  await cp(fromPublic, dist, { recursive: true });
  for (const game of await readdir(path.join(root, "games"))) {
    const dir = path.join(root, "games", game, "assets/public");
    if (["redalert", "racing", "yuyuhakusho"].includes(game))
      await cp(dir, dist, { recursive: true });
    else if ((await readdir(dir).catch(() => [])).includes("game-covers"))
      await cp(path.join(dir, "game-covers"), path.join(dist, "game-covers"), {
        recursive: true,
      });
  }
  for (const [id, file] of [
    ["dune2", "dune2/cover-remastered.png"],
    ["dune2", "dune2/maps.webp"],
    ["runemaster", "runemaster/images/img_main_logo.webp"],
    ["runemaster", "runemaster/images/in_game_ui_bg.webp"],
  ]) {
    const target = path.join(dist, file);
    await mkdir(path.dirname(target), { recursive: true });
    await cp(path.join(root, "games", id, "assets/public", file), target);
  }
  await build({
    configFile: false,
    root: path.join(root, "web"),
    cacheDir: path.join(temporary, "vite"),
    publicDir: false,
    logLevel: "error",
    define: {
      "import.meta.env.PROD": "false",
      "import.meta.env.VITE_CDN_ORIGIN": '""',
    },
    esbuild: { jsx: "automatic" },
    plugins: [gameLoadManifest()],
    resolve: {
      dedupe: ["react", "react-dom", "lucide-react", "three", "fflate"],
    },
    worker: { format: "es" },
    build: {
      outDir: dist,
      emptyOutDir: false,
      target: "es2022",
      reportCompressedSize: false,
    },
  });
  if (serve) await mkdir(path.join(owned, "preview-data"), { recursive: true });
  backend = spawn(
    binary,
    [
      serve ? path.join(owned, "preview-data") : path.join(temporary, "data"),
      dist,
      path.join(root, ".local/_common/room-capacity/runtime/pal"),
      path.join(root, ".local/redalert/verification/delivery/server"),
      serve ? (process.env.JOYVERSE_PORT ?? "0") : "0",
    ],
    { cwd: root, env, stdio: ["ignore", "pipe", "inherit"] },
  );
  const origin = await Promise.race([
    once(backend.stdout, "data").then(([v]) => String(v).trim()),
    once(backend, "exit").then(() => {
      throw Error("Preview server exited");
    }),
  ]);
  console.log(origin);
  if (serve) {
    await Promise.race([
      once(process, "SIGINT"),
      once(process, "SIGTERM"),
      once(backend, "exit"),
    ]);
  } else {
    const bundled = JSON.parse(
      await readFile(path.join(dist, "game-load-manifest.json"), "utf8"),
    );
    check(
      "store is within the initial bundle budget",
      bundled.home.bytes < 900000,
    );
    check(
      "store excludes optional panels",
      !bundled.home.modules.some((name) =>
        /\/src\/(?:admin|wishes|ui\/(?:auth|friends-panel|profile-details))\.tsx$/.test(name),
      ),
    );
    process.env.TMPDIR = temporary;
    const { chromium } = await import(
      process.env.JOYVERSE_PLAYWRIGHT
        ? pathToFileURL(path.resolve(process.env.JOYVERSE_PLAYWRIGHT)).href
        : "playwright-core"
    );
    browser = await chromium.launch({
      env,
      executablePath: process.env.JOYVERSE_CHROME,
      headless: true,
      args: ["--disable-breakpad", "--disable-crash-reporter", "--mute-audio"],
    });
    report.version = browser.version();
    const visitor = await browser.newContext();
    const post = async (route, body) => {
      const response = await visitor.request.post(origin + "/api" + route, {
        data: body,
      });
      assert.equal(response.ok(), true, route + " " + response.status());
      return response.json();
    };
    await post("/register", {
      name: "星河玩家",
      password: "joyverse-local",
      invite: "joyverse-local",
    });
    const other = await post("/rooms", { kind: "chess", capacity: 2 });
    const peerPage = await visitor.newPage();
    await peerPage.goto(origin);
    await peerPage.waitForSelector(".waiting-layout");
    const anonymous = await browser.newContext();
    const guestReply = await anonymous.request.get(origin + "/api/store");
    check("public store available", guestReply.ok());
    const guestStore = await guestReply.json();
    report.catalog = guestStore.availableGames;
    assert.deepEqual(
      [...report.catalog].sort(),
      Object.keys(bundled.games).sort(),
    );
    const modules = new Set(
      Object.values(bundled.games).map(
        (files) => new URL(files[0].url, origin).href,
      ),
    );
    assert.deepEqual(Object.keys(guestStore).sort(), [
      "availableGames",
      "version",
    ]);
    for (const url of ["/api/friends", "/api/state", "/api/saves"])
      check(
        "guest cannot read " + url,
        (await anonymous.request.get(origin + url)).status() === 401,
      );
    await anonymous.close();
    let disabledCode;
    for (const [width, height] of [
      [1440, 940],
      [320, 780],
      [820, 1100],
      [844, 390],
    ]) {
      const touch = width !== 1440;
      const context = await browser.newContext({
        viewport: { width, height },
        isMobile: touch,
        hasTouch: touch,
        locale: "zh-CN",
      });
      const page = await context.newPage();
      page.setDefaultTimeout(12000);
      page.on("pageerror", (e) => {
        report.errors.push(String(e));
        console.error(e);
      });
      const gameRequests = [];
      page.on("request", (request) => {
        if (
          modules.has(request.url()) ||
          request.url().endsWith("/game-load-manifest.json")
        )
          gameRequests.push(request.url());
      });
      const checkLauncher = async (name) => {
        const launcher = page.locator(".joyverse");
        assert.doesNotMatch(await launcher.evaluate((element) => {
          const view = element.cloneNode(true);
          view.querySelector("[data-client-link]")?.remove();
          return view.textContent;
        }), /下载|已安装|未安装/);
        assert.deepEqual(
          await launcher
            .locator("[data-nav]")
            .evaluateAll((nodes) => nodes.map((item) => item.dataset.nav)),
          ["store", "library", "sdk", "community", "settings"],
        );
        check(
          name + " has no game download controls " + width,
          (await launcher
            .locator(
              "[data-download-game], [data-download-row], .jv-transfer, .jv-bar",
            )
            .count()) === 0,
        );
      };
      const choose = (target) => (touch ? target.tap() : target.click());
      const click = (selector) => choose(page.locator(selector));
      const button = (name) =>
        choose(page.getByRole("button", { name, exact: true }));
      const capture = async (name) => {
        await page.evaluate(async () => {
          await document.fonts.ready;
          await new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          );
        });
        const file = width + "-" + name + ".png";
        await page.screenshot({
          path: path.join(out, file),
          animations: "disabled",
        });
        await recordPalette(page, report, width + "-" + name);
        report.screenshots.push(file);
        check(
          file + " fits viewport",
          await page.evaluate(
            () => document.documentElement.scrollWidth <= innerWidth,
          ),
        );
      };
      const state = async () =>
        (await context.request.get(origin + "/api/state")).json();
      const checkAdmin = async () => {
        if (!disabledCode) {
          const generated = await context.request.post(
            origin + "/api/admin/invites",
            { data: {} },
          );
          assert.equal(generated.status(), 201);
          const invite = await generated.json();
          disabledCode = invite.code;
          const offline = await browser.newContext();
          const registered = await offline.request.post(
            origin + "/api/register",
            {
              data: {
                name: "远山玩家",
                password: "joyverse-local",
                invite: disabledCode,
              },
            },
          );
          assert.ok(registered.ok());
          assert.ok(
            (
              await offline.request.post(origin + "/api/logout", { data: {} })
            ).ok(),
          );
          await offline.close();
          assert.ok(
            (
              await context.request.post(
                origin + "/api/admin/invites/" + invite.id,
                {
                  data: { action: "disable" },
                },
              )
            ).ok(),
          );
        }
        await click('[data-nav="settings"]');
        const overview = page.waitForResponse(
          (response) => response.url() === origin + "/api/admin",
        );
        await button("管理后台");
        const { users } = await (await overview).json();
        await page.waitForSelector(".admin-user-card");
        check(
          "admin uses platform navigation " + width,
          await page.evaluate(() => {
            const nav = document.querySelector(".jv-side .admin-tabs");
            if (
              !nav ||
              getComputedStyle(nav.parentElement).position !== "fixed"
            )
              return false;
            const box = nav.parentElement.getBoundingClientRect();
            const buttons = [...nav.querySelectorAll("button")];
            return (
              buttons.length === 6 &&
              buttons.every((button) => {
                const r = button.getBoundingClientRect();
                return (
                  Math.round(r.width) >= 44 &&
                  Math.round(r.height) >= 44 &&
                  Math.round(r.left) >= 0 &&
                  Math.round(r.right) <= innerWidth &&
                  button.scrollWidth <= button.clientWidth &&
                  button.scrollHeight <= button.clientHeight
                );
              }) &&
              (innerWidth > 990
                ? Math.round(box.left) === 0 &&
                  Math.round(box.right) <=
                    Math.round(
                      document
                        .querySelector(".admin-page")
                        .getBoundingClientRect().left,
                    )
                : Math.round(box.bottom) === innerHeight &&
                  Math.round(box.width) === innerWidth)
            );
          }),
        );
        const rows = await page
          .locator(".admin-user-card")
          .evaluateAll((cards) =>
            cards.map((card) => ({
              name: card.querySelector(".player-name").textContent,
              times: card.querySelector(".admin-user-times").textContent,
              dates: [...card.querySelectorAll(".admin-user-times time")].map(
                (node) => node.dateTime,
              ),
              source:
                card.querySelector(".admin-user-invite code")?.textContent ??
                card.querySelector(".admin-user-invite").textContent,
            })),
          );
        assert.deepEqual(
          rows.map((row) => row.name),
          users.map((user) => user.name),
        );
        for (const [index, user] of users.entries()) {
          const row = rows[index];
          assert.match(row.times, /活跃/);
          assert.match(row.times, /注册时间/);
          assert.doesNotMatch(row.times, /登录/);
          assert.deepEqual(
            row.dates,
            [user.lastSeen, user.createdAt]
              .filter(Boolean)
              .map((value) => new Date(value * 1000).toISOString()),
          );
          if (index > 0) {
            const previous = users[index - 1];
            assert.ok(
              previous.online === user.online
                ? previous.lastSeen >= user.lastSeen
                : previous.online,
            );
          }
        }
        assert.equal(
          rows.find((row) => row.name === "星河玩家").source,
          "joyverse-local",
        );
        assert.equal(
          rows.find((row) => row.name === "远山玩家").source,
          disabledCode,
        );
        assert.match(
          rows.find((row) => row.name === "Joyverse").source,
          /历史未记录/,
        );
        check(
          "registered invite still visible when disabled " + width,
          !users.find((user) => user.name === "远山玩家").online,
        );
        await capture("admin");
        await page.fill(".admin-search input", "远山");
        await page.waitForSelector(".admin-user-invite code");
        assert.equal(
          await page.locator(".admin-user-invite code").textContent(),
          disabledCode,
        );
        await capture("admin-registration");
        await click(".admin-metrics button:nth-child(2)");
        await page.waitForSelector(".admin-check input:checked");
        assert.equal(
          await page.locator(".admin-user-card").count(),
          users.filter((user) => user.online).length,
        );
        for (const [name, label, selector] of [
          ["invites", "邀请码管理", ".admin-invite-card"],
          ["games", "游戏管理", ".admin-game-card"],
          ["rooms", "房间管理", ".admin-room-views"],
          ["wishes", "许愿管理", ".admin-wish-filter"],
          ["audit", "操作记录", ".admin-audit article"],
        ]) {
          await button(label);
          await page.waitForSelector(selector);
          assert.equal(
            await page
              .getByRole("button", { name: label, exact: true })
              .getAttribute("aria-current"),
            "page",
          );
          await capture("admin-" + name);
          if (name === "rooms") {
            await button("历史房间");
            await page.waitForSelector("[data-admin-room-history]");
            await click(".admin-metrics button:nth-child(4)");
            await page.waitForSelector(
              ".admin-room-views button[aria-pressed=true]",
            );
            assert.equal(
              await page
                .locator(".admin-room-views [aria-pressed=true]")
                .innerText(),
              "活动房间",
            );
          }
        }
        await button("用户管理");
        await button("返回游戏");
        await page.waitForSelector(".jv-settings");
      };
      try {
        await page.goto(origin);
        await page.waitForSelector("[data-open-login]");
        check(
          "site icon loads under the application content policy " + width,
          await page.evaluate(async () => {
            const link = document.querySelector('link[rel="icon"]');
            if (!link) return false;
            const icon = new Image();
            icon.src = link.href;
            return icon.decode().then(
              () => icon.naturalWidth > 0,
              () => false,
            );
          }),
        );
        const anonymousCards = await page
          .locator("[data-game-card]")
          .evaluateAll((nodes) => nodes.map((node) => node.dataset.gameCard));
        assert.deepEqual(anonymousCards, guestStore.availableGames);
        check(
          "guest sees the full catalog without an auth wall " + width,
          anonymousCards.length === report.catalog.length &&
            !(await page
              .locator(
                ".login-page,.login-hero,form.login-form,.modal,.room-list,.jv-profile",
              )
              .count()),
        );
        await page.waitForFunction(() =>
          [...document.querySelectorAll("[data-game-card] img")].every(
            (img) => img.complete && img.naturalWidth > 0,
          ),
        );
        await checkLauncher("guest");
        {
          assert.equal(await page.locator("[data-update-link]").count(), 0);
          check("studio in main navigation "+width,await page.locator(".jv-side nav [data-sdk-link]").count()===1);
          check("store has no utility tabs "+width,await page.locator(".jv-tabs [data-client-link],.jv-tabs [data-sdk-link],.jv-tabs a[href='/releases']").count()===0);
          await click("[data-sdk-link]");
          await page.waitForSelector("[data-sdk-distribution]");
          check("graphical SDK available " + width,(await page.locator("[data-studio-home]").count())===1 &&
            (await page.locator("[data-import-project]").count())===1 &&
            !(await page.locator("[data-sdk-distribution]").innerText()).includes("node --test"));
          await capture("sdk-download");
          await click('[data-nav="store"]');
          if(width<=990)await click("[data-utility-toggle]");
          await click("[data-client-link]");
          await page.waitForSelector("[data-client-distribution]");
          check("desktop packages and system notice", (await page.locator("[data-package-link]").count()) === 2 &&
            (await page.locator("[data-client-distribution]").innerText()).includes("未验证"));
          await capture("client-download");
          await click('[data-nav="store"]');
          await page.waitForSelector("[data-game-card]");
        }
        await capture("guest");
        await page.fill('[aria-label="搜索游戏"]', "五子");
        await click("[data-open-login]");
        await page.waitForSelector(".jv-auth");
        await button("创建账号");
        await page.waitForSelector('[name="invite"]');
        await capture("signup");
        await page.keyboard.press("Escape");
        check(
          "dismiss auth preserves search " + width,
          (await page.locator("[data-game-card]").count()) === 1,
        );
        await click('[data-game-card="gomoku"]');
        await button("进入游戏");
        await page.waitForSelector(".jv-auth");
        await click(".jv-auth .modal-head .icon-button");
        check(
          "dismiss auth preserves game " + width,
          !!(await page.locator('[data-enter-game="gomoku"]').count()),
        );
        await click('[data-nav="store"]');
        await click("[data-open-login]");
        await page.locator("input[name=name]").waitFor();
        await capture("login");
        check("Joyverse title " + width, (await page.title()).includes("乐境"));
        await page.fill("input[name=name]", "Joyverse");
        await page.fill("input[name=password]", "joyverse-preview");
        await click(".login-submit");
        await page.waitForSelector(".jv-profile");
        await page.waitForSelector("[data-game-card]");
        const available = (await state()).availableGames;
        const cards = await page
          .locator("[data-game-card]")
          .evaluateAll((nodes) => nodes.map((n) => n.dataset.gameCard));
        assert.deepEqual(cards, available);
        check(
          "all games, no shared room list " + width,
          cards.length === report.catalog.length &&
            (await page.locator(".room-list").count()) === 0,
        );
        await page.waitForFunction(() =>
          [...document.querySelectorAll("[data-game-card] img")].every(
            (img) => img.complete && img.naturalWidth > 0,
          ),
        );
        await checkLauncher("store");
        assert.equal(await page.locator("[data-sdk-link]").count(), 1);
        check("client link after login " + width, (await page.locator("[data-client-link]").count()) === 1);
        await capture("home");
        if (width === 1440 || width === 320) {
          await button("我的玩家页面");
          await page.waitForSelector(".player-profile-modal .profile-history");
          check(
            "profile contains results only " + width,
            !(await page
              .locator(".profile-friends,.friends-panel,.player-search")
              .count()) &&
              !(
                await page.locator(".player-profile-modal").innerText()
              ).includes("好友"),
          );
          await page.keyboard.press("Escape");
          await button("好友");
          await page.waitForSelector(".friends-panel");
          check(
            "separate friends window " + width,
            !(await page.locator(".profile-stats,.profile-history").count()),
          );
          await button("添加好友");
          await page.fill('[aria-label="搜索玩家昵称"]', "星河");
          await button("搜索玩家");
          await button("发送申请");
          await page.getByText("已发送", { exact: true }).waitFor();
          await button("好友申请");
          await button("撤回");
          await page.waitForSelector(".friends-panel .friend-row", {
            state: "hidden",
          });
          const uid = (await state()).user.id;
          await post("/players/" + uid + "/friend", { action: "request" });
          await button("刷新好友");
          await page.waitForSelector("[data-friend-request]");
          await capture("requests");
          await button("接受");
          await button("我的好友");
          await page.waitForSelector('[data-friend-online="true"]');
          await capture("friends");
          await button("查看星河玩家的资料");
          await page.waitForSelector(".profile-history");
          await page.keyboard.press("Escape");
          await page.waitForSelector(".friends-panel");
          await button("移除星河玩家");
          await button("确认移除");
          await page.waitForSelector(".friends-panel .friend-row", {
            state: "hidden",
          });
          check(
            "server removed friendship " + width,
            !(await (await visitor.request.get(origin + "/api/friends")).json())
              .friends.length,
          );
          await page.keyboard.press("Escape");
        }
        if (!touch) {
          await button("积分榜");
          await page.waitForSelector(".ranking-table");
          await capture("ranks");
          await page.keyboard.press("Escape");
          await button("打开游戏许愿池");
          await page.waitForSelector(".wish-modal");
          await capture("wishes");
          await click(".wish-modal .modal-head button");
        }
        check(
          "store starts at top " + width,
          await page.evaluate(() => scrollY === 0),
        );
        if (width === 1440) {
          await button("浏览");
          await button("支持电脑");
          check(
            "browse supports filters",
            (await page.locator("[data-game-card]").count()) < available.length,
          );
          await page.fill('[aria-label="搜索游戏"]', "not-a-game-joyverse");
          await button("清除筛选");
          await click('[data-nav="store"]');
          await click('[data-game-card="weiqi"]');
          await button("加入购物车");
          await button("购物车");
          await capture("cart");
          await checkLauncher("cart");
          await button("进入游戏");
          await page.waitForSelector('[data-game-lobby="weiqi"]');
          await click('[data-nav="store"]');
        }
        await page.fill('[aria-label="搜索游戏"]', "五子");
        assert.deepEqual(await page.locator("[data-game-card]").count(), 1);
        await click('[data-game-card="gomoku"]');
        await page.waitForSelector('[data-enter-game="gomoku"]');
        await page.evaluate(
          (account) => {
            localStorage.setItem(
              "joyverse.downloads." + account,
              JSON.stringify([
                {
                  kind: "gomoku",
                  entry: "/old.js",
                  build: "old",
                  bytes: 123,
                  files: [],
                  time: 1,
                },
              ]),
            );
            sessionStorage.setItem("joyverse.queue." + account, '["gomoku"]');
          },
          (await state()).user.id,
        );
        await page.reload();
        await page.waitForSelector(".jv-profile");
        await checkLauncher("detail after update");
        await capture("detail");
        await button("加入愿望单");
        await button("进入游戏");
        await page.waitForSelector('[data-game-lobby="gomoku"]');
        await checkLauncher("lobby");
        check(
          "no manifest or runtime through lobby " + width,
          gameRequests.length === 0,
        );
        check(
          "foreign room excluded " + width,
          !(await page.locator(".room-row").count()) &&
            !(await page.locator("body").innerText()).includes(
              other.id.toUpperCase(),
            ),
        );
        await capture("lobby");
        if ([820, 844].includes(width)) {
          await checkAdmin();
          await context.close();
          continue;
        }
        await click(".lobby-create");
        await page.waitForSelector(".waiting-layout");
        check(
          "one click opens selected game " + width,
          (await state()).room.kind === "gomoku",
        );
        await click("[data-add-bot]");
        await page.waitForSelector(".waiting-seat.filled:nth-child(2)");
        await button("我准备好了");
        if (!touch) {
          await click(".chat-toggle");
          await page.waitForSelector(".chat-panel");
          await capture("chat");
          await click(".chat-heading .icon-button");
          await button("玩法速查");
          await page.waitForSelector(".modal");
          await capture("rules");
          await page.keyboard.press("Escape");
        }
        await button("好友");
        await page.waitForSelector(".friends-panel");
        await page.keyboard.press("Escape");
        check(
          "friends leaves room intact " + width,
          (await state()).room.kind === "gomoku",
        );
        await capture("waiting");
        if (!touch) {
          await page.locator(".waiting-actions .primary.gold").hover();
          await capture("start-hover");
        }
        if (!touch)
          await page.route(
            "**/game-load-manifest.json",
            (route) => route.fulfill({ status: 503, body: "unavailable" }),
            { times: 1 },
          );
        await button("开始游戏");
        if (!touch) {
          await page.waitForSelector("[data-game-loading] [role=alert]");
          check("failed loading blocks match", !!(await state()).room.loading);
          await button("重试加载");
        }
        await page.waitForSelector(".gomoku-board", { timeout: 30000 });
        await page.waitForFunction(
          async () => !(await (await fetch("/api/state")).json()).room.loading,
        );
        check(
          "game ready with local program " + width,
          await page.evaluate(async (files) => {
            const cache = await caches.open("wire-board-resident-assets-v1");
            return (
              await Promise.all(files.map((file) => cache.match(file.url)))
            ).every(Boolean);
          }, bundled.games.gomoku),
        );
        await capture("board");
        await button("我的玩家页面");
        await page.waitForSelector(".player-profile-modal .profile-history");
        await capture("match-profile");
        await page.keyboard.press("Escape");
        await page.waitForSelector(".player-profile-modal", {
          state: "hidden",
        });
        await button("对局日志");
        await page.waitForSelector(".journal-dialog li");
        await capture("journal");
        await page.keyboard.press("Escape");
        await page.waitForSelector(".journal-dialog", { state: "hidden" });
        await click("[data-fullscreen-enter]");
        await page.waitForSelector(
          "[data-room-fullscreen] [data-fullscreen-toggle]",
        );
        await page.waitForSelector(".turn-card.mine");
        const target = await page.evaluate(() =>
          [112, 111, 113, 97, 127].find((i) =>
            document
              .querySelector('[data-gomoku-cell="' + i + '"]')
              ?.getAttribute("aria-label")
              ?.includes("空点"),
          ),
        );
        assert.ok(target);
        const selector = '[data-gomoku-cell="' + target + '"]';
        await click(selector);
        if (await page.locator("[data-gomoku-confirm]").isDisabled())
          await click(selector);
        await click("[data-gomoku-confirm]");
        await page.waitForSelector(selector + " .gomoku-stone");
        check(
          "full screen accepts board input " + width,
          (await page.locator(selector + " .gomoku-stone").count()) === 1,
        );
        await capture("fullscreen");
        await click("[data-room-fullscreen] [data-fullscreen-toggle]");
        await button("认输");
        await button("确认认输");
        await page.waitForSelector(".match-result-modal");
        await capture("result");
        await button("返回房间");
        await page.waitForSelector(".waiting-layout");
        if (!touch) {
          const url = bundled.games.gomoku[0].url;
          check(
            "evict only the game program",
            await page.evaluate(
              async (url) =>
                (await caches.open("wire-board-resident-assets-v1")).delete(
                  url,
                ),
              url,
            ),
          );
          if (
            await page
              .getByRole("button", { name: "我准备好了", exact: true })
              .isVisible()
          )
            await button("我准备好了");
          await button("开始游戏");
          await page.waitForSelector("[data-game-loading] [role=alert]");
          check(
            "lost program blocks readiness",
            !!(await state()).room.loading,
          );
          await button("重试加载");
          await page.waitForSelector(".gomoku-board");
          await page.waitForFunction(
            async () =>
              !(await (await fetch("/api/state")).json()).room.loading,
          );
          check(
            "explicit retry restores missing program",
            await page.evaluate(
              async (url) =>
                !!(await (
                  await caches.open("wire-board-resident-assets-v1")
                ).match(url)),
              url,
            ),
          );
          await button("认输");
          await button("确认认输");
          await button("返回房间");
          await page.waitForSelector(".waiting-layout");
        }
        await button("离开房间");
        await page.waitForSelector("[data-leave-confirm]");
        await capture("leave");
        await click("[data-leave-confirm]");
        await page.waitForSelector('[data-game-lobby="gomoku"]');
        await page.reload();
        await page.waitForSelector('[data-game-lobby="gomoku"]');
        await click('[data-nav="library"]');
        await page.waitForSelector('[data-game-card="gomoku"]');
        await checkLauncher("library");
        await capture("library");
        await button("收藏");
        await page.waitForSelector('[data-game-card="gomoku"]');
        await button("通知");
        await checkLauncher("notifications");
        await click('[data-nav="settings"]');
        await checkLauncher("settings");
        assert.equal(await page.locator("[data-check-client], [data-update-link]").count(), 0);
        await capture("settings");
        await click("[data-sound-trigger]");
        await page.waitForSelector("[data-sound-panel]");
        await capture("sound");
        await page.keyboard.press("Escape");
        if (await page.locator("[data-sound-panel]").isVisible())
          await click("[data-sound-trigger]");
        await button("控制器设置");
        await page.waitForSelector(".controller-settings");
        await capture("controllers");
        await page.keyboard.press("Escape");
        await page.waitForSelector(".controller-settings", { state: "hidden" });
        await click('[data-nav="community"]');
        await page.getByText("Coming Soon", { exact: true }).waitFor();
        await click('[data-nav="store"]');
        await click('[data-game-card="chess"]');
        await button("进入游戏");
        await page.waitForSelector('[data-game-lobby="chess"] .room-row');
        await capture("join");
        await click(".join-button");
        await page.waitForSelector(".waiting-layout");
        check(
          "join selected room " + width,
          (await state()).room.id === other.id,
        );
        await button("离开房间");
        await click("[data-leave-confirm]");
        await page.waitForSelector('[data-game-lobby="chess"]');
        if (!touch) {
          await button("我的玩家页面");
          await page.waitForSelector(".player-profile-modal");
          await capture("profile");
          await page.keyboard.press("Escape");
        }
        await checkAdmin();
        if (!touch) {
          await page.goto(origin + "/releases");
          await page.waitForSelector(".release-page");
          await capture("releases");
          await page.locator(".release-search input").focus();
          await page.locator(".release-more").hover();
          await capture("releases-focus");
          await page.goto(origin + "#downloads");
          await page.waitForSelector(
            '[data-nav="library"][aria-current="page"]',
          );
          await checkLauncher("legacy downloads link");
          await page.waitForSelector('[data-game-card="gomoku"]');
          await click('[data-game-card="gomoku"]');
          await button("进入游戏");
          await page.waitForSelector('[data-game-lobby="gomoku"]');
        }
        await click('[data-nav="store"]');
        await click('[data-game-card="runemaster"]');
        await button("进入游戏");
        await page.waitForSelector('[data-game-lobby="runemaster"]');
        await click(".lobby-create");
        await page.waitForSelector('.game-create-options [aria-label="难度"]');
        check(
          "creation options precede room " + width,
          !(await state()).room &&
            (await page
              .locator('.game-create-options [aria-label="目标分数"]')
              .inputValue()) === "5000" &&
            (await page
              .locator('.game-create-options [aria-label="难度"]')
              .inputValue()) === "normal",
        );
        await button("取消");
        await page.waitForSelector(".game-create-options", { state: "hidden" });
        if (process.argv.includes("--rooms")) {
          if (!touch) await page.goto(origin);
          for (const id of available) {
            await click('[data-nav="store"]');
            await click('[data-game-card="' + id + '"]');
            await button("进入游戏");
            await page.waitForSelector('[data-game-lobby="' + id + '"]');
            await click(".lobby-create");
            if (id === "runemaster")
              await click(".game-create-options [type=submit]");
            await page.waitForSelector(".waiting-layout");
            const room = (await state()).room;
            assert.equal(room.kind, id);
            if (id === "monopoly" || id === "gomoku") {
              const avatar = page
                .locator(".waiting-seat.filled > .avatar")
                .first();
              const background = await avatar.evaluate(
                (node) => getComputedStyle(node).backgroundColor,
              );
              check(
                id + " waiting avatar " + width,
                background ===
                  (id === "monopoly" ? "rgb(183, 65, 52)" : "rgb(42, 42, 42)"),
              );
            }
            await recordPalette(page, report, width + "-" + id + "-room");
            if (id === "carcassonne") {
              await button("玩法速查");
              await page.waitForSelector(".rules-modal .rules");
              await capture("legacy-rules");
              await page.keyboard.press("Escape");
              await page.waitForSelector(".rules-modal", { state: "hidden" });
            }
            const metrics = await page.evaluate(() => ({
              overflow: document.documentElement.scrollWidth - innerWidth,
              seats: document.querySelectorAll(".waiting-seat").length,
              unreadable: [
                ...document.querySelectorAll(
                  ".waiting-seats label,.waiting-seat h3,.waiting-seat-status,.waiting-seats p,.waiting-seats button,.waiting-seats select,.waiting-seats input,.room-heading .eyebrow,.waiting-seats h2,.waiting-seats h3",
                ),
              ]
                .flatMap((node) => {
                  if (
                    !node.offsetWidth ||
                    !node.offsetHeight ||
                    !node.textContent.trim()
                  )
                    return [];
                  const value = (color) => {
                    const parts = color.match(/[0-9.]+/g).map(Number);
                    return parts
                      .slice(0, 3)
                      .map((n) => n / 255)
                      .reduce(
                        (s, n, i) =>
                          s +
                          [0.2126, 0.7152, 0.0722][i] *
                            (n <= 0.04045
                              ? n / 12.92
                              : ((n + 0.055) / 1.055) ** 2.4),
                        0,
                      );
                  };
                  const fg = value(getComputedStyle(node).color);
                  let parent = node;
                  while (
                    parent &&
                    getComputedStyle(parent).backgroundColor ===
                      "rgba(0, 0, 0, 0)"
                  )
                    parent = parent.parentElement;
                  if (!parent) return [];
                  const bg = value(getComputedStyle(parent).backgroundColor);
                  const ratio = Math.round(
                    ((Math.max(fg, bg) + 0.05) * 100) /
                      (Math.min(fg, bg) + 0.05),
                  );
                  return ratio < 450
                    ? [
                        {
                          class: node.className,
                          text: node.textContent.trim().slice(0, 17),
                          parent: node.parentElement.className,
                          container: parent.className,
                          ratio,
                        },
                      ]
                    : [];
                })
                .slice(0, 6),
            }));
            report.rooms.push({ id, width, ...metrics });
            console.log(id, width, metrics.overflow, metrics.unreadable.length);
            if (
              [
                "dota",
                "splendor",
                "basketball",
                "doudizhu",
                "catan",
                "redalert",
                "cs16",
                "rail",
              ].includes(id)
            )
              await page.screenshot({
                path: path.join(out, width + "-" + id + "-room.png"),
                fullPage: true,
              });
            await click("[data-leave-room]");
            await click("[data-leave-confirm]");
            await page.waitForSelector("[data-nav]");
          }
        }
        await context.close();
      } catch (error) {
        console.error((await page.locator("body").innerText()).slice(0, 550));
        throw error;
      }
    }
    const newcomer = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    });
    const signup = await newcomer.newPage();
    signup.setDefaultTimeout(10000);
    await signup.goto(origin + "#game/gomoku");
    await signup.getByRole("button", { name: "进入游戏", exact: true }).tap();
    await signup.getByRole("button", { name: "创建账号", exact: true }).tap();
    for (const [name, value] of Object.entries({
      name: "初次见面",
      password: "guest-test-one",
      passwordConfirm: "guest-test-one",
      invite: "joyverse-local",
    }))
      await signup.fill('input[name="' + name + '"]', value);
    await signup.locator(".login-submit").tap();
    await signup.waitForSelector('[data-game-lobby="gomoku"]');
    await signup.locator(".jv-profile").tap();
    await signup.locator('[aria-label="退出登录"]').tap();
    await signup.waitForSelector("[data-open-login]");
    check(
      "sign up goes to selected game and logout opens the store",
      (await signup.locator("[data-game-card]").count()) ===
        report.catalog.length &&
        !(await signup.locator(".jv-auth,.jv-profile").count()),
    );
    await newcomer.close();
    assert.deepEqual(report.errors, []);
    if (report.rooms.length)
      check(
        "all waiting rooms fit",
        report.rooms.length === 2 * report.catalog.length &&
          report.rooms.every((room) => room.overflow <= 0),
      );
    if (report.rooms.length)
      check(
        "waiting room text contrast",
        report.rooms.every((room) => !room.unreadable.length),
      );
    verifyPalette(report);
    report.passed = true;
    console.log("Passed", report.checks.length, "checks");
  }
} finally {
  if (!serve)
    await writeFile(
      path.join(out, "result.json"),
      JSON.stringify(report, null, 2) + "\n",
    );
  await browser?.close();
  backend?.kill();
  await rm(temporary, { recursive: true, force: true });
}
