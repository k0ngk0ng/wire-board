import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { gameLoadManifest } from "../../../web/scripts/game-load-manifest.mjs";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const require = createRequire(new URL("../../../web/package.json", import.meta.url));
const { build } = await import(require.resolve("vite"));
const react = (await import(require.resolve("@vitejs/plugin-react"))).default;
const publicDirectory = path.join(root, ".local/runemaster/site-public");
rmSync(publicDirectory, { recursive: true, force: true });
mkdirSync(publicDirectory, { recursive: true });
cpSync(path.join(root, "web/public"), publicDirectory, { recursive: true });
cpSync(path.join(root, "games/runemaster/assets/public"), publicDirectory, { recursive: true });
mkdirSync(path.join(publicDirectory, "_common"), { recursive: true });
cpSync(path.join(root, "LICENSE"), path.join(publicDirectory, "_common/LICENSE.txt"));

await build({
  configFile: false,
  root: path.join(root, "web"),
  cacheDir: path.join(root, ".local/runemaster/vite-cache"),
  publicDir: publicDirectory,
  base: "/",
  plugins: [react(), gameLoadManifest()],
  define: {
    "import.meta.env.VITE_CDN_ORIGIN": JSON.stringify(process.env.RUNEMASTER_VERIFY_CDN_ORIGIN || ""),
    "import.meta.env.RUNEMASTER_LOCAL_VERIFICATION": JSON.stringify(true),
    "import.meta.env.PROD": JSON.stringify(false),
  },
  resolve: { dedupe: ["react", "react-dom", "lucide-react", "three", "fflate"] },
  worker: { format: "es" },
  build: {
    target: "es2022",
    outDir: path.join(root, ".local/runemaster/site"),
    emptyOutDir: true,
  },
});

if (process.env.RUNEMASTER_VERIFY_CDN_ORIGIN) {
  const origin = new URL(process.env.RUNEMASTER_VERIFY_CDN_ORIGIN);
  if (origin.protocol !== "https:" || origin.pathname !== "/" || origin.username || origin.password || origin.search || origin.hash) throw Error("Expected HTTPS verification CDN origin");
  const manifestFile = path.join(root, ".local/runemaster/site/game-load-manifest.json");
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8"));
  manifest.assetBase = `${origin.origin}/bga/`;
  writeFileSync(manifestFile, JSON.stringify(manifest));
}
