import { readFile, mkdir } from "node:fs/promises";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const require = createRequire(path.join(root, "web/package.json"));
const Model = require("mdx-m3-viewer/dist/cjs/parsers/mdlx/model.js").default;
const base = path.join(root, ".local/dota/assets");
const source = JSON.parse(await readFile(path.join(base, "manifest.json")));
const assets = {};
const models = [
  "abilities\\weapons\\rifle\\rifleimpact.mdx",
  "abilities\\weapons\\flyingmachine\\flyingmachineimpact.mdx",
  "abilities\\spells\\human\\stormbolt\\stormboltmissile.mdx",
  "abilities\\weapons\\cannontowermissile\\cannontowermissile.mdx",
  "abilities\\weapons\\glaivemissile\\glaivemissile.mdx",
  "abilities\\spells\\other\\volcano\\volcanomissile.mdx",
  "buildings\\human\\arcanesanctum\\arcanesanctum.mdx",
];
const normalize = (value) => value.replaceAll("/", "\\").toLowerCase();
for (const name of models) {
  assets[name] = source.assets[name];
  const raw = await readFile(path.join(base, assets[name].file));
  const model = new Model();
  model.load(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  for (const texture of model.textures) {
    let name = normalize(texture.path);
    if (!name && [1, 2].includes(texture.replaceableId))
      name =
        texture.replaceableId === 1
          ? "replaceabletextures\\teamcolor\\teamcolor00.blp"
          : "replaceabletextures\\teamglow\\teamglow00.blp";
    if (!source.assets[name]) name = name.replace(/\.tga$/, ".blp");
    if (name && source.assets[name]) assets[name] = source.assets[name];
  }
}
const manifest = { version: 1, assets };
const out = path.join(root, ".local/dota/validation/effect-emitters");
await mkdir(out, { recursive: true });
const built = await require("esbuild").build({
  entryPoints: [path.join(root, "games/dota/tests/effect_emitters_scene.mjs")],
  bundle: true,
  minify: true,
  legalComments: "none",
  write: false,
  format: "esm",
  platform: "browser",
  target: "chrome110",
  nodePaths: [path.join(root, "web/node_modules")],
});
const files = new Map(
  Object.values(assets).map((entry) => [entry.file, entry]),
);
const server = createServer(async (request, response) => {
  const url = new URL(request.url, "http://127.0.0.1");
  let body;
  let type;
  if (url.pathname === "/") {
    body = Buffer.from(
      '<!doctype html><html><head><link rel="icon" href="data:,"></head><body style="margin:0;background:#151515"><canvas></canvas><script type="module" src="/scene.js"></script></body></html>',
    );
    type = "text/html";
  } else if (url.pathname === "/scene.js") {
    body = built.outputFiles[0].contents;
    type = "text/javascript";
  } else if (url.pathname === "/manifest.json") {
    body = Buffer.from(JSON.stringify(manifest));
    type = "application/json";
  } else if (
    url.pathname.startsWith("/objects/") &&
    files.has(url.pathname.slice(9))
  ) {
    body = await readFile(path.join(base, url.pathname.slice(9)));
    type = "application/octet-stream";
  }
  if (!body) {
    response.writeHead(404);
    response.end();
    return;
  }
  response.writeHead(200, {
    "Content-Type": type,
    "Content-Length": body.length,
    "Cache-Control": "no-store",
  });
  response.end(body);
});
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
console.log("http://127.0.0.1:" + server.address().port);
