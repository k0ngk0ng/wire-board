import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import { createInterface } from "node:readline";
import { inflateRawSync } from "node:zlib";
import { DotaMatch } from "../shared/match.mjs";
import { computerOrder } from "../shared/opponent.mjs";
import { encodeOperation, decodeOperation } from "../shared/movement.mjs";

const [origin, room, run] = process.argv.slice(2);
const prefix = run === "live" ? "live-" : "";
const base = new URL("../../../.local/dota/assets/", import.meta.url);
const manifest = JSON.parse(await readFile(new URL("manifest.json", base)));
const grid = new Uint8Array(
  await readFile(new URL(manifest.assets["dota-pathing.bin"].file, base)),
);
const data = JSON.parse(await readFile(new URL("combat.json", base)));
const socket = new WebSocket(
  origin.replace("http:", "ws:") + "/play?solo=" + encodeURIComponent(room),
);
socket.binaryType = "arraybuffer";
let sim,
  playing = false,
  inFlight = false,
  ops = 0,
  clocks = 0,
  bytesIn = 0,
  bytesOut = 0,
  maxBytes = 0,
  peakUnits = 0,
  firstFrame = 0,
  pickFrame = null,
  firstWave = null,
  finished = false,
  lastEvent = 0;
const buildings = [],
  statistics = {};
function send(order) {
  const payload = encodeOperation({
    ...order,
    actor: 0,
    frame: sim.frame + 1,
    sequence: sim.sequences[0] + 1,
  });
  socket.send(payload);
  inFlight = true;
  ops++;
  bytesOut += payload.byteLength;
  maxBytes = Math.max(maxBytes, payload.byteLength);
}
socket.onmessage = async ({ data: packet }) => {
  if (finished) return;
  if (typeof packet === "string") throw Error(packet);
  const bytes = new Uint8Array(packet);
  if (bytes[0] === 254) {
    assert(!sim, "unexpected recovery");
    const msg = JSON.parse(inflateRawSync(bytes.subarray(1)));
    assert.equal(msg.actor, 0);
    sim = new DotaMatch(grid, data, msg.mode);
    sim.restore(msg.state);
    console.log("READY");
    return;
  }
  const op = decodeOperation(packet);
  bytesIn += bytes.length;
  maxBytes = Math.max(maxBytes, bytes.length);
  if (op.type !== "clock") {
    assert(sim.apply(op));
    if (op.actor === 0) inFlight = false;
    return;
  }
  sim.advance(op.frame - sim.frame);
  assert.equal(
    parseInt(sim.checksum(), 16),
    op.sequence,
    "authoritative checksum mismatch",
  );
  clocks++;
  peakUnits = Math.max(peakUnits, sim.units.size);
  for (const e of sim.events)
    if (e.n > lastEvent) {
      lastEvent = e.n;
      statistics[e.kind] = (statistics[e.kind] ?? 0) + 1;
      if (e.kind === "pick" && e.source === 1) pickFrame ??= e.frame;
      if (e.kind === "wave") firstWave ??= e.frame;
      const target = sim.units.get(e.target);
      if (e.kind === "death" && target?.kind === "structure")
        buildings.push({
          frame: e.frame,
          building: target.key,
          role: target.role,
          tier: target.tier,
        });
    }
  if (run === "live" && playing && clocks % 60 === 0) {
    await writeFile(
      new URL("../validation/match/live-progress.json", base),
      JSON.stringify({
        frame: sim.frame,
        minutes: Math.floor((sim.frame - sim.started) / 1200),
        wave: sim.wave,
        actors: sim.players.map(
          (h) => h && [h.key, h.level, h.kills, h.deaths],
        ),
        buildings: buildings.length,
        clocks,
        at: new Date().toISOString(),
      }),
    );
  }
  if (sim.phase === "ended") {
    finished = true;
    const settledAt = buildings.at(-1).frame;
    const report = {
      passed: true,
      winner: sim.winner,
      pickFrame,
      firstWave,
      settledAt,
      gameSeconds: (settledAt - (sim.draft.opening?.waveAt ?? sim.started)) / 20,
      mapSeconds: (settledAt - sim.started) / 20,
      frames: settledAt - firstFrame,
      clocks,
      ops,
      bytesIn,
      bytesOut,
      maxBytes,
      waves: sim.wave,
      peakUnits,
      statistics,
      buildings,
      checksum: sim.checksum(),
      heroes: sim.players.map((h) => ({
        key: h.key,
        level: h.level,
        kills: h.kills,
        deaths: h.deaths,
        lastHits: h.lastHits,
        items: h.bag.map((i) => data.itemCatalog[sim.itemIds[i]].name),
      })),
    };
    assert(
      buildings.at(-1).role === "ancient" &&
        statistics.respawn > 0 &&
        statistics.cast > 0 &&
        sim.wave >= 7,
    );
    await writeFile(
      new URL("../validation/match/" + prefix + "wire-victory.json", base),
      JSON.stringify(report, null, 2),
    );
    console.log(
      "FINISHED " +
        JSON.stringify({ winner: sim.winner, frame: sim.frame, clocks }),
    );
    socket.close();
    process.exit(0);
  }
  if (playing && !inFlight) {
    if (!sim.hero(0)) {
      if (sim.frame < sim.draft.opening.stockAt) return;
      firstFrame = sim.frame;
      send({ type: "pick", arg: 0 });
    } else {
      const decision = computerOrder(sim, 0);
      if (decision) send(decision);
    }
  }
};
socket.onerror = () => {
  throw Error("Pilot connection failed");
};
createInterface({ input: process.stdin }).on("line", (line) => {
  if (line === "start") playing = true;
});
