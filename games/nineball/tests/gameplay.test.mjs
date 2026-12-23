import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = path.dirname(fileURLToPath(import.meta.url));
const gameDir = path.resolve(here, "..");
const publicDir = path.join(gameDir, "assets", "public", "nineball");

test("controls.json declares navigation layout and labeled actions", () => {
  const controls = JSON.parse(
    readFileSync(path.join(gameDir, "controls.json"), "utf8"),
  );
  assert.equal(controls.layout, "navigation");
  assert.ok(Array.isArray(controls.actions));
  const used = new Set([
    "Enter",
    "Space",
    "ArrowUp",
    "ArrowDown",
    "ArrowLeft",
    "ArrowRight",
    "PageUp",
    "PageDown",
    "Backspace",
  ]);
  for (const action of controls.actions) {
    for (const key of action.keys) {
      assert.ok(!used.has(key), key);
      used.add(key);
    }
    assert.ok(action.id, "action id required");
    assert.ok(action.label, "action label required");
    assert.ok(Array.isArray(action.keys));
  }
});

test("catalog metadata matches registration contract", () => {
  const catalog = readFileSync(
    path.join(gameDir, "web", "catalog.tsx"),
    "utf8",
  );
  assert.match(catalog, /id:\s*"nineball"/);
  assert.match(catalog, /minPlayers:\s*2/);
  assert.match(catalog, /maxPlayers:\s*2/);
  assert.match(catalog, /supportsBots:\s*true/);
  assert.match(catalog, /category:\s*"sports"/);
});

test("every resource in sources manifest exists and is non-empty", () => {
  const sources = JSON.parse(
    readFileSync(path.join(gameDir, "assets", "sources.json"), "utf8"),
  );
  assert.ok(sources.resources.length > 0);
  for (const item of sources.resources) {
    const file = path.join(
      publicDir,
      item.logicalPath.replace(/^nineball\//, ""),
    );
    assert.ok(existsSync(file), `missing asset: ${item.logicalPath}`);
    assert.equal(statSync(file).size, item.bytes);
    assert.equal(
      createHash("sha256").update(readFileSync(file)).digest("hex"),
      item.sha256,
    );
    assert.ok(item.mime, `missing MIME for ${item.logicalPath}`);
    assert.ok(item.sha256, `missing SHA-256 for ${item.logicalPath}`);
  }
});

test("runtime loads the exact assets and stylesheet and disables the spectator", () => {
  const require = createRequire(
    new URL("../../../web/package.json", import.meta.url),
  );
  const build = (origin) =>
    require("esbuild").buildSync({
      define: { "import.meta.env.VITE_CDN_ORIGIN": JSON.stringify(origin) },
      entryPoints: [path.join(gameDir, "web/module.tsx")],
      jsx: "automatic",
      bundle: true,
      format: "cjs",
      platform: "node",
      packages: "external",
      outdir: "out",
      write: false,
      metafile: true,
    });
  const result = build("");
  const code = result.outputFiles.find((f) => f.path.endsWith(".js")).text;
  const holder = { exports: {} };
  const { runInNewContext } = require("node:vm");
  runInNewContext(code, { require, module: holder, exports: holder.exports });
  const game = holder.exports.default;
  const manifest = JSON.parse(
    readFileSync(path.join(gameDir, "assets/sources.json"), "utf8"),
  );
  const paths = manifest.resources.map((r) => "/" + r.logicalPath).sort();
  assert.deepEqual([...game.resources({}, {})].sort(), paths);
  const cdn = { exports: {} };
  const origin = "https://assets.example.test";
  runInNewContext(
    build(origin).outputFiles.find((f) => f.path.endsWith(".js")).text,
    { require, module: cdn, exports: cdn.exports },
  );
  const remote = cdn.exports.default;
  assert.deepEqual([...remote.resources({}, {})], []);
  const published = JSON.parse(
    readFileSync(
      path.join(gameDir, "../../assets/external-resources.json"),
      "utf8",
    ),
  ).files;
  const urls = paths.map((p) => origin + "/" + published[p].key).sort();
  const resident = remote.residentResources({}, {}, "/bga");
  assert.deepEqual(Array.from(resident, (f) => f.url).sort(), urls);
  for (const row of resident) assert.ok(row.bytes > 0);
  assert.ok(
    result.outputFiles.some(
      (f) => f.path.endsWith(".css") && f.text.includes(".nineball-board"),
    ),
  );
  const react = require("react");
  const { renderToStaticMarkup } = require("react-dom/server");
  const rules = renderToStaticMarkup(react.createElement(game.Rules));
  assert.match(rules, /9 号/);
  assert.match(rules, /60 秒/);
  const balls = Array.from({ length: 10 }, (_, num) => ({
    num,
    x: 45000,
    y: 45000,
    alive: true,
  }));
  for (const mode of [
    "manual",
    "autoplay",
    "spectator",
    "paused",
    "loading",
    "finished",
    "waiting",
    "busy",
  ]) {
    const room = {
      id: "r",
      matchId: "m",
      you: mode === "spectator" ? -1 : 0,
      seats: [{ name: "甲", autoPlay: mode === "autoplay" }, { name: "乙" }],
      status: "playing",
      spectating: mode === "spectator",
      loading: mode === "loading" ? {} : null,
      game: {
        finished: mode === "finished",
        paused: mode === "paused",
        actors: mode === "waiting" ? [1] : [0],
      },
    };
    const data = {
      ply: 0,
      turn: 0,
      phase: "aim",
      canAct: true,
      balls,
      target: 1,
      log: [],
    };
    const html = renderToStaticMarkup(
      react.createElement(game.Board, {
        room,
        data,
        busy: mode === "busy",
        assets: "",
        clock: { serverNow: 1, receivedAt: 0 },
      }),
    );
    assert.equal(
      /<button[^>]*class="nineball-shoot"[^>]*disabled/.test(html),
      mode !== "manual",
      mode,
    );
    for (const [, src] of html.matchAll(/<img[^>]*src="([^"]+)"/g))
      assert.ok(paths.includes(src), src);
    const production = renderToStaticMarkup(
      react.createElement(remote.Board, {
        room,
        data,
        busy: false,
        assets: "/bga",
        clock: { serverNow: 1, receivedAt: 0 },
      }),
    );
    for (const [, src] of production.matchAll(/<img[^>]*src="([^"]+)"/g))
      assert.ok(urls.includes(src), src);
  }
});
