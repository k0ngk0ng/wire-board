import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import { createRequire } from "node:module";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const owned = path.join(root, ".local/_common/joyverse");
const temp = path.join(owned, randomUUID());
const output = path.join(owned, "Joyverse.html");
await mkdir(temp, { recursive: true });
const require = createRequire(new URL("../package.json", import.meta.url));
const { createServer } = await import("vite");
const web = path.join(root, "web");
const preview = await createServer({
  configFile: false,
  root: web,
  cacheDir: temp,
  publicDir: false,
  esbuild: { jsx: "automatic" },
  optimizeDeps: { noDiscovery: true },
  resolve: {
    dedupe: ["react", "react-dom", "lucide-react", "three", "fflate"],
  },
  server: { middlewareMode: true, hmr: false, fs: { allow: [root] } },
});
try {
  const report = JSON.parse(
    await readFile(path.join(owned, "verification/result.json"), "utf8"),
  );
  const covers = JSON.parse(
    await readFile(path.join(root, "assets/game-covers.json"), "utf8"),
  ).games;
  assert.ok(
    report.passed && report.catalog?.length === Object.keys(covers).length,
    "Run the Joyverse browser acceptance first",
  );
  const { gameModule } = await preview.ssrLoadModule(
    "/src/game-api/registry.ts",
  );
  const entries = [];
  for (const id of report.catalog) {
    const {
      name,
      description,
      category,
      minPlayers,
      maxPlayers,
      playerCounts,
      supportsBots,
      realtime,
      requiresFullTable,
    } = gameModule(id);
    const file = covers[id].path;
    const image = await readFile(
      path.join(root, "games", id, "assets/public", file),
    );
    entries.push({
      id,
      name,
      description,
      category,
      minPlayers,
      maxPlayers,
      playerCounts,
      supportsBots,
      realtime,
      requiresFullTable,
      image:
        "data:image/" +
        (file.endsWith("webp") ? "webp" : "png") +
        ";base64," +
        image.toString("base64"),
    });
  }
  const boards = await Promise.all(
    [1440, 320].map(
      async (width) =>
        "data:image/png;base64," +
        (
          await readFile(
            path.join(owned, "verification", width + "-fullscreen.png"),
          )
        ).toString("base64"),
    ),
  );
  const built = await require("esbuild").build({
    absWorkingDir: web,
    entryPoints: ["prototype/joyverse.tsx"],
    outfile: path.join(temp, "joyverse.js"),
    nodePaths: [path.join(web, "node_modules")],
    loader: { ".svg": "dataurl" },
    platform: "browser",
    format: "iife",
    target: "es2022",
    bundle: true,
    write: false,
    minify: true,
    legalComments: "none",
    jsx: "automatic",
    define: {
      "process.env.NODE_ENV": '"production"',
      "import.meta.env.PROD": "false",
      "import.meta.env.DEV": "false",
      "import.meta.env.VITE_CDN_ORIGIN": '""',
      demoGames: JSON.stringify(report.catalog),
      demoBoards: JSON.stringify(boards),
    },
    plugins: [
      {
        name: "offline-joyverse",
        setup(build) {
          build.onLoad({ filter: /\/game-api\/registry\.ts$/ }, () => ({
            loader: "js",
            contents: `
        import {createElement} from "react";
        const entries=${JSON.stringify(entries)};
        const modules=new Map(entries.map(({image,...game})=>[game.id,{...game,Cover:()=>createElement("img",{alt:"",src:image,width:480,height:285,style:{display:"block",width:"100%",height:"100%",objectFit:"cover"}})}]));
        export const gameModule=id=>modules.get(id);
        export const gameName=id=>modules.get(id)?.name??id;
        export const isIndependentGame=()=>true;
        export const useGameRegistry=()=>0;
        export const gameLoaded=()=>true;
        export const loadGame=async id=>gameModule(id);
      `,
          }));
          build.onLoad({ filter: /\/game-api\/load-assets\.ts$/ }, () => ({
            loader: "js",
            contents: `
        export const programAvailable=async()=>true;
        export async function downloadProgram(kind,repair,signal,progress){
          for(let n=0;n<=10;n++){
            signal.throwIfAborted();
            progress(n*1048576,10485760);
            await new Promise(done=>setTimeout(done,85));
          }
          return {bytes:10485760,entry:"",build:"demo",files:[]};
        }
      `,
          }));
          build.onLoad({ filter: /\.css$/ }, async (args) => ({
            loader: "css",
            contents: (await readFile(args.path, "utf8")).replace(
              /url\\?\(\s*["']?\/(?!\/)[^)]*\)/g,
              "none",
            ),
          }));
        },
      },
    ],
  });
  const outputText = (extension) =>
    built.outputFiles.find((file) => file.path.endsWith(extension)).text;
  const js = outputText(".js").replace(/<\/script/gi, "<\\/script");
  const css = outputText(".css");
  const html = `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; connect-src 'none'; font-src data:; form-action 'none'; base-uri 'none'"><title>Joyverse · 乐境 · 离线原型</title><style>${css}</style></head><body><div id="root"></div><script>${js}</script></body></html>`;
  await writeFile(output, html);
  console.log(output, Buffer.byteLength(html));
} finally {
  await preview.close();
  await rm(temp, { recursive: true, force: true });
}

if (process.argv.includes("--serve")) {
  const html = await readFile(output);
  const site = createHttpServer((request, response) => {
    if (
      !["/", "/Joyverse.html"].includes(request.url) ||
      !["GET", "HEAD"].includes(request.method)
    ) {
      response.writeHead(404).end();
      return;
    }
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Length": html.byteLength,
      "X-Content-Type-Options": "nosniff",
    });
    response.end(request.method === "HEAD" ? undefined : html);
  });
  site.listen(Number(process.env.JOYVERSE_HTML_PORT ?? 0), "127.0.0.1", () =>
    console.log("http://127.0.0.1:" + site.address().port + "/"),
  );
}
