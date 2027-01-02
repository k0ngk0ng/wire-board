import {
  readFileSync,
  existsSync,
  realpathSync,
  mkdirSync,
  writeFileSync,
} from "node:fs";
import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const require = createRequire(
  new URL("../../../web/package.json", import.meta.url),
);
const ts = require("typescript");
const scope = new Map([
  ["internal/server/studio.go", { language: "go", package: "server", patch: true }],
  ["internal/server/studio_frame_cache.go", { language: "go", package: "server" }],
  ["internal/server/studio_frame_cache_test.go", { language: "go", package: "server" }],
  [
    "sdk/studio/build/bridge.go.in",
    { language: "go", package: "main", template: true },
  ],
  [
    "sdk/studio/build/browser-bridge.go.in",
    { language: "go", package: "main", template: true },
  ],
  ["sdk/studio/build/build.mjs", { language: "javascript", container: true }],
  ["sdk/studio/build/check.mjs", { language: "javascript", container: true }],
  ["sdk/studio/build/lint.mjs", { language: "javascript", container: true }],
  ["sdk/studio/native/compile.go", { language: "go", package: "main" }],
  [
    "sdk/studio/native/browser_compile_test.go",
    { language: "go", package: "main" },
  ],
  [
    "sdk/studio/native/session.go",
    { language: "go", package: "main", patch: true },
  ],
  ["sdk/studio/native/guidance_test.go", { language: "go", package: "main" }],
  [
    "sdk/studio/native/main.go",
    { language: "go", package: "main", patch: true },
  ],
  [
    "sdk/studio/native/preview_sync_test.go",
    { language: "go", package: "main" },
  ],
  ["sdk/studio/native/stage.js", { language: "javascript", patch: true }],
  ["sdk/studio/native/toolchain.py", { language: "python" }],
  ["sdk/studio/catalog.py", { language: "python", patch: true }],
  ["sdk/studio/tests/browser-build.mjs", { language: "javascript" }],
  ["sdk/studio/tests/render-sync.mjs", { language: "javascript" }],
  ["sdk/studio/tests/desktop.mjs", { language: "javascript", patch: true }],
  [
    "sdk/studio/tests/desktop-stage.mjs",
    { language: "javascript", patch: true },
  ],
  [
    "sdk/studio/tests/native-release.mjs",
    { language: "javascript", patch: true },
  ],
  [
    "sdk/studio/tests/native-release-contract.test.mjs",
    { language: "javascript" },
  ],
  [
    "sdk/studio/tests/image-runtime.test.mjs",
    { language: "javascript", policy: true },
  ],
  ["sdk/studio/tests/contract.mjs", { language: "javascript", patch: true }],
  ["sdk/studio/tests/realtime-guidance.mjs", { language: "javascript" }],
  ["sdk/studio/tests/chrome-release.mjs", { language: "javascript" }],
  ["sdk/studio/tests/chrome-release.test.mjs", { language: "javascript", policy: true }],
  ["sdk/studio/tests/fluency-stage-diagnostics.test.mjs", { language: "javascript" }],
  ["sdk/studio/tests/fluency-host-diagnostics.test.mjs", { language: "javascript" }],
  ["sdk/studio/tests/fluency-pair-readiness.test.mjs", { language: "javascript" }],
  ["sdk/studio/tests/fluency-peer-lifecycle.test.mjs", { language: "javascript" }],
  ["sdk/studio/tests/fluency-context-isolation.test.mjs", { language: "javascript" }],
  ["sdk/studio/tests/fluency_resources.py", { language: "python" }],
  ["sdk/studio/tests/test_fluency_resources.py", { language: "python" }],
  [
    "sdk/studio/starters/realtime/server/module.go.in",
    { language: "go", package: "server" },
  ],
  [
    "sdk/studio/starters/realtime/server/client.go.in",
    { language: "go", package: "server" },
  ],
  [
    "sdk/studio/starters/realtime/server/prediction_test.go.in",
    { language: "go", package: "server" },
  ],
  ["sdk/studio/tests/starter-prediction.mjs", { language: "javascript" }],
  [
    "sdk/studio/tests/source-policy.mjs",
    { language: "javascript", policy: true },
  ],
  [
    "sdk/studio/tests/source-policy.test.mjs",
    { language: "javascript", policy: true },
  ],
]);
const containerPaths = new Set([
  "/kit",
  "/tmp/source",
  "/tmp/source/",
  "/input/studio.json",
  "/input/probe.json",
  "/input/frame.html",
  "/input/",
  "/input/games",
  "/kit/internal",
  "/kit/sdk",
  "/kit/web",
  "/kit/web/node_modules",
  "/kit/cache",
  "/tmp/go-cache",
  "/kit/tool/bridge.go.in",
  "/kit/tool/browser-bridge.go.in",
  "/tmp/rules.wasm",
  "/tmp/browser.wasm",
  "/kit/web/tsconfig.json",
  "/kit/web/node_modules/@types",
  "/kit/web/node_modules/vite/client.d.ts",
  "/kit/test/node_modules/@types",
  "/kit/tool/frame.tsx",
  "/tmp/board.js",
  "/kit/web/node_modules/react",
  "/kit/web/node_modules/react-dom",
  "/kit/web/node_modules/",
  "/kit/web/node_modules/esbuild/lib/main.js",
  "/kit/web/node_modules/typescript/lib/typescript.js",
  "/kit/web/node_modules/typescript/bin/tsc",
]);
const localRoots = new Map([
  [
    "sdk/studio/native/toolchain.py",
    [
      ".local/_common/studio/native",
      ".local/_common/studio/catalog",
      ".local/go-mod",
      ".local/go-build",
    ],
  ],
  ["sdk/studio/catalog.py", [".local/_common/studio"]],
]);
const protectedNames = new Set([
  "HOME",
  "home",
  "CODEX_HOME",
  "CFFIXED_USER_HOME",
]);

function within(base, target) {
  const relative = path.relative(base, target);
  return (
    relative !== ".." &&
    !relative.startsWith(".." + path.sep) &&
    !path.isAbsolute(relative)
  );
}

function taskDirectory() {
  const task = path.resolve(
    process.env.KAKUTOU_LATENCY_ROOT ??
      path.join(root, ".local/kakutou/latency"),
  );
  const owner = path.resolve(task, "../../..");
  if (
    !task.endsWith("/.local/kakutou/latency") ||
    !within(owner, root) ||
    !existsSync(path.join(owner, ".git"))
  )
    throw Error("source-policy task directory");
  return task;
}

function validate(item) {
  const descriptor = scope.get(item.file);
  if (
    !descriptor ||
    path.posix.normalize(item.file) !== item.file ||
    item.file.includes("\\")
  )
    return ["source-location"];
  const target = path.resolve(root, item.file);
  if (
    !within(root, target) ||
    (existsSync(target) && !within(root, realpathSync(target)))
  )
    return ["source-location"];
  const filename = path.posix.basename(item.file);
  if (
    !/^(?:[a-z][a-z0-9-]*\.(?:mjs|js)|[a-z][a-z0-9-]*\.test\.mjs|[a-z][a-z0-9_]*\.go|[a-z][a-z0-9_-]*\.go\.in|[a-z][a-z0-9_]*\.py)$/.test(
      filename,
    )
  )
    return ["source-filename"];
  return [];
}

function pathIssues(item, value, configuration = false, output = false) {
  const issues = [];
  const descriptor = scope.get(item.file);
  const resourcePaths = item.file === "sdk/studio/tests/fluency_resources.py" ? ["/", "/proc", "/sys/fs/cgroup", "/kit/tool/fluency-host.mjs"] : item.file === "sdk/studio/tests/test_fluency_resources.py" ? ["/kit/tool/fluency-host.mjs", "/kit/tool/build.mjs"] : undefined;
  if (resourcePaths && value.startsWith("/")) return resourcePaths.includes(value) ? [] : ["host-output-directory"];
  if (
    !output &&
    ((item.file === "sdk/studio/tests/browser-build.mjs" &&
      value === "/kit/web/node_modules/typescript/lib/typescript.js") ||
      (item.file === "sdk/studio/tests/fluency-host-diagnostics.test.mjs" &&
        value === "/kit/fluency-host"))
  )
    return issues;
  if (!configuration) {
    if (
      /^\/(?:tmp|private\/tmp|var\/tmp|Users|home|root|kit|input)(?:\/|$)/.test(
        value,
      ) ||
      /^~[\/\\]|^[A-Za-z]:[\/\\]|^\\\\/.test(value)
    ) {
      if (descriptor.container) {
        if (!containerPaths.has(value)) issues.push("container-path");
      } else issues.push("host-output-directory");
    }
    for (const match of value.matchAll(
      /\.local\/[A-Za-z0-9_-]+(?:\/[^\s"']*)?/g,
    )) {
      const allowed = localRoots.get(item.file) ?? [".local/kakutou/latency"];
      if (
        !allowed.some(
          (base) => match[0] === base || match[0].startsWith(base + "/"),
        )
      )
        issues.push("local-output-directory");
    }
  }
  if (/^(?:HOME|home|CODEX_HOME|CFFIXED_USER_HOME)=/.test(value))
    issues.push("protected-environment");
  return issues;
}

function activeSource(item, start, end = start) {
  if (!Array.isArray(item.changedLines)) return true;
  const first = item.source.slice(0, start).split("\n").length;
  const last = first + item.source.slice(start, end).split("\n").length - 1;
  return item.changedLines.some((line) => line >= first && line <= last);
}

function inspectScript(item) {
  const issues = [];
  const file = ts.createSourceFile(
    item.file,
    item.source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  const emit = (issue, node) => {
    if (activeSource(item, node.getStart?.(file) ?? node.pos, node.end))
      issues.push(issue);
  };
  for (const diagnostic of file.parseDiagnostics)
    if (activeSource(item, diagnostic.start ?? 0)) issues.push("syntax");
  const comments = new Set();
  const collect = (ranges) => {
    for (const range of ranges ?? [])
      if (activeSource(item, range.pos, range.end)) comments.add(range.pos);
  };
  const binding = (node) => {
    if (ts.isIdentifier(node)) {
      if (
        node.text.includes("_") &&
        node.text !== "_" &&
        !/^[A-Z][A-Z0-9_]*$/.test(node.text)
      )
        emit("camel-case-binding", node);
    } else if (
      ts.isObjectBindingPattern(node) ||
      ts.isArrayBindingPattern(node)
    ) {
      for (const element of node.elements)
        if (ts.isBindingElement(element)) binding(element.name);
    }
  };
  const nameOf = (node) =>
    ts.isIdentifier(node)
      ? node.text
      : ts.isPropertyAccessExpression(node)
        ? node.name.text
        : "";
  function visit(node) {
    collect(ts.getLeadingCommentRanges(item.source, node.getFullStart()));
    collect(ts.getTrailingCommentRanges(item.source, node.end));
    if (
      (ts.isVariableDeclaration(node) ||
        ts.isFunctionDeclaration(node) ||
        ts.isParameter(node) ||
        ts.isClassDeclaration(node) ||
        ts.isMethodDeclaration(node)) &&
      node.name
    )
      binding(node.name);
    if (ts.isIdentifier(node) && ["eval", "Function"].includes(node.text))
      emit("no-dynamic-evaluation", node);
    if (
      ts.isCallExpression(node) &&
      ["tmpdir", "homedir", "gettempdir", "expanduser"].includes(
        nameOf(node.expression),
      )
    )
      emit("workspace-output-directory", node);
    if (ts.isPropertyAssignment(node) && protectedNames.has(node.name.text))
      emit("protected-environment", node);
    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken
    ) {
      if (
        ts.isElementAccessExpression(node.left) &&
        ts.isStringLiteral(node.left.argumentExpression) &&
        protectedNames.has(node.left.argumentExpression.text)
      )
        emit("protected-environment", node);
      if (
        ts.isPropertyAccessExpression(node.left) &&
        protectedNames.has(node.left.name.text)
      )
        emit("protected-environment", node);
    }
    if (
      ts.isStringLiteralLike(node) &&
      activeSource(item, node.getStart(file), node.end)
    ) {
      issues.push(...pathIssues(item, node.text, scope.get(item.file).policy));
    }
    if (
      ts.isCallExpression(node) &&
      [
        "writeFileSync",
        "writeFile",
        "mkdirSync",
        "mkdir",
        "mkdtempSync",
        "mkdtemp",
      ].includes(nameOf(node.expression))
    ) {
      const target = node.arguments[0];
      if (target && ts.isStringLiteralLike(target))
        for (const issue of pathIssues(item, target.text, false, true))
          emit(issue, target);
    }
    for (const child of node.getChildren(file)) visit(child);
  }
  visit(file);
  collect(ts.getLeadingCommentRanges(item.source, 0));
  if (comments.size) issues.push("no-comments");
  return issues;
}

function inspectLiteralPaths(item, descriptor) {
  const issues = [];
  const tokens =
    descriptor.language === "go"
      ? /"(?:\\.|[^"\\])*"|`[^`]*`/gs
      : /'(?:\\.|[^'\\])*'|"(?:\\.|[^"\\])*"/gs;
  for (const token of item.source.matchAll(tokens)) {
    if (!activeSource(item, token.index, token.index + token[0].length))
      continue;
    let value = token[0].slice(1, -1);
    if (token[0][0] === '"') {
      try {
        value = JSON.parse(token[0]);
      } catch {}
    }
    issues.push(...pathIssues(item, value));
  }
  const patterns =
    descriptor.language === "go"
      ? [[/\bos\.MkdirTemp\(\s*""/g, "workspace-temporary-directory"]]
      : [
          [
            /\b(?:ENV|os\.environ)\s*\[\s*['"](?:HOME|home|CODEX_HOME|CFFIXED_USER_HOME)['"]\s*\]\s*=/g,
            "protected-environment",
          ],
          [
            /\b(?:HOME|CODEX_HOME|CFFIXED_USER_HOME)\s*=/g,
            "protected-environment",
          ],
        ];
  for (const [pattern, issue] of patterns)
    for (const match of item.source.matchAll(pattern))
      if (activeSource(item, match.index, match.index + match[0].length))
        issues.push(issue);
  if (descriptor.template) {
    for (const match of item.source.matchAll(
      /"(github\.com\/k0ngk0ng\/wire-board\/games\/[^"]+)"/g,
    ))
      if (match[1] !== "github.com/k0ngk0ng/wire-board/games/SOURCE_ID/server")
        issues.push("template-import");
  }
  return issues;
}

function helper(command, args, items) {
  if (!items.length) return [];
  const task = taskDirectory();
  const environment = {
    ...process.env,
    GOENV: "off",
    GOTOOLCHAIN: "local",
    GOTELEMETRY: "off",
    GOCACHE: path.join(task, "cache/go"),
    GOMODCACHE: path.join(path.resolve(task, "../../.."), ".local/go-mod"),
    TMPDIR: path.join(task, "tmp/source-policy"),
    GOTMPDIR: path.join(task, "tmp/source-policy"),
  };
  for (const directory of [
    environment.GOCACHE,
    environment.GOMODCACHE,
    environment.TMPDIR,
  ])
    mkdirSync(directory, { recursive: true });
  const run = spawnSync(command, args, {
    cwd: root,
    env: environment,
    input: JSON.stringify(items),
    encoding: "utf8",
    maxBuffer: 8388608,
  });
  if (run.status !== 0) throw Error(run.stdout + run.stderr);
  return JSON.parse(run.stdout);
}

export function inspectSources(items) {
  const admitted = items.filter((item) => !validate(item).length);
  const go = admitted.filter((item) => scope.get(item.file).language === "go");
  const python = admitted.filter(
    (item) => scope.get(item.file).language === "python",
  );
  const goResults = helper(
    "go",
    ["run", "games/cs16/build/lint_go.go"],
    go.map((item) => ({
      ...item,
      file: scope.get(item.file).template
        ? "games/SOURCE_ID/cmd/" + path.posix.basename(item.file, ".in")
        : "sdk/studio/tests/" + path.posix.basename(item.file),
      expectedPackage: scope.get(item.file).package,
    })),
  );
  const pythonResults = helper(
    "python3",
    ["-B", "games/cs16/build/lint-python.py"],
    python.map((item) => ({
      ...item,
      file: "sdk/studio/tests/" + path.posix.basename(item.file),
    })),
  );
  return items.map((item) => {
    const issues = validate(item);
    const descriptor = scope.get(item.file);
    if (!issues.length) {
      if (descriptor.language === "javascript")
        issues.push(...inspectScript(item));
      else
        issues.push(
          ...(descriptor.language === "go"
            ? goResults[go.indexOf(item)]
            : pythonResults[python.indexOf(item)]),
          ...inspectLiteralPaths(item, descriptor),
        );
    }
    return {
      file: item.file,
      language: descriptor?.language,
      coverage: Array.isArray(item.changedLines)
        ? "added-lines"
        : "full-source",
      changedLines: item.changedLines,
      sourceSHA256: createHash("sha256").update(item.source).digest("hex"),
      issues: [...new Set(issues)],
      passed: issues.length === 0,
    };
  });
}

function addedLines(file) {
  const run = spawnSync(
    "git",
    [
      "diff",
      process.env.SOURCE_POLICY_BASE ?? "HEAD^",
      "--no-ext-diff",
      "--no-color",
      "--unified=0",
      "--",
      file,
    ],
    { cwd: root, encoding: "utf8" },
  );
  if (run.status !== 0) throw Error(run.stderr);
  const lines = [];
  let current = 0;
  for (const row of run.stdout.split("\n")) {
    const range = /^@@ .*\+(\d+)(?:,\d+)? @@/.exec(row);
    if (range) current = Number(range[1]);
    else if (row.startsWith("+") && !row.startsWith("+++"))
      lines.push(current++);
    else if (row.startsWith(" ")) current++;
  }
  return lines;
}

export function discoverSources() {
  return [...scope].map(([file, descriptor]) => {
    if (!existsSync(path.join(root, file)))
      throw Error("source-policy missing " + file);
    const source = readFileSync(path.join(root, file), "utf8");
    return {
      file,
      source,
      ...(descriptor.patch ? { changedLines: addedLines(file) } : {}),
    };
  });
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  const sources = inspectSources(
    process.argv[2] === "--batch"
      ? JSON.parse(readFileSync(0, "utf8"))
      : discoverSources(),
  );
  const result = {
    scope: [...scope.keys()],
    passed: sources.every((source) => source.passed),
    sources,
  };
  const task = taskDirectory();
  mkdirSync(path.join(task, "evidence"), { recursive: true });
  writeFileSync(
    path.join(task, "evidence/source-policy.json"),
    JSON.stringify(result, null, 2) + "\n",
  );
  process.stdout.write(JSON.stringify(result) + "\n");
  if (!result.passed) process.exitCode = 1;
}
