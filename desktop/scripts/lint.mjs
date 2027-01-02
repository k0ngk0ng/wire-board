import { readFile, readdir, mkdir, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import ts from "../../web/node_modules/typescript/lib/typescript.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const allowed =
  /^(?:desktop\/(?:src\/[a-z][a-z0-9_]*\.rs|src\/[a-z][a-z0-9-]*\.(?:js|html)|tests\/[a-z][a-z0-9_]*\.(?:go|rs)|(?:tests|scripts)\/[a-z][a-z0-9-]*\.(?:mjs|js))|web\/src\/(?:main\.tsx|ui\/(?:(?:desktop-[a-z-]+|client-distribution|web-links)\.(?:tsx|css)|launcher(?:-catalog)?\.tsx|guest-store\.tsx)|game-api\/(?:desktop-[a-z-]+|library-(?:session|transfers)|registry|load-assets|resident-assets|resident-worker)\.ts)|sdk\/(?:example\/)?[a-z][a-z0-9-]*\.(?:mjs|ts)|internal\/server\/(?:game_content|desktop_release|library(?:_test)?)\.go|web\/scripts\/game-load-manifest\.mjs)$/;

const studioFiles =
  /^(?:sdk\/studio\/(?:starters\/(?:harness_test\.go\.in|(?:blank|turnbased)\/(?:server\/module\.go\.in|web\/(?:module|catalog)\.tsx)|realtime\/(?:server\/[a-z][a-z0-9_]*\.go\.in|web\/[A-Za-z][A-Za-z0-9_-]*(?:\.(?:test|spec))?\.(?:tsx?|css)))|native\/(?:[A-Z][a-zA-Z0-9]*\.(?:cs|swift)|[a-z][a-z0-9_]*\.(?:go|py)|[a-z][a-z0-9-]*\.m?js)|Dockerfile|[a-z][a-z0-9_]*\.py|[a-z][a-z0-9-]*\.mjs|build\/(?:(?:browser-)?bridge\.go\.in|[a-z][a-z0-9-]*\.(?:mjs|tsx))|tests\/(?:[a-z][a-z0-9-]*(?:\.test)?\.(?:mjs|tsx)|[a-z][a-z0-9_]*\.go)|demo\/(?:(?:main|local)\.go|portal\.html))|internal\/(?:gameapi\/(?:player_data|identifier)(?:_test)?|studio\/[a-z][a-z0-9_]*|server\/studio(?:_[a-z0-9]+)*|server\/studio_player_data_e2e_test)\.go|cmd\/studio-builder\/[a-z][a-z0-9_]*\.go|web\/src\/(?:game-api\/studio-frame\.tsx|studio\/[a-z][a-z0-9-]*\.(?:tsx?|css)))$/;

const realtimeGuest = "internal/studio/testdata/realtime.go";
const realtimeFlowGuest = "internal/server/testdata/studio_realtime.go";
const resourceObserverFiles = new Set([
  "sdk/studio/tests/fluency_resources.py",
  "sdk/studio/tests/test_fluency_resources.py",
]);
const fixtureCommands = new Map([
  ["sdk/studio/native/migration_ui_test.go", [
    'exec.CommandContext(t.Context(), "go", "build", "-buildvcs=false", "-trimpath", "-ldflags", "-s -w -X main.trust="+studio.Digest(raw), "-o", binary, ".")',
    'exec.CommandContext(t.Context(), "node", filepath.Join(root, "sdk/studio/tests/migration-ui.mjs"), binary, dir)',
  ]],
  ["internal/server/studio_fluency_runner.go", [
    'exec.CommandContext(ctx, "node", cfg.Runner)',
  ]],
  ["internal/server/studio_startup_test.go", [
    'exec.CommandContext(t.Context(), "go", "build", "-overlay", overlay, "-buildvcs=false", "-trimpath", "-ldflags=-s -w", "-o", program, "./sdk/studio/starters/turnbased")',
    'exec.CommandContext(t.Context(), "python3", "-B", "-c", program, executable, "-test.run=^TestStudioStartupFileLimitChild$", "-test.timeout=30s")',
  ]],
  ["sdk/studio/native/browser_compile_test.go", [
    'exec.CommandContext(t.Context(), "go", args...)',
  ]],
  ["internal/server/studio_fluency_entry_e2e_test.go", [
    'exec.CommandContext(t.Context(), "node", filepath.Join(root, "sdk/studio/tests/fluency-entry.mjs"))',
  ]],
  ["internal/server/studio_player_data_e2e_test.go", [
    'exec.Command("go", "build", "-overlay", filepath.Join(dir, "overlay.json"), "-buildvcs=false", "-trimpath", "-ldflags=-s -w", "-o", path, "./sdk/studio/starters/turnbased")',
  ]],
  ["internal/server/studio_publication_test.go", [
    'exec.Command("node", "../../sdk/studio/tests/publication.mjs", ts.URL, phase)',
  ]],
  ["internal/studio/runtime_realtime_test.go", [
    'exec.Command("go", "build", "-overlay", file, "-buildvcs=false", "-trimpath", "-ldflags=-s -w", "-o", path, "./sdk/studio/starters/realtime")',
  ]],
  ["internal/studio/runtime_atomic_input_test.go", [
    'exec.Command("go", "build", "-overlay", file, "-buildvcs=false", "-trimpath", "-ldflags=-s -w", "-o", path, "./sdk/studio/starters/realtime")',
  ]],
  ["internal/server/studio_atomic_input_e2e_test.go", [
    'exec.CommandContext(t.Context(), "go", "build", "-buildvcs=false", "-trimpath", "-ldflags=-s -w", "-o", program, "main.go")',
  ]],
  ["internal/server/studio_realtime_flow_test.go", [
    '*exec.Cmd',
    'exec.CommandContext(t.Context(), "go", "test", "-count=1", "./games/realtime/server")',
    'exec.CommandContext(t.Context(), "go", "build", "-buildvcs=false", "-trimpath", "-ldflags=-s -w", "-o", "rules.wasm", "main.go")',
    'exec.CommandContext(t.Context(), "node", helper, "build")',
    'exec.CommandContext(t.Context(), "node", helper, "render")',
  ]],
]);

function policyPaths(file, source) {
  const chromeFixtures = file === "sdk/studio/tests/chrome-release.test.mjs";
  const names = file === "sdk/studio/tests/source-policy.mjs"
    ? new Set(["containerPaths", "localRoots"])
    : file === "sdk/studio/tests/source-policy.test.mjs"
      ? new Set(["cases"])
      : chromeFixtures ? new Set(["chromeWorkspaceFixtures"]) : new Set();
  if (!names.size) return source;
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const ranges = [];
  const visit = (node) => {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && names.has(node.name.text) && node.initializer) {
      if (chromeFixtures && ts.isArrayLiteralExpression(node.initializer)) {
        for (const fixture of node.initializer.elements)
          if (ts.isArrayLiteralExpression(fixture) && fixture.elements.length === 2 && ts.isStringLiteral(fixture.elements[0]) &&
            [ts.SyntaxKind.TrueKeyword, ts.SyntaxKind.FalseKeyword].includes(fixture.elements[1].kind))
            ranges.push([fixture.elements[0].getStart(tree), fixture.elements[0].end]);
      } else if (!chromeFixtures && (ts.isArrayLiteralExpression(node.initializer) || ts.isNewExpression(node.initializer) && ["Set", "Map"].includes(node.initializer.expression.getText(tree))))
        ranges.push([node.initializer.getStart(tree), node.initializer.end]);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  let result = source;
  for (const [start, end] of ranges.sort((a, b) => b[0] - a[0]))
    result = result.slice(0, start) + " ".repeat(end - start) + result.slice(end);
  return result;
}

export function check(file, source) {
  const issues = new Set();
  const add = (key) => issues.add(key);
  const studio = studioFiles.test(file) || resourceObserverFiles.has(file) || fixtureCommands.has(file) || file === realtimeGuest || file === realtimeFlowGuest;
  if (
    /^sdk\/studio\/native\/(?:Handoff|Simple)\.(?:swift|cs)$/.test(file) &&
    /SendKeys|SendInput|keybd_event|CGEvent|\.post\(tap:|AXUIElementPerformAction|AXIsProcessTrustedWithOptions/.test(
      source,
    )
  )
    add("targeted-draft");
  if (!allowed.test(file) && !studio) add("directory");
  if (file === "web/src/studio/workspace.tsx" && /item\.status\s*===\s*"pending"\s*&&\s*item\.author/.test(source)) add("review-permission");
  if (
    file.startsWith("sdk/studio/native/") &&
    /\bSTUDIO_TOKEN\b|InsecureSkipVerify|\bSTUDIO_URL\b/.test(source)
  )
    add("studio-endpoint");
  if (
    /^sdk\/studio\/native\/Review\.(swift|cs)$/.test(file) &&
    /(?:makeFirstResponder\((?:self\.)?(?:name|password)\)|(?:name|password)\.Focus\(\))/.test(
      source,
    )
  )
    add("login-focus");
  if (
    file === "sdk/studio/native/updates.go" &&
    /http\.(?:Get|Post)\(|(?:TLSClientConfig|InsecureSkipVerify)|\.OpenURL\(/.test(
      source,
    )
  )
    add("update-source");
  if (
    file === "sdk/studio/native/submission.go" &&
    /\bos\.(?:Getenv|LookupEnv|WriteFile)|\bhttp\.(?:Get|Post)\(/.test(source)
  )
    add("studio-endpoint");
  if (
    /^sdk\/studio\/native\/Review\.(swift|cs)$/.test(file) &&
    /UserDefaults|File\.WriteAllText\([^;]*\bpassword\b|Console\.Write|\bprint\(|NSLog\(|Process\.Start\(/i.test(
      source,
    )
  )
    add("studio-credentials");
  if (
    /^sdk\/studio\/native\/Review\.(swift|cs)$/.test(file) &&
    /\.beginSheet\(|\.ShowDialog\(this\)/.test(source)
  )
    add("review-modal");
  if (
    /^sdk\/studio\/native\/Projects\.(swift|cs)$/.test(file) &&
    /\.removeItem\(|\b(?:File|Directory)\.Delete\(|DeletePermanently/.test(
      source,
    )
  )
    add("permanent-delete");
  let paths = studio
    ? policyPaths(file, source).replace(/\.local\/_common\/studio\b/g, "studio")
    : source;
  if (/^sdk\/studio\/tests\/[a-z][a-z0-9.-]*\.mjs$/.test(file) || resourceObserverFiles.has(file))
    paths = paths.replace(/\.local\/kakutou\/latency\b/g, "studio-task");
  if (file === "sdk/studio/native/OpenWith.swift")
    paths = paths.replace(/"\.local\/bin"/g, '"tool-bin"');
  if (file === "desktop/tests/library.mjs")
    paths = paths.replace(/\.local\/_common\/library(?=\/)/g, "library");
  if (/^desktop\/(?:scripts|tests)\/installers\.mjs$/.test(file))
    paths = paths.replace(
      /\.local\/_common\/studio\/native\/output\/stable(?=["'])/g,
      "studio",
    );
  if (file === "sdk/studio/build/build.mjs") {
    paths = paths.replace(
      /\/tmp\/(?:source|board\.js|rules\.wasm|browser\.wasm|go-cache)(?=["'\/])/g,
      "",
    );
  }
  if (
    /["'\x60]\/tmp\/|\.local\/(?!_common\/desktop-(?:client|release)\b|gomoku\/verification\/desktop-client|go-mod|go-build|business\.json)/.test(
      paths,
    )
  )
    add("workspace");
  if (file.endsWith(".swift") || file.endsWith(".cs")) {
    const clean = source.replace(/"(?:[^"\\]|\\.)*"/g, '""');
    if (/\/\/|\/\*/.test(clean)) add("comments");
    if (
      /\b(?:class|struct|enum|protocol)\s+[a-z_]|\b(?:class|struct|enum|protocol)\s+\w*_\w+/.test(
        clean,
      )
    )
      add("type-name");
    if (file.endsWith(".swift")) {
      if (/\bfunc\s+[A-Z_]|\b(?:func|var|let)\s+\w*_\w+/.test(clean))
        add("swift-name");
      if (!file.endsWith("/Controls.swift") && /\bProcess\s*\(/.test(clean))
        add("studio-process");
    } else if (
      /\b(?:void|Task|Data|Color|bool|string|int)\s+(?:[a-z_]\w*|\w*_\w+)\s*\(/.test(
        clean,
      )
    )
      add("cs-name");
    if (
      !/\/Preview\.(swift|cs)$/.test(file) &&
      /\b(?:WebView2|WKWebView|WebBrowser)\b/.test(clean)
    )
      add("studio-window");
    if (
      /AddHostObjectToScript|UseShellExecute\s*=\s*true|cmd\.exe|powershell\.exe|\/bin\/(?:ba|z)?sh|launchPath\s*=/.test(
        source,
      )
    )
      add("studio-process");
  } else if (file.endsWith(".py")) {
    const check = spawnSync(
      "python3",
      ["-B", join(root, "sdk/studio/lint.py")],
      { input: source, encoding: "utf8" },
    );
    if (check.status !== 0) add("python-rules");
  } else if (file.endsWith("Dockerfile")) {
    const images = source.split("\n").filter((row) => row.startsWith("FROM "));
    if (
      !images.length ||
      images.some(
        (row) => !/^FROM [^ ]+@sha256:[a-f0-9]{64}(?: AS [a-z]+)?$/.test(row),
      ) ||
      !/^USER 10001:10001$/m.test(source) ||
      /^(?:ADD|VOLUME|USER root|#)/m.test(source)
    )
      add("pinned-builder");
  } else if (
    file.endsWith(".rs") ||
    file.endsWith(".go") ||
    file.endsWith(".go.in")
  ) {
    const clean = source.replace(/"(?:[^"\\]|\\.)*"|\x60[^\x60]*\x60/g, '""');
    if (/\/\/|\/\*/.test(clean)) add("comments");
    if (file.endsWith(".rs")) {
      if (
        /\b(?:let\s+(?:mut\s+)?|fn\s+)[a-z_0-9]+[A-Z]|\b(?:struct|enum)\s+[a-z_]/.test(
          clean,
        )
      )
        add("snake-case");
      if (
        /\bdanger_accept_invalid_\w+|with_devtools\(\s*true|evaluate_script\([^)]*\brequest\b/.test(
          clean,
        )
      )
        add("host-permission");
    } else {
      if (/\b(?:func|var|type)\s+\w*_\w+/.test(clean)) add("go-name");
      if (
        file === "internal/gameapi/player_data.go" &&
        /^\s*(?:import\s+)?(?:[\w.]+\s+)?"(?:database|os|net|syscall)(?:\/|")/m.test(
          source,
        )
      )
        add("storage-io");
      const local = file === "sdk/studio/demo/local.go";
      const fixture = fixtureCommands.get(file);
      if (fixture && /"os\/exec"/.test(source)) {
        let rest = source;
        for (const call of fixture) {
          if (!rest.includes(call)) add("fixture-permission");
          rest = rest.replace(call, "");
        }
        if (/\bexec\./.test(rest)) add("fixture-permission");
      }
      const updateLaunch = file === "sdk/studio/native/update_launch.go";
      if (updateLaunch) {
        const calls = source
          .replace("child := exec.Command(path)", "")
          .replace(
            'exec.Command("/usr/bin/codesign", "--verify", "--deep", "--strict", bundle)',
            "",
          );
        if (/\bexec\./.test(calls)) add("update-launch");
      }
      const compiler = file === "internal/studio/builder.go";
      const tools =
        /^sdk\/studio\/native\/(?:compile|child_(?:linux|darwin|windows))\.go$/.test(
          file,
        );
      if (tools) {
        const calls = file.endsWith("/compile.go")
          ? source.replace(
              /\bexec\.CommandContext\(ctx, filepath\.Join\(e\.root, name\), args\.\.\.\)/g,
              "",
            )
          : source;
        if (/\bexec\.Command/.test(calls)) add("studio-tool");
      }
      if (
        /^\s*(?:import\s+)?(?:[\w.]+\s+)?"(?:unsafe|plugin)"/m.test(source) ||
        (!local &&
          !compiler &&
          !tools &&
          !updateLaunch &&
          !fixture &&
          /"os\/exec"/.test(source))
      )
        add("fixture-permission");
      if (local || compiler) {
        const rest = source.replace(
          /\bexec\.CommandContext\(\w+,\s*"docker",/g,
          "",
        );
        const filtered = local
          ? rest.replace(
              /\bexec\.Command\("(?:\/usr\/bin\/open|rundll32\.exe)",/g,
              "",
            )
          : rest;
        if (/\bexec\.Command/.test(filtered)) add("fixture-permission");
      }
    }
  } else if (file.endsWith(".css")) {
    if (/\/\*|@import|!important|url\(|\.[a-z-]*[A-Z_]/.test(source))
      add("css-scope");
  } else if (file.endsWith(".html")) {
    if (/<script|<!--|\son\w+=|<iframe|javascript:/i.test(source))
      add("offline-page");
  } else {
    if (
      file === "sdk/studio/native/stage.js" &&
      /\b(?:fetch|WebSocket|XMLHttpRequest|open|localStorage|eval)\b/.test(
        source,
      )
    )
      add("studio-preview");
    const tree = ts.createSourceFile(
      file,
      source,
      ts.ScriptTarget.Latest,
      true,
    );
    const visit = (node) => {
      if (
        file !== "web/src/main.tsx" &&
        ts.getLeadingCommentRanges(source, node.pos)?.length
      )
        add("comments");
      if (
        (ts.isVariableDeclaration(node) || ts.isFunctionDeclaration(node)) &&
        node.name &&
        ts.isIdentifier(node.name) &&
        !/^(?:[A-Za-z][A-Za-z0-9]*|[A-Z][A-Z0-9_]*)$/.test(node.name.text)
      )
        add("js-name");
      if (
        (ts.isCallExpression(node) || ts.isNewExpression(node)) &&
        ["eval", "Function", "execSync", "require"].includes(
          node.expression.getText(),
        ) &&
        !(ts.isCallExpression(node) && node.expression.getText() === "require" && node.arguments.length === 1 && ts.isStringLiteral(node.arguments[0]) &&
          (file === "sdk/studio/materialize-fluency.mjs" && node.arguments[0].text === "esbuild" || file === "sdk/studio/tests/source-policy.mjs" && node.arguments[0].text === "typescript"))
      )
        add("dynamic-execution");
      if (
        ts.isPropertyAssignment(node) &&
        node.name.getText() === "shell" &&
        node.initializer.kind === ts.SyntaxKind.TrueKeyword
      )
        add("shell");
      ts.forEachChild(node, visit);
    };
    if (tree.parseDiagnostics.length) add("parse");
    visit(tree);
  }
  return [...issues];
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
const report = join(root, ".local/_common/desktop-client/reports");
await mkdir(report, { recursive: true });
const inputs = (await readdir(join(root, "desktop"), { recursive: true }))
  .map((v) => "desktop/" + v.replaceAll("\\", "/"))
  .filter(
    (f) =>
      !f.startsWith("desktop/target/") &&
      /\.(?:rs|go|js|mjs|html|ts|tsx)$/.test(f),
  );
inputs.push(
  "web/src/main.tsx",
  "web/src/ui/desktop-session.tsx",
  "web/src/ui/desktop-updates.tsx",
  "web/src/ui/desktop-updates.css",
  "web/src/ui/web-links.tsx",
  "web/src/ui/desktop-download.tsx",
  "web/src/ui/desktop-download.css",
  "web/src/ui/desktop-frame.css",
  "web/src/ui/launcher.tsx",
  "web/src/ui/launcher-catalog.tsx",
  "web/src/game-api/library-session.ts",
  "web/src/game-api/library-transfers.ts",
  "internal/gameapi/player_data.go",
  "internal/gameapi/player_data_test.go",
  "internal/gameapi/identifier.go",
  "internal/gameapi/identifier_test.go",
  realtimeFlowGuest,
  "internal/server/library.go",
  "internal/server/library_test.go",
  "web/src/ui/guest-store.tsx",
  "web/src/game-api/desktop-store.ts",
  "web/src/game-api/desktop-library.ts",
  "web/src/game-api/registry.ts",
  "web/src/game-api/load-assets.ts",
  "web/src/game-api/resident-assets.ts",
  "web/src/game-api/resident-worker.ts",
  "internal/server/game_content.go",
  "internal/server/desktop_release.go",
  "web/src/ui/client-distribution.tsx",
  "web/src/ui/client-distribution.css",
  "web/scripts/game-load-manifest.mjs",
  "web/src/game-api/studio-frame.tsx",
  ...(await readdir(join(root, "internal/server")))
    .filter((f) => /^studio.*\.go$/.test(f))
    .map((f) => "internal/server/" + f),
  ...(
    await Promise.all(
      [
        "cmd/studio-builder",
        "internal/studio",
        "web/src/studio",
        "sdk/studio",
      ].map(async (dir) =>
        (await readdir(join(root, dir), { recursive: true }))
          .filter((f) =>
            /(?:\.(?:go|go\.in|tsx?|mjs|js|css|py|cs|swift|html)$|Dockerfile$)/.test(
              f,
            ),
          )
          .map((f) => dir + "/" + f.replaceAll("\\", "/")),
      ),
    )
  ).flat(),
  ...(await readdir(join(root, "sdk"), { recursive: true }))
    .filter((name) => !name.replaceAll("\\", "/").startsWith("studio/"))
    .filter((name) => /\.(?:mjs|ts|tsx|js)$/.test(name))
    .map((name) => "sdk/" + name),
);
const cases = JSON.parse(
  await readFile(join(root, "desktop/tests/lint-cases.json"), "utf8"),
);
const examples = cases.map(([file, source, expected]) => {
  const problems = check(file, source);
  return {
    file,
    expected,
    problems,
    passed: expected === (problems.length === 0),
  };
});
const files = [];
for (const file of inputs.sort()) {
  files.push({
    file,
    problems: check(file, await readFile(join(root, file), "utf8")),
  });
}
const failures = [
  ...files.filter((f) => f.problems.length),
  ...examples.filter((e) => !e.passed),
];
const passed = !failures.length;
await writeFile(
  join(report, "lint.json"),
  JSON.stringify({ passed, files, examples }, null, 2) + "\n",
);
console.log(
  JSON.stringify({
    passed,
    files: files.length,
    examples: examples.length,
    failures,
  }),
);
if (!passed) process.exitCode = 1;
}
