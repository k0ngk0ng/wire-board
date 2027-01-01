import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../../", import.meta.url));
const output = resolve(
  process.env.JOYVERSE_ARTIFACTS ??
    resolve(root, ".local/kakutou/latency/evidence/browser-frame"),
);
const temporary = resolve(output, "tmp");
await mkdir(temporary, { recursive: true });
await mkdir(resolve(temporary, "cache"), { recursive: true });
const environment = {
  ...process.env,
  TMPDIR: temporary,
  GOCACHE: resolve(temporary, "cache"),
  GOENV: "off",
  GOTOOLCHAIN: "local",
  GOTELEMETRY: "off",
};
const { chromium } = await import(
  pathToFileURL(
    process.env.JOYVERSE_PLAYWRIGHT ??
      resolve(root, "web/node_modules/playwright-core/index.mjs"),
  )
);
const source = `package main
import("encoding/json";"syscall/js")
var clientMode="registered"
func main(){n:=0;f:=js.FuncOf(func(_ js.Value,args []js.Value)any{var q map[string]any;if len(args)!=1||json.Unmarshal([]byte(args[0].String()),&q)!=nil{return \`{"error":"bad request"}\`};if q["op"]=="__studio_handshake__"&&clientMode!="function-only"{if clientMode=="missing-client"{return \`{"data":null,"error":"client rules missing"}\`};protocol:=1;if clientMode=="wrong-protocol"{protocol=2};b,_:=json.Marshal(map[string]any{"data":map[string]int{"protocol":protocol},"error":""});return string(b)};if q["op"]=="fail"{return \`{"error":"controlled failure"}\`};n++;b,_:=json.Marshal(map[string]any{"data":map[string]any{"count":n,"echo":q},"error":""});return string(b)});js.Global().Set("studioClientRules",f);select{}}
`;
await writeFile(resolve(temporary, "main.go"), source);
execFileSync(
  "go",
  [
    "build",
    "-buildvcs=false",
    "-trimpath",
    "-ldflags=-s -w",
    "-o",
    resolve(temporary, "rules.wasm"),
    resolve(temporary, "main.go"),
  ],
  {
    cwd: root,
    env: { ...environment, GOOS: "js", GOARCH: "wasm" },
    timeout: 90000,
  },
);
const goroot = execFileSync("go", ["env", "GOROOT"], {
  cwd: root,
  env: environment,
  encoding: "utf8",
}).trim();
const support = await readFile(
  resolve(goroot, "lib/wasm/wasm_exec.js"),
  "utf8",
);
const program = (await readFile(resolve(temporary, "rules.wasm"))).toString(
  "base64",
);
const rejectedPrograms = [];
for (const mode of ["missing-client", "wrong-protocol", "function-only"]) {
  const target = resolve(temporary, mode + ".wasm");
  execFileSync("go", ["build", "-buildvcs=false", "-trimpath", "-ldflags=-s -w -X main.clientMode=" + mode, "-o", target, resolve(temporary, "main.go")], { cwd: root, env: { ...environment, GOOS: "js", GOARCH: "wasm" }, timeout: 90000 });
  rejectedPrograms.push([mode, { program: (await readFile(target)).toString("base64") }]);
}
const fixture = `import React from "react";function Board(p){window.board=p;window.mounts=(window.mounts??0)+1;return <main><button onClick={()=>{window.answer=p.rules?.request({op:"step",buttons:128})}}>运行</button><p>规则窗口</p></main>}function Preparation(){return <button>准备规则</button>}export default {id:"realtime",realtime:true,asyncBoard:true,Board,Preparation}`;
async function compile(contents) {
  const bundle = await build({
    stdin: { contents, loader: "tsx", resolveDir: root },
    write: false,
    outfile: "bundle.js",
    bundle: true,
    platform: "browser",
    format: "iife",
    target: "es2022",
    jsx: "automatic",
    legalComments: "none",
    nodePaths: [resolve(root, "web/node_modules")],
    define: { "import.meta.env": "{}", "process.env.NODE_ENV": '"production"' },
    plugins: [
      {
        name: "fixture",
        setup(builder) {
          builder.onResolve(
            { filter: /games\/SOURCE_ID\/web\/(module|catalog)$/ },
            ({ path }) => ({ path, namespace: "fixture" }),
          );
          builder.onLoad(
            { filter: /.*/, namespace: "fixture" },
            ({ path }) => ({
              contents: path.endsWith("module")
                ? fixture
                : "export default {id:'realtime'}",
              loader: "tsx",
              resolveDir: root,
            }),
          );
        },
      },
    ],
  });
  return bundle.outputFiles.find((file) => file.path.endsWith(".js")).text;
}
const child =
  support +
  "\n" +
  (await compile(
    await readFile(resolve(root, "sdk/studio/build/frame.tsx"), "utf8"),
  ));
const shellFunction = (
  await readFile(resolve(root, "internal/studio/builder.go"), "utf8")
).match(/func Shell\([\s\S]*?\n\}/)[0];
await writeFile(
  resolve(temporary, "shell.go"),
  `package main
import("crypto/sha256";"encoding/base64";"encoding/json";"os";"strings")
type Output struct{Board,Browser []byte}
${shellFunction}
func main(){var o struct{Output;Body []byte};if json.NewDecoder(os.Stdin).Decode(&o)!=nil{panic("invalid input")};page,policy,e:=Shell(o.Body,o.Output);if e!=nil{panic(e)};json.NewEncoder(os.Stdout).Encode(map[string]string{"page":string(page),"policy":policy})}
`,
);
execFileSync(
  "go",
  [
    "build",
    "-buildvcs=false",
    "-trimpath",
    "-o",
    resolve(temporary, "shell"),
    resolve(temporary, "shell.go"),
  ],
  { cwd: root, env: environment, timeout: 90000 },
);
const digest = "a".repeat(64);
const variants = new Map();
for (const [name, runtime] of [
  ["prediction", { program }],
  ["legacy", undefined],
  ["broken", { program: "AA==" }],
  ...rejectedPrograms,
]) {
  const content = JSON.stringify({
    assets: {},
    style: "",
    board: child,
    runtime,
  });
  const frameHash = createHash("sha256").update(content).digest("hex");
  variants.set(name, {
    content,
    frameHash,
    frameSize: Buffer.byteLength(content),
    shell: JSON.parse(
      execFileSync(resolve(temporary, "shell"), {
        input: JSON.stringify({
          Board: Buffer.from(child).toString("base64"),
          Browser: runtime?.program ?? "",
        }),
        encoding: "utf8",
      }),
    ),
  });
}
assert.equal(
  variants.get("prediction").shell.policy.includes("'wasm-unsafe-eval'"),
  true,
);
assert.equal(
  variants.get("legacy").shell.policy.includes("'wasm-unsafe-eval'"),
  false,
);
const host = await compile(
  `import React from 'react';import{createRoot}from'react-dom/client';import{StudioFrame}from'./web/src/game-api/studio-frame';const root=createRoot(document.querySelector('main'));window.failures=[];window.drawn=0;window.props={digest:'${digest}',realtime:true,prediction:true,busy:false,sound:false,clock:{serverNow:100,receivedAt:0},inputWindow:8,onReady:()=>drawn++,onLoadError:e=>failures.push(e),room:{id:'private-room',matchId:'match-1',kind:'ugc_arena',capacity:2,host:'secret',seats:[{id:'secret',name:'账号一'},{id:'other',name:'账号二'}],you:0,status:'playing',version:7,game:{data:{epoch:'alpha',frame:150},finished:false,winners:[],log:[]}}};window.render=(change={},room={})=>{Object.assign(props,change);props.room={...props.room,...room};root.render(<StudioFrame {...props}/>)};`,
);
const requests = [],
  errors = [],
  checks = [];
let mode = "good",
  variant = "prediction",
  release;
const browser = await chromium.launchPersistentContext(
  resolve(temporary, "profile"),
  {
    headless: true,
    executablePath:
      process.env.JOYVERSE_CHROME ??
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    env: environment,
    viewport: { width: 1200, height: 760 },
    args: ["--disable-dev-shm-usage"],
  },
);
try {
  const page = browser.pages()[0];
  page.setDefaultTimeout(5000);
  page.on("pageerror", (error) => errors.push(error.message));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    requests.push({ path: url.pathname, method: route.request().method() });
    if (url.hostname !== "127.0.0.1") return route.abort();
    if (url.pathname === "/")
      return route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><main></main>",
      });
    if (url.pathname.startsWith("/api/studio/shell/"))
      return route.fulfill({
        contentType: "text/html",
        body: variants.get(variant).shell.page,
      });
    if (url.pathname.startsWith("/studio-games/"))
      return route.fulfill({
        contentType: "application/json",
        body: variants.get(variant).content,
      });
    if (url.pathname === "/api/rooms/private-room/sync") {
      if (mode === "hold") await new Promise((done) => (release = done));
      if (mode === "error")
        return route.fulfill({ status: 500, json: { error: "failure" } });
      const wrong = mode === "wrong";
      return route.fulfill({
        json: {
          roomId: "private-room",
          version: 10,
          serverNow: 200,
          serverInstance: "private-server",
          data: {
            digest: wrong ? "b".repeat(64) : digest,
            frameHash: variants.get(variant).frameHash,
            frameSize: variants.get(variant).frameSize,
            view: { epoch: "alpha", checkpoint: { frame: 153 } },
          },
        },
      });
    }
    return route.abort();
  });
  const open = async (name) => {
    variant = name;
    await page.goto("http://127.0.0.1/");
    await page.addScriptTag({ content: host });
    await page.evaluate((values) => render(values), variants.get(name));
  };
  await open("prediction");
  const frame = () =>
    page.frames().find((value) => value.url().includes("/api/studio/shell/"));
  await page.frameLocator("iframe").getByText("规则窗口").waitFor();
  assert.equal(
    await frame().evaluate(() => typeof board.rules?.request),
    "function",
  );
  assert.equal(await page.evaluate(() => drawn), 0);
  const first = await frame().evaluate(() =>
    board.rules.request({ op: "step", buttons: 128 }),
  );
  assert.equal(first.count, 1);
  assert.deepEqual(first.echo, { op: "step", buttons: 128 });
  const initialSync = await frame().evaluate(() => board.command("sync", {}));
  assert.equal(initialSync.data.checkpoint.frame, 153);
  assert.equal(await page.evaluate(() => drawn), 0);
  checks.push("Checkpoint bootstrap works before first drawn report");
  await frame().evaluate(() => board.onReady());
  await page.waitForFunction(() => drawn === 1);
  await page.evaluate(() => render({}, { version: 8 }));
  await frame().waitForFunction(() => board.room.version === 8);
  assert.equal(
    await frame().evaluate(() => board.rules.request({ op: "step" }).count),
    2,
  );
  assert.match(
    await frame().evaluate(() => {
      try {
        board.rules.request({ op: "fail" });
      } catch (error) {
        return error.message;
      }
    }),
    /controlled failure/,
  );
  checks.push("Go Wasm ready before Board and persists across snapshots");
  const sync = await frame().evaluate(() => board.command("sync", {}));
  assert.deepEqual(sync, {
    version: 10,
    serverNow: 200,
    data: { epoch: "alpha", checkpoint: { frame: 153 } },
  });
  assert.equal(JSON.stringify(sync).includes("private"), false);
  checks.push(
    "Authenticated current-room checkpoint returns sanitized envelope",
  );
  const requestsBeforeForged = requests.length;
  assert.equal(
    await frame().evaluate(async () => {
      const response = new Promise((resolve) => {
        const receive = (event) => {
          if (
            event.source === parent &&
            event.data?.type === "synced" &&
            event.data.request === 900
          ) {
            removeEventListener("message", receive);
            resolve(event.data.ok);
          }
        };
        addEventListener("message", receive);
      });
      parent.postMessage(
        {
          type: "sync",
          version: board.room.version,
          request: 900,
          roomId: "foreign",
          url: "/api/admin",
        },
        "*",
      );
      return response;
    }),
    false,
  );
  assert.equal(requests.length, requestsBeforeForged);
  checks.push(
    "Forged recovery destinations rejected before any network request",
  );
  await page.evaluate(() =>
    render({}, { you: -1, spectating: true, version: 9 }),
  );
  await frame().waitForFunction(() => board.room.spectating);
  assert.equal(
    (await frame().evaluate(() => board.command("sync", {}))).data.checkpoint
      .frame,
    153,
  );
  await page.evaluate(() =>
    render({}, { you: 0, spectating: false, version: 9 }),
  );
  await frame().waitForFunction(() => !board.room.spectating);
  checks.push("Spectator can recover its own authorized checkpoint");
  assert.match(
    await frame().evaluate(async () => {
      try {
        await board.command("autoplay", {});
      } catch (error) {
        return error.message;
      }
    }),
    /不支持/,
  );
  mode = "wrong";
  assert.match(
    await frame().evaluate(async () => {
      try {
        await board.command("sync", {});
      } catch (error) {
        return error.message;
      }
    }),
    /同步|版本|恢复/,
  );
  mode = "error";
  assert.match(
    await frame().evaluate(async () => {
      try {
        await board.command("sync", {});
      } catch (error) {
        return error.message;
      }
    }),
    /同步|failure|恢复/,
  );
  checks.push(
    "Arbitrary commands, foreign package and failed checkpoint rejected",
  );
  mode = "hold";
  await frame().evaluate(() => {
    window.pendingSync = board.command("sync", {}).then(
      () => "accepted",
      (error) => error.message,
    );
  });
  await page.waitForFunction(() => true);
  for (let count = 0; !release && count < 50; count++)
    await new Promise((done) => setTimeout(done, 10));
  assert.ok(release);
  assert.match(
    await frame().evaluate(async () => {
      try {
        await board.command("sync", {});
      } catch (error) {
        return error.message;
      }
    }),
    /同步|请求|恢复/,
  );
  await page.evaluate(() => render({}, { matchId: "match-2", version: 11 }));
  await frame().waitForFunction(() => board.room.version === 11);
  mode = "good";
  release();
  assert.match(await frame().evaluate(() => pendingSync), /同步|房间|恢复/);
  checks.push(
    "Concurrent requests bounded and late previous-match checkpoint rejected",
  );
  assert.deepEqual(
    await frame().evaluate(async () => {
      window.escaped = false;
      const script = document.createElement("script");
      script.textContent = "window.escaped=true";
      document.body.append(script);
      let blockedNetwork = false;
      try {
        await fetch("http://127.0.0.1/forbidden");
      } catch {
        blockedNetwork = true;
      }
      const url = URL.createObjectURL(
        new Blob(["postMessage('ready')"], { type: "application/javascript" }),
      );
      const blockedWorker = await new Promise((resolve) => {
        try {
          const worker = new Worker(url);
          worker.onerror = (event) => {
            event.preventDefault();
            worker.terminate();
            resolve(true);
          };
          worker.onmessage = () => {
            worker.terminate();
            resolve(false);
          };
          setTimeout(() => {
            worker.terminate();
            resolve(false);
          }, 1000);
        } catch {
          resolve(true);
        }
      });
      URL.revokeObjectURL(url);
      return { blockedScript: !window.escaped, blockedNetwork, blockedWorker };
    }),
    { blockedScript: true, blockedNetwork: true, blockedWorker: true },
  );
  assert.equal(
    requests.some((request) => request.path === "/forbidden"),
    false,
  );
  checks.push("Wasm CSP preserves script, network and Worker restrictions");
  await page.screenshot({ path: resolve(output, "prediction.png") });
  await open("legacy");
  await page.frameLocator("iframe").getByText("规则窗口").waitFor();
  assert.equal(await frame().evaluate(() => board.rules ?? null), null);
  assert.match(
    await frame().evaluate(async () => {
      try {
        await board.command("sync", {});
      } catch (error) {
        return error.message;
      }
    }),
    /不支持|同步|恢复/,
  );
  checks.push("Legacy frame remains playable without browser rules or sync");
  await open("broken");
  await page.waitForFunction(() => failures.length > 0);
  assert.equal(
    await page.frameLocator("iframe").getByText("规则窗口").count(),
    0,
  );
  checks.push("Broken browser Wasm blocks Board and reports one load error");
  const nativeFrame = JSON.parse(
    execFileSync(resolve(temporary, "shell"), {
      input: JSON.stringify({
        Board: Buffer.from(child).toString("base64"),
        Browser: program,
        Body: Buffer.from(variants.get("prediction").content).toString(
          "base64",
        ),
      }),
      encoding: "utf8",
      maxBuffer: 32 << 20,
    }),
  ).page;
  const networkSyncBeforeNative = requests.filter((item) =>
    item.path.endsWith("/sync"),
  ).length;
  await page.goto("http://127.0.0.1/");
  await page.evaluate(() => {
    window.nativeEvents = [];
    window.webkit = {
      messageHandlers: {
        studio: {
          postMessage: (value) => nativeEvents.push(JSON.parse(value)),
        },
      },
    };
  });
  await page.addScriptTag({
    content: await readFile(
      resolve(root, "sdk/studio/native/stage.js"),
      "utf8",
    ),
  });
  await page.evaluate((frame) => {
    window.nativeState = {
      source: "realtime",
      preparation: true,
      realtime: true,
      prediction: true,
      timerMs: 200000,
      room: {
        id: "local",
        status: "playing",
        version: 1,
        capacity: 2,
        you: 0,
        seats: [{ id: "1" }, { id: "2", bot: true }],
        game: { data: { epoch: "native", frame: 99 }, finished: false },
      },
    };
    window.render({ ...nativeState, frame });
  }, nativeFrame);
  await page.frameLocator("iframe").getByText("规则窗口").waitFor();
  const nativeChild = page.frames()[1];
  const firstNativeMounts = await nativeChild.evaluate(() => mounts);
  await nativeChild.evaluate(() => {
    window.nativeSync = board.command("sync", {}).then(
      (value) => ({ ok: true, value }),
      (error) => ({ ok: false, message: error.message }),
    );
  });
  await page.waitForFunction(() =>
    nativeEvents.some((item) => item.type === "sync"),
  );
  const nativeRequest = await page.evaluate(() =>
    nativeEvents.find((item) => item.type === "sync"),
  );
  assert.equal(nativeRequest.version, 1);
  await page.evaluate(() => window.render({ ...nativeState, timerMs: 0 }));
  await page.waitForFunction(() =>
    nativeEvents.some((item) => item.type === "timer"),
  );
  await nativeChild.waitForFunction(
    (previous) => mounts > previous,
    firstNativeMounts,
  );
  const nativeMounts = await nativeChild.evaluate(() => mounts);
  checks.push("Native recovery does not block the timer channel");
  await page.evaluate(
    (request) =>
      window.previewSynced({
        request: request.request,
        ok: true,
        value: {
          version: 1,
          serverNow: 200,
          data: { checkpoint: { frame: 99 } },
        },
      }),
    nativeRequest,
  );
  assert.deepEqual(await nativeChild.evaluate(() => nativeSync), {
    ok: true,
    value: { version: 1, serverNow: 200, data: { checkpoint: { frame: 99 } } },
  });
  assert.equal(page.frames()[1], nativeChild);
  assert.equal(await nativeChild.evaluate(() => mounts), nativeMounts);
  checks.push("Native stage recovers locally without replacing the iframe");
  await page.evaluate(() => {
    nativeState.room = { ...nativeState.room, version: 2 };
    window.render(nativeState);
  });
  await nativeChild.waitForFunction(() => board.room.version === 2);
  await nativeChild.evaluate(() => {
    window.nativeStale = board.command("sync", {}).then(
      () => "accepted",
      (error) => error.message,
    );
  });
  await page.waitForFunction(
    () => nativeEvents.filter((item) => item.type === "sync").length === 2,
  );
  const secondNative = await page.evaluate(
    () => nativeEvents.filter((item) => item.type === "sync")[1],
  );
  await page.evaluate(() => {
    nativeState.room = {
      ...nativeState.room,
      version: 3,
      game: { data: { epoch: "next", frame: 0 }, finished: false },
    };
    window.render(nativeState);
  });
  assert.match(await nativeChild.evaluate(() => nativeStale), /同步|恢复/);
  await page.evaluate(
    (request) =>
      window.previewSynced({
        request: request.request,
        ok: true,
        value: {
          version: 2,
          serverNow: 200,
          data: { checkpoint: { frame: 99 } },
        },
      }),
    secondNative,
  );
  assert.equal(page.frames()[1], nativeChild);
  checks.push("Native identity change rejects previous-session recovery");
  assert.equal(
    requests.filter((item) => item.path.endsWith("/sync")).length,
    networkSyncBeforeNative,
  );
  const oldParent = async (preparation) => {
    await page.goto("http://127.0.0.1/");
    await page.evaluate(
      ({ html, preparation }) => {
        window.oldErrors = [];
        window.ignoredSync = 0;
        const child = document.createElement("iframe");
        child.sandbox = "allow-scripts";
        document.querySelector("main").append(child);
        addEventListener("message", (event) => {
          if (event.source !== child.contentWindow) return;
          if (event.data?.type === "sync") ignoredSync++;
          if (event.data?.type === "error") oldErrors.push(event.data.message);
          if (event.data?.type === "ready")
            child.contentWindow.postMessage(
              {
                type: "room",
                feedback: true,
                preparation,
                host: true,
                room: {
                  id: "old",
                  status: preparation ? "waiting" : "playing",
                  version: 1,
                  you: 0,
                  seats: [{ id: "1" }],
                  game: { data: { epoch: "old", frame: 99 }, finished: false },
                },
                clock: { serverNow: 0 },
              },
              "*",
            );
        });
        child.srcdoc = html;
      },
      { html: nativeFrame, preparation },
    );
  };
  await oldParent(false);
  await page.waitForFunction(() => oldErrors.length > 0, undefined, {
    timeout: 2500,
  });
  assert.match(
    await page.evaluate(() => oldErrors[0]),
    /当前页面版本过旧，请刷新页面后重新进入/,
  );
  assert.equal(await page.evaluate(() => ignoredSync), 0);
  assert.equal(
    await page.frameLocator("iframe").getByText("规则窗口").count(),
    0,
  );
  checks.push(
    "Old parent without sync capability receives an immediate refresh message before Board mounts",
  );
  await oldParent(true);
  await page.frameLocator("iframe").getByText("准备规则").waitFor();
  assert.deepEqual(await page.evaluate(() => oldErrors), []);
  checks.push(
    "Preparation remains compatible without the new parent capability bit",
  );
  for (const mode of ["missing-client", "wrong-protocol", "function-only"]) {
    await open(mode);
    await page.waitForFunction(() => failures.length > 0, undefined, { timeout: 2500 });
    assert.equal(await page.frameLocator("iframe").getByText("规则窗口").count(), 0);
    assert.equal(await page.evaluate(() => drawn), 0);
    checks.push("Browser rules startup rejects " + mode + " despite an exported function");
  }
  assert.deepEqual(errors, []);
  const result = {
    passed: true,
    scope:
      "Studio sandbox contract with fixed Go runtime and isolated HTTP fixtures",
    browser: browser.browser()?.version(),
    checks,
    requests,
    errors,
  };
  await writeFile(
    resolve(output, "result.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  process.stdout.write(JSON.stringify(result) + "\n");
} catch (error) {
  await writeFile(
    resolve(output, "result.json"),
    JSON.stringify(
      { passed: false, checks, requests, errors, error: String(error) },
      null,
      2,
    ) + "\n",
  );
  throw error;
} finally {
  await browser.close();
  await rm(temporary, { recursive: true, force: true });
}
