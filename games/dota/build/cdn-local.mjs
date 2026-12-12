import { createServer } from "node:http";
import { readFile, appendFile, mkdir } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { local, localPath, digest } from "./release-files.mjs";

export async function serveCdn({
  directory = path.join(local, "release"),
  host = "127.0.0.1",
  port = 0,
  prefix = "/bga/dota/",
  logFile,
  transform,
  extra = new Map(),
}) {
  directory = await localPath(directory);
  if (
    !Number.isSafeInteger(port) ||
    port < 0 ||
    port > 65535 ||
    !prefix.startsWith("/") ||
    !prefix.endsWith("/")
  )
    throw Error("CDN 验收监听配置无效");
  if (logFile) {
    logFile = await localPath(logFile);
    await mkdir(path.dirname(logFile), { recursive: true });
  }
  const logs = [];
  const server = createServer(async (request, response) => {
    const url = new URL(request.url, "http://127.0.0.1");
    const file = url.pathname.startsWith(prefix)
      ? url.pathname.slice(prefix.length)
      : "";
    let status = 404;
    let body = Buffer.alloc(0);
    let type = "text/plain";
    try {
      if (!["GET", "HEAD"].includes(request.method)) status = 405;
      else if (/^[0-9a-f]{64}\.(?:js|css|jpg|pack\.gz)$/.test(file)) {
        body = extra.has(file)
          ? extra.get(file).body
          : await readFile(await localPath(path.join(directory, "cdn", file)));
        if (digest(body) !== file.slice(0, 64)) throw Error("CDN 对象摘要不符");
        type = file.endsWith(".js")
          ? "text/javascript"
          : file.endsWith(".css")
            ? "text/css"
            : file.endsWith(".jpg") ? "image/jpeg" : "application/octet-stream";
        status = 200;
        if (transform)
          ({
            body,
            status = 200,
            type = type,
          } = await transform({ body, status, type, file, url }));
      }
    } catch {
      status = 404;
      body = Buffer.alloc(0);
    }
    response.writeHead(status, {
      "Content-Type": type,
      "Content-Length": body.length,
      "Cache-Control": url.search
        ? "no-store"
        : "public, max-age=31536000, immutable",
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Expose-Headers":
        "Content-Length,Content-Type,Content-Encoding,ETag",
      "Timing-Allow-Origin": "*",
      ETag: '"' + digest(body) + '"',
      "X-Content-Type-Options": "nosniff",
    });
    response.end(request.method === "HEAD" ? undefined : body);
    const row = {
      method: request.method,
      path: url.pathname,
      query: url.search,
      origin: request.headers.origin ?? null,
      status,
      bytes: request.method === "HEAD" ? 0 : body.length,
      sha256: digest(body),
      contentType: type,
      contentEncoding: null,
    };
    logs.push(row);
    if (logs.length > 4096) logs.shift();
    if (logFile) await appendFile(logFile, JSON.stringify(row) + "\n");
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, resolve);
  });
  return {
    server,
    logs,
    extra,
    url: "http://" + host + ":" + server.address().port + prefix,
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
  const result = await serveCdn({
    directory: option("--directory", path.join(local, "release")),
    host: option("--host", "127.0.0.1"),
    port: Number(option("--port", "0")),
    prefix: option("--prefix", "/bga/dota/"),
    logFile: option("--log"),
  });
  console.log(result.url);
}
