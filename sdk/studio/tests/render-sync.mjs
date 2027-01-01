import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  rmSync,
  existsSync,
  realpathSync,
} from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "../../../web/node_modules/esbuild/lib/main.js";

const root = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const task = resolve(
  process.env.KAKUTOU_LATENCY_ROOT ?? join(root, ".local/kakutou/latency"),
);
assert.ok(resolve(task).endsWith("/.local/kakutou/latency"));
const area = join(task, "tmp/render-sync");
const evidence = join(task, "evidence/render-sync/result.json");
mkdirSync(area, { recursive: true });
mkdirSync(join(task, "evidence/render-sync"), { recursive: true });
mkdirSync(join(task, "cache/go"), { recursive: true });
const env = {
  ...process.env,
  GOENV: "off",
  GOTOOLCHAIN: "local",
  GOTELEMETRY: "off",
  GOCACHE: join(task, "cache/go"),
  TMPDIR: area,
  GOTMPDIR: area,
  GOFLAGS: "-mod=readonly",
};
function browserWorkspace(directory, workspace) {
  const owner = realpathSync(workspace);
  const cwd = realpathSync(directory);
  const destination = relative(owner, cwd);
  assert.ok(
    destination && destination !== ".." && !destination.startsWith(".." + sep) && !isAbsolute(destination),
    "render-sync browser workspace must remain inside its physical workspace",
  );
  return { cwd };
}
const run = (command, args, options = {}) =>
  execFileSync(command, args, {
    cwd: root,
    env,
    encoding: "utf8",
    timeout: 60000,
    maxBuffer: 16777216,
    ...options,
  });
const results = [];
try {
  writeFileSync(
    join(area, "client.go"),
    `package main
import("encoding/json";"syscall/js")
func reply(data any,message string)string{raw,_:=json.Marshal(map[string]any{"data":data,"error":message});return string(raw)}
func main(){ready:=false;call:=js.FuncOf(func(_ js.Value,args []js.Value)any{var q struct{Op string; Marker string};if len(args)!=1||json.Unmarshal([]byte(args[0].String()),&q)!=nil{return reply(nil,"invalid")};if q.Op=="__studio_handshake__"{return reply(map[string]int{"protocol":1},"")};if q.Op!="restore"||q.Marker!="sealed"||ready{return reply(nil,"wrong checkpoint")};ready=true;return reply(map[string]bool{"restored":true},"")});js.Global().Set("studioClientRules",call);select{}}
`,
  );
  run(
    "go",
    [
      "build",
      "-buildvcs=false",
      "-trimpath",
      "-ldflags=-s -w",
      "-o",
      join(area, "browser.wasm"),
      join(area, "client.go"),
    ],
    { env: { ...env, GOOS: "js", GOARCH: "wasm" } },
  );
  const goroot = run("go", ["env", "GOROOT"]).trim();
  const support = readFileSync(join(goroot, "lib/wasm/wasm_exec.js"), "utf8");
  const program = readFileSync(join(area, "browser.wasm")).toString("base64");
  const shell = readFileSync(
    join(root, "internal/studio/builder.go"),
    "utf8",
  ).match(/func Shell\([\s\S]*?\n\}/)[0];
  writeFileSync(
    join(area, "shell.go"),
    `package main
import("crypto/sha256";"encoding/base64";"encoding/json";"os";"strings")
type Output struct{Board,Browser []byte}
${shell}
func main(){var q struct{Output;Body []byte};if json.NewDecoder(os.Stdin).Decode(&q)!=nil{panic("request")};page,_,e:=Shell(q.Body,q.Output);if e!=nil{panic(e)};os.Stdout.Write(page)}
`,
  );
  run("go", [
    "build",
    "-buildvcs=false",
    "-trimpath",
    "-o",
    join(area, "shell"),
    join(area, "shell.go"),
  ]);
  const playwright =
    process.env.JOYVERSE_PLAYWRIGHT ??
    join(root, "web/node_modules/playwright-core/index.mjs");
  const chrome =
    process.env.JOYVERSE_CHROME ??
    process.env.AGENT_BROWSER_EXECUTABLE_PATH ??
    [
      "/usr/bin/google-chrome",
      "/usr/bin/google-chrome-stable",
      "/usr/bin/chromium",
      "/usr/bin/chromium-browser",
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    ].find((file) => existsSync(file));
  assert.ok(
    chrome && isAbsolute(chrome) && existsSync(chrome),
    "render-sync requires an installed browser",
  );
  const browserRun = browserWorkspace(area, resolve(task, "../../.."));
  const checker = readFileSync(join(root, "sdk/studio/build/check.mjs"), "utf8")
    .replace(
      'from "playwright-core"',
      "from " + JSON.stringify(pathToFileURL(playwright).href),
    )
    .replaceAll('"/input/probe.json"', JSON.stringify(join(area, "probe.json")))
    .replaceAll('"/input/frame.html"', JSON.stringify(join(area, "frame.html")))
    .replace(
      "headless: true,",
      "headless: true, executablePath: " + JSON.stringify(chrome) + ', env: { ...process.env, TMPDIR: "." },',
    );
  writeFileSync(join(area, "check.mjs"), checker);
  for (const preparation of [false, true]) {
    const fixture = `import React,{useEffect,useState} from 'react';function Board(p){const[loaded,setLoaded]=useState(false);useEffect(()=>{let active=true;const receive=e=>{if(e.source===parent&&e.data?.type==='synced'&&e.data.request===9001&&e.data.ok)p.onLoadError('accepted wrong version')};window.addEventListener('message',receive);parent.postMessage({type:'sync',request:9001,version:p.room.version+1},'*');void p.command('sync',{}).then(value=>{if(!active)return;if(value.version!==p.room.version||value.data?.checkpoint?.marker!=='sealed')throw Error('checkpoint identity');const reply=p.rules.request({op:'restore',marker:value.data.checkpoint.marker});if(!reply.restored)throw Error('not restored');setLoaded(true);p.onReady?.()}).catch(e=>p.onLoadError(String(e)));return()=>{active=false;window.removeEventListener('message',receive)}},[]);return loaded?<button data-restored>已恢复</button>:<div>等待恢复</div>}function Preparation(){return <button>准备</button>}function Rules(){return <p>先到终点</p>}export default {id:'realtime',name:'probe',minPlayers:2,maxPlayers:2,realtime:true,asyncBoard:true,supportsBots:true,Board,Rules${preparation ? ",Preparation" : ""}};`;
    const bundle = await build({
      stdin: {
        contents: readFileSync(
          join(root, "sdk/studio/build/frame.tsx"),
          "utf8",
        ),
        loader: "tsx",
        resolveDir: root,
      },
      bundle: true,
      write: false,
      outfile: "frame.js",
      format: "iife",
      jsx: "automatic",
      minify: true,
      target: "es2022",
      legalComments: "none",
      loader: { ".svg": "dataurl", ".woff2": "empty", ".woff": "empty" },
      nodePaths: [join(root, "web/node_modules")],
      define: {
        "process.env.NODE_ENV": '"production"',
        "import.meta.env": "{}",
      },
      plugins: [
        {
          name: "sealed-fixture",
          setup(api) {
            api.onResolve(
              { filter: /games\/SOURCE_ID\/web\/(module|catalog)$/ },
              ({ path }) => ({ path, namespace: "fixture" }),
            );
            api.onLoad({ filter: /.*/, namespace: "fixture" }, ({ path }) => ({
              contents: path.endsWith("module")
                ? fixture
                : "export default {id:'realtime'}",
              loader: "tsx",
              resolveDir: root,
            }));
          },
        },
      ],
    });
    const board =
      support +
      "\n" +
      bundle.outputFiles.find((file) => file.path.endsWith(".js")).text;
    const body = JSON.stringify({
      board,
      style: "",
      assets: {},
      runtime: { program },
    });
    writeFileSync(
      join(area, "frame.html"),
      run(join(area, "shell"), [], {
        input: JSON.stringify({
          Board: Buffer.from(board).toString("base64"),
          Browser: program,
          Body: Buffer.from(body).toString("base64"),
        }),
      }),
    );
    const room = {
      id: "sample",
      version: 1,
      status: "playing",
      kind: "ugc_probe",
      capacity: 2,
      host: "1",
      you: 0,
      seats: [
        { id: "1", name: "one" },
        { id: "2", name: "two" },
      ],
      game: {
        data: { epoch: "alpha" },
        finished: false,
        actors: [0, 1],
        winners: [],
        log: [],
      },
    };
    const probe = {
      source: "realtime",
      min: 2,
      max: 2,
      realtime: true,
      prediction: true,
      preparation,
      room,
      sync: { checkpoint: { marker: "sealed" }, view: { epoch: "alpha" } },
    };
    for (const [variant, change, expected] of [
      ["sealed", {}, true],
      ["undeclared", { prediction: false }, false],
      ["missing", { sync: undefined }, false],
    ]) {
      writeFileSync(
        join(area, "probe.json"),
        JSON.stringify({ ...probe, ...change }),
      );
      const run = spawnSync(process.execPath, [join(area, "check.mjs")], {
        cwd: browserRun.cwd,
        env,
        encoding: "utf8",
        timeout: 45000,
        maxBuffer: 4194304,
      });
      const row = {
        preparation,
        variant,
        expected,
        passed: run.status === 0,
        stdout: run.stdout,
        stderr: run.stderr,
      };
      results.push(row);
      assert.equal(row.passed, expected, JSON.stringify(row));
      if (expected) {
        const output = JSON.parse(run.stdout);
        assert.equal(output.verification, "sealed-initial-render");
        assert.equal(output.checks.length, 4);
        assert.ok(output.checks.every((check) => check.sync === 1));
      } else {
        assert.match(run.stderr, /无法恢复同步状态|当前页面版本过旧/);
      }
    }
  }
  writeFileSync(
    evidence,
    JSON.stringify({ passed: true, results }, null, 2) + "\n",
  );
  process.stdout.write(
    JSON.stringify({
      passed: true,
      variants: results.length,
      devices: 8,
      evidence,
    }) + "\n",
  );
} catch (error) {
  writeFileSync(
    evidence,
    JSON.stringify({ passed: false, error: String(error), results }, null, 2) +
      "\n",
  );
  throw Error(String(error).slice(0, 4096));
} finally {
  rmSync(area, { recursive: true, force: true });
}
