import assert from "node:assert/strict";
import test from "node:test";
import { inspectCSSSource, inspectGoBatch, inspectJSONSource, inspectPythonBatch, inspectScriptLexical, inspectScriptSource, inspectSourcePath, runLint } from "../build/lint.mjs";

test("script rules accept integer input and reject comments, names, fractional business numbers, private audio, payloads and output escapes", () => {
  const clean = "export function chooseCell(x: number, edge: number): number { return x < edge ? 1 : 0; }\n";
  const payload = "data:" + "audio/wav;base64,UklGRiQAAABXQVZFZm10IBAAAAABAAEA";
  const foreign = ".local/" + "other/result";
  const dirty = `// forbidden\nconst bad_name: any = 1.5 + Math.random();\nconst voice = new AudioContext();\nconst output = '${foreign}';\nconst body = '${payload}';\n`;
  for (const inspect of [inspectScriptSource, inspectScriptLexical]) {
    assert.deepEqual(inspect("games/runemaster/web/input.ts", clean, "typescript"), []);
    const issues = inspect("games/runemaster/web/input.ts", dirty, "typescript");
    for (const expected of ["no-comments", "camel-case-binding", "no-any", "integer-business-number", "platform-audio-only", "local-output-directory", "no-embedded-media"]) {
      assert.ok(issues.includes(expected), `${expected} missing in ${JSON.stringify(issues)}`);
    }
  }
});

test("rendering floats remain allowed while raw pointer threshold comparisons require quantization", () => {
  assert.deepEqual(inspectScriptSource("games/runemaster/web/Board.tsx", "export const scale = 0.75;\n", "typescript"), []);
  const raw = "export function hit(event: PointerEvent, edge: number) { return event.clientX < edge; }\n";
  const quantized = "export function hit(event: PointerEvent, edge: number) { const x = Math.round(event.clientX); return x < edge; }\n";
  assert.ok(inspectScriptSource("games/runemaster/web/input.ts", raw, "typescript").includes("quantized-input-comparison"));
  assert.deepEqual(inspectScriptSource("games/runemaster/web/input.ts", quantized, "typescript"), []);
});

test("imports and code evaluation cannot bypass the game boundary", () => {
  for (const inspect of [inspectScriptSource, inspectScriptLexical]) {
    assert.ok(inspect("games/runemaster/web/media.ts", "import { value } from '../../pairs/web/media';\n", "typescript").includes("no-cross-game-import"));
    assert.ok(inspect("games/runemaster/web/media.ts", "import { value } from '../../../web/src/legacy/room';\n", "typescript").includes("no-legacy-import"));
    assert.ok(inspect("games/runemaster/web/media.ts", "const compute = new Function('return 1');\n", "typescript").includes("no-dynamic-evaluation"));
    assert.ok(inspect("games/runemaster/web/media.ts", "const game = import('../../pairs/web/media');\n", "typescript").includes("no-cross-game-import"));
  }
});

test("native audio elements are reserved for the shared audio port", () => {
  assert.ok(inspectScriptSource("games/runemaster/web/Board.tsx", "export const voice = <audio src='/sound.flac' />;\n", "typescript").includes("platform-audio-only"));
  assert.ok(inspectScriptSource("games/runemaster/web/media.ts", "const voice = document.createElement('audio');\n", "typescript").includes("platform-audio-only"));
});

test("temporary output restrictions also cover authored browser tests", () => {
  const foreign = ".local/" + "other/verification";
  for (const inspect of [inspectScriptSource, inspectScriptLexical]) {
    assert.deepEqual(inspect("games/runemaster/tests/browser-e2e.mjs", "const output = '.local/runemaster/verification';\n", "javascript"), []);
    assert.ok(inspect("games/runemaster/tests/browser-e2e.mjs", `const output = '${foreign}';\n`, "javascript").includes("local-output-directory"));
    assert.ok(inspect("games/runemaster/tests/browser-e2e.mjs", "const output = '/tmp/runemaster';\n", "javascript").includes("workspace-output-directory"));
  }
});

test("Go rules reject comments, bad bindings, business floats, output escapes and cross-game imports", () => {
  const foreign = ".local/" + "other/result";
  const [clean, dirty, testEscape] = inspectGoBatch([
    { file: "games/runemaster/server/state.go", source: "package runemaster\n\nfunc Step(spirit int) int { return spirit - 1 }\n" },
    { file: "games/runemaster/server/bad.go", source: `package wrong\nimport other "github.com/k0ngk0ng/wire-board/games/pairs/server"\n// forbidden\nfunc bad_fn(spirit float64) float64 { return spirit + 0.5 }\nvar output = "${foreign}"\n` },
    { file: "games/runemaster/tests/output_test.go", source: "package runemaster_test\nvar output = \"/tmp/runemaster\"\n" },
  ]);
  assert.deepEqual(clean, []);
  for (const expected of ["package-directory", "no-comments", "camel-case-binding", "integer-business-number", "local-output-directory", "no-cross-game-import"]) {
    assert.ok(dirty.includes(expected), `${expected} missing in ${JSON.stringify(dirty)}`);
  }
  assert.ok(testEscape.includes("workspace-output-directory"));
});

test("CSS and JSON rules reject comments, invalid property names and prototype keys", () => {
  assert.deepEqual(inspectCSSSource(".rm-hud { --rm-accent: #ffcf73; }\n"), []);
  assert.ok(inspectCSSSource("/* forbidden */\n.rm-hud { --badName: #fff; }\n").includes("no-comments"));
  assert.ok(inspectCSSSource(".rm-hud { --badName: #fff; }\n").includes("kebab-case-css"));
  assert.ok(inspectCSSSource(".badName { color: #fff; }\n").includes("kebab-case-css"));
  assert.deepEqual(inspectJSONSource('{"scope":"runemaster"}'), []);
  assert.ok(inspectJSONSource('{"__proto__":1}').includes("prototype-key"));
});

test("source path rules reject unsupported directories and filenames", () => {
  assert.deepEqual(inspectSourcePath("games/runemaster/web/Board.tsx"), []);
  assert.deepEqual(inspectSourcePath("games/runemaster/tests/module_e2e_test.go"), []);
  assert.deepEqual(inspectSourcePath("games/runemaster/build/prepare_media.py"), []);
  assert.deepEqual(inspectSourcePath("games/runemaster/build/requirements.txt"), []);
  assert.ok(inspectSourcePath("games/runemaster/build/unknown.txt").includes("source-filename"));
  assert.ok(inspectSourcePath("games/runemaster/misc/state.ts").includes("source-directory"));
  assert.ok(inspectSourcePath("games/runemaster/web/bad_name.ts").includes("source-filename"));
  assert.ok(inspectSourcePath("games/pairs/web/Board.tsx").includes("source-directory"));
});

test("Python media lint accepts display fractions and snake_case while rejecting comments, dynamic evaluation, randomness and output escapes", () => {
  const foreign = ".local/" + "other/verification";
  const [clean, dirty, unsafe] = inspectPythonBatch([
    { file: "games/runemaster/build/prepare_media.py", source: "from pathlib import Path\nSCALE = 0.75\ndef crop_stone(source_path):\n    output_path = Path('.local/runemaster/verification')\n    output_path.mkdir(parents=True, exist_ok=True)\n    return source_path\n" },
    { file: "games/runemaster/build/prepare_media.py", source: `import pickle\nimport random\n# forbidden\ndef badName(sourcePath):\n    output_path = '${foreign}'\n    return eval(sourcePath)\n` },
    { file: "games/runemaster/tests/test_media.py", source: "from pathlib import Path\nPath('/tmp/runemaster').write_text('unsafe')\n" },
  ]);
  assert.deepEqual(clean, []);
  for (const expected of ["no-comments", "snake-case-binding", "no-dynamic-evaluation", "no-pickle", "no-business-random", "local-output-directory"]) {
    assert.ok(dirty.includes(expected), `${expected} missing in ${JSON.stringify(dirty)}`);
  }
  assert.ok(unsafe.includes("workspace-output-directory"));
});

test("Python temporary directories require an explicit game-local parent", () => {
  const [clean, dirty] = inspectPythonBatch([
    { file: "games/runemaster/tests/test_media.py", source: "import tempfile\ndef temporary_output():\n    return tempfile.TemporaryDirectory(dir='.local/runemaster/tmp')\n" },
    { file: "games/runemaster/tests/test_media.py", source: "import tempfile\ndef temporary_output():\n    return tempfile.TemporaryDirectory()\n" },
  ]);
  assert.deepEqual(clean, []);
  assert.ok(dirty.includes("workspace-output-directory"));
});

test("Python absolute output paths are allowed inside this workspace while outside reads stay read-only", () => {
  const inside = new URL("../../../.local/runemaster/verification/output.txt", import.meta.url).pathname;
  const [output, input] = inspectPythonBatch([
    { file: "games/runemaster/build/prepare_media.py", source: `from pathlib import Path\nPath('${inside}').write_text('inside')\n` },
    { file: "games/runemaster/build/prepare_media.py", source: "from pathlib import Path\nsource_text = Path('/tmp/source.txt').read_text()\n" },
  ]);
  assert.deepEqual(output, []);
  assert.deepEqual(input, []);
});

test("Python output checks inspect Path.open modes and copy destinations", () => {
  const [unsafe, copy] = inspectPythonBatch([
    { file: "games/runemaster/tests/test_media.py", source: "from pathlib import Path\nPath('/tmp/output.txt').open('w')\n" },
    { file: "games/runemaster/build/prepare_media.py", source: "import shutil\nshutil.copyfile('/tmp/source.png', '.local/runemaster/output.png')\n" },
  ]);
  assert.ok(unsafe.includes("workspace-output-directory"));
  assert.deepEqual(copy, []);
});

test("game lint records its bounded scope and passes all current authored sources", () => {
  const report = runLint();
  assert.match(report.scope, /games\/runemaster/);
  assert.match(report.scope, /not a whole-repository/);
  assert.equal(report.passed, true, JSON.stringify(report.findings, null, 2));
  const lexical = runLint({ lexicalOnly: true });
  assert.equal(lexical.passed, true, JSON.stringify(lexical.findings, null, 2));
});
