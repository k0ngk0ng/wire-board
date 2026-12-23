import { createRequire } from "node:module";
import { mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import { pathToFileURL } from "node:url";
import { gameLoadManifest } from "../../../web/scripts/game-load-manifest.mjs";

const require = createRequire(
  new URL("../../../web/package.json", import.meta.url),
);
const { build } = await import(
  pathToFileURL(
    require
      .resolve("vite/package.json")
      .replace("package.json", "dist/node/index.js"),
  )
);
const outDir = resolve(".local/nineball/dist");
const cacheDir = resolve(".local/nineball/tmp/vite");
mkdirSync(outDir, { recursive: true });
mkdirSync(cacheDir, { recursive: true });
await build({
  root: resolve("web"),
  configFile: false,
  cacheDir,
  publicDir: resolve("games/nineball/assets/public"),
  plugins: [gameLoadManifest()],
  logLevel: "warn",
  esbuild: { jsx: "automatic" },
  define: {
    "import.meta.env.VITE_CDN_ORIGIN": JSON.stringify(""),
    "import.meta.env.PROD": "false",
  },
  resolve: {
    dedupe: ["react", "react-dom", "lucide-react", "three", "fflate"],
  },
  worker: { format: "es" },
  build: { target: "es2022", outDir, emptyOutDir: true },
});
const m = JSON.parse(
  readFileSync(resolve(outDir, "game-load-manifest.json"), "utf8"),
);
assert.ok(m.games.nineball?.length);
assert.ok(m.home.modules.every((x) => !x.includes("games/nineball/web/Board")));
const source = JSON.parse(
  readFileSync("games/nineball/assets/sources.json", "utf8"),
);
for (const entry of source.resources)
  assert.equal(m.media["/" + entry.logicalPath], entry.bytes);
console.log(
  "Nineball program and media",
  m.games.nineball.length,
  source.resources.length,
);
