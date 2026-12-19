import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resizeOptions } from "../web/labels.ts";
import { remasterFiles, decodeArt } from "../web/remaster-assets.ts";
import manifest from "../assets/remaster.json" with { type: "json" };
const remaster = {
  edition: "remastered",
  characters: [3, 3, 1, 0],
  arena: 10,
  teamBattle: true,
};
test("only the selected art loads and duplicates share one atlas", () => {
  assert.equal(resizeOptions(remaster, 2).edition, "remastered");
  assert.deepEqual(remasterFiles({ ...remaster, edition: undefined }), []);
  const names = remasterFiles(remaster).sort();
  assert.deepEqual(names, [
    "arena-10",
    "effects",
    "fighter-0",
    "fighter-1",
    "fighter-3",
    "portraits",
    "titles",
  ]);
  assert.throws(() => remasterFiles({ ...remaster, arena: 1 }));
  assert.throws(() => remasterFiles({ ...remaster, characters: [255, 4] }));
});
test("all remaster packages have checked images and nonduplicated frames", () => {
  const found = new Set();
  for (const name of Object.keys(manifest)) {
    const raw = readFileSync(
      new URL(
        "../assets/public/yuyuhakusho/remaster/" + name + ".bin",
        import.meta.url,
      ),
    );
    assert.equal(raw.length, manifest[name].bytes);
    assert.equal(
      createHash("sha256").update(raw).digest("hex"),
      manifest[name].sha256,
    );
    const pack = decodeArt(raw);
    assert.equal(pack.image.subarray(0, 4).toString(), "RIFF");
    for (const key of Object.keys(pack.frames)) {
      assert.ok(!found.has(key), key);
      found.add(key);
    }
  }
  assert.equal(Object.keys(manifest).length, 23);
  assert.ok(found.size >= 1432);
  for (const name of [
    "C03-088",
    "C01-184",
    "P10",
    "S10-F3",
    "S14-B",
    "DAA4A-002",
    "27F618-016-0D0",
    "27F618-016-0C0",
  ])
    assert.ok(found.has(name), name);
});
test("bad art is rejected before play", () => {
  for (const bad of [[], [255, 255, 255, 255], [2, 0, 0, 0, 123, 125]])
    assert.throws(() => decodeArt(Uint8Array.from(bad)));
});
test("Yomi is independent of Sensui and reusable by multiple seats", () => {
  assert.deepEqual(
    remasterFiles({ ...remaster, characters: [11, 11] }).sort(),
    ["arena-10", "effects", "fighter-11", "portraits", "titles"],
  );
  assert.throws(() => remasterFiles({ ...remaster, characters: [11, 12] }));
  const data = decodeArt(
    readFileSync(
      new URL(
        "../assets/public/yuyuhakusho/remaster/fighter-11.bin",
        import.meta.url,
      ),
    ),
  );
  assert.ok(data.frames.P11);
  assert.ok(data.frames.winner11);
  for (const kind of ["move", "strike", "react", "power", "energy", "stance", "ritual"]) {
    for (let i = 0; i < 12; i++) assert.ok(data.frames[kind + i], kind + i);
  }
  const portrait = readFileSync(
    new URL("../assets/public/yuyuhakusho/remaster/yomi.webp", import.meta.url),
  );
  assert.equal(portrait.subarray(8, 12).toString(), "WEBP");
});
