import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  copyFileSync,
  unlinkSync,
  cpSync,
} from "node:fs";
import { execFileSync } from "node:child_process";
import {
  buildSync,
  transformSync,
} from "/kit/web/node_modules/esbuild/lib/main.js";
import { join } from "node:path";

import { lintProject } from "./lint.mjs";

const base = "/kit",
  dir = "/tmp/source";
const spec = JSON.parse(readFileSync("/input/studio.json"));
const source = spec.source;
if (!/^[a-z][a-z0-9_]{1,30}$/.test(source)) throw Error("project.layout");
if (spec.prediction !== undefined && typeof spec.prediction !== "boolean")
  throw Error("project.prediction 客户端规则声明无效");
if (spec.prediction && source !== "realtime")
  throw Error("project.prediction 只有即时工程可使用客户端规则");
const game = "games/" + source;
const run = (command, args, env = {}, cwd = dir) =>
  execFileSync(command, args, {
    cwd,
    env: { ...process.env, ...env },
    encoding: "utf8",
    timeout: 55000,
    maxBuffer: 1048576,
    stdio: ["ignore", "pipe", "pipe"],
  });
try {
  const tests = lintProject("/input/" + game).map(
    (name) => dir + "/" + game + "/web/" + name,
  );
  mkdirSync(dir, { recursive: true });
  for (const f of ["go.mod", "go.sum"])
    copyFileSync(base + "/" + f, dir + "/" + f);
  for (const [from, to] of [
    ["/input/games", "games"],
    ["/kit/internal", "internal"],
    ["/kit/sdk", "sdk"],
    ["/kit/web", "web"],
    ["/kit/web/node_modules", "node_modules"],
  ])
    execFileSync("ln", ["-s", from, dir + "/" + to]);
  run("cp", ["-R", "/kit/cache", "/tmp/go-cache"]);
  const file = dir + "/main.go";
  writeFileSync(
    file,
    readFileSync("/kit/tool/bridge.go.in", "utf8")
      .replace("SOURCE_ID", source)
      .replace("PREDICTION_ENABLED", String(!!spec.prediction)),
  );
  run(
    "go",
    [
      "build",
      "-buildvcs=false",
      "-trimpath",
      "-ldflags=-s -w",
      "-o",
      "/tmp/rules.wasm",
      "main.go",
    ],
    { GOOS: "wasip1", GOARCH: "wasm" },
  );
  let browser = "";
  let support = "";
  if (spec.prediction) {
    writeFileSync(
      dir + "/browser.go",
      readFileSync("/kit/tool/browser-bridge.go.in", "utf8").replace(
        "SOURCE_ID",
        source,
      ),
    );
    run(
      "go",
      [
        "build",
        "-buildvcs=false",
        "-trimpath",
        "-ldflags=-s -w",
        "-o",
        "/tmp/browser.wasm",
        "browser.go",
      ],
      { GOOS: "js", GOARCH: "wasm" },
    );
    browser = readFileSync("/tmp/browser.wasm").toString("base64");
    const goroot = run("go", ["env", "GOROOT"]).trim();
    support = transformSync(
      readFileSync(join(goroot, "lib/wasm/wasm_exec.js"), "utf8"),
      {
        loader: "js",
        target: "es2022",
        minify: true,
        legalComments: "none",
      },
    ).code;
  }
  const settings = JSON.parse(readFileSync("/kit/web/tsconfig.json"));
  const tsconfig = {
    include: [
      dir + "/" + game + "/web/**/*.ts",
      dir + "/" + game + "/web/**/*.tsx",
    ],
    compilerOptions: {
      ...settings.compilerOptions,
      baseUrl: "/kit/web",
      typeRoots: ["/kit/web/node_modules/@types"],
    },
    files: [
      dir + "/" + game + "/web/module.tsx",
      dir + "/" + game + "/web/catalog.tsx",
      "/kit/web/node_modules/vite/client.d.ts",
    ],
  };
  tsconfig.exclude = tests;
  delete tsconfig.compilerOptions.types;
  writeFileSync(dir + "/tsconfig.json", JSON.stringify(tsconfig));
  run("node", [
    "/kit/web/node_modules/typescript/bin/tsc",
    "--noEmit",
    "--pretty",
    "false",
    "-p",
    dir,
  ]);
  if (tests.length) {
    const check = {
      ...tsconfig,
      include: [],
      exclude: [],
      files: [...tests, "/kit/web/node_modules/vite/client.d.ts"],
      compilerOptions: {
        ...tsconfig.compilerOptions,
        typeRoots: [
          ...tsconfig.compilerOptions.typeRoots,
          "/kit/test/node_modules/@types",
        ],
        types: ["node"],
      },
    };
    writeFileSync(dir + "/tests.json", JSON.stringify(check));
    run("node", [
      "/kit/web/node_modules/typescript/bin/tsc",
      "--noEmit",
      "--pretty",
      "false",
      "-p",
      dir + "/tests.json",
    ]);
  }
  const entry = readFileSync("/kit/tool/frame.tsx", "utf8").replaceAll(
    "SOURCE_ID",
    source,
  );
  const output = buildSync({
    stdin: { contents: entry, loader: "tsx", resolveDir: dir },
    outfile: "/tmp/board.js",
    write: false,
    bundle: true,
    platform: "browser",
    loader: { ".svg": "dataurl" },
    target: "es2022",
    format: "iife",
    jsx: "automatic",
    minify: true,
    preserveSymlinks: true,
    alias: {
      react: "/kit/web/node_modules/react",
      "react-dom": "/kit/web/node_modules/react-dom",
    },
    legalComments: "none",
    define: {
      "import.meta.env": JSON.stringify({
        PROD: true,
        BASE_URL: "/",
        VITE_CDN_ORIGIN: "",
      }),
      "process.env.NODE_ENV": '"production"',
    },
    metafile: true,
  });
  for (const f of Object.keys(output.metafile.inputs)) {
    if (f === "<stdin>" || f === "<define:import.meta.env>") continue;
    const key = join(base, f);
    if (/\.(?:test|spec)\.tsx?$/.test(key))
      throw Error("project.lint 游戏入口不可引用测试");
    if (
      ![
        dir + "/" + game + "/",
        dir + "/node_modules/",
        dir + "/web/src/",
        dir + "/sdk/",
        dir + "/web/node_modules/",
        "/kit/web/node_modules/",
      ].some((prefix) => key.startsWith(prefix))
    )
      throw Error("project.dependencies 禁止导入 " + f);
  }
  const js = output.outputFiles.find((f) => f.path.endsWith(".js")).text;
  const css =
    output.outputFiles.find((f) => f.path.endsWith(".css"))?.text ?? "";
  if (!js || /@import|url\(\s*["']?(?:https?:|\/\/)/i.test(css))
    throw Error("sandbox.access 检测到外部资源");
  const program = readFileSync("/tmp/rules.wasm").toString("base64");
  const board = Buffer.from(support ? support + "\n" + js : js).toString(
    "base64",
  );
  const style = Buffer.from(css).toString("base64");
  unlinkSync(dir + "/games");
  cpSync("/input/games", dir + "/games", { recursive: true });
  mkdirSync(dir + "/.local", { recursive: true });
  run("go", ["test", "-count=1", "-timeout=30s", "./" + game + "/server"]);
  if (tests.length) {
    const suite = buildSync({
      entryPoints: tests,
      outdir: dir + "/.local",
      bundle: true,
      platform: "node",
      format: "cjs",
      target: "node24",
      jsx: "automatic",
      preserveSymlinks: true,
      write: false,
      metafile: true,
      logLevel: "silent",
    });
    const cases = [];
    for (const output of suite.outputFiles) {
      if (!output.path.endsWith(".js"))
        throw Error("project.lint 测试仅支持 TypeScript 模块");
      const path = join(dir, ".local", "case-" + cases.length + ".cjs");
      writeFileSync(path, output.contents);
      cases.push(path.slice(path.lastIndexOf("/") + 1));
    }
    if (cases.length !== tests.length)
      throw Error("project.lint 未运行全部测试");
    run(
      "node",
      [
        "--permission",
        "--allow-fs-read=" + dir + "/.local",
        "--test",
        "--test-isolation=none",
        "--test-timeout=10000",
        ...cases,
      ],
      {},
      dir + "/.local",
    );
  }
  process.stdout.write(
    JSON.stringify({ program, board, style, ...(browser ? { browser } : {}) }),
  );
} catch (e) {
  const reason = [e.stdout, e.stderr, e.message]
    .filter(Boolean)
    .join("\n")
    .replaceAll("/tmp/source/", "")
    .slice(0, 3072);
  process.stderr.write(reason);
  process.exitCode = 1;
}
