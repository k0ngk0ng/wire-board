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
    !/^(?:server\/[a-z][a-z0-9_]*\.go|tests\/[a-z][a-z0-9_]*_test\.go|tests\/[a-z][a-z0-9.-]*\.mjs|web\/[A-Za-z][A-Za-z0-9-]*\.(?:tsx?|css)|controls\.json|build\/local-paths-lint\.json)$/.test(
      name,
    )
  )
    issues.push("path");
  if (
    /\.local\/(?!twinbow\/)[a-z]|["']\/(?:private\/)?tmp\//.test(
      source.replace('readFile(path.join(root, ".local/business.json")', ""),
    )
  )
    issues.push("output");
  if (/\/\*|^\s*\/\//m.test(source)) issues.push("comment");
  if (name.endsWith(".json")) JSON.parse(source);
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
test("twinbow source boundaries, naming and integer comparisons", () => {
  const inputs = [];
  for (const name of readdirSync(dir, { recursive: true }).filter((n) =>
    /\.(go|tsx?|css|mjs|json)$/.test(n),
  )) {
    const source = readFileSync(new URL(name, dir), "utf8");
    assert.deepEqual(lint(name, source), [], name);
    if (name.endsWith(".go"))
      inputs.push({
        file: "games/twinbow/" + name,
        source,
        expectedPackage: name.startsWith("tests/") ? "twinbow_test" : "twinbow",
      });
  }
  for (const [name, s] of [
    ["web/bad_name.ts", ""],
    ["server/rules.css", ""],
    ["web/x.css", "/" + "* */"],
    ["tests/x.mjs", "const x = '.local" + "/oops/file'"],
    ["web/x.ts", "const wrong_name=0"],
    ["web/x.ts", "const bad=2.5 > 2"],
  ])
    assert.ok(lint(name, s).length, name);
  assert.ok(inputs.length >= 3);
  inputs.push({
    file: "games/twinbow/server/invalid.go",
    source: "package bad\nfunc bad_name(){}",
    expectedPackage: "twinbow",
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

test("twinbow catalog, controls, rules, long hands and spectators", async () => {
  const require = createRequire(
    new URL("../../../web/package.json", import.meta.url),
  );
  const { mkdirSync } = await import("node:fs");
  const cacheDir = root + ".local/twinbow/tmp/ssr";
  mkdirSync(cacheDir, { recursive: true });
  const vite = await require("vite").createServer({
    root: root + "web",
    cacheDir,
    publicDir: false,
    configFile: false,
    esbuild: { jsx: "automatic" },
    resolve: { dedupe: ["react", "react-dom", "lucide-react"] },
    optimizeDeps: { noDiscovery: true },
    server: { middlewareMode: true, hmr: false, fs: { allow: [root] } },
  });
  try {
    const { createElement } = require("react");
    const { renderToStaticMarkup } = require("react-dom/server");
    const { default: module } = await vite.ssrLoadModule(
      "/@fs/" + root + "games/twinbow/web/module.tsx",
    );
    assert.equal(module.id, "twinbow");
    assert.equal(module.name, "UNO");
    assert.equal(module.maxPlayers, 10);
    assert.equal(module.minPlayers, 2);
    assert.equal(module.supportsBots, true);
    const rules = renderToStaticMarkup(createElement(module.Rules));
    for (const key of [
      "500",
      "质疑",
      "108",
      "UNO",
      "万能",
      "加二",
      "反转",
      "跳过",
      "托管",
    ])
      assert.ok(rules.includes(key), key);
    const cards = Array.from({ length: 33 }, (_, i) => ({
      id: i + 1,
      rank: (i % 12) + 1,
      color: "red",
      playable: true,
      legal: true,
    }));
    const seats = Array.from({ length: 6 }, (_, i) => ({
      name: "玩家" + i,
      id: String(i),
    }));
    for (const you of [0, -1]) {
      const props = {
        room: {
          id: "a",
          seats,
          you,
          spectating: you === -1,
          game: { actors: [0], finished: false },
        },
        data: {
          turn: 0,
          direction: 1,
          move: 1,
          ruleset: "classic",
          top: cards[0],
          phase: "play",
          scores: [0, 0, 0, 0, 0, 0],
          round: 1,
          dealer: 0,
          uno: -1,
          canDraw: true,
          drawn: 0,
          hand: you === 0 ? cards : [],
          counts: [33, 7, 6, 4, 2, 1],
          remaining: 47,
        },
      };
      const markup = renderToStaticMarkup(createElement(module.Board, props));
      assert.equal(
        (markup.match(/data-playable=/g) || []).length,
        you === 0 ? 33 : 0,
      );
      assert.equal(markup.includes("uno-draw"), you === 0);
      assert.equal((markup.match(/data-discard-pile/g) || []).length, 1);
      assert.ok(!markup.includes("搭桥"));
      assert.ok(!markup.includes("右叠"));
    }
  } finally {
    await vite.close();
  }
});
