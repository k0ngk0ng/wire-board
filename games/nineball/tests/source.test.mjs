import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { inspectNumericComparisons } from "../../../web/scripts/numeric-comparisons.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const dir = new URL("../", import.meta.url);
const ts = createRequire(new URL("../../../web/package.json", import.meta.url))(
  "typescript",
);
function lint(name, source) {
  const issues = [];
  if (
    !/^(?:server\/[a-z][a-z0-9_]*\.go|tests\/[a-z][a-z0-9_]*_test\.go|tests\/[a-z][a-z0-9.-]*\.mjs|web\/[A-Za-z][A-Za-z0-9-]*\.(?:tsx?|css)|assets\/(?:design-manifest|sources)\.json|controls\.json|build\/local-paths-lint\.json)$/.test(
      name,
    )
  )
    issues.push("path");
  if (/\.local\/(?!nineball\/)[a-z]|["']\/(?:private\/)?tmp\//.test(source))
    issues.push("output");
  if (/\/\*|^\s*\/\//m.test(source)) issues.push("comment");
  if (name.endsWith(".json")) JSON.parse(source);
  if (name.endsWith(".css")) {
    for (const rule of source.matchAll(/(?:^|[{}])\s*([^{}@]+)\s*\{/g)) {
      if (!rule[1].includes(".nineball-")) issues.push("style-scope");
    }
  }
  if (/\.(?:tsx?|mjs)$/.test(name)) {
    const file = ts.createSourceFile(
      name,
      source,
      ts.ScriptTarget.Latest,
      true,
    );
    function visit(node) {
      if (
        ts.isIdentifier(node) &&
        /^[a-zA-Z]+_/.test(node.text) &&
        !/^[_A-Z0-9]+$/.test(node.text)
      )
        issues.push("name");
      if (
        ts.isCallExpression(node) &&
        ["eval", "fetch"].includes(node.expression.getText(file))
      )
        issues.push("unsafe call");
      ts.forEachChild(node, visit);
    }
    visit(file);
    if (name.startsWith("web/"))
      inspectNumericComparisons(file, (rule, node) =>
        issues.push(rule + " " + node.getText(file)),
      );
  }
  return issues;
}
test("nineball source boundaries, naming and integer comparisons", () => {
  const inputs = [];
  for (const name of readdirSync(dir, { recursive: true }).filter((n) =>
    /\.(go|tsx?|css|mjs|json)$/.test(n),
  )) {
    const source = readFileSync(new URL(name, dir), "utf8");
    assert.deepEqual(lint(name, source), [], name);
    if (name.endsWith(".go"))
      inputs.push({
        file: "games/nineball/" + name,
        source,
        expectedPackage: name.startsWith("tests/")
          ? "nineball_test"
          : "nineball",
      });
  }
  for (const [name, s] of [
    ["web/bad_name.ts", ""],
    ["web/bad.css", "body {color:red}"],
    ["server/rules.css", ""],
    ["web/x.css", "/" + "* */"],
    ["tests/x.mjs", "const x = '.local" + "/oops/file'"],
    ["web/x.ts", "const wrong_name=0"],
    ["web/x.ts", "const bad=2.5 > 2"],
  ])
    assert.ok(lint(name, s).length, name);
  assert.ok(inputs.length >= 3);
  inputs.push({
    file: "games/nineball/server/invalid.go",
    source: "package bad\nfunc bad_name(){}",
    expectedPackage: "nineball",
  });
  const result = JSON.parse(
    execFileSync("go", ["run", "games/cs16/build/lint_go.go"], {
      cwd: root,
      input: JSON.stringify(inputs),
    }),
  );
  assert.ok(result.pop().length);
  result.forEach((issues, index) =>
    assert.deepEqual(issues, [], inputs[index].file),
  );
});
