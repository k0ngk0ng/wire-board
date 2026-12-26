import { readFile, readdir, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import ts from "../../web/node_modules/typescript/lib/typescript.js";

const root = fileURLToPath(new URL("../../", import.meta.url));
const report = join(root, ".local/_common/desktop-client/reports");
await mkdir(report, { recursive: true });
const allowed =
  /^(?:desktop\/(?:src\/[a-z][a-z0-9_]*\.rs|src\/[a-z][a-z0-9-]*\.(?:js|html)|tests\/[a-z][a-z0-9_]*\.(?:go|rs)|(?:tests|scripts)\/[a-z][a-z0-9-]*\.(?:mjs|js))|web\/src\/(?:main\.tsx|ui\/(?:(?:desktop-[a-z-]+|client-distribution|web-links)\.(?:tsx|css)|launcher\.tsx|guest-store\.tsx)|game-api\/(?:desktop-[a-z-]+|registry|load-assets|resident-assets|resident-worker)\.ts)|sdk\/(?:example\/)?[a-z][a-z0-9-]*\.(?:mjs|ts)|internal\/server\/(?:game_content|desktop_release)\.go|web\/scripts\/game-load-manifest\.mjs)$/;

function check(file, source) {
  const issues = new Set();
  const add = (key) => issues.add(key);
  if (!allowed.test(file)) add("directory");
  if (
    /["'\x60]\/tmp\/|\.local\/(?!_common\/desktop-(?:client|release)\b|gomoku\/verification\/desktop-client|go-mod|go-build|business\.json)/.test(
      source,
    )
  )
    add("workspace");
  if (file.endsWith(".rs") || file.endsWith(".go")) {
    const clean = source.replace(/"(?:[^"\\]|\\.)*"/g, '""');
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
      if (/"(?:os\/exec|unsafe|plugin)"/.test(source))
        add("fixture-permission");
    }
  } else if (file.endsWith(".css")) {
    if (/\/\*|@import|!important|url\(|\.[a-z-]*[A-Z_]/.test(source))
      add("css-scope");
  } else if (file.endsWith(".html")) {
    if (/<script|<!--|\son\w+=|<iframe|javascript:/i.test(source))
      add("offline-page");
  } else {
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
        )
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
  ...(await readdir(join(root, "sdk"), { recursive: true }))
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
