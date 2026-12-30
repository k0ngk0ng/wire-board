import { build } from "../../../web/node_modules/vite/dist/node/index.js";
import { cp, readFile, mkdir } from "node:fs/promises";
import { resolve, join } from "node:path";
import { gameLoadManifest } from "../../../web/scripts/game-load-manifest.mjs";
const dir = resolve(".local/_common/studio/tmp/site");
const cacheDir = resolve(".local/_common/studio/tmp/vite");
for (const p of [dir, cacheDir]) await mkdir(p, { recursive: true });
await build({
  configFile: false,
  root: resolve("web"),
  publicDir: false,
  cacheDir,
  logLevel: "error",
  define: {
    "import.meta.env.PROD": "false",
    "import.meta.env.DEV": "true",
    "import.meta.env.VITE_CDN_ORIGIN": '""',
  },
  esbuild: { jsx: "automatic" },
  plugins: [gameLoadManifest()],
  resolve: {
    dedupe: ["react", "react-dom", "lucide-react", "three", "fflate"],
  },
  worker: { format: "es" },
  build: {
    outDir: dir,
    emptyOutDir: true,
    target: "es2022",
    reportCompressedSize: false,
  },
});
const covers = JSON.parse(
  await readFile("assets/game-covers.json", "utf8"),
).games;
for (const [name, item] of Object.entries(covers)) {
  if (
    name === "starcraft" ||
    name === "pal" ||
    name === "redalert" ||
    name === "contra"
  )
    continue;
  const path = "games/" + name + "/assets/public" + item.path;
  await cp(path, join(dir, item.path));
}
if (process.env.STUDIO_PUBLICATION_FIXTURE) {
  await cp("games/starfort/assets/public/starfort", join(dir, "starfort"), {
    recursive: true,
  });
}
await cp("web/public/_common", join(dir, "_common"), { recursive: true });
console.log("Built isolated studio site");
