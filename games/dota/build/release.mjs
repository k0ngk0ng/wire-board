import { readFile, mkdir, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { gunzipSync } from "node:zlib";
import { pathToFileURL } from "node:url";
import path from "node:path";
import { packInventory, deliveryURL } from "../web/packed-assets.mjs";
import { root, local, digest, json, localPath, save } from "./release-files.mjs";

const require = createRequire(path.join(root, "web/package.json"));
const esbuild = require("esbuild");

export async function buildRelease({ output = path.join(local, "release"), packed = path.join(local, "production"), cdnBase }) {
  output = await localPath(output);
  packed = await localPath(packed);
  if (output === packed || output.startsWith(packed + path.sep) || packed.startsWith(output + path.sep)) throw Error("发布目录与输入包目录必须独立");
  const baseURL = deliveryURL(cdnBase, true);
  const source = await readFile(await localPath(path.join(packed, "manifest.json")));
  const manifest = JSON.parse(source);
  manifest.delivery.baseURL = baseURL;
  const inventory = packInventory(manifest);
  const bodies = new Map();
  const objects = [];
  for (const [id, record] of inventory.packs) {
    const body = await readFile(await localPath(path.join(packed, "objects", record.file)));
    if (body.length !== record.bytes || digest(body) !== id) throw Error("发布资源包摘要不符");
    const raw = gunzipSync(body, { maxOutputLength: record.rawBytes + 1 });
    if (raw.length !== record.rawBytes) throw Error("发布资源包长度不符");
    for (const file of record.files) {
      const entry = inventory.files.get(file);
      const offset = manifest.delivery.members[file][1];
      const data = raw.subarray(offset, offset + entry.bytes);
      if (digest(data) !== entry.sha256) throw Error("发布成员摘要不符");
      bodies.set(file, data);
    }
    objects.push({ file: record.file, sha256: id, bytes: body.length, mime: "application/octet-stream", url: record.url, body });
  }
  const compiled = await esbuild.build({ entryPoints: [path.join(root, "games/dota/web/client.mjs")], bundle: true, minify: true, legalComments: "none", write: false, format: "esm", platform: "browser", target: "chrome110", nodePaths: [path.join(root, "web/node_modules")] });
  const bootstrap = await esbuild.build({ entryPoints: [path.join(root, "games/dota/web/platform-bootstrap.mjs")], bundle: true, minify: true, legalComments: "none", write: false, format: "esm", platform: "browser", target: "chrome110" });
  const css = await esbuild.transform(await readFile(path.join(root, "games/dota/web/style.css"), "utf8"), { loader: "css", minify: true, legalComments: "none" });
  const runtime = {};
  for (const [kind, body, mime] of [["js", Buffer.from(compiled.outputFiles[0].contents), "text/javascript"], ["bootstrap",Buffer.from(bootstrap.outputFiles[0].contents),"text/javascript"], ["css", Buffer.from(css.code), "text/css"]]) {
    const sha256 = digest(body);
    const file = sha256 + "." + (kind==="css"?"css":"js");
    const record = { file, sha256, bytes: body.length, mime, url: new URL(file, baseURL).href };
    runtime[kind] = { ...record, integrity: "sha256-" + Buffer.from(sha256, "hex").toString("base64") };
    objects.push({ ...record, body });
  }
  manifest.runtime=runtime;
  let html = await readFile(path.join(root, "games/dota/web/index.html"), "utf8");
  const escape = (value) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;");
  const loading=await readFile(path.join(local,"assets/loading-screen.jpg"));
  const screenHash=digest(loading),screenFile=screenHash+".jpg";
  const screenURL=new URL(screenFile,baseURL).href;
  objects.push({file:screenFile,sha256:screenHash,bytes:loading.length,mime:"image/jpeg",url:screenURL,body:loading});
  html=html.replace("<body>",'<body data-dota-standalone="'+escape(screenURL)+'">');
  html = html.replace('href="/style.css"', 'href="' + escape(runtime.css.url) + '" integrity="' + runtime.css.integrity + '" crossorigin="anonymous"');
  html = html.replace('src="/client.js"', 'src="' + escape(runtime.js.url) + '" integrity="' + runtime.js.integrity + '" crossorigin="anonymous"');
  if (html.includes('src="/client.js"') || html.includes('href="/style.css"')) throw Error("生产入口仍引用应用源程序");
  for (const [directory, allowed] of [["app", ["index.html", "manifest.json"]], ["rules", ["combat.json", "pathing.bin"]]]) {
    const target = await localPath(path.join(output, directory));
    await mkdir(target, { recursive: true });
    if ((await readdir(target)).some((name) => !allowed.includes(name))) throw Error("部署目录包含额外载荷: " + directory);
  }
  for (const record of objects) await save(path.join(output, "cdn", record.file), record.body, true);
  const combat = bodies.get(manifest.assets["dota-combat.json"].file);
  const pathing = bodies.get(manifest.assets["dota-pathing.bin"].file);
  await save(path.join(output, "rules/combat.json"), combat);
  await save(path.join(output, "rules/pathing.bin"), pathing);
  await save(path.join(output, "app/index.html"), Buffer.from(html));
  await save(path.join(output, "app/manifest.json"), json(manifest));
  const receipt = { format: "dota-cdn-release-v1", sourceManifestSha256: digest(source), manifestSha256: digest(json(manifest)), cdnBase: baseURL, appFiles: ["index.html", "manifest.json"], rules: [{ file: "combat.json", sha256: digest(combat), bytes: combat.length }, { file: "pathing.bin", sha256: digest(pathing), bytes: pathing.length }], runtime, objects: objects.map(({ body, ...record }) => record) };
  await save(path.join(output, "receipt.json"), json(receipt));
  return receipt;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const option = (name, fallback) => { const index = process.argv.indexOf(name); return index < 0 ? fallback : process.argv[index + 1]; };
  const receipt = await buildRelease({ output: option("--output", path.join(local, "release")), packed: option("--packed", path.join(local, "production")), cdnBase: option("--cdn-base", process.env.DOTA_CDN_BASE_URL) });
  console.log(JSON.stringify({ passed: true, cdnBase: receipt.cdnBase, objects: receipt.objects.length, manifestSha256: receipt.manifestSha256 }));
}
