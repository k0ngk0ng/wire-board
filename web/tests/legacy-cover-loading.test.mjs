import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { join, relative, resolve } from "node:path";
import { Writable } from "node:stream";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";
import { inspectSources } from "../scripts/platform-source-lint.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const require = createRequire(new URL("../package.json", import.meta.url));
const { createElement } = require("react");
const { renderToPipeableStream } = require("react-dom/server");
const output = join(
  root,
  ".local/kakutou/latency/evidence/legacy-cover-loading",
);
const originalDrawingHashes = {
  sanguosha: "b61e464139a225e65496c3ca069d1df1226f4a529b112b09d89a26e3789c6224",
  carcassonne:
    "7c35cbaecf7d78b1101e6027f027749e5565c22fa93fe3a80d8032074e875389",
  catan: "048d09e5b2ada161bdffa7be4de6f62bd4a92efbbf8fa22498f5c599b9826969",
  splendor: "1549043aa91d093b95645736d3fffd839b78a4100af99e320e27280b2fd1a96a",
  rail: "d6e496079da4a82637d198f7e5e6b88c8b5298232e053a5bbeccb86378de6085",
};

async function fixture(registered) {
  await mkdir(output, { recursive: true });
  const temporary = await mkdtemp(join(output, "case-"));
  try {
    const result = await build({
      absWorkingDir: root,
      entryPoints: [join(root, "web/src/legacy/cover.tsx")],
      outdir: temporary,
      outExtension: { ".js": ".mjs" },
      bundle: true,
      nodePaths: [join(root, "web/node_modules")],
      splitting: true,
      platform: "node",
      format: "esm",
      jsx: "automatic",
      metafile: true,
      define: { "process.env.NODE_ENV": '"production"' },
      logLevel: "silent",
      plugins: [
        {
          name: "catalog-fixture",
          setup(builder) {
            builder.onResolve({ filter: /game-api\/catalog-cover$/ }, () => ({
              path: "catalog",
              namespace: "catalog",
            }));
            builder.onLoad({ filter: /.*/, namespace: "catalog" }, () => ({
              contents: `import {createElement} from "react";export function catalogCover(kind){return ${registered ? 'kind === "catan"' : "false"} ? function Cover(){return createElement("img",{src:"/registered.png",width:480,height:285})} : undefined}`,
              resolveDir: join(root, "web"),
            }));
          },
        },
      ],
    });
    const files = result.metafile.outputs;
    const entry = Object.keys(files).find((name) =>
      files[name].entryPoint?.endsWith("web/src/legacy/cover.tsx"),
    );
    assert.ok(entry);
    const initial = new Set();
    const visit = (name) => {
      if (initial.has(name)) return;
      initial.add(name);
      for (const imported of files[name]?.imports ?? [])
        if (imported.kind !== "dynamic-import" && !imported.external)
          visit(imported.path);
    };
    visit(entry);
    const inputs = [
      ...new Set(
        [...initial].flatMap((name) => Object.keys(files[name]?.inputs ?? {})),
      ),
    ];
    const module = await import(pathToFileURL(resolve(root, entry)));
    return { temporary, module, inputs, files };
  } catch (error) {
    await rm(temporary, { recursive: true, force: true });
    throw error;
  }
}

async function render(component, props) {
  return new Promise((resolveMarkup, reject) => {
    let markup = "";
    const destination = new Writable({
      write(chunk, encoding, next) {
        markup += chunk.toString();
        next();
      },
    });
    destination.on("finish", () => resolveMarkup(markup));
    destination.on("error", reject);
    const stream = renderToPipeableStream(createElement(component, props), {
      onAllReady() {
        stream.pipe(destination);
      },
      onError: reject,
    });
  });
}

test("registered legacy covers exclude fallback drawings from their initial program graph", async () => {
  const item = await fixture(true);
  try {
    const markup = await render(item.module.LegacyCover, {
      kind: "catan",
      mini: true,
    });
    assert.match(markup, /cover catan mini/);
    assert.match(markup, /src="\/registered.png"/);
    assert.match(markup, /width="480" height="285"/);
    assert.ok(!markup.includes("<svg"));
    assert.ok(
      !item.inputs.some((name) =>
        name.endsWith("games/sanguosha/web/Cover.tsx"),
      ),
      "unused legacy drawing entered the initial cover graph",
    );
    assert.ok(
      !item.inputs.some((name) =>
        name.endsWith("games/splendor/web/colors.ts"),
      ),
      "unused fallback palette entered the initial cover graph",
    );
    await writeFile(
      join(output, "initial-graph.json"),
      JSON.stringify(
        {
          passed: true,
          inputs: item.inputs,
          files: Object.keys(item.files).map((name) =>
            relative(item.temporary, resolve(root, name)),
          ),
        },
        null,
        2,
      ) + "\n",
    );
  } finally {
    await rm(item.temporary, { recursive: true, force: true });
  }
});

test("missing published covers retain all legacy drawings after the deferred module resolves", async () => {
  const item = await fixture(false);
  try {
    const results = [];
    for (const kind of [
      "sanguosha",
      "carcassonne",
      "catan",
      "splendor",
      "rail",
    ]) {
      const markup = (
        await render(item.module.LegacyCover, { kind, mini: true })
      ).replace(/<!--(?:\$|\/\$)-->/g, "");
      assert.ok(markup.includes(`cover ${kind} mini`), kind);
      assert.ok(markup.includes("<svg"), kind);
      assert.ok(markup.includes('aria-hidden="true"'), kind);
      assert.ok(!markup.includes("<img"), kind);
      const sha256 = createHash("sha256").update(markup).digest("hex");
      assert.equal(sha256, originalDrawingHashes[kind], kind);
      results.push({ kind, sha256, bytes: Buffer.byteLength(markup) });
    }
    await writeFile(
      join(output, "fallback-render.json"),
      JSON.stringify({ passed: true, results }, null, 2) + "\n",
    );
  } finally {
    await rm(item.temporary, { recursive: true, force: true });
  }
});

test("lazy cover source lint permits only the extracted existing art dependencies", () => {
  const file = "web/src/legacy/cover-fallback.tsx";
  const rows = inspectSources([
    {
      file,
      language: "typescript",
      source:
        'import { SanguoshaCover } from "../../../games/sanguosha/web/Cover"; const coverReady = true;',
    },
    {
      file,
      language: "typescript",
      source:
        'import { gemColors } from "../../../games/splendor/web/colors"; const coverReady = true;',
    },
    {
      file,
      language: "typescript",
      source:
        'import { Board } from "../../../games/sanguosha/web/module"; const coverReady = true;',
    },
    { file, language: "typescript", source: "const cover_ready = true;" },
    {
      file,
      language: "typescript",
      source: ["/", "/ forbidden", "\nconst coverReady = true;"].join(""),
    },
  ]);
  assert.deepEqual(
    rows.map((row) => row.issues),
    [[], [], ["no-cross-game-import"], ["camel-case-binding"], ["no-comments"]],
  );
});
