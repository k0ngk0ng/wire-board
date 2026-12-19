import test from "node:test";
import assert from "node:assert/strict";
import { resizeOptions } from "../web/labels.ts";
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
test("resizing a room keeps its edition and chosen players", () => {
  const start = {
    arena: 6,
    characters: [0, 9, 0, 255],
    teamBattle: true,
    oneVsThree: true,
    edition: "remastered",
  };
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
