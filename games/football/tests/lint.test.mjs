import assert from "node:assert/strict";
import test from "node:test";
import { inspectCSSSource, inspectGoBatch, inspectJSONSource, inspectScriptLexical, inspectScriptSource, runLint } from "../build/lint.mjs";

test("football script lint accepts clean business typescript and rejects violations", () => {
  const clean = "export function stepSpeed(v: number, target: number): number { return v < target ? v + 18 : target; }\n";
  const embedded = "data:" + "audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEA";
  const dirty = `// forbidden comment\nconst bad_name: any = 1.5 + Math.random();\nconst a = new AudioContext();\nconst b = '.local/other/out';\nconst c = '${embedded}';\n`;
  for (const inspect of [inspectScriptSource, inspectScriptLexical]) {
    assert.deepEqual(inspect("games/football/web/prediction.ts", clean, "typescript"), []);
    const bad = inspect("games/football/web/prediction.ts", dirty, "typescript");
    for (const expected of ["no-comments", "camel-case-binding", "no-any", "integer-business-number", "platform-audio-only", "local-output-directory", "no-embedded-media"]) {
      assert.ok(bad.includes(expected), `expected ${expected} in ${JSON.stringify(bad)}`);
    }
  }
});

test("football go lint accepts clean integer go and rejects comments and floats", () => {
  const [good, bad] = inspectGoBatch([
    { file: "games/football/engine/state.go", source: "package engine\n\nfunc Step(x int) int {\n\treturn x + 18\n}\n" },
    { file: "games/football/engine/bad.go", source: "package wrong\n\n// comment\nfunc bad_fn(x float64) float64 {\n\treturn x + 0.5\n}\n" },
  ]);
  assert.deepEqual(good, []);
  for (const expected of ["package-directory", "no-comments", "camel-case-binding", "integer-business-number"]) {
    assert.ok(bad.includes(expected), `expected ${expected} in ${JSON.stringify(bad)}`);
  }
});

test("football css and json lint validate conventions", () => {
  assert.deepEqual(inspectCSSSource(".fb-hud { --fb-accent: #53b9e4; }\n"), []);
  assert.ok(inspectCSSSource("/* comment */\n.fb-hud { --badVar: #fff; }\n").includes("no-comments"));
  assert.ok(inspectCSSSource(".fb-hud { --badVar: #fff; }\n").includes("kebab-case-css"));
  assert.deepEqual(inspectJSONSource('{"ok": true}'), []);
  assert.ok(inspectJSONSource('{"__proto__": 1}').includes("prototype-key"));
});

test("football workspace lint passes on current files", () => {
  const report = runLint();
  assert.equal(report.passed, true, JSON.stringify(report.findings, null, 2));
  const lexicalReport = runLint({ lexicalOnly: true });
  assert.equal(lexicalReport.passed, true, JSON.stringify(lexicalReport.findings, null, 2));
});
