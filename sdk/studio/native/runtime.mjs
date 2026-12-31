import { build } from "../../../web/node_modules/esbuild/lib/main.js";
import { readFile, writeFile, mkdir, appendFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { makeIcon } from "../../../desktop/scripts/icon.mjs";

const target = process.argv[2];
await mkdir(target, { recursive: true });
const names = [
  "react",
  "react-dom",
  "react-dom/client",
  "react/jsx-runtime",
  "lucide-react",
  "three",
  "web/src/game-api/module",
  "web/src/audio",
  "web/src/audio-spatial",
  "web/src/ui/board-host",
  "web/src/poker/ui",
  "web/src/poker/loading",
  "web/src/ui/map-controls",
  "web/src/ui/paired-seats",
  "web/src/ui/published-image",
  "web/src/ui/game-overlay-root",
  "web/src/controllers/FCController",
  "web/src/controllers/gamepad",
  "web/src/controllers/input",
  "web/src/controllers/use-controller-cancel",
  "web/src/controllers/use-game-controller",
];
const imports = names
  .map(
    (name, i) =>
      "import * as m" +
      i +
      " from " +
      JSON.stringify(name.startsWith("web/") ? "../" + name : name),
  )
  .join("\n");
const modules = names
  .map((name, i) => JSON.stringify(name) + ":m" + i)
  .join(",");
const contents =
  imports +
  '\nimport "./src/ui/theme.css"\nglobalThis.__studioModules={' +
  modules +
  "}";
const result = await build({
  stdin: { contents, resolveDir: resolve("web") },
  bundle: true,
  platform: "browser",
  format: "iife",
  target: "es2022",
  jsx: "automatic",
  define: {
    "import.meta.env": '{"PROD":true,"BASE_URL":"/","VITE_CDN_ORIGIN":""}',
    "process.env.NODE_ENV": '"production"',
  },
  minify: true,
  legalComments: "none",
  write: false,
  outfile: "platform.js",
  loader: {
    ".svg": "dataurl",
    ".woff2": "empty",
    ".png": "empty",
    ".woff": "empty",
  },
});
for (const file of result.outputFiles)
  await writeFile(
    join(target, file.path.endsWith(".css") ? "platform.css" : "platform.js"),
    file.contents,
  );
const theme = (await readFile("web/src/style.css", "utf8")).match(
  /:root\s*\{[^}]+\}/,
)[0];
await appendFile(
  join(target, "platform.css"),
  "\n" +
    theme +
    "\n#board{background:var(--game-surface);color:var(--game-ink);padding:12px}",
);
await writeFile(join(target, "modules.json"), JSON.stringify(names));
const notes = [];
for (const module of [
  "esbuild",
  "react",
  "react-dom",
  "scheduler",
  "lucide-react",
  "three",
]) {
  const dir = resolve("web/node_modules", module);
  const text = await readFile(join(dir, "LICENSE"), "utf8").catch(() =>
    readFile(join(dir, "LICENSE.md"), "utf8"),
  );
  notes.push(module + "\n" + text);
}
await writeFile(join(target, "NOTICE-JS.txt"), notes.join("\n\n"));
const exec = (file, args, options) => execFileSync(file, args, options);
const lab = process.env.NSLAB;
await makeIcon(process.cwd(), lab, false, exec, []);
await makeIcon(process.cwd(), lab, true, exec, []);
