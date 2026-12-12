import { readFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";
import { createServer } from "node:http";
import { isIP } from "node:net";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { createRequire } from "node:module";
import { movementHost } from "./movement-host.mjs";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const require = createRequire(path.join(root, "web/package.json"));
const { build } = require("esbuild");
export async function serveDota(host, port, stepsPerPulse = 1) {
  const compiled = await build({
    entryPoints: [path.join(root, "games/dota/web/client.mjs")],
    bundle: true,
    minify: true,
    write: false,
    format: "esm",
    platform: "browser",
    target: "chrome110",
    nodePaths: [path.join(root, "web/node_modules")],
  });
  const code = compiled.outputFiles[0].contents;
  const directory = path.join(root, ".local/dota/assets");
  const files = new Map([
    [
      "/",
      [
        path.join(root, "games/dota/web/index.html"),
        "text/html; charset=utf-8",
      ],
    ],
    ["/style.css", [path.join(root, "games/dota/web/style.css"), "text/css"]],
    [
      "/manifest.json",
      [path.join(directory, "manifest.json"), "application/json"],
    ],
    ["/combat.json", [path.join(directory, "combat.json"), "application/json"]],
    ["/scene.json", [path.join(directory, "scene.json"), "application/json"]],
    [
      "/scene.w3x",
      [path.join(directory, "scene.w3x"), "application/octet-stream"],
    ],
  ]);
  const inputs = new Map(
    await Promise.all(
      [...files].map(async ([name, [file, type]]) => [
        name,
        { body: await readFile(file), type },
      ]),
    ),
  );
  inputs.set("/client.js", { body: code, type: "text/javascript" });
  const page=inputs.get("/");
  page.body=Buffer.from(page.body.toString().replace("<body>",'<body data-dota-standalone>'));
  inputs.set("/loading-screen.jpg",{body:await readFile(path.join(directory,"loading-screen.jpg")),type:"image/jpeg"});
  for (const item of inputs.values())
    if (item.type !== "application/octet-stream"&&item.type!=="image/jpeg")
      item.gzip = gzipSync(item.body);
  const manifest = JSON.parse(inputs.get("/manifest.json").body);
  const objects = new Set(Object.values(manifest.assets).map((a) => a.file));
  const server = createServer(async (request, response) => {
    try {
      if (request.method !== "GET" && request.method !== "HEAD") {
        response.writeHead(405);
        response.end();
        return;
      }
      const url = new URL(request.url, "http://127.0.0.1");
      const item = inputs.get(url.pathname);
      if (item) {
        const zipped =
          item.gzip &&
          /\bgzip\b/.test(request.headers["accept-encoding"] ?? "");
        const data = zipped ? item.gzip : item.body;
        response.writeHead(200, {
          "Content-Type": item.type,
          "Content-Length": data.length,
          "Cache-Control": "no-cache",
          Vary: "Accept-Encoding",
          "X-Content-Type-Options": "nosniff",
          ...(zipped ? { "Content-Encoding": "gzip" } : {}),
        });
        response.end(request.method === "HEAD" ? undefined : data);
        return;
      }
      const file = url.pathname.slice("/objects/".length);
      if (url.pathname.startsWith("/objects/") && objects.has(file)) {
        const body = await readFile(path.join(directory, file));
        response.writeHead(200, {
          "Content-Type": "application/octet-stream",
          "Content-Length": body.length,
          "Cache-Control": "public, max-age=31536000, immutable",
          "X-Content-Type-Options": "nosniff",
        });
        response.end(request.method === "HEAD" ? undefined : body);
        return;
      }
      response.writeHead(404);
      response.end();
    } catch {
      response.writeHead(404);
      response.end();
    }
  });
  await movementHost(
    server,
    pathToFileURL(directory + path.sep),
    require("ws").WebSocketServer,
    stepsPerPulse,
    manifest,
    inputs.get("/combat.json").body,
  );
  const address = isIP(host) === 6 ? "[" + host + "]" : host;
  server.listen(port, host, () =>
    console.log("http://" + address + ":" + server.address().port),
  );
  return server;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const index = process.argv.indexOf("--port");
  const port = index < 0 ? 43929 : Number(process.argv[index + 1]);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535)
    throw Error("端口无效");
  const hostIndex = process.argv.indexOf("--host");
  const host = hostIndex < 0 ? "127.0.0.1" : process.argv[hostIndex + 1];
  if (!host || !isIP(host)) throw Error("监听地址无效");
  await serveDota(host, port);
}
