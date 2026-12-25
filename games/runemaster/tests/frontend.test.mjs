import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const output = path.join(root, ".local/runemaster/frontend-tests");
const require = createRequire(new URL("../../../web/package.json", import.meta.url));
const ts = require("typescript");
const results = [];
await mkdir(output, { recursive: true });

async function source(name) {
  const file = path.join(root, "games/runemaster/web", `${name}.ts`);
  const code = await readFile(file, "utf8");
  const runtimeImports = [...code.matchAll(/import\s+(?!type\b)[^;]+?from\s+["\']\.\/([a-z][a-z0-9-]*)["\']/g)].map(match => match[1]);
  for (const dependency of runtimeImports) await source(dependency);
  const compiled = ts.transpileModule(code, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    fileName: file,
  }).outputText.replace(/from (["\'])\.\/([a-z][a-z0-9-]*)\1/g, (value, quote, dependency) => `from ${quote}./${dependency}.mjs${quote}`);
  const destination = path.join(output, `${name}.mjs`);
  await writeFile(destination, compiled);
  return import(destination);
}

function scenario(name, action) {
  test(name, async () => {
    try {
      await action();
      results.push({ name, passed: true });
    } catch (error) {
      results.push({ name, passed: false, error: String(error) });
      throw error;
    }
  });
}

after(async () => {
  await writeFile(path.join(output, "result.json"), JSON.stringify({ passed: results.every(result => result.passed), scenarios: results }, null, 2) + "\n");
  for (const name of ["input", "presentation", "media-model", "bitmap", "resource-url", "motion", "prediction"]) await rm(path.join(output, `${name}.mjs`), { force: true });
});

const snapshot = { session: "initial", revision: 3, columns: 5, rows: 7, playable: true };
const bounds = { x: 0, y: 0, width: 250, height: 350 };

scenario("all eight adjacent directions submit exactly one integer-indexed exchange", async () => {
  const { RuneInput } = await source("input");
  for (const [dx, dy, target] of [[-1, -1, 11], [0, -1, 12], [1, -1, 13], [-1, 0, 16], [1, 0, 18], [-1, 1, 21], [0, 1, 22], [1, 1, 23]]) {
    const input = new RuneInput();
    input.sync(snapshot);
    assert.equal(input.begin(7, 17, 125, 175), true);
    const action = input.end(7, 125 + dx * 45, 175 + dy * 45, bounds);
    assert.deepEqual(action, { type: "swap", session: "initial", revision: 3, a: 17, b: target });
    assert.equal(input.end(7, 170, 175, bounds), null);
  }
});

scenario("tap selection and boundary rejection preserve valid geometry", async () => {
  const { RuneInput } = await source("input");
  const input = new RuneInput();
  input.sync(snapshot);
  input.begin(1, 0, 25, 25);
  assert.equal(input.end(1, 25, 25, bounds), null);
  assert.equal(input.selected, 0);
  input.begin(1, 6, 75, 75);
  assert.deepEqual(input.end(1, 75, 75, bounds), { type: "swap", session: "initial", revision: 3, a: 0, b: 6 });
  input.begin(1, 4, 225, 25);
  assert.equal(input.end(1, 280, 25, bounds), null);
  assert.equal(input.select(5), null);
  assert.equal(input.selected, 5);
  assert.equal(input.select(5), null);
  assert.equal(input.selected, null);
  assert.equal(input.select(-1), null);
  assert.equal(input.select(35), null);
});

scenario("secondary touch, cancellation and stale snapshots never submit", async () => {
  const { RuneInput } = await source("input");
  const input = new RuneInput();
  input.sync(snapshot);
  assert.equal(input.begin(1, 17, 125, 175), true);
  assert.equal(input.begin(2, 23, 175, 225), false);
  assert.equal(input.end(2, 225, 225, bounds), null);
  input.cancel();
  assert.equal(input.end(1, 175, 175, bounds), null);
  input.select(17);
  input.sync({ ...snapshot, revision: 4 });
  assert.equal(input.selected, null);
  input.sync({ ...snapshot, playable: false });
  assert.equal(input.begin(1, 17, 125, 175), false);
  assert.equal(input.select(18), null);
  input.sync(snapshot);
  input.begin(1, 17, 125, 175);
  assert.equal(input.end(1, 129, 177, bounds), null);
  assert.equal(input.selected, 17);
});

scenario("cancelling a secondary touch preserves the primary drag and only its owner can release it", async () => {
  const { RuneInput } = await source("input");
  const input = new RuneInput();
  input.sync(snapshot);
  input.begin(1, 17, 125, 175);
  assert.equal(input.begin(2, 23, 175, 225), false);
  assert.equal(input.cancelPointer(2), false);
  assert.deepEqual(input.end(1, 170, 220, bounds), { type: "swap", session: "initial", revision: 3, a: 17, b: 23 });
  input.begin(3, 17, 125, 175);
  assert.equal(input.cancelPointer(3), true);
  assert.equal(input.end(3, 170, 220, bounds), null);
});

scenario("keyboard completes diagonal swaps and Escape releases selection", async () => {
  const { RuneInput } = await source("input");
  const input = new RuneInput();
  input.sync(snapshot);
  assert.equal(input.key("Enter"), null);
  assert.equal(input.selected, 0);
  input.key("PageDown");
  assert.equal(input.focus, 6);
  assert.deepEqual(input.key("Enter"), { type: "swap", session: "initial", revision: 3, a: 0, b: 6 });
  input.key("Enter");
  input.key("Escape");
  assert.equal(input.selected, null);
  for (let i = 0; i < 20; i += 1) input.key("Home");
  assert.equal(input.focus, 0);
});

scenario("frozen stones cannot begin or finish an exchange", async () => {
  const { RuneInput } = await source("input");
  const input = new RuneInput();
  input.sync({ ...snapshot, frozen: [17] });
  assert.equal(input.begin(1, 17, 125, 175), false);
  assert.equal(input.select(17), null);
  assert.equal(input.selected, null);
  input.begin(1, 18, 175, 175);
  assert.equal(input.end(1, 125, 175, bounds), null);
});

const makeBoard = offset => Array.from({ length: 35 }, (_, index) => ({ id: offset + index, color: index % 5, spirit: false, aura: false }));

scenario("double and combo keep clear-before-fall order and settle to authority", async () => {
  const { createSequence } = await source("presentation");
  const first = makeBoard(0);
  const second = makeBoard(100);
  const final = makeBoard(200);
  const event = { id: 1, kind: "swap", a: 17, b: 18, frames: [
    { board: first, matched: [0, 1, 2, 3, 5, 6, 7, 8], groups: 2, combo: 1, scoreDelta: 200, spiritDelta: 1 },
    { board: second, matched: [10, 11, 12, 13], groups: 1, combo: 2, scoreDelta: 100, spiritDelta: 1 },
  ] };
  const stages = createSequence(event, final, false);
  assert.deepEqual(stages.map(stage => stage.kind), ["swap", "match", "clear", "fall", "match", "clear", "fall", "settled"]);
  assert.equal(stages[2].groups, 2);
  assert.equal(stages[2].combo, 1);
  assert.equal(stages[5].groups, 1);
  assert.equal(stages[5].combo, 2);
  assert.deepEqual(stages[1].board, first);
  assert.deepEqual(stages[3].board, second);
  assert.deepEqual(stages.at(-1).board, final);
  assert.ok(stages.every(stage => Number.isInteger(stage.durationMs)));
  const reduced = createSequence(event, final, true);
  assert.deepEqual(reduced.at(-1).board, final);
  assert.ok(reduced.reduce((total, stage) => total + stage.durationMs, 0) < stages.reduce((total, stage) => total + stage.durationMs, 0));
});

scenario("event cursor drops reconnect replay, duplicates, stale and missing sequence gaps", async () => {
  const { EventCursor } = await source("presentation");
  const cursor = new EventCursor("one", 4);
  assert.equal(cursor.observe("one", 4), false);
  assert.equal(cursor.observe("one", 3), false);
  assert.equal(cursor.observe("one", 5), true);
  assert.equal(cursor.observe("one", 7), false);
  assert.equal(cursor.observe("one", 8), true);
  assert.equal(cursor.observe("two", 2), false);
  assert.equal(cursor.observe("two", 3), true);
});

scenario("terminal room waits for accepted final cascade and reconnect settles immediately", async () => {
  const { createRoomPresentation } = await source("presentation");
  const board = makeBoard(0);
  const clock = { serverNow: 1000, receivedAt: 1000 };
  const initial = { id: "room", status: "playing", game: { finished: false, data: { session: "one", event: { id: 0, kind: "swap", frames: [] }, board } } };
  const final = { ...initial, status: "finished", game: { finished: true, data: { session: "one", event: { id: 1, kind: "swap", frames: [{ board, matched: [0, 1, 2, 3], groups: 1, combo: 1, scoreDelta: 100, spiritDelta: 0 }] }, board } } };
  const controller = createRoomPresentation(false);
  controller.update({ room: initial, clock }, 1000, true);
  const pending = controller.update({ room: final, clock }, 1001, false);
  assert.equal(pending.room.game.finished, false);
  assert.equal(pending.room.status, "playing");
  assert.equal(pending.blocked, true);
  assert.ok(pending.wakeAt > 1001);
  const settled = controller.sample(pending.wakeAt + 1);
  assert.equal(settled.room.game.finished, true);
  assert.equal(settled.blocked, false);
  assert.equal(controller.update({ room: final, clock }, 2000, true).room.game.finished, true);
});

scenario("continue uses a fresh settled board without inventing a cascade", async () => {
  const { createSequence } = await source("presentation");
  const board = makeBoard(600);
  const stages = createSequence({ id: 24, kind: "retry", frames: [], a: 0, b: 0 }, board, false);
  assert.deepEqual(stages.map(stage => stage.kind), ["settled"]);
  assert.deepEqual(stages[0].board, board);
});

scenario("bitmap glyph layout preserves kerning, offsets and complete source pixels", async () => {
  const { layoutBitmapText } = await source("bitmap");
  const font = {
    image: "test-font", lineHeight: 60, width: 256, height: 128,
    chars: [
      { id: 49, x: 0, y: 0, width: 20, height: 66, xoffset: 2, yoffset: 0, xadvance: 24 },
      { id: 53, x: 24, y: 0, width: 40, height: 66, xoffset: 0, yoffset: 0, xadvance: 40 },
    ],
    kernings: [{ first: 49, second: 53, amount: -2 }],
  };
  const result = layoutBitmapText("15", font);
  assert.equal(result.width, 62);
  assert.equal(result.height, 66);
  assert.deepEqual(result.glyphs.map(glyph => [glyph.left, glyph.top, glyph.x, glyph.y, glyph.width, glyph.height]), [[2, 0, 0, 0, 20, 66], [22, 0, 24, 0, 40, 66]]);
  assert.deepEqual(layoutBitmapText("", font).glyphs, []);
  assert.throws(() => layoutBitmapText("9", font), /缺少/);
});

scenario("media manifest rejects absent provenance, incomplete audio and atlas overflow", async () => {
  const { validateMediaManifest, REQUIRED_IMAGES, REQUIRED_SOUNDS } = await source("media-model");
  const sha = "a".repeat(64);
  const resource = { path: "/runemaster/atlas.png", key: `bga/runemaster/${sha}.png`, bytes: 100, sha256: sha, mime: "image/png", width: 1024, height: 1024 };
  const manifest = {
    version: 1,
    complete: true,
    source: { appId: "470156573", title: "RuneMaster Puzzle", publisher: "ATTOMEDIA", url: "https://apps.apple.com/us/app/runemaster-puzzle/id470156573" },
    entries: [
      ...REQUIRED_IMAGES.map(id => ({ ...resource, id })),
      ...REQUIRED_SOUNDS.map(id => ({ ...resource, id, path: `/runemaster/${id}.wav`, key: `bga/runemaster/${sha}.wav`, mime: "audio/wav" })),
    ],
  };
  assert.deepEqual(validateMediaManifest(manifest), []);
  assert.ok(validateMediaManifest({ ...manifest, complete: false }).includes("original-resources-incomplete"));
  assert.ok(validateMediaManifest({ ...manifest, source: { ...manifest.source, appId: "1535321159" } }).includes("original-source-identity"));
  const incompleteAudio = structuredClone(manifest);
  incompleteAudio.entries = incompleteAudio.entries.filter(entry => entry.id !== "wavMatched");
  assert.ok(validateMediaManifest(incompleteAudio).includes("sound-wavMatched"));
  const overflow = structuredClone(manifest);
  overflow.entries[0].width = -1;
  assert.ok(validateMediaManifest(overflow).includes(`image-${REQUIRED_IMAGES[0]}`));
});

scenario("actual original image and audio manifests combine without resource identity conflicts", async () => {
  const { validateMediaManifest } = await source("media-model");
  const images = JSON.parse(await readFile(path.join(root, "games/runemaster/assets/media-manifest.json"), "utf8"));
  const sounds = JSON.parse(await readFile(path.join(root, "games/runemaster/assets/audio-manifest.json"), "utf8"));
  assert.deepEqual(validateMediaManifest({ ...images, entries: [...images.entries, ...sounds.entries] }), []);
});

scenario("audio preparation gives each original clip its own bounded candidate request", async () => {
  const { prepareSounds } = await source("media-model");
  const clips = Array.from({ length: 29 }, (_, index) => ({ url: `/runemaster/audio/sound${index}.ogg`, bytes: index + 1 }));
  const calls = [];
  let active = 0;
  let maximum = 0;
  let completed = 0;
  const port = { prepare: async sources => {
    calls.push(sources);
    active += 1;
    maximum = Math.max(active, maximum);
    await new Promise(resolve => setTimeout(resolve, 1));
    active -= 1;
    return sources.length === 1;
  } };
  await prepareSounds(port, clips, bytes => { completed += bytes; }, new AbortController().signal);
  assert.equal(calls.length, clips.length);
  assert.ok(calls.every(sources => sources.length === 1));
  assert.ok(maximum <= 4);
  assert.equal(completed, clips.reduce((sum, clip) => sum + clip.bytes, 0));
  await assert.rejects(prepareSounds({ prepare: async () => false }, [clips[0]], () => {}, new AbortController().signal), /音效/);
});

scenario("public catalog dependency graph keeps gameplay, fonts and full media outside the home bundle", async () => {
  const graph = new Set();
  const inspect = async file => {
    if (graph.has(file)) return;
    graph.add(file);
    if (file.endsWith(".json")) return;
    const code = await readFile(file, "utf8");
    const parsed = ts.createSourceFile(file, code, ts.ScriptTarget.ESNext, true);
    for (const declaration of parsed.statements) {
      if (!ts.isImportDeclaration(declaration) || declaration.importClause?.isTypeOnly || !ts.isStringLiteral(declaration.moduleSpecifier)) continue;
      const specifier = declaration.moduleSpecifier.text;
      if (!specifier.startsWith(".")) continue;
      const base = path.resolve(path.dirname(file), specifier);
      for (const extension of ["", ".ts", ".tsx"]) {
        try { await readFile(base + extension); await inspect(base + extension); break; } catch (error) { if (error.code !== "ENOENT" && error.code !== "EISDIR") throw error; }
      }
    }
  };
  await inspect(path.join(root, "games/runemaster/web/catalog.tsx"));
  const files = [...graph].map(file => path.relative(root, file));
  assert.ok(!files.some(file => /(?:\/Board\.tsx|\/media\.ts|\/media-manifest\.json|\/audio-manifest\.json|\/fonts\.json)$/.test(file)), JSON.stringify(files));
  const cover = JSON.parse(await readFile(path.join(root, "games/runemaster/assets/cover-manifest.json"), "utf8"));
  assert.equal(cover.entries.length, 2);
});

scenario("media URLs enforce configured immutable CDN paths and explicit local verification", async () => {
  const { resourceURL } = await source("resource-url");
  const entry = { path: "/runemaster/images/stone.webp", key: "bga/runemaster/abcd.webp" };
  assert.equal(resourceURL(entry, "https://cdn.example", true, false), "https://cdn.example/bga/runemaster/abcd.webp");
  assert.equal(resourceURL(entry, "", false, false), entry.path);
  assert.equal(resourceURL(entry, "", true, true), entry.path);
  assert.throws(() => resourceURL(entry, "", true, false), /CDN_ORIGIN/);
  assert.throws(() => resourceURL(entry, "http://cdn.example", true, false), /HTTPS/);
  assert.throws(() => resourceURL(entry, "https://cdn.example/prefix", true, false), /HTTPS/);
});

scenario("reference scene geometry keeps all seven complete rune rows above the footer", async () => {
  const stylesheet = await readFile(path.join(root, "games/runemaster/web/style.css"), "utf8");
  const rule = name => stylesheet.match(new RegExp(`\\.${name}\\s*\\{([^}]+)\\}`))[1];
  const percent = (ruleText, property) => Number(ruleText.match(new RegExp(`(?:^|[;\\s])${property}:\\s*([0-9.]+)%`))[1]);
  const field = rule("rm-field");
  const footer = rule("rm-footer-art");
  const fieldBottom = Math.round((percent(field, "top") + percent(field, "height")) * 960 / 100);
  const footerTop = Math.round((100 - percent(footer, "height")) * 960 / 100);
  assert.ok(fieldBottom <= footerTop, `bottom rune pixels ${fieldBottom} are covered by footer beginning ${footerTop}`);
  const width = Math.round(percent(field, "width") * 640 / 100 / 5);
  const height = Math.round(percent(field, "height") * 960 / 100 / 7);
  assert.equal(width, 104, "native horizontal step is 52 logical pixels at 2x");
  assert.equal(height, 106, "native vertical step is 53 logical pixels at 2x");
});

scenario("original constant spirit glyphs stay separate from explosion frames and shards", async () => {
  const { stoneSpriteIds, shardId, ORIGINAL_AUDIO_LEVELS } = await source("media-model");
  assert.deepEqual(stoneSpriteIds(0, 5, false, null), { base: "daguz", spirit: "yellow_05" });
  assert.deepEqual(stoneSpriteIds(3, 1, false, null), { base: "kenaz", spirit: "red_01" });
  assert.deepEqual(stoneSpriteIds(3, 0, true, null), { base: "ice_03" });
  assert.deepEqual(stoneSpriteIds(3, 5, false, 4), { base: "kenaz_e_005" });
  assert.equal(shardId(3, 0), "r_1");
  assert.equal(shardId(0, 4), "y_5");
  assert.deepEqual(ORIGINAL_AUDIO_LEVELS, { music: 7000, effect: 9000 });
});

scenario("native swap and eleven explosion frames keep their sourced timing", async () => {
  const { createSequence, dropDuration } = await source("presentation");
  const board = makeBoard(0);
  const event = { id: 1, kind: "swap", a: 0, b: 1, frames: [{ board, matched: [0, 1, 2, 3], groups: 1, combo: 1, scoreDelta: 100, spiritDelta: 0 }] };
  const stages = createSequence(event, board, false);
  assert.equal(stages[0].durationMs, 160);
  assert.equal(stages[1].kind, "match");
  assert.equal(stages[1].durationMs, 150);
  assert.equal(stages[2].kind, "clear");
  assert.equal(stages[2].durationMs, 350);
  assert.deepEqual(Array.from({ length: 11 }, (_, distance) => dropDuration(distance)), [0, 150, 180, 210, 240, 270, 300, 330, 360, 390, 180]);
});

scenario("each continued attempt starts the original music once and snapshots never restart it", async () => {
  const { OriginalMusic } = await source("media-model");
  const calls = [];
  const audio = { music: async (urls, options) => { calls.push({ urls, options }); return true; }, stopMusic: () => calls.push({ stop: true }) };
  const music = new OriginalMusic();
  const attempt = { session: "one", lives: 3, phase: "playing" };
  music.update(attempt, audio, "original.ogg");
  music.update(attempt, audio, "original.ogg");
  assert.equal(calls.filter(call => call.urls).length, 1);
  music.update({ ...attempt, phase: "retry" }, audio, "original.ogg");
  music.update({ ...attempt, phase: "retry" }, audio, "original.ogg");
  assert.equal(calls.filter(call => call.stop).length, 1);
  music.update({ ...attempt, lives: 2 }, audio, "original.ogg");
  music.update({ ...attempt, lives: 2 }, audio, "original.ogg");
  assert.equal(calls.filter(call => call.urls).length, 2);
  assert.notEqual(calls[0].options.playbackID, calls.findLast(call => call.urls).options.playbackID);
  assert.equal(calls[0].options.volume, 7000 / 10000);
  music.update({ ...attempt, lives: 2, phase: "won" }, audio, "original.ogg");
  assert.equal(calls.filter(call => call.stop).length, 2);
});

scenario("original elastic text lasts one second and terminal overlays wait for its last stagger", async () => {
  const { elasticProgress } = await source("bitmap");
  const { presentationDuration, feedbackDuration } = await source("presentation");
  assert.equal(elasticProgress(0), 0);
  assert.equal(elasticProgress(10000), 1);
  assert.ok(elasticProgress(1500) > 1);
  const board = makeBoard(0);
  const frame = { board, matched: [0, 1, 2, 3], groups: 2, combo: 1, scoreDelta: 400, spiritDelta: 1 };
  assert.equal(feedbackDuration(frame), 1300);
  const event = { id: 1, kind: "swap", frames: [frame] };
  assert.equal(presentationDuration(event, board, false, false), 660);
  assert.equal(presentationDuration(event, board, false, true), 1610);
});

scenario("low spirit warns once per changed value and reconnect begins silently", async () => {
  const { SpiritWarnings } = await source("media-model");
  const warning = new SpiritWarnings(4);
  assert.deepEqual(warning.observe(3), { sound: true, warning: true });
  assert.deepEqual(warning.observe(3), { sound: false, warning: true });
  assert.deepEqual(warning.observe(2), { sound: true, warning: true });
  assert.deepEqual(warning.observe(4), { sound: false, warning: false });
  assert.deepEqual(new SpiritWarnings(2).observe(2), { sound: false, warning: true });
});

scenario("new spirit waits for fall and completes its sourced 700 millisecond body feedback", async () => {
  const { createSequence, presentationDuration, newSpiritIds } = await source("presentation");
  const before = makeBoard(0);
  const board = before.map(stone => ({ ...stone, spiritLife: 0 }));
  board[0] = { ...board[0], spirit: true, spiritLife: 5 };
  board[1] = { ...board[1], spirit: true, spiritLife: 4 };
  const frame = { board: before, matched: [4, 9, 14, 19], groups: 1, combo: 1, scoreDelta: 100, spiritDelta: 0 };
  const event = { id: 2, kind: "swap", frames: [frame] };
  assert.deepEqual(newSpiritIds(event, board), [0]);
  const sequence = createSequence(event, board, false);
  assert.equal(sequence.find(stage => stage.kind === "fall").board[0].spirit, false);
  assert.equal(sequence.at(-1).board[0].spirit, true);
  assert.equal(presentationDuration(event, board, false, false), 1360);
});

scenario("local preview shares only its remaining native swap time with the platform blocker", async () => {
  const { createRoomPresentation } = await source("presentation");
  const { previewSwap, setSwapPreview } = await source("prediction");
  const board = makeBoard(0).map(stone => ({ ...stone, frozen: false, spiritLife: 0 }));
  const data = { session: "preview-room", revision: 4, columns: 5, rows: 7, phase: "playing", board, event: { id: 4, kind: "swap", frames: [] } };
  const action = { type: "swap", session: data.session, revision: 4, a: 0, b: 1 };
  const preview = previewSwap(data, action, 1000, false);
  const initial = { room: { id: "room", status: "playing", game: { finished: false, data } }, clock: { serverNow: 1000, receivedAt: 1000 } };
  const next = { ...initial, room: { ...initial.room, game: { finished: false, data: { ...data, revision: 5, board: preview.board, event: { id: 5, kind: "swap", a: 0, b: 1, frames: [] } } } } };
  const controller = createRoomPresentation(false);
  controller.update(initial, 1000, true);
  setSwapPreview(preview);
  const frame = controller.update(next, 1040, false);
  assert.equal(frame.wakeAt, 1160);
  assert.equal(controller.sample(1160).blocked, false);
  const delayed = createRoomPresentation(false);
  delayed.update(initial, 1000, true);
  assert.equal(delayed.update(next, 2000, false).blocked, false);
  setSwapPreview(null);
});
