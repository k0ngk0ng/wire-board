import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, existsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../../", import.meta.url));
const games = new URL("../../games/", import.meta.url);
const output = path.join(root, ".local/_common/computer-support/verification");
const cache = path.join(output, "cache");
const require = createRequire(new URL("../package.json", import.meta.url));
const entries = readdirSync(games, { withFileTypes: true }).filter(entry => entry.isDirectory() && existsSync(new URL(`${entry.name}/web/module.tsx`, games)));
const results = [];
let server, registry;

before(async () => {
  await mkdir(cache, { recursive: true });
  server = await require("vite").createServer({
    configFile: false,
    root: path.join(root, "web"),
    publicDir: false,
    cacheDir: cache,
    esbuild: { jsx: "automatic" },
    optimizeDeps: { noDiscovery: true },
    resolve: { dedupe: ["react", "react-dom", "lucide-react", "three", "fflate"] },
    server: { middlewareMode: true, hmr: false, fs: { allow: [root] } },
  });
  registry = await server.ssrLoadModule("/src/game-api/registry.ts");
});

after(async () => {
  await server?.close();
  await writeFile(path.join(output, "result.json"), JSON.stringify({ passed: results.length === entries.length && results.every(row => row.passed), games: results }, null, 2) + "\n");
  await rm(cache, { recursive: true, force: true });
});

for (const entry of entries) {
  test(`${entry.name} declares its supported computer-seat capability`, () => {
    const row = { game: entry.name, passed: false };
    results.push(row);
    const metadata = registry.gameModule(entry.name);
    assert.equal(metadata?.id, entry.name);
    if (entry.name === "contra") {
      assert.equal(metadata.supportsBots, false);
      assert.deepEqual(metadata.playerCounts, [1, 2]);
    } else {
      assert.equal(metadata.supportsBots, true);
    }
    row.passed = true;
  });
}
