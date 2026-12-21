import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";
import { preparePublicAssets } from "../scripts/public-assets.mjs";

function fixture(t) {
  const workspace = fileURLToPath(new URL("../../", import.meta.url));
  const directory = path.join(workspace, ".local/hotlinemiami/verification/public-assets");
  mkdirSync(directory, { recursive: true });
  const root = mkdtempSync(path.join(directory, "fixture-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (file, data) => {
    const target = path.join(root, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, data);
  };
  write("LICENSE", "MITNC-1.0\n");
  write("games/hotlinemiami/assets/public/hotlinemiami/runtime.txt", "restored-old-runtime");
  write("games/anothergame/assets/public/anothergame/map.txt", "preserved-other-game");
  write("generated/hotlinemiami/runtime.txt", "compiled-source-bound-runtime");
  return { root, write, generated: path.join(root, "generated") };
}

test("a generated game delivery replaces its restored source assets without duplicate public paths", t => {
  const { root, generated } = fixture(t);
  const output = preparePublicAssets(root, [generated], ["hotlinemiami"], { includeLicense: true });
  assert.deepEqual(readFileSync(path.join(output, "_common/LICENSE.txt")), readFileSync(path.join(root, "LICENSE")));
  assert.equal(readFileSync(path.join(output, "hotlinemiami/runtime.txt"), "utf8"), "compiled-source-bound-runtime");
  assert.equal(readFileSync(path.join(output, "anothergame/map.txt"), "utf8"), "preserved-other-game");
  assert.equal(readFileSync(path.join(root, "games/hotlinemiami/assets/public/hotlinemiami/runtime.txt"), "utf8"), "restored-old-runtime");
});

test("public assets cannot replace the project license", t => {
  const { root, write } = fixture(t);
  write("web/public/_common/LICENSE.txt", "different terms");
  assert.throws(() => preparePublicAssets(root, [], [], { includeLicense: true }), /Duplicate public asset: .*LICENSE\.txt/);
});

test("the public license must come from a regular file", t => {
  const { root } = fixture(t);
  const license = path.join(root, "LICENSE");
  rmSync(license);
  assert.throws(() => preparePublicAssets(root, [], [], { includeLicense: true }), /ENOENT.*LICENSE/);
  symlinkSync("generated/hotlinemiami/runtime.txt", license);
  assert.throws(() => preparePublicAssets(root, [], [], { includeLicense: true }), /Public assets must be regular files: .*LICENSE/);
});

test("undeclared duplicate ownership remains an error", t => {
  const { root, generated } = fixture(t);
  assert.throws(() => preparePublicAssets(root, [generated]), /Duplicate public asset/);
});

test("declared generated ownership requires a real game and its generated asset tree", t => {
  const { root, generated } = fixture(t);
  assert.throws(() => preparePublicAssets(root, [generated], ["../anothergame"]), /Invalid generated game/);
  assert.throws(() => preparePublicAssets(root, [generated], ["anothergame"]), /Missing generated public assets/);
});
