import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { readFile, writeFile, mkdir, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const out = path.join(root, ".local/yuyuhakusho/identity/browser");
const temporary = path.join(out, "headless-" + process.pid);
await mkdir(temporary, { recursive: true });
const require = createRequire(
  new URL("../../../web/package.json", import.meta.url),
);
const { build } = require("esbuild");
const base = path.join(root, "games/yuyuhakusho");
const publicRoot =
  process.env.YUYU_PUBLIC ||
  path.join(root, ".local/yuyuhakusho/runtime-delivery/public");
const shell = process.env.CHROME_BIN;
assert.ok(shell, "set CHROME_BIN to Chromium headless shell");
const bundle = await build({
  absWorkingDir: root,
  entryPoints: [path.join(base, "tests/EditionsFixture.tsx")],
  outdir: temporary,
  bundle: true,
  write: false,
  jsx: "automatic",
  nodePaths: [path.join(root, "web/node_modules")],
  format: "esm",
  define: { "import.meta.env": "undefined" },
  loader: {
    ".txt": "text",
    ".png": "dataurl",
    ".svg": "dataurl",
    ".webp": "dataurl",
    ".woff2": "dataurl",
  },
  plugins: [
    {
      name: "local",
      setup(api) {
        api.onResolve({ filter: /\/(registry|board-host)$/ }, (args) => ({
          namespace: "test",
          path: args.path,
        }));
        api.onLoad({ filter: /.*/, namespace: "test" }, (args) => ({
          resolveDir: base,
          loader: "tsx",
          contents: args.path.endsWith("/registry")
            ? 'import c from "./web/catalog";export const gameModule=(id)=>id===c.id?c:id==="other"?{id:"other",name:"其它",minPlayers:2,maxPlayers:3}:undefined; export const gameName=id=>gameModule(id).name'
            : 'export const api=path=>window.probe.api(path);export const Modal=({children,className})=><div className={"modal "+className}>{children}</div>',
        }));
      },
    },
  ],
});
const worker = await build({
  entryPoints: [path.join(root, "web/src/game-api/resident-worker.ts")],
  write: false,
  bundle: true,
  format: "iife",
});
const retained = [];
const media = Object.fromEntries(
  Object.entries(
    JSON.parse(await readFile(path.join(root, "assets/resources.json"), "utf8"))
      .files,
  )
    .filter(([name]) => name.startsWith("games/yuyuhakusho/assets/public/"))
    .map(([name, file]) => [
      name.slice("games/yuyuhakusho/assets/public".length),
      file.bytes,
    ]),
);
const requests = [];
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, "http://localhost").pathname;
    if (url === "/resident-worker.js") {
      res.setHeader("Content-Type", "text/javascript");
      return res.end(worker.outputFiles[0].contents);
    }
    if (url === "/api/test-media") return res.end(JSON.stringify(media));
    if (
      /^\/return\/yuyuhakusho\/(?:remaster|yomi)\/[a-z-]+\.(webp|flac)$/.test(
        url,
      )
    ) {
      retained.push(url);
      res.setHeader(
        "Content-Type",
        url.endsWith("webp") ? "image/webp" : "audio/flac",
      );
      return res.end(
        await readFile(path.join(base, "assets/public", url.slice(7))),
      );
    }
    if (url === "/")
      return res.end(
        '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="stylesheet" href="/EditionsFixture.css"><div id="root"></div><script type="module" src="/EditionsFixture.js"></script>',
      );
    if (/^\/(?:arena-\d+|classic|yomi|team|duel)\.json$/.test(url))
      return res.end(
        await readFile(
          path.join(root, ".local/yuyuhakusho/editions/probes", url),
        ),
      );
    if (/^\/yuyuhakusho\/remaster\/[a-z0-9-]+\.(bin|webp)$/.test(url)) {
      requests.push(url);
      res.setHeader(
        "Content-Type",
        url.endsWith(".webp") ? "image/webp" : "application/octet-stream",
      );
      return res.end(await readFile(path.join(base, "assets/public", url)));
    }
    const file = bundle.outputFiles.find(
      (f) => "/" + path.basename(f.path) === url,
    );
    if (file) {
      res.setHeader(
        "Content-Type",
        url.endsWith(".css") ? "text/css" : "text/javascript",
      );
      return res.end(file.contents);
    }
    if (!/^\/yuyuhakusho\/(?:data|v1\/runtime)\/[a-z0-9_.-]+$/i.test(url))
      throw Error(url);
    const target = path.join(publicRoot, url);
    requests.push(url);
    res.setHeader(
      "Content-Type",
      url.endsWith(".js") ? "text/javascript" : "application/octet-stream",
    );
    res.end(await readFile(target));
  } catch {
    res.writeHead(404);
    res.end();
  }
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const url = "http://127.0.0.1:" + server.address().port;
const flags = [
  shell,
  "--single-process",
  "--disable-background-networking",
  "--disable-breakpad",
  "--disable-crash-reporter",
  "--no-first-run",
  "--use-angle=swiftshader",
  "--enable-unsafe-swiftshader",
  "--user-data-dir=" + path.join(temporary, "profile"),
  "--remote-debugging-pipe",
  "about:blank",
];
if (process.platform === "darwin")
  flags.unshift(
    "sandbox-exec",
    "-p",
    '(version 1)(allow default)(deny file-write*)(allow file-write* (subpath "' +
      temporary +
      '") (literal "/dev/null"))',
  );
const browser = spawn(flags[0], flags.slice(1), {
  stdio: ["ignore", "ignore", "pipe", "pipe", "pipe"],
  env: {
    ...process.env,
    HOME: temporary,
    TMPDIR: temporary,
    XDG_CONFIG_HOME: temporary,
  },
});
let log = "",
  buffer = "",
  counter = 0,
  sessionId;
browser.stderr.on("data", (b) => {
  log = (log + String(b)).slice(-2000);
});
const pending = new Map();
const errors = [];
browser.stdio[4].setEncoding("utf8").on("data", (chunk) => {
  const parts = (buffer + chunk).split("\0");
  buffer = parts.pop();
  for (const part of parts) {
    const message = JSON.parse(part);
    if (message.method === "Runtime.exceptionThrown")
      errors.push(message.params.exceptionDetails.exception?.description);
    if (
      message.method === "Runtime.consoleAPICalled" &&
      message.params.type === "error"
    )
      errors.push(message.params.args.map((a) => a.value).join(" "));
    const item = pending.get(message.id);
    if (item) {
      pending.delete(message.id);
      clearTimeout(item.timer);
      if (message.error) item.reject(Error(message.error.message));
      else item.resolve(message.result);
    }
  }
});
const call = (method, params = {}, sid = sessionId) =>
  new Promise((resolve, reject) => {
    const id = ++counter;
    const timer = setTimeout(
      () => reject(Error(method + " timeout " + log)),
      45000,
    );
    pending.set(id, { resolve, reject, timer });
    browser.stdio[3].write(
      JSON.stringify({ method, params, id, sessionId: sid }) + "\0",
    );
  });
const run = async (expression) => {
  const reply = await call("Runtime.evaluate", {
    expression,
    awaitPromise: true,
    returnByValue: true,
  });
  if (reply.exceptionDetails)
    throw Error(reply.exceptionDetails.exception?.description || expression);
  return reply.result.value;
};
const wait = async (expression) => {
  for (let count = 0; count < 300; count++) {
    if (await run(expression)) return;
    if (errors.length) throw Error(errors.join(" "));
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw Error(
    expression +
      " " +
      JSON.stringify(
        await run(
          "({masks:window.probe?.state?.masks,syncs:window.probe?.state?.syncs,dom:JSON.stringify(document.querySelector('[data-yuyu-board]')?.dataset),errors:window.probe?.state?.errors})",
        ),
      ) +
      " " +
      log,
  );
};
const changeSize = async (width, height, touch, dpr = 1) => {
  await call("Emulation.setDeviceMetricsOverride", {
    width,
    height,
    mobile: touch,
    deviceScaleFactor: dpr,
  });
  await call("Emulation.setTouchEmulationEnabled", {
    enabled: touch,
    maxTouchPoints: 5,
  });
  await run(
    "new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))",
  );
};
const screenshot = async (key) =>
  writeFile(
    path.join(out, key + ".png"),
    Buffer.from(
      (await call("Page.captureScreenshot", { format: "png" })).data,
      "base64",
    ),
  );
try {
  const { targetInfos } = await call("Target.getTargets");
  sessionId = (
    await call("Target.attachToTarget", {
      targetId: targetInfos.find((v) => v.type === "page").targetId,
      flatten: true,
    })
  ).sessionId;
  await call("Runtime.enable");
  await call("Page.enable");
  await call("Page.navigate", { url });
  await wait("!!window.probe");
  const verifyReturn = async () => {
    const returned = [];
    for (const [width, height] of [
      [1100, 740],
      [320, 640],
      [768, 1024],
    ]) {
      await changeSize(width, height, width < 1000);
      const lease = "duel-" + width;
      const paths = await run("probe.residentRound('" + lease + "')");
      const count = retained.length;
      const result = await run("probe.backToRoom('" + lease + "')");
      assert.equal(result.initial.length, 3);
      assert.equal(result.roster.length, 15);
      assert.ok(result.roster.every((w) => w > 0));
      assert.equal(retained.length, count);
      assert.equal(paths.filter((p) => p.endsWith(".flac")).length, 16);
      await screenshot("returned-" + width);
      returned.push({ width, ...result, downloads: retained.length - count });
      await run("probe.clear()");
    }
    assert.equal(retained.length, 19);

    return returned;
  };
  const sizes = [];
  for (const [width, height, touch] of [
    [1050, 720, false],
    [320, 640, true],
    [844, 390, true],
    [768, 1024, true],
    [1024, 768, true],
  ]) {
    await changeSize(width, height, touch);
    await run("probe.clear();probe.create()");
    assert.deepEqual(
      await run(
        "Array.from(document.querySelectorAll('.choose-games > button > span'),b=>b.textContent)",
      ),
      ["魔强统一战", "其它"],
    );
    assert.equal(
      await run("document.querySelectorAll('.choose-games button').length"),
      2,
    );
    assert.equal(
      await run(
        "document.querySelectorAll('.choose-games > button .cover').length",
      ),
      2,
    );
    assert.equal(
      await run(
        "/经典版|传统版|重置版|重制版|现代版|增强AI版/.test(document.querySelector('.choose-games').innerText)",
      ),
      false,
    );
    const click = async (selector) => {
      const point = await run(
        "(()=>{const b=document.querySelector(" +
          JSON.stringify(selector) +
          ");b.scrollIntoView({block:'center'});const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()",
      );
      if (touch) {
        await call("Input.dispatchTouchEvent", {
          type: "touchStart",
          touchPoints: [point],
        });
        await call("Input.dispatchTouchEvent", {
          type: "touchEnd",
          touchPoints: [],
        });
      } else
        await run(
          "document.querySelector(" + JSON.stringify(selector) + ").click()",
        );
    };
    await run(
      "Promise.all(document.getAnimations().map(a=>a.finished)).then(()=>true)",
    );
    await screenshot("create-" + width);
    const n = await run("probe.state.submissions.length");
    await click(".choose-games > button:first-child");
    await wait("probe.state.submissions.length>" + n);
    assert.equal(await run("probe.state.submissions.length"), n + 1);
    assert.deepEqual(await run("probe.state.submissions.at(-1)"), {
      kind: "yuyuhakusho",
      capacity: 4,
      options: {},
    });
    await run(
      "probe.clear();probe.create();document.querySelector('.choose-games > button:last-child').click()",
    );
    assert.equal((await run("probe.state.submissions.at(-1)")).kind, "other");
    await run("probe.clear();probe.prepare(false,true)");
    assert.deepEqual(
      await run(
        "Array.from(document.querySelector('[aria-label=游戏版本]').options,o=>[o.value,o.text])",
      ),
      [
        ["classic", "经典版"],
        ["remastered", "重制版"],
      ],
    );
    assert.equal(
      await run("document.querySelector('[aria-label=游戏版本]').value"),
      "classic",
    );
    assert.equal(
      await run("!!document.querySelector('[aria-label=电脑水平]')"),
      false,
    );
    const switchVersion = async (edition) => {
      await run(
        "(()=>{const field=document.querySelector('[aria-label=游戏版本]');field.value=" +
          JSON.stringify(edition) +
          ";field.dispatchEvent(new Event('change',{bubbles:true}))})()",
      );
      assert.deepEqual(await run("probe.state.submissions.at(-1)"), {
        type: "edition",
        edition,
      });
    };
    await click("[data-character-seat='0'] summary");
    await wait("!!document.querySelector('[data-character-option]')");
    assert.equal(
      await run("document.querySelectorAll('[data-character-option]').length"),
      12,
    );
    assert.equal(
      await run(`!!document.querySelector('[data-character-option="11"]')`),
      false,
    );
    await click("[data-character-seat='0'] summary");
    await switchVersion("remastered");
    await run("probe.prepare(true,true)");
    assert.equal(
      await run("document.querySelector('[aria-label=游戏版本]').value"),
      "remastered",
    );
    assert.equal(
      await run("!!document.querySelector('[aria-label=电脑水平]')"),
      false,
    );
    await wait(
      "Array.from(document.querySelectorAll('.yuyu-preparation img')).every(i=>i.complete&&i.naturalWidth>0)",
    );
    await screenshot("remaster-prepare-" + width);
    await click("[data-character-seat='0'] summary");
    await wait(
      `document.querySelector('[data-character-option="11"] img')?.naturalWidth>0`,
    );
    assert.equal(
      await run("document.querySelectorAll('[data-character-option]').length"),
      13,
    );
    assert.equal(
      await run(
        `document.querySelector('[data-character-option="11"]').textContent`,
      ),
      "黄泉",
    );
    await run(
      `document.querySelector('[data-character-option="11"]').scrollIntoView({block:'nearest'})`,
    );
    await screenshot("roster-" + width);
    await click("[data-character-option='11']");
    await wait("probe.state.submissions.at(-1).character===11");
    assert.deepEqual(await run("probe.state.submissions.at(-1)"), {
      type: "character",
      seat: 0,
      character: 11,
    });
    await switchVersion("classic");
    await run("probe.clear();probe.prepare(false,false)");
    assert.equal(
      await run("document.querySelector('[aria-label=游戏版本]').disabled"),
      true,
    );
    assert.equal(
      await run("!!document.querySelector('[aria-label=电脑水平]')"),
      false,
    );
    assert.equal(
      await run("document.documentElement.scrollWidth<=innerWidth"),
      true,
    );
    sizes.push(width);
  }
  await changeSize(1024, 720, false);
  await run("probe.clear();probe.open('classic')");
  await wait("probe.state.loaded");
  assert.equal(
    requests.some((p) => p.includes("/remaster/") && p.endsWith(".bin")),
    false,
  );
  const network = requests.length;
  await run("probe.start()");
  await wait(
    "Number(document.querySelector('[data-yuyu-board]').dataset.frame)>405",
  );
  assert.equal(
    await run("document.querySelectorAll('.yuyu-screen canvas').length"),
    1,
  );
  assert.equal(
    await run("document.querySelector('.yuyu-screen canvas').width"),
    320,
  );
  await screenshot("classic");
  assert.equal(requests.length, network);
  await run("probe.finish();probe.clear();probe.open('team')");
  await wait("probe.state.loaded");
  await run("probe.start()");
  await wait(
    "Number(document.querySelector('[data-yuyu-board]').dataset.frame)>330",
  );
  await screenshot("four");
  await call("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "j",
    code: "KeyJ",
    windowsVirtualKeyCode: 74,
  });
  await wait("probe.state.masks.at(-1)===64");
  await call("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "j",
    code: "KeyJ",
    windowsVirtualKeyCode: 74,
  });
  await wait("probe.state.masks.at(-1)===0");
  for (const [w, h] of [
    [320, 640],
    [844, 390],
    [768, 1024],
    [1024, 768],
  ]) {
    await changeSize(w, h, true);
    const points = await run(
      `["[data-controller-dpad]","[data-controller-button=a]"].map((selector,index)=>{const box=document.querySelector(selector).getBoundingClientRect();return {id:index+1,x:box.left+box.width*(index===0?.2:.5),y:box.top+box.height/2,radiusX:3,radiusY:3,force:1}})`,
    );
    await call("Input.dispatchTouchEvent", {
      type: "touchStart",
      touchPoints: points,
    });
    await wait("probe.state.masks.at(-1)===68");
    await call("Input.dispatchTouchEvent", {
      type: "touchCancel",
      touchPoints: [],
    });
    await wait("probe.state.masks.at(-1)===0");
    await screenshot("four-" + w);
  }
  const masks = await run("probe.state.masks");
  await run("probe.finish();probe.clear()");
  const remastered = [];
  let matchSounds;
  let fighterColors;
  {
    const sounds = await run("probe.checkMatchSounds()");
    assert.ok(sounds.expected.length > 0);
    assert.equal(sounds.rejected, true);
    assert.equal(sounds.heard.length, sounds.beforeInvalid);
    assert.deepEqual(sounds.heard, sounds.expected);
    matchSounds = {
      expected: sounds.expected.length,
      heard: sounds.heard.length,
      rejected: sounds.rejected,
    };
    for (const arena of [0, 2, 4, 6, 8, 10, 12, 14]) {
      await changeSize(1200, 860, false);
      const start = requests.length;
      await run("void probe.open('arena-" + arena + "')");
      await wait("probe.state.loaded");
      await wait(
        "document.querySelector('[data-yuyu-board]').dataset.renderer==='remastered'",
      );
      const ready = requests.length;
      const selected = requests
        .slice(start)
        .filter((p) => p.includes("/remaster/"));
      const file = "/yuyuhakusho/remaster/arena-" + arena + ".bin";
      const reused = requests.slice(0, start).includes(file);
      assert.deepEqual(
        selected.filter((p) => p.includes("arena-")),
        reused ? [] : [file],
      );
      assert.equal(requests.filter((p) => p === file).length, 1);
      assert.deepEqual(
        await run(
          "(()=>{const c=document.querySelector('.yuyu-screen canvas:not([hidden])');return [c.width,c.height]})()",
        ),
        [1280, 896],
      );
      await run("probe.start()");
      await wait(
        "Number(document.querySelector('[data-yuyu-board]').dataset.frame)>=382",
      );
      await screenshot("remastered-" + arena);
      if (arena === 0) {
        await call("Input.dispatchKeyEvent", {
          type: "keyDown",
          key: "j",
          code: "KeyJ",
        });
        await wait("probe.state.masks.at(-1)===64");
        await call("Input.dispatchKeyEvent", {
          type: "keyUp",
          key: "j",
          code: "KeyJ",
        });
        await wait("probe.state.masks.at(-1)===0");
      }
      if (arena === 6) {
        for (const [sw, sh] of [
          [320, 640],
          [844, 390],
          [768, 1024],
          [1024, 768],
        ]) {
          await changeSize(sw, sh, true);
          assert.equal(
            await run(
              "document.documentElement.scrollWidth<=innerWidth && document.querySelector('.yuyu-screen').getBoundingClientRect().bottom<=innerHeight+1",
            ),
            true,
          );
          const points = await run(
            `["[data-controller-dpad]","[data-controller-button=a]"].map((selector,index)=>{const box=document.querySelector(selector).getBoundingClientRect();return {id:index+1,x:box.left+box.width*(index===0?.2:.5),y:box.top+box.height/2,radiusX:3,radiusY:3,force:1}})`,
          );
          await call("Input.dispatchTouchEvent", {
            type: "touchStart",
            touchPoints: points,
          });
          await wait("probe.state.masks.at(-1)===68");
          await call("Input.dispatchTouchEvent", {
            type: "touchCancel",
            touchPoints: [],
          });
          await wait("probe.state.masks.at(-1)===0");
          await screenshot("remastered-four-" + sw);
        }
      }

      await wait(
        "Number(document.querySelector('[data-yuyu-board]').dataset.frame)>=598",
      );
      assert.equal(ready, requests.length);
      assert.equal(
        await run(
          "document.querySelector('[data-yuyu-board]').dataset.renderer",
        ),
        "remastered",
      );
      remastered.push({
        arena,
        selected,
        reused,
        extra: requests.length - ready,
      });
      await run("probe.finish()");
      await run("probe.clear()");
    }
    fighterColors = await run("probe.checkFighterColors()");
    assert.equal(fighterColors.samples[0].actual[2].action, 0x49);
    assert.equal(fighterColors.samples[0].actual[4].action, 0);
    for (const match of fighterColors.samples)
      assert.deepEqual(match.actual, match.original);
    assert.equal(fighterColors.chest, 255);
    assert.equal(fighterColors.shoulder, 255);
    assert.equal(fighterColors.outside, 0);
    const { letters, shadows } = fighterColors;
    assert.equal(letters.length, 5);
    assert.deepEqual(letters[0], letters[4]);
    for (const index of [0, 1]) {
      const change = Math.abs(letters[0][index] - letters[3][index]);
      assert.ok(change > 10000);
      assert.ok(Math.abs(letters[0][index] - letters[1][index]) * 10 < change);
      assert.ok(Math.abs(letters[0][index] - letters[2][index]) * 3 > change);
      assert.equal(new Set(letters.map((row) => row[index + 2])).size, 1);
    }
    assert.deepEqual(
      shadows.map((s) => s.count),
      [2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4],
    );
    for (const { count, darkness } of shadows) {
      assert.equal(darkness.length, count);
      for (const [center, mid, edge, outside] of darkness) {
        assert.ok(center >= 24 && center <= 58, JSON.stringify(darkness));
        assert.ok(center > mid && mid > edge && edge <= 6);
        assert.equal(outside, 0);
      }
    }
  }
  await run("probe.open('yomi')");
  await wait("probe.state.loaded");
  const ready = requests.length;
  await run("probe.start()");
  await wait(
    "Number(document.querySelector('[data-yuyu-board]').dataset.frame)>385",
  );
  await screenshot("yomi-vs-sensui");
  assert.equal(requests.length, ready);
  await run("probe.finish();probe.clear();probe.open('duel')");
  await wait("probe.state.loaded");
  const count = await run("probe.state.frames");
  for (let end = 0; end < count; end += 5) {
    await run("probe.advance(" + end + "," + Math.min(end + 5, count) + ")");
    await run("new Promise(done=>requestAnimationFrame(()=>done(true)))");
  }
  await wait(
    "document.querySelector('[data-yuyu-board]').dataset.authorityFrame===probe.last()",
  );
  assert.equal(
    await run("!!document.querySelector('[aria-label=回放本局]')"),
    false,
  );
  await screenshot("yomi-result");
  await run("probe.clear()");
  assert.equal(
    requests.filter((name) => name.endsWith("fighter-11.bin")).length,
    1,
  );
  const skills = [];
  for (const [move, action, code] of [
    ["listen", 80, 261],
    ["ring", 81, 263],
    ["quick", 81, 271],
    ["seal", 82, 264],
    ["eclipse", 83, 266],
    ["fall", 84, 267],
    ["sweep", 85, 270],
    ["winner", null, 256],
  ]) {
    const skill = await run("probe.technique('" + move + "')");
    assert.deepEqual(skill.ids, [11, 11]);
    if (action !== null) assert.equal(skill.action, action, move);
    assert.ok(skill.cues.includes(code), move + JSON.stringify(skill));
    assert.ok(!skill.cues.includes(0x71));
    await screenshot("yomi-" + move);
    skills.push(skill);
  }
  await run("document.querySelector('[data-probe-screen]').remove()");
  const returned = await verifyReturn();
  const state = await run("probe.state");
  assert.deepEqual(await run("probe.state.errors"), []);
  assert.deepEqual(errors, []);
  const result = {
    remastered,
    matchSounds,
    fighterColors,
    skills,
    returned,
    screens: sizes,
    masks,
    windows: count,
    yomiLoads: requests.filter((name) => name.endsWith("fighter-11.bin"))
      .length,
    errors,
    submitted: state.submissions.length,
    classic: true,
    syncs: state.syncs,
  };
  await writeFile(
    path.join(out, "browser.json"),
    JSON.stringify(result, null, 2),
  );
  console.log(JSON.stringify(result));
} catch (error) {
  console.error(errors, log);
  throw error;
} finally {
  browser.kill();
  await new Promise((resolve) => {
    if (browser.exitCode !== null || browser.signalCode) resolve();
    else browser.once("exit", resolve);
  });
  server.close();
  await rm(temporary, { recursive: true, force: true });
}
