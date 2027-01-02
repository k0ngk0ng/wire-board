import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtempSync, readdirSync, rmSync, mkdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import ts from "../../../web/node_modules/typescript/lib/typescript.js";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const frameSource = readFileSync(new URL("../build/frame.tsx", import.meta.url), "utf8");
const studioFrameSource = readFileSync(new URL("../../../web/src/game-api/studio-frame.tsx", import.meta.url), "utf8");
const builderSource = readFileSync(new URL("../../../internal/studio/builder.go", import.meta.url), "utf8");

function loadDecoder() {
  const start = frameSource.indexOf("function decodeRuntimeProgram(");
  const end = frameSource.indexOf("const ruleReady =", start);
  assert.ok(start >= 0 && end > start, "frame.tsx must expose decodeRuntimeProgram");
  const compiled = ts.transpileModule(frameSource.slice(start, end), {
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.None },
  }).outputText;
  return runInNewContext(compiled + ";decodeRuntimeProgram;", { Uint8Array, Error, atob });
}

test("frame runtime decoder accepts zero-copy Uint8Array and base64 strings while rejecting invalid payloads", () => {
  const decode = loadDecoder();
  assert.equal(decode(null), null);
  assert.equal(decode(undefined), null);
  const direct = new Uint8Array([0, 97, 115, 109, 1, 0, 0, 0]);
  assert.equal(decode({ program: direct }), direct);
  const fromBase64 = decode({ program: Buffer.from(direct).toString("base64") });
  assert.ok(fromBase64 instanceof Uint8Array);
  assert.deepEqual([...fromBase64], [...direct]);
  for (const invalid of [
    "bad",
    {},
    { program: new Uint8Array(0) },
    { program: new Uint8Array((16 << 20) + 1) },
    { program: "" },
    { program: "AA ==\n" },
    { program: "A".repeat(22369625) },
    { program: 123 },
  ]) {
    assert.throws(() => decode(invalid), /浏览器规则内容无效/);
  }
});

test("Shell passes runtime via one-shot global without DOM JSON serialization and advertises binary handoff", () => {
  const match = builderSource.match(/boot := `([^`]+)`/);
  assert.ok(match);
  const boot = match[1];
  assert.ok(boot.includes("__studioRuntime"));
  assert.ok(boot.includes("binary:true"));
  assert.ok(!boot.includes('getElementById("runtime").textContent=JSON.stringify'));
  assert.ok(frameSource.includes("__studioRuntime"));
  assert.ok(frameSource.includes("delete "));
  assert.ok(studioFrameSource.includes("data.binary === true"));
});

test("materialize-fluency emits hashed immutable js/css assets with gzip siblings", () => {
  const parent = join(root, ".local/kakutou/latency/tmp");
  mkdirSync(parent, { recursive: true });
  const dir = mkdtempSync(join(parent, "materialize-test-"));
  try {
    const run = spawnSync("node", [join(root, "sdk/studio/materialize-fluency.mjs"), dir], {
      cwd: root,
      encoding: "utf8",
      timeout: 30000,
    });
    assert.equal(run.status, 0, run.stderr);
    const html = readFileSync(join(dir, "index.html"), "utf8");
    const assetDir = join(dir, "assets");
    const files = readdirSync(assetDir).sort();
    const js = files.find((name) => /^fluency-entry-[A-Za-z0-9_-]{8,}\.js$/.test(name));
    const css = files.find((name) => /^fluency-entry-[A-Za-z0-9_-]{8,}\.css$/.test(name));
    assert.ok(js, "expected hashed js asset in " + JSON.stringify(files));
    assert.ok(files.includes(js + ".gz"), "expected gzipped js asset");
    assert.ok(html.includes('src="/assets/' + js + '"'));
    if (css) {
      assert.ok(files.includes(css + ".gz"), "expected gzipped css asset");
      assert.ok(html.includes('href="/assets/' + css + '"'));
    } else {
      assert.ok(!html.includes("fluency-entry.css"));
    }
    assert.match(html, /name="joyverse-fluency-build" content="[a-f0-9]{64}"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
