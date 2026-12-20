import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const web = path.join(root, "web");
const require = createRequire(path.join(web, "package.json"));
const out = path.join(root, ".local/admin-room-history/outcomes");
mkdirSync(out, { recursive: true });
const temp = mkdtempSync(path.join(out, "browser-"));
const env = {
  ...process.env,
  AGENT_BROWSER_NO_VERSION_CHECK: "1",
  AGENT_BROWSER_RESTORE_SAVE: "never",
};
for (const key of [
  "HOME",
  "TMPDIR",
  "XDG_CONFIG_HOME",
  "XDG_DATA_HOME",
  "XDG_CACHE_HOME",
  "AGENT_BROWSER_PROFILE",
]) {
  env[key] = path.join(temp, key);
  mkdirSync(env[key], { recursive: true });
}
const socketRoot = path.join(root, ".local/_common");
mkdirSync(socketRoot, { recursive: true });
env.AGENT_BROWSER_SOCKET_DIR = mkdtempSync(path.join(socketRoot, "ao-"));
const execute = promisify(execFile);
const run = async (...args) =>
  (
    await execute("agent-browser", args, {
      cwd: root,
      env,
      encoding: "utf8",
      timeout: 35000,
    })
  ).stdout;
const session = (
  await run("session", "id", "--scope", "worktree", "--prefix", "ao")
).trim();
const browser = async (...args) => {
  const reply = JSON.parse(await run("--session", session, ...args, "--json"));
  assert.ok(reply.success, reply.error);
  return reply.data;
};
const evaluate = (code) => browser("eval", code).then((data) => data.result);
const server = await require("vite").createServer({
  root: web,
  configFile: false,
  cacheDir: path.join(temp, "vite"),
  publicDir: false,
  plugins: [require("@vitejs/plugin-react").default()],
  resolve: {
    alias: Object.fromEntries(
      ["react", "react-dom", "lucide-react", "fflate", "three"].map((name) => [
        name,
        path.join(web, "node_modules", name),
      ]),
    ),
  },
  server: {
    host: "127.0.0.1",
    port: 0,
    fs: { allow: [root] },
    proxy: { "/api": { target: process.argv[2], ws: true } },
  },
});

function inspectCards() {
  const luminance = (rgb) =>
    rgb
      .match(/\d+/g)
      .slice(0, 3)
      .reduce((sum, channel, i) => {
        const x = Number(channel) / 255;
        return (
          sum +
          [0.2126, 0.7152, 0.0722][i] *
            (x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4)
        );
      }, 0);
  const cards = document.querySelectorAll("[data-admin-history-id]");
  const elements = [
    ...document.querySelectorAll(
      ".admin-history-card :is(.admin-badge,.admin-room-seats span)",
    ),
  ];
  return {
    width: innerWidth,
    overflow: document.documentElement.scrollWidth - innerWidth,
    clipped: elements
      .filter(
        (e) =>
          !e.checkVisibility() ||
          !e.offsetWidth ||
          e.scrollWidth > e.clientWidth ||
          e.getBoundingClientRect().right > innerWidth,
      )
      .map((e) => e.innerText),
    contrastHundredths: Math.min(
      ...elements.map((e) => {
        const style = getComputedStyle(e);
        const a = luminance(style.color),
          b = luminance(style.backgroundColor);
        return Math.floor(
          (100 * (Math.max(a, b) + 0.05)) / (Math.min(a, b) + 0.05),
        );
      }),
    ),
    results: Object.fromEntries(
      [...cards].map((c) => [
        c.dataset.adminHistoryId,
        [
          c.querySelector(".admin-badge").innerText,
          ...[...c.querySelectorAll(".admin-room-seats span")].map(
            (e) => e.innerText,
          ),
        ],
      ]),
    ),
  };
}

try {
  await server.listen();
  await browser("open", server.resolvedUrls.local[0]);
  assert.ok(
    await evaluate(
      `fetch('/api/login',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:'RootKeeper',password:'root-test-password-123'})}).then(r=>r.ok)`,
    ),
  );
  await browser("reload");
  await browser("wait", ".admin-nav-button");
  await browser("click", ".admin-nav-button");
  for (const name of ["房间管理", "历史房间"]) {
    await browser("wait", "--text", name);
    await browser("find", "role", "button", "click", "--name", name, "--exact");
  }
  await browser(
    "wait",
    "--fn",
    "document.querySelectorAll('[data-admin-history-id]').length === 12",
  );
  const views = [];
  for (const width of [1440, 320]) {
    await browser("set", "viewport", String(width), "900");
    await evaluate(
      "document.querySelector('[data-admin-room-history]').scrollIntoView({block:'start',behavior:'instant'})",
    );
    const view = await evaluate(`(${inspectCards})()`);
    const { results } = view;
    assert.match(results.victory[1], /获胜/);
    assert.match(results.victory[1], /0 分/);
    assert.match(results.victory[2], /落败/);
    for (const [id, text] of Object.entries({
      clear: "全队通关",
      loss: "挑战失败",
      legacy: "挑战失败",
      draw: "和局",
      practice: "单人练习",
      unknown: "胜负未记录",
      timeout: "挑战失败 · 超时",
      abandon: "挑战失败 · 放弃",
      interrupt: "挑战已中止",
      cancel: "挑战已取消",
      closed: "已关闭",
    })) {
      assert.equal(results[id][0], text, id);
      assert.doesNotMatch(results[id].slice(1).join(" "), /获胜|落败/);
    }
    assert.equal(view.width, width);
    assert.equal(view.overflow, 0);
    assert.deepEqual(view.clipped, []);
    assert.ok(view.contrastHundredths >= 450);
    views.push(view);
    await browser("screenshot", path.join(out, `history-${width}.png`));
  }
  await browser("select", 'select[aria-label="历史房间状态"]', "closed");
  await browser(
    "wait",
    "--fn",
    "document.querySelectorAll('[data-admin-history-id]').length === 5",
  );
  assert.match(
    await evaluate(
      `document.querySelector('[data-admin-history-id="timeout"]').innerText`,
    ),
    /挑战失败/,
  );
  writeFileSync(
    path.join(out, "browser.json"),
    JSON.stringify(
      {
        passed: true,
        source: "Local SQLite history fixtures, authenticated admin UI",
        views,
      },
      null,
      2,
    ) + "\n",
  );
} finally {
  try {
    await browser("close");
  } finally {
    await server.close();
    rmSync(temp, { recursive: true, force: true });
    rmSync(env.AGENT_BROWSER_SOCKET_DIR, { recursive: true, force: true });
  }
}
