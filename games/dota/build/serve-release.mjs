import { readFile, mkdir, appendFile } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { movementHost } from "./movement-host.mjs";
import { root, local, localPath, digest } from "./release-files.mjs";

const require = createRequire(path.join(root, "web/package.json"));

export async function serveRelease({
  directory = path.join(local, "release"),
  host = "127.0.0.1",
  port = 0,
  logFile,
}) {
  directory = await localPath(directory);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535)
    throw Error("生产验收端口无效");
  const logs = [];
  if (logFile) {
    logFile = await localPath(logFile);
    await mkdir(path.dirname(logFile), { recursive: true });
  }
  const files = new Map([
    ["/", ["index.html", "text/html; charset=utf-8"]],
    ["/manifest.json", ["manifest.json", "application/json"]],
  ]);
  const pages = new Map(
    await Promise.all(
      [...files.values()].map(async ([file]) => [
        file,
        await readFile(await localPath(path.join(directory, "app", file))),
      ]),
    ),
  );
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    let status = 404;
    let body = Buffer.alloc(0);
    let type = "text/plain";
    try {
      if (!["GET", "HEAD"].includes(request.method)) status = 405;
      else if (files.has(url.pathname)) {
        const [file, mime] = files.get(url.pathname);
        body = pages.get(file);
        type = mime;
        status = 200;
      }
    } catch {
      status = 500;
    }
    response.writeHead(status, {
      "Content-Type": type,
      "Content-Length": body.length,
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    });
    response.end(request.method === "HEAD" ? undefined : body);
    const row = {
      method: request.method,
      path: url.pathname,
      status,
      bytes: request.method === "HEAD" ? 0 : body.length,
      sha256: digest(body),
    };
    logs.push(row);
    if (logs.length > 4096) logs.shift();
    if (logFile) await appendFile(logFile, JSON.stringify(row) + "\n");
  });
  const manifest = JSON.parse(pages.get("manifest.json"));
  const rulesManifest = structuredClone(manifest);
  rulesManifest.assets["dota-pathing.bin"].file = "pathing.bin";
  await movementHost(
    server,
    pathToFileURL(path.join(directory, "rules") + path.sep),
    require("ws").WebSocketServer,
    1,
    rulesManifest,
    await readFile(path.join(directory, "rules/combat.json")),
  );
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  return {
    server,
    logs,
    url: "http://" + host + ":" + server.address().port + "/",
  };
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const option = (name, fallback) => {
    const index = process.argv.indexOf(name);
    return index < 0 ? fallback : process.argv[index + 1];
  };
  const result = await serveRelease({
    directory: option("--directory", path.join(local, "release")),
    host: option("--host", "127.0.0.1"),
    port: Number(option("--port", "0")),
    logFile: option("--log"),
  });
  console.log(result.url);
}
