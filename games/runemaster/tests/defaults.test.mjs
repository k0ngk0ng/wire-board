import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const require = createRequire(new URL("../../../web/package.json", import.meta.url));
const { buildSync } = require("esbuild");
const out = path.join(root, ".local/runemaster/verification/defaults");
mkdirSync(out, { recursive: true });

test("Normal and 5000 render in the real options form without replacing explicit settings", () => {
  const result = buildSync({ stdin: { contents: 'import {DEFAULT_OPTIONS,OptionsForm} from "./Options";import {renderToStaticMarkup} from "react-dom/server";export {DEFAULT_OPTIONS};export const render=(value)=>renderToStaticMarkup(<OptionsForm value={value} onChange={()=>{}} disabled={false}/>);', resolveDir: path.join(root, "games/runemaster/web"), loader: "tsx" }, nodePaths: [path.join(root, "web/node_modules")], bundle: true, platform: "node", format: "cjs", jsx: "automatic", write: false });
  const file = path.join(out, "options.cjs");
  writeFileSync(file, result.outputFiles[0].text);
  try {
    const form = require(file);
    assert.deepEqual(form.DEFAULT_OPTIONS, { difficulty: "normal", target: 5000 });
    const empty = form.render(undefined);
    assert.match(empty, /<option value="normal" selected="">Normal<\/option>/);
    assert.match(empty, /<input[^>]*value="5000"/);
    const custom = form.render({ difficulty: "easy", target: 700 });
    assert.match(custom, /<option value="easy" selected="">Easy<\/option>/);
    assert.match(custom, /<input[^>]*value="700"/);
    writeFileSync(path.join(out, "result.json"), JSON.stringify({ passed: true, defaults: form.DEFAULT_OPTIONS, custom: { difficulty: "easy", target: 700 } }, null, 2) + "\n");
  } finally {
    rmSync(file, { force: true });
  }
});
