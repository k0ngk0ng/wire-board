import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { DotaMatch } from "../shared/match.mjs";
import { decodeOperation, encodeOperation } from "../shared/movement.mjs";

const base = new URL("../../../.local/dota/assets/", import.meta.url);
const output = new URL("../validation/match/", base);
await mkdir(output, { recursive: true });
const read = async (name) => JSON.parse(await readFile(new URL(name, base)));
const manifest = await read("manifest.json");
const combat = await read("combat.json");
const grid = new Uint8Array(
  await readFile(new URL(manifest.assets["dota-pathing.bin"].file, base)),
);
const host = new DotaMatch(grid, combat, "duel");
const peer = new DotaMatch(grid, combat, "duel");
const sizes = [];
const log = [];
const send = (actor, type, arg = 0, fields = {}) => {
  const data = encodeOperation({
    type,
    actor,
    arg,
    frame: host.frame + 1,
    sequence: host.sequences[actor] + 1,
    ...fields,
  });
  const op = decodeOperation(data);
  sizes.push(data.byteLength);
  assert(host.apply(op));
  assert(peer.apply(op));
  assert.equal(host.apply(op), false);
};
const step = (count) => {
  host.advance(count);
  peer.advance(count);
  assert.equal(host.checksum(), peer.checksum());
  log.push(
    ...host.events.filter((event) => !log.length || event.n > log.at(-1).n),
  );
};
send(0, "pick");
send(1, "pick", 1);
step(1);
assert.equal(host.phase, "playing");
const sven = host.hero(0);
assert.equal(sven.hp, 58700);
assert.equal(sven.mana, 18200);
send(0, "learn", 0);
step(1);
assert.deepEqual(sven.skills, [1, 0, 0, 0]);
assert.equal(sven.points, 0);
send(0, "learn", 3);
step(1);
assert.equal(sven.skills[3], 0);
const boots = host.itemIds.findIndex(
  (id) => combat.itemCatalog[id].name === "Boots of Speed",
);
assert(boots >= 0);
const gold = sven.gold;
send(0, "buy", boots);
step(1);
assert.equal(sven.gold, gold - 450);
assert(sven.bag.includes(boots));
assert.equal(host.stats(sven).speed, 345);
send(1, "move", 0, { x: -180, y: -850 });
send(0, "move", 0, { x: -420, y: -1040 });
for (let i = 0; i < 180 && !host.visibleTo(0, host.hero(1)); i++) step(10);
assert(
  host.visibleTo(0, host.hero(1)),
  "Both heroes must enter shared vision before issuing a targeted order",
);
send(0, "cast", 0, { target: host.hero(1).id });
for (
  let i = 0;
  i < 250 &&
  !log.some(
    (e) => e.kind === "impact" && e.source === sven.id && e.skill === 0,
  );
  i++
)
  step(10);
assert(
  log.some((e) => e.kind === "cast" && e.skill === 0 && e.source === sven.id),
);
assert(
  log.some((e) => e.kind === "impact" && e.skill === 0 && e.source === sven.id),
  "Storm Bolt must reach a real enemy",
);
assert(sven.mana < sven.maxMana);
assert(log.some((e) => e.kind === "wave"));
assert.equal(
  host.structures.filter((unit) => unit.role === "ancient" && unit.hp > 0)
    .length,
  2,
);
const restored = new DotaMatch(grid, combat, "duel");
restored.restore(host.checkpoint());
assert.equal(restored.checksum(), host.checksum());
host.advance(17);
restored.advance(17);
assert.equal(restored.checksum(), host.checksum());
assert(Math.max(...sizes) <= 20);
const report = {
  passed: true,
  frame: host.frame,
  skills: sven.skills,
  maxOperationBytes: Math.max(...sizes),
  checksum: host.checksum(),
  events: log
    .filter((e) => ["learn", "buy", "cast", "impact", "wave"].includes(e.kind))
    .slice(-30),
};
await writeFile(
  new URL("combat.json", output),
  JSON.stringify(report, null, 2),
);
console.log(JSON.stringify(report));
