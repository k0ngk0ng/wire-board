import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join, resolve, sep } from "node:path";
import { mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const target = resolve(process.argv[2] || "");
assert.ok(target.startsWith(join(root, ".local") + sep));
const require = createRequire(join(root, "web/package.json"));
const { build } = require("esbuild");
const assetDir = join(target, "assets");
await rm(assetDir, { recursive: true, force: true });
await mkdir(assetDir, { recursive: true });
await build({
  entryPoints: [join(root, "sdk/studio/build/fluency-entry.tsx")],
  outfile: join(assetDir, "fluency-entry.js"),
  absWorkingDir: root,
  nodePaths: [join(root, "web/node_modules")],
  bundle: true,
  minify: true,
  legalComments: "none",
  format: "iife",
  platform: "browser",
  target: "es2022",
  jsx: "automatic",
  loader: { ".svg": "dataurl", ".woff2": "empty", ".woff": "empty" },
  define: {
    "process.env.NODE_ENV": '"production"',
    "import.meta.env": JSON.stringify({ PROD: true, BASE_URL: "/", VITE_CDN_ORIGIN: "" }),
  },
});
const hash = createHash("sha256");
let jsAsset = "";
let cssAsset = "";
for (const file of (await readdir(assetDir)).filter((name) => /\.(js|css)$/.test(name)).sort()) {
  const bytes = await readFile(join(assetDir, file));
  const shortHash = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
  const ext = file.endsWith(".css") ? ".css" : ".js";
  const hashedName = "fluency-entry-" + shortHash + ext;
  await rename(join(assetDir, file), join(assetDir, hashedName));
  await writeFile(join(assetDir, hashedName + ".gz"), gzipSync(bytes, { level: 9 }));
  hash.update(hashedName);
  hash.update(bytes);
  if (ext === ".js") jsAsset = hashedName;
  else cssAsset = hashedName;
}
assert.ok(jsAsset);
const identity = hash.digest("hex");
const stylesheet = cssAsset ? '<link rel="stylesheet" href="/assets/' + cssAsset + '">' : "";
await writeFile(join(target, "index.html"), '<!doctype html><html lang="zh-CN"><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="joyverse-fluency-build" content="' + identity + '"><title>Studio fluency verifier</title>' + stylesheet + '<div id="root"></div><script src="/assets/' + jsAsset + '"></script></html>');
