import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { DotaMatch,ruleVersion } from "../shared/match.mjs";
import { computerOrder } from "../shared/opponent.mjs";
import { encodeOperation, decodeOperation } from "../shared/movement.mjs";
import {heroes}from "../shared/combat-rules.mjs";

const root = new URL("../../../.local/dota/", import.meta.url);
const read = async (name) =>
  JSON.parse(await readFile(new URL("assets/" + name, root)));
const manifest = await read("manifest.json"),
  data = await read("combat.json");
const grid = new Uint8Array(
  await readFile(
    new URL("assets/" + manifest.assets["dota-pathing.bin"].file, root),
  ),
);
const match = new DotaMatch(grid, data, "solo");
const key=process.argv[2]??"sven";
assert(heroes.includes(key)&&data.heroes[key]);
const output = new URL("validation/match/"+(key==="sven"?"":key+"/"), root);
await mkdir(output, { recursive: true });
const orders = [];
function send(op) {
  const input = encodeOperation({
    ...op,
    frame: match.frame + 1,
    sequence: match.sequences[0] + 1,
  });
  assert(match.apply(decodeOperation(input)));
  orders.push(Buffer.from(input));
}
send({ type: "pick", arg: heroes.indexOf(key), actor: 0 });
const buildings = [],
  counts = {};
let last = 0;
while (match.phase !== "ended" && match.frame < 108000) {
  if (match.frame && match.frame % 10 === 0) {
    const op = computerOrder(match, 0);
    if (op) send(op);
  }
  match.advance();
  for (const e of match.events)
    if (e.n > last) {
      last = e.n;
      counts[e.kind] = (counts[e.kind] ?? 0) + 1;
      if (e.kind === "death" && match.units.get(e.target)?.kind === "structure")
        buildings.push([match.frame, match.units.get(e.target).key]);
    }
  if (match.frame % 6000 === 0) {
    await writeFile(new URL("last-checkpoint.json",output),JSON.stringify(match.checkpoint()));
    console.log(
      JSON.stringify({
        minutes: match.frame / 1200,
        units: match.units.size,
        heroes: match.players.map((u) => [
          u.level,
          u.kills,
          u.deaths,
          u.bag.length,
          Math.round(u.x / 256),
          Math.round(u.y / 256),
        ]),
        buildings: buildings.length,
      }),
    );
  }
}
assert.equal(
  match.phase,
  "ended",
  "A normal match must reach a destroyed Ancient",
);
const fallen = match.structures.find((s) => s.role === "ancient" && s.hp === 0);
assert(fallen && fallen.team !== match.winner && buildings.length >= 6);
assert(match.wave >= 7 && counts.cast > 0 && counts.level > 0);
const result = {
  passed: true,
  ruleVersion,
  accelerated: true,
  mode: match.mode,
  winner: match.winner,
  gameSeconds: match.frame / 20,
  waves: match.wave,
  heroes: match.players.map((u) => ({
    hero: u.key,
    level: u.level,
    kills: u.kills,
    deaths: u.deaths,
    lastHits: u.lastHits,
    items: u.bag.map((i) => data.itemCatalog[match.itemIds[i]].name),
  })),
  buildings,
  counts,
  operations: orders.length,
  inputBytes: orders.reduce((a, b) => a + b.length, 0),
  checksum: match.checksum(),
};
await writeFile(
  new URL("winning-operations.bin", output),
  Buffer.concat(orders),
);
send({ type: "restart", actor: 0 });
match.advance();
assert.equal(match.phase, "picking");
assert.equal(match.winner, -1);
assert(match.structures.every((s) => s.hp === s.maxHp));
await writeFile(
  new URL("victory.json", output),
  JSON.stringify(result, null, 2),
);
console.log(JSON.stringify(result));
