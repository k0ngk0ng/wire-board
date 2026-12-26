import { execFile, spawn } from "node:child_process";
import { createRequire } from "node:module";
import { cp, mkdir, writeFile, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { promisify } from "node:util";
import { gameLoadManifest } from "../../web/scripts/game-load-manifest.mjs";

const root = fileURLToPath(new URL("../../", import.meta.url));
const work = join(root, ".local/_common/desktop-client");
const env = {
  ...process.env,
  GOTOOLCHAIN: "local",
  GOTELEMETRY: "off",
  CGO_ENABLED: "0",
  GOMODCACHE: join(root, ".local/go-mod"),
  GOCACHE: join(root, ".local/go-build"),
  GOTMPDIR: join(work, "tmp"),
  TMPDIR: join(work, "tmp"),
  HOME: join(work, "home"),
  TEST_TELEMETRY_DIR: join(work, "tmp", "telemetry"),
};
const exec = promisify(execFile);
const dist = join(work, "tmp", "site");
const testServer = join(work, "tmp", "server");
export async function prepareSite() {
  for (const folder of [
    env.HOME,
    env.TMPDIR,
    env.TEST_TELEMETRY_DIR,
    env.GOCACHE,
    env.GOMODCACHE,
    dist,
  ]) {
    await mkdir(folder, { recursive: true });
  }
  const backend = exec(
    "go",
    ["build", "-mod=readonly", "-o", testServer, "./desktop/tests/room.go"],
    { cwd: root, env },
  );
  const { build } = createRequire(join(root, "web/package.json"))("vite");
  await build({
    configFile: false,
    root: join(root, "web"),
    publicDir: join(root, "games/gomoku/assets/public"),
    cacheDir: join(work, "cache/vite"),
    logLevel: "error",
    define: {
      "import.meta.env.PROD": "false",
      "import.meta.env.VITE_CDN_ORIGIN": '""',
    },
    esbuild: { jsx: "automatic" },
    plugins: [
      gameLoadManifest(),
      {
        name: "desktop-room-probe",
        transformIndexHtml: {
          order: "post",
          handler() {
            if (process.env.JOYVERSE_LIBRARY_TEST === "1") return [];
            return [
              {
                tag: "script",
                attrs: { src: "/room-probe.js" },
                injectTo: "head-prepend",
              },
            ];
          },
        },
      },
    ],
    resolve: {
      dedupe: ["react", "react-dom", "lucide-react", "three", "fflate"],
    },
    worker: { format: "es" },
    build: {
      outDir: dist,
      emptyOutDir: true,
      target: "es2022",
      reportCompressedSize: false,
    },
  });
  for (const name of [
    "gomoku",
    "sanguosha",
    "rail",
    "carcassonne",
    "splendor",
    "catan",
  ]) {
    await cp(
      join(root, "games", name, "assets/public/game-covers"),
      join(dist, "game-covers"),
      { recursive: true },
    );
  }
  await cp(join(root, "web/public/_common"), join(dist, "_common"), {
    recursive: true,
  });
  await cp(
    join(root, "games/gomoku/assets/public/gomoku"),
    join(dist, "gomoku"),
    { recursive: true },
  );
  await cp(
    join(root, "desktop/tests/room-probe.js"),
    join(dist, "room-probe.js"),
  );
  const file = join(dist, "game-load-manifest.json");
  const manifest = JSON.parse(await readFile(file));
  if (!manifest.games.gomoku) throw Error("缺少游戏加载清单");
  await backend;
}

export async function launchSite(data) {
  await mkdir(join(data, "updates"), { recursive: true });
  await writeFile(
    join(data, "stage.json"),
    JSON.stringify({ stage: "guest", player: "乐境测试" }),
  );
  return spawn(testServer, [data, dist], {
    cwd: root,
    env,
    stdio: ["ignore", "pipe", "inherit"],
  });
}

if (process.argv.includes("--prepare")) await prepareSite();
