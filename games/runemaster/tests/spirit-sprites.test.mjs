import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test, { after } from "node:test";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const output = path.join(root, ".local/runemaster/refinement/sprite-tests");
const require = createRequire(new URL("../../../web/package.json", import.meta.url));
const ts = require("typescript");
const sourceFile = path.join(root, "games/runemaster/web/media-model.ts");
const destination = path.join(output, "media-model.mjs");
const results = [];
await mkdir(output, { recursive: true });
await writeFile(destination, ts.transpileModule(await readFile(sourceFile, "utf8"), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  fileName: sourceFile,
}).outputText);
const { stoneSpriteIds, shardId } = await import(destination);
const manifest = JSON.parse(await readFile(path.join(root, "games/runemaster/assets/media-manifest.json"), "utf8"));
const entries = new Map(manifest.entries.map(entry => [entry.id, entry]));
const palette = [
  { color: 0, shape: "yellow bowtie", base: "daguz", glow: "yellow", ice: "ice_05", shard: "y", sha256: "828661078ffa494538498e33f10c92efdce131125b7354ff6825bac6175bf747" },
  { color: 1, shape: "blue bent diagonal", base: "laguz", glow: "blue", ice: "ice_02", shard: "b", sha256: "f2bbf362419ac94c7cf37f0bae74f4f0c8fd851fae89ecec5711baf38c79e7bf" },
  { color: 2, shape: "green S curve", base: "eiwaz", glow: "green", ice: "ice_01", shard: "g", sha256: "79546bf30be822441281ac6196db153d4904a012bc3bef64db6cbb30ea39dac0" },
  { color: 3, shape: "red left chevron", base: "kenaz", glow: "red", ice: "ice_03", shard: "r", sha256: "a6ced9af9fc2f530a9a850fd27bcc9c0092ec9e6850931bcaf855bbc14391990" },
  { color: 4, shape: "purple crossed vertical", base: "nautiz", glow: "magenta", ice: "ice_04", shard: "m", sha256: "c315de8146fcb89cb8c354acc7760a000e614016edacd5ef90223148d0f45974" },
];

for (const reference of palette) {
  test(`native color ${reference.color} keeps the ${reference.shape} across every sprite state`, () => {
    const name = reference.shape;
    try {
      const normal = stoneSpriteIds(reference.color, 0, false, null);
      assert.deepEqual(normal, { base: reference.base });
      assert.equal(entries.get(normal.base)?.sha256, reference.sha256);
      assert.deepEqual([entries.get(normal.base)?.width, entries.get(normal.base)?.height], [104, 106]);
      for (let life = 1; life <= 5; life += 1) {
        const expected = { base: reference.base, spirit: `${reference.glow}_${String(life).padStart(2, "0")}` };
        assert.deepEqual(stoneSpriteIds(reference.color, life, false, null), expected);
        assert.ok(entries.has(expected.spirit));
      }
      assert.deepEqual(stoneSpriteIds(reference.color, 6, false, null), { base: reference.base, spirit: `${reference.glow}_05` });
      assert.deepEqual(stoneSpriteIds(reference.color, 0, true, null), { base: reference.ice });
      assert.deepEqual(stoneSpriteIds(reference.color, 5, true, null), { base: reference.ice });
      assert.ok(entries.has(reference.ice));
      for (let frame = 0; frame <= 10; frame += 1) {
        const expected = `${reference.base}_e_${String(frame + 1).padStart(3, "0")}`;
        assert.deepEqual(stoneSpriteIds(reference.color, 5, false, frame), { base: expected });
        assert.ok(entries.has(expected));
      }
      for (let piece = 0; piece < 5; piece += 1) {
        const expected = `${reference.shard}_${piece + 1}`;
        assert.equal(shardId(reference.color, piece), expected);
        assert.ok(entries.has(expected));
      }
      results.push({ name, passed: true });
    } catch (error) {
      results.push({ name, passed: false, error: String(error) });
      throw error;
    }
  });
}

after(async () => {
  await writeFile(path.join(output, "result.json"), JSON.stringify({
    passed: results.every(result => result.passed),
    sourceArtifactSHA256: "cddbfad0bd5d52b46faf932c795cb584d2f458a51dbddc19002562bbdfa4ad8f",
    nativeDefaultSwitch: "PuzzleLayer::updateCellImageDefault at 0x26eed4, switch table at 0x5bb7b8",
    scenarios: results,
  }, null, 2) + "\n");
  await rm(destination, { force: true });
});
