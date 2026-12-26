import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { resolveBasketballAssetsBase as resolve } from "../../games/basketball/web/asset-base.ts";
const resolveBasketballAssetsBase = (base) => resolve(base, "https://cdn.example.test");

test("basketball pin changes only the known production host, preserving explicit mirrors", () => {
  const pin = JSON.parse(readFileSync(new URL("../../games/basketball/assets/release-manifest.json", import.meta.url)));
  assert.equal(resolveBasketballAssetsBase(""), "/bga");
  assert.equal(resolveBasketballAssetsBase("/"), "/bga");
  assert.equal(resolveBasketballAssetsBase("https://cdn.example.test/bga/v20261002-1/"), "/bga");
  assert.equal(resolveBasketballAssetsBase("https://cdn.example.test/another-game"), "/bga");
  assert.equal(resolveBasketballAssetsBase("http://127.0.0.1:9911/fixture/"), "http://127.0.0.1:9911/fixture");
  assert.equal(resolveBasketballAssetsBase("http://cdn.example.test:9911/fixture"), "http://cdn.example.test:9911/fixture");
  assert.equal(resolveBasketballAssetsBase("https://board.example/bga"), "https://board.example/bga");
  assert.equal(resolveBasketballAssetsBase("/custom/local"), "/custom/local");
  assert.equal(resolveBasketballAssetsBase("https://mirror.example/bga"), "https://mirror.example/bga");
  assert.equal(resolveBasketballAssetsBase("https://cdn.example.test.evil.invalid/base"), "https://cdn.example.test.evil.invalid/base");
});
