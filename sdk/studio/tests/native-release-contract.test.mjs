import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "../../../web/node_modules/typescript/lib/typescript.js";

const root = resolve(fileURLToPath(new URL("../../../", import.meta.url)));
const file = "sdk/studio/tests/native-release.mjs";
const source = readFileSync(join(root, file), "utf8");
const required = ["desktop", "desktop-stage", "workbench", "desktop-matrix"];
const artifacts = [
  "desktop.json",
  "workbench.json",
  "matrix.json",
  "stage.json",
  "realtime.json",
  "turn.png",
  "realtime.png",
  "stage-failure.json",
];
function accepted(text) {
  const tree = ts.createSourceFile(
    file,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.JS,
  );
  const calls = [];
  let archived = false;
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "test" &&
      ts.isStringLiteral(node.arguments[0]) &&
      required.includes(node.arguments[0].text)
    ) {
      calls.push([
        node.arguments[0].text,
        node.arguments[1]?.getText(tree),
        node.arguments[2]?.getText(tree),
      ]);
    }
    if (
      ts.isForOfStatement(node) &&
      ts.isArrayLiteralExpression(node.expression)
    ) {
      const values = node.expression.elements
        .filter(ts.isStringLiteral)
        .map((node) => node.text);
      if (
        artifacts.every((name) => values.includes(name)) &&
        /copyFile\(join\(stable, item\), join\(archiveProof, item\)\)/.test(
          node.statement.getText(tree),
        )
      )
        archived = true;
    }
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return (
    tree.parseDiagnostics.length === 0 &&
    JSON.stringify(calls) ===
      JSON.stringify(required.map((name) => [name, "app.core", "stable"])) &&
    archived
  );
}
assert.ok(
  accepted(source),
  "native release must run the original core and bundled stage and retain their full results",
);
for (const changed of [
  source.replace('await test("desktop-stage", app.core, stable);', ""),
  source.replace(
    'test("desktop-stage", app.core, stable)',
    'test("desktop-stage", "repo-core", stable)',
  ),
  source.replace('"realtime.png",', ""),
  source.replace('"stage-failure.json",', ""),
])
  assert.equal(accepted(changed), false);
const task =
  process.env.KAKUTOU_LATENCY_ROOT ?? join(root, ".local/kakutou/latency");
mkdirSync(join(task, "evidence/native-protocol"), { recursive: true });
const result = {
  passed: true,
  source: createHash("sha256").update(source).digest("hex"),
  required,
  artifacts,
  examples: 5,
};
writeFileSync(
  join(task, "evidence/native-protocol/native-release-contract.json"),
  JSON.stringify(result, null, 2) + "\n",
);
process.stdout.write(JSON.stringify(result) + "\n");
