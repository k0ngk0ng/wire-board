import { createHash } from "node:crypto";
import { join, resolve } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { build } from "../../web/node_modules/esbuild/lib/main.js";
import {
  zipSync,
  unzipSync,
  strToU8,
} from "../../web/node_modules/fflate/esm/index.mjs";

const version = "0.5.2";
const official = process.argv.includes("--release");
const site = official ? process.env.PUBLIC_ORIGIN : "";
if (official) {
  const url = site && URL.canParse(site) ? new URL(site) : null;
  if (!url || url.origin !== site || url.protocol !== "https:")
    throw Error("正式工作室须配置 PUBLIC_ORIGIN，且仅包含 HTTPS 源地址");
}
const hash = (source) => createHash("sha256").update(source).digest("hex");
const root = resolve(".local/_common/studio");
const input = join(root, "catalog");
const dist = join(root, official ? "release/dist" : "dist");
await mkdir(dist, { recursive: true });
await mkdir(join(input, "kit"), { recursive: true });
const catalog = await readFile(join(input, "catalog.json"));
const templates = JSON.parse(catalog);
const covers = {},
  archives = {};
for (const row of templates) {
  const bytes = await readFile(join(input, row.source + ".zip"));
  if (hash(bytes) !== row.digest || bytes.length !== row.bytes)
    throw Error("工程校验失败 " + row.source);
  const file =
    "games/" + row.source + "/assets/public/game-covers/" + row.source + ".png";
  const cover = unzipSync(bytes, { filter: (f) => f.name === file })[file];
  if (cover) covers[row.source] = Buffer.from(cover).toString("base64");
  else if (
    !row.sourceOnly &&
    !["blank", "turnbased", "realtime"].includes(row.source)
  )
    throw Error("缺少游戏封面");
  archives[row.source] = bytes.toString("base64");
}
const studio = await build({
  entryPoints: ["web/src/studio/portable.tsx"],
  bundle: true,
  write: false,
  minify: true,
  legalComments: "none",
  format: "iife",
  platform: "browser",
  target: "es2022",
  jsx: "automatic",
  outfile: "studio.js",
  define: {
    "process.env.NODE_ENV": '"production"',
    "import.meta.env.DEV": "false",
  },
});
const style = studio.outputFiles.find((f) => f.path.endsWith(".css")).text;
const js = studio.outputFiles.find((f) => f.path.endsWith(".js")).text;
const data = JSON.stringify({
  site,
  version,
  templates,
  covers,
  archives,
}).replaceAll("<", "\\u003c");
const policy =
  "default-src 'none'; connect-src 'none'; script-src 'sha256-" +
  createHash("sha256").update(js).digest("base64") +
  "'; style-src 'unsafe-inline'; img-src blob: data:; media-src blob: data:; base-uri 'none'; form-action 'none'";
const html =
  '<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="' +
  policy +
  '"><title>乐境工作室</title><style>' +
  style +
  '</style></head><body class="joyverse"><main id="app"></main><script type="application/json" id="library">' +
  data +
  "</script><script>" +
  js +
  "</script></body></html>";
const files = {
  "Studio.html": strToU8(html),
  LICENSE: await readFile("LICENSE"),
  "THIRD_PARTY.md": await readFile("docs/THIRD_PARTY.md"),
  "catalog.json": catalog,
};
const notices = [];
for (const name of [
  "react",
  "react-dom",
  "scheduler",
  "fflate",
  "lucide-react",
]) {
  const path = "web/node_modules/" + name;
  const contents = await readFile(path + "/LICENSE", "utf8").catch(() =>
    readFile(path + "/LICENSE.md", "utf8"),
  );
  notices.push(name + "\n" + contents);
}
files["NOTICES.txt"] = strToU8(notices.join("\n\n"));
const bytes = zipSync(files, { level: 6, mtime: new Date(2000, 0, 1) });
const manifest = {
  version,
  sha256: hash(bytes),
  bytes: bytes.length,
  catalog: hash(catalog),
};
const metadata = JSON.stringify(manifest, null, 2) + "\n";
if (!official) {
  await writeFile(join(input, "kit", "kit.zip"), bytes);
  await writeFile(join(input, "kit", "kit.json"), metadata);
}
await writeFile(join(dist, "Joyverse-Studio-" + version + ".zip"), bytes);
await writeFile(join(dist, "kit.json"), metadata);
for (const [name, body] of Object.entries(files))
  await writeFile(join(dist, name), body);
console.log(metadata);
