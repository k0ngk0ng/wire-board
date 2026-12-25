import { build } from "../../../web/node_modules/vite/dist/node/index.js";
import react from "../../../web/node_modules/@vitejs/plugin-react/dist/index.js";
import { gameLoadManifest } from "../../../web/scripts/game-load-manifest.mjs";
import { resolve } from "node:path";
import { mkdirSync } from "node:fs";
const base = resolve(".local/dune2");
for (const dir of [base, resolve(base, "web"), resolve(base, "cache/vite")])
  mkdirSync(dir, { recursive: true });
await build({
  root: resolve("web"),
  configFile: false,
  define: {
    "import.meta.env.PROD": "false",
    "import.meta.env.VITE_CDN_ORIGIN": '""',
  },
  cacheDir: resolve(base, "cache/vite"),
  publicDir: resolve("games/dune2/assets/public"),
  plugins: [react(), gameLoadManifest()],
  worker: { format: "es" },
  resolve: {
    dedupe: ["react", "react-dom", "lucide-react", "three", "fflate"],
  },
  build: {
    target: "es2022",
    outDir: resolve(base, "web"),
    emptyOutDir: true,
    reportCompressedSize: false,
  },
  logLevel: "warn",
});
