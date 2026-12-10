import assert from "node:assert/strict";
import { readFile, mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import {
  DotaMovement,
  encodeOperation,
  decodeOperation,
} from "../shared/movement.mjs";

const root = new URL("../../../", import.meta.url);
const out = new URL(".local/dota/validation/movement/", root);
await mkdir(out, { recursive: true });
const manifest = JSON.parse(
  await readFile(new URL(".local/dota/assets/manifest.json", root)),
);
const entry = manifest.assets["dota-pathing.bin"];
assert.ok(entry);
const raw = new Uint8Array(
  await readFile(new URL(".local/dota/assets/" + entry.file, root)),
);
assert.equal(createHash("sha256").update(raw).digest("hex"), entry.sha256);
const authority = new DotaMovement(raw);
const follower = new DotaMovement(raw);
assert.equal(authority.walkable(-3008, 256), false);
assert.equal(authority.walkable(512, 576), false);
let edgeCase = null;
for (let row = 2; row < 510 && !edgeCase; row++) {
  for (let column = 2; column < 510; column++) {
    const at = (x, y) => authority.cells[y * 512 + x] & 2;
    if (
      at(column, row) &&
      [row - 1, row, row + 1].every(
        (y) => !at(column - 1, y) && !at(column - 2, y),
      )
    ) {
      edgeCase = [-8192 + column * 32 - 12, -8192 + row * 32 + 16];
      break;
    }
  }
}
assert.ok(edgeCase);
assert.equal(authority.walkable(...edgeCase), false);
const operations = [];
function send(type, x = 0, y = 0) {
  const message = encodeOperation({
    type,
    sequence: operations.length + 1,
    frame: authority.frame + 1,
    x,
    y,
  });
  const operation = decodeOperation(message);
  operations.push({ ...operation, bytes: message.byteLength });
  assert.equal(authority.apply(operation), true);
  assert.equal(follower.apply(decodeOperation(message)), true);
  assert.equal(authority.apply(operation), false);
}
send("pick");
authority.advance();
follower.advance();
assert.deepEqual(authority.position(), [-6864, -6784]);
const before = authority.position();
send("move", -6200, -6400);
for (let frame = 0; frame < 180; frame++) {
  authority.advance();
  follower.advance();
  assert.equal(authority.checksum(), follower.checksum());
  const position = authority.position();
  assert.equal(authority.walkable(position[0], position[1]), true);
}
assert.notDeepEqual(authority.position(), before);
send("stop");
authority.advance();
follower.advance();
const stopped = authority.position();
authority.advance(80);
follower.advance(80);
assert.deepEqual(authority.position(), stopped);
assert.equal(authority.checksum(), follower.checksum());
const restored = new DotaMovement(raw);
restored.restore(authority.checkpoint());
assert.equal(restored.checksum(), authority.checksum());
assert.equal(
  authority.apply({
    type: "move",
    sequence: 999,
    frame: authority.frame + 1,
    x: 900000,
    y: 0,
  }),
  false,
);
const detour = new DotaMovement(raw);
assert.equal(detour.apply({ type: "pick", sequence: 1, frame: 1 }), true);
detour.advance();
const target = [-6040, -7200];
let blockedLineSamples = 0;
for (let sample = 1; sample < 100; sample++) {
  if (
    !detour.walkable(
      -6864 + ((target[0] + 6864) * sample) / 100,
      -6784 + ((target[1] + 6784) * sample) / 100,
    )
  )
    blockedLineSamples++;
}
assert.ok(blockedLineSamples > 0);
assert.equal(
  detour.apply({
    type: "move",
    sequence: 2,
    frame: 2,
    x: target[0],
    y: target[1],
  }),
  true,
);
for (let frame = 0; frame < 600; frame++) {
  detour.advance();
  assert.equal(detour.walkable(...detour.position()), true);
}
assert.deepEqual(detour.position(), target);
const result = {
  passed: true,
  obstacleDetour: {
    target,
    blockedLineSamples,
    waypoints: detour.route.length,
    arrived: detour.position(),
  },
  sourcePathingSha256: entry.sha256,
  initial: before,
  stopped,
  frames: authority.frame,
  operations,
  maxOperationBytes: Math.max(
    ...operations.map((operation) => operation.bytes),
  ),
  checksum: authority.checksum(),
};
await writeFile(
  new URL("result.json", out),
  JSON.stringify(result, null, 2) + "\n",
);
console.log(result);
