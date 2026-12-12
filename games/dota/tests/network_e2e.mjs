import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { inflateRawSync } from "node:zlib";
import { DotaMatch } from "../shared/match.mjs";
import { decodeOperation, encodeOperation } from "../shared/movement.mjs";

const root = new URL("../../../", import.meta.url);
const base = new URL(".local/dota/assets/", root),
  out = new URL(".local/dota/validation/network/", root);
await mkdir(out, { recursive: true });
const manifest = JSON.parse(await readFile(new URL("manifest.json", base)));
const grid = new Uint8Array(
  await readFile(new URL(manifest.assets["dota-pathing.bin"].file, base)),
);
const data = JSON.parse(await readFile(new URL("combat.json", base)));
const server = spawn(
  process.execPath,
  ["games/dota/build/serve.mjs", "--port", "0"],
  { cwd: root, stdio: ["ignore", "pipe", "pipe"] },
);
const sockets = [];
const wait = async (predicate, attempts = 200) => {
  for (let i = 0; i < attempts; i++) {
    if (predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw Error("Timed out waiting for live match");
};
try {
  const [address] = await once(server.stdout, "data");
  const url = address.toString().trim().replace("http:", "ws:") + "/play";
  async function connect(query) {
    const socket = new WebSocket(url + query);
    sockets.push(socket);
    socket.binaryType = "arraybuffer";
    const peer = {
      socket,
      actor: -1,
      snapshots: 0,
      rejected: 0,
      sizes: [],
      clocks: new Map(),
      checkpointBytes: 0,
      ops: 0,
      errors: [],
    };
    socket.onmessage = ({ data: packet }) => {
      try {
        if (typeof packet === "string") {
          if (JSON.parse(packet).type === "rejected") peer.rejected++;
          return;
        }
        const bytes = new Uint8Array(packet);
        if (bytes[0] === 254) {
          const msg = JSON.parse(inflateRawSync(bytes.subarray(1)));
          peer.state = new DotaMatch(grid, data, msg.mode);
          peer.state.restore(msg.state);
          peer.token = msg.token;
          peer.actor = msg.actor;
          peer.snapshots++;
          peer.checkpointBytes = bytes.length;
        } else {
          const op = decodeOperation(packet);
          peer.sizes.push(bytes.length);
          if (op.type === "clock") {
            peer.state.advance(op.frame - peer.state.frame);
            assert.equal(parseInt(peer.state.checksum(), 16), op.sequence);
            peer.clocks.set(op.frame, peer.state.checksum());
          } else {
            assert(peer.state.apply(op));
            peer.ops++;
          }
        }
      } catch (error) {
        peer.errors.push(error.message);
      }
    };
    await wait(() => peer.snapshots === 1);
    return peer;
  }
  const send = (peer, type, arg = 0, fields = {}) =>
    peer.socket.send(
      encodeOperation({
        type,
        arg,
        actor: peer.actor,
        sequence: peer.state.sequences[peer.actor] + 1,
        frame: peer.state.frame + 1,
        ...fields,
      }),
    );
  const solo = await connect(""),
    watch = await connect("");
  assert.equal(solo.actor, 0);
  assert.equal(watch.actor, -1);
  watch.socket.send("control");
  await wait(() => watch.rejected === 1);
  send(solo, "pick");
  await wait(() => solo.rejected === 1);
  assert.equal(solo.state.sequences[0],0);
  await wait(() => solo.state.frame>=300,500);
  send(solo, "pick");
  await wait(
    () => solo.state.phase === "playing" && watch.state.phase === "playing",
  );
  send(solo, "learn", 0);
  await wait(() => solo.state.hero(0).skills[0] === 1);
  send(solo, "move", 0, { x: -6200, y: -6400 });
  await wait(() => solo.state.hero(0).x / 256 > -6700);
  solo.socket.close();
  await once(solo.socket, "close");
  watch.socket.send("control");
  await wait(() => watch.actor === 0 && watch.snapshots === 2);
  send(watch, "stop");
  await wait(() => watch.state.hero(0).route.length === 0);
  const a = await connect("?room=duel"),
    b = await connect("?room=duel"),
    spectator = await connect("?room=duel");
  assert.deepEqual([a.actor, b.actor, spectator.actor], [0, 1, -1]);
  b.socket.send(
    encodeOperation({ type: "pick", arg: 0, actor: 0, sequence: 1, frame: 1 }),
  );
  await wait(() => b.rejected === 1);
  await wait(()=>a.state.frame>=300&&b.state.frame>=300,500);
  send(a, "pick");
  send(b, "pick", 1);
  await wait(() => a.state.phase === "playing" && b.state.phase === "playing");
  send(a, "learn");
  send(b, "learn", 0);
  await wait(
    () => a.state.hero(0).skills[0] === 1 && b.state.hero(1).skills[0] === 1,
  );
  send(a, "move", 0, { x: -6000, y: -6100 });
  send(b, "move", 0, { x: 5250, y: 5000 });
  await wait(
    () => a.state.hero(0).x / 256 > -6750 && b.state.hero(1).x / 256 < 6350,
  );
  const token = b.token;
  b.socket.close();
  await once(b.socket, "close");
  const reconnect = await connect("?room=duel&token=" + token);
  assert.equal(reconnect.actor, 1);
  assert.equal(reconnect.state.hero(1).key, "sniper");
  send(reconnect, "stop");
  await wait(() => reconnect.state.hero(1).route.length === 0);
  const frame = [...a.clocks.keys()].findLast(
    (f) => spectator.clocks.has(f) && reconnect.clocks.has(f),
  );
  assert(frame && a.clocks.get(frame) === reconnect.clocks.get(frame));
  for (const p of [solo, watch, a, b, spectator, reconnect])
    assert.deepEqual(p.errors, []);
  for (const p of [a, b, spectator, reconnect]) assert.equal(p.snapshots, 1);
  const report = {
    passed: true,
    frame,
    checksum: a.clocks.get(frame),
    maxRegularPayloadBytes: Math.max(...a.sizes, ...b.sizes, ...watch.sizes),
    regularStateSnapshots: 0,
    checkpointBytes: reconnect.checkpointBytes,
    observerClaimedVacantSeat: true,
    duelControl: true,
    reconnectedActor: reconnect.actor,
    wrongSeatRejected: b.rejected,
  };
  assert(report.maxRegularPayloadBytes <= 20);
  await writeFile(new URL("result.json", out), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report));
} finally {
  for (const s of sockets) s.close();
  server.kill("SIGTERM");
}
