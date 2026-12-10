import { readFile, mkdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { createInterface } from "node:readline";
import { gzipSync, gunzipSync } from "node:zlib";
import path from "node:path";
import { buildRelease } from "../build/release.mjs";
import { serveRelease } from "../build/serve-release.mjs";
import { serveCdn } from "../build/cdn-local.mjs";
import { root, local, digest } from "../build/release-files.mjs";

const output = path.join(local, "validation/packed-browser");
const directory = path.join(output, "release");
await mkdir(output, { recursive: true });
const faults = new Map();
const cdn = await serveCdn({ directory, port: 0, logFile: path.join(output, "cdn.jsonl"), transform: ({ body, status, type, url }) => {
  const fault = faults.get(url.searchParams.get("case"));
  if (!fault) return { body, status, type };
  if (fault === "http") return { body: Buffer.from("unavailable"), status: 503, type: "text/plain" };
  if (fault === "truncated") return { body: body.subarray(0, body.length - 1), status, type };
  if (fault === "oversized") return { body: Buffer.concat([body, Buffer.from([0])]), status, type };
  if (fault === "corrupt") { body = Buffer.from(body); body[body.length - 1] ^= 1; }
  return { body, status, type };
} });
const receipt = await buildRelease({ output: directory, packed: process.env.DOTA_PACK_DIRECTORY ?? path.join(local, "production"), cdnBase: cdn.url });
const app = await serveRelease({ directory, port: 0, logFile: path.join(output, "app.jsonl") });
const manifest = JSON.parse(await readFile(path.join(directory, "app/manifest.json")));
const require = createRequire(path.join(root, "web/package.json"));
const built = await require("esbuild").build({ entryPoints: [path.join(root, "games/dota/tests/packed_probe.mjs")], bundle: true, minify: true, legalComments: "none", format: "esm", platform: "browser", target: "chrome110", write: false, nodePaths: [path.join(root, "web/node_modules")] });
const probe = Buffer.from(built.outputFiles[0].contents);
const probeFile = digest(probe) + ".js";
cdn.extra.set(probeFile, { body: probe });
console.log(JSON.stringify({ app: app.url, cdn: cdn.url, probe: new URL(probeFile, cdn.url).href, packs: Object.keys(manifest.delivery.packs).length, runtime: receipt.runtime }));
let sequence = 0;
const lines = createInterface({ input: process.stdin });
for await (const line of lines) {
  try {
    const command = JSON.parse(line);
    const candidate = structuredClone(manifest);
    if (command.type === "logs") { console.log(JSON.stringify({ app: app.logs, cdn: cdn.logs })); continue; }
    if (command.type === "manifest") { console.log(JSON.stringify({ manifest: candidate })); continue; }
    if (command.type === "versions") {
      const oldDirectory = path.join(local, "production");
      const historyDirectory = process.env.DOTA_PACK_HISTORY;
      const old = JSON.parse(await readFile(path.join(oldDirectory, "manifest.json")));
      const history = JSON.parse(await readFile(path.join(historyDirectory, "manifest.json")));
      for (const [version, source] of [[old, oldDirectory], [history, historyDirectory]]) {
        version.delivery.baseURL = cdn.url;
        for (const record of Object.values(version.delivery.packs)) {
          cdn.extra.set(record.file, { body: await readFile(path.join(source, "objects", record.file)) });
          record.url = new URL(record.file, cdn.url).href;
        }
      }
      const plan = JSON.parse(await readFile(path.join(historyDirectory, "plan.json")));
      console.log(JSON.stringify({ old, history, oldPacks: Object.keys(old.delivery.packs).length, newPacks: plan.summary.newPacks }));
      continue;
    }
    if (command.type === "increment") {
      const raw = Buffer.from("DotA packed incremental browser fixture\n");
      const body = gzipSync(raw, { mtime: 0 });
      const id = digest(body);
      const file = id + ".pack.gz";
      const member = digest(raw) + ".bin";
      cdn.extra.set(file, { body });
      candidate.assets["dota-pack-e2e.bin"] = { file: member, sha256: digest(raw), bytes: raw.length };
      candidate.delivery.packs[id] = { file, sha256: id, bytes: body.length, rawBytes: raw.length };
      candidate.delivery.members[member] = [id, 0];
      console.log(JSON.stringify({ manifest: candidate }));
      continue;
    }
    if (command.type === "manifest-fault") {
      if (command.kind === "baseURL") candidate.delivery.baseURL = "/objects/";
      else {
        const file = Object.keys(candidate.delivery.members).find((name) => candidate.assets[Object.keys(candidate.assets).find((key) => candidate.assets[key].file === name)].bytes > 2);
        const [id, offset] = candidate.delivery.members[file];
        if (command.kind === "range") candidate.delivery.members[file][1] = -1;
        else {
          const other = Object.keys(candidate.delivery.members).find((name) => name !== file && candidate.delivery.members[name][0] === id);
          candidate.delivery.members[other][1] = offset + 1;
        }
      }
      console.log(JSON.stringify({ manifest: candidate }));
      continue;
    }
    if (command.type === "fault") {
      const old = candidate.delivery.packs[command.pack];
      const name = command.kind + (++sequence);
      let id = command.pack;
      let record = old;
      if (["bad-gzip", "bomb", "member"].includes(command.kind)) {
        let body = await readFile(path.join(directory, "cdn", old.file));
        if (command.kind === "bad-gzip") { body = Buffer.from(body); body[12] ^= 255; }
        else if (command.kind === "bomb") body = gzipSync(Buffer.alloc(old.rawBytes + 1048576, 1), { mtime: 0 });
        else { const raw = gunzipSync(body); raw[0] ^= 1; body = gzipSync(raw, { mtime: 0 }); }
        id = digest(body);
        record = { ...old, file: id + ".pack.gz", sha256: id, bytes: body.length };
        cdn.extra.set(record.file, { body });
        delete candidate.delivery.packs[command.pack];
        candidate.delivery.packs[id] = record;
        for (const location of Object.values(candidate.delivery.members)) if (location[0] === command.pack) location[0] = id;
      } else faults.set(name, command.kind);
      record.url = new URL(record.file + "?case=" + name, cdn.url).href;
      console.log(JSON.stringify({ manifest: candidate }));
      continue;
    }
    throw Error("未知浏览器测试命令");
  } catch (error) { console.log(JSON.stringify({ error: error.message })); }
}
app.server.close();
cdn.server.close();
