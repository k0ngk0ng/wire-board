import test from "node:test";
import assert from "node:assert/strict";
import { BattleRecord } from "../web/battle-record.ts";
import { editionOptions, resizeOptions } from "../web/labels.ts";
import { mergeNetworkStream } from "../web/network-stream.ts";

function packet(first, masks) {
  const raw = masks.flatMap((mask) => [
    1,
    0,
    mask >> 8,
    mask & 255,
    0,
    0,
    0,
    0,
    0,
    0,
  ]);
  return {
    firstFrame: String(first),
    version: 1,
    frameCount: masks.length,
    data: btoa(String.fromCharCode(...raw)),
  };
}
test("edition changes preserve compatible choices and all seat assignments", () => {
  const start = {
    arena: 6,
    characters: [0, 9, 0, 255],
    teamBattle: true,
    oneVsThree: true,
    edition: "modern",
    pace: 12,
  };
  assert.deepEqual(editionOptions(start, false), {
    arena: 6,
    characters: [0, 9, 0, 255],
    teamBattle: true,
    oneVsThree: true,
  });
  assert.equal(editionOptions(editionOptions(start, false), true).pace, 8);
  assert.deepEqual(resizeOptions(start, 2), {
    ...start,
    characters: [0, 9],
    teamBattle: false,
    oneVsThree: false,
  });
  const base = {
    frame: "2",
    protocol: 1,
    options: { arena: 6 },
    replay: packet(1, [4, 16]),
  };
  const next = { ...base, options: start, replay: packet(2, [16]) };
  assert.equal(mergeNetworkStream(base, next), next);
});
test("modern recording keeps acknowledged masks across overlaps and discards gaps", () => {
  const record = new BattleRecord();
  record.restore("full", 0n, false);
  record.append(packet(1, [8, 64, 1024]), 3n);
  record.append(packet(2, [64, 1024, 2048]), 4n);
  record.append(packet(2, [64, 1024, 2048]), 4n);
  assert.equal(record.length, 4);
  assert.deepEqual(record.keys(3), [2048, 0, 0, 0]);
  record.restore("later", 4n, false);
  assert.equal(record.checkpoint, "full");
  record.restore("recovered", 12n, false);
  assert.equal(record.length, 0);
  assert.equal(record.checkpoint, "recovered");
  record.append(packet(13, [2048, 32]), 14n);
  assert.deepEqual(record.keys(0), [2048, 0, 0, 0]);
  assert.throws(() => record.append(packet(16, [2]), 16n));
});
