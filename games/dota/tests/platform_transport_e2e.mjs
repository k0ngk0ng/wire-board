import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { encodeOperation } from "../shared/movement.mjs";

const root = new URL("../../../", import.meta.url);
const require = createRequire(new URL("web/package.json", root));
const { build } = require("esbuild");
async function loadAdapter() {
  const dir = new URL(".local/dota/validation/platform-transport/", root);
  await mkdir(dir, { recursive: true });
  const work = await mkdtemp(fileURLToPath(new URL("bundle-", dir)));
  const outfile = work + "/platform-stream.cjs";
  try {
    await build({
      entryPoints: [
        fileURLToPath(new URL("../web/platform-stream.mjs", import.meta.url)),
      ],
      nodePaths: [fileURLToPath(new URL("web/node_modules/", root))],
      platform: "node",
      format: "cjs",
      bundle: true,
      outfile,
    });
    return require(outfile);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}
const { PlatformStream } = await loadAdapter();
const input = JSON.parse(readFileSync(0, "utf8"));
const inflate = (value) => inflateSync(Buffer.from(value, "base64"));
const data = JSON.parse(inflate(input.compressedRules));
const grid = new Uint8Array(inflate(input.compressedGrid));
globalThis.location = new URL("http://localhost/?room=transport");
globalThis.sessionStorage = new Map();
globalThis.sessionStorage.getItem = globalThis.sessionStorage.get;
globalThis.sessionStorage.setItem = globalThis.sessionStorage.set;
globalThis.WebSocket ??= { OPEN: 1 };
globalThis.window = {};

function connection() {
  let listener;
  const outgoing = [];
  window.dotaPlatform = {
    blocked: () => false,
    listen(callback) {
      listener = callback;
    },
    send(type, value) {
      outgoing.push({ type, value });
    },
  };
  const stream = new PlatformStream(
    grid,
    data,
    () => {},
    input.initial.identity,
  );
  return {
    stream,
    checkpoint: (value) => listener({ type: "checkpoint", value }),
    reject: (value) => listener({ type: "rejected", value }),
    error: (value) => listener({ type: "error", value }),
    view: (value) => listener({ type: "view", value }),
    sent: (type) => outgoing.filter((item) => item.type === type),
  };
}

function submit(client) {
  const { stream } = client;
  client.checkpoint(input.initial);
  assert(stream.send("move", { x: -960, y: 832 }));
  assert(stream.send("move", { x: -660, y: 832, queue: true }));
  assert(stream.send("stop"));
  return client.sent("operation").map((item) => item.value);
}

function verifyOrders(client, checkpoint) {
  const { stream } = client;
  while (stream.state.frame < checkpoint.frame) stream.step();
  const unit = checkpoint.state.units.find((item) => item.id === 1);
  const view = checkpoint === input.queued ? input.moves : input.stop;
  assert.equal(
    stream.state.checksum(),
    view.checksum,
    "browser and server checksums differ",
  );
  assert.deepEqual(stream.state.hero(0).order, unit.order);
  assert.deepEqual(
    stream.state.hero(0).skillState.orderQueue,
    unit.skillState.orderQueue,
  );
  assert.deepEqual(stream.state.sequences, checkpoint.state.sequences);
}

function replay() {
  const { moves, stop, initial, queued, final } = input;
  const moveBytes = Buffer.from(moves.operations, "base64");
  const stopBytes = Buffer.from(stop.operations, "base64");
  const report = {
    moveBytes: moveBytes.length,
    stopBytes: stopBytes.length,
    cases: [],
  };
  assert.equal(moveBytes.length, 40);
  assert.equal(stopBytes.length, 12);
  const check = (name, fn) => {
    try {
      fn();
      report.cases.push({ name, passed: true });
    } catch (error) {
      report.cases.push({
        name,
        passed: false,
        reason: error.message.slice(0, 240),
      });
    }
  };
  check(
    "Shift survives platform JSON, Go authority and streamed replay",
    () => {
      const client = connection();
      submit(client);
      client.view(moves);
      verifyOrders(client, queued);
      assert.equal(client.stream.state.hero(0).order.x, -960);
      assert.equal(
        client.stream.state.hero(0).skillState.orderQueue[0].x,
        -660,
      );
      assert.equal(moveBytes[20], 0x82);
      client.view(stop);
      verifyOrders(client, final);
      assert.equal(client.stream.state.hero(0).order, null);
      assert.equal(client.stream.unconfirmed.length, 0);
      assert.equal(client.sent("sync").length, 1);
    },
  );
  check(
    "initial checkpoint retains a newer ordered delta and discards duplicates",
    () => {
      const client = connection();
      client.view(moves);
      client.view(moves);
      client.checkpoint(initial);
      verifyOrders(client, queued);
      assert.equal(client.stream.operations.length, 2);
      client.view({ ...moves, automated: [true, false] });
      assert.equal(client.stream.send("stop"), false);
      client.view({ ...moves, automated: [false, false] });
      assert(client.stream.send("stop"));
      assert.equal(client.sent("operation")[0].value.sequence, 4);
    },
  );
  check(
    "recovery buffers post-snapshot inputs and consumes stale recovery only once",
    () => {
      const client = connection();
      client.checkpoint(initial);
      const gap = { ...moves, recover: true, operations: "" };
      client.view(gap);
      client.view(gap);
      client.view(stop);
      assert.equal(client.sent("sync").length, 2);
      client.checkpoint(queued);
      client.view(gap);
      verifyOrders(client, final);
      assert.equal(client.sent("sync").length, 2);
      assert.equal(client.stream.recovering, false);
      assert.deepEqual(
        client.stream.operations.map((op) => op.sequence),
        [4],
      );
    },
  );
  check(
    "revision gap and bad data trigger one recovery with no applied prefix",
    () => {
      for (const view of [
        { ...moves, operations: "" },
        { ...moves, operations: moveBytes.subarray(0, 20).toString("base64") },
        { ...moves, operations: moveBytes.subarray(0, 39).toString("base64") },
        { ...moves, operations: "%%malformed%%" },
        {
          ...moves,
          operations: Buffer.concat([
            moveBytes.subarray(0, 20),
            stopBytes,
          ]).toString("base64"),
        },
      ]) {
        const client = connection();
        client.checkpoint(initial);
        client.view(view);
        assert.equal(client.sent("sync").length, 2);
        assert.equal(client.stream.operations.length, 0);
        assert.deepEqual(
          client.stream.state.sequences,
          initial.state.sequences,
        );
      }
    },
  );
  check("overlapping deltas are consumed once in revision order", () => {
    const client = connection();
    client.checkpoint(initial);
    client.view(moves);
    client.view({
      ...stop,
      operations: Buffer.concat([moveBytes, stopBytes]).toString("base64"),
    });
    verifyOrders(client, final);
    assert.deepEqual(
      client.stream.operations.map((op) => op.sequence),
      [2, 3, 4],
    );
    assert.equal(client.sent("sync").length, 1);
  });
  check("bounded backlog does not silently lose the last delta", () => {
    const client = connection();
    for (let i = 0; i < 525; i++) client.view(moves);
    client.view(stop);
    client.checkpoint(queued);
    verifyOrders(client, final);
    assert.equal(client.sent("sync").length, 1);
  });
  check(
    "compact requests preserve owned unit, signed positions and max target",
    () => {
      const client = connection();
      client.checkpoint(initial);
      for (const op of [
        { type: "unitMove", unit: 4294967295, x: -8192, y: 8191, queue: true },
        { type: "unitAttack", unit: 2, target: 4294967295, queue: true },
        { type: "attack", target: 0, queue: true },
        { type: "usePoint", arg: 5, x: 0, y: -1 },
      ]) {
        client.stream.socket.send(
          encodeOperation({ ...op, actor: 0, frame: 4, sequence: 2 }),
        );
        const action = client.sent("operation").at(-1).value;
        for (const key of ["unit", "x", "y", "target", "arg", "queue"]) {
          assert.equal(action[key] ?? 0, op[key] ?? 0, op.type + " " + key);
        }
        assert(!("actor" in action) && !("frame" in action));
      }
    },
  );
  check("invalid queued input does not consume an operation number", () => {
    const client = connection();
    client.checkpoint(initial);
    const before = client.stream.sequence;
    assert.throws(() => client.stream.send("learn", { arg: 0, queue: true }));
    assert.equal(client.stream.sequence, before);
    assert.equal(client.stream.unconfirmed.length, 0);
    assert.equal(client.sent("operation").length, 0);
  });
  check("an input rejection waits for the correct server sequence", () => {
    const client = connection();
    client.checkpoint(initial);
    client.stream.send("stop");
    client.reject("stale input");
    assert.equal(client.stream.send("stop"), false);
    assert.equal(client.sent("sync").length, 2);
    client.checkpoint(queued);
    assert(client.stream.send("stop"));
    assert.equal(client.sent("operation").at(-1).value.sequence, 4);
  });
  check(
    "failed recovery retries on the next server update without unlocking input",
    () => {
      const client = connection();
      client.checkpoint(initial);
      client.view({ ...moves, recover: true, operations: "" });
      client.error("sync request failed");
      assert.equal(client.stream.send("stop"), false);
      client.view(stop);
      assert.equal(client.sent("sync").length, 3);
      client.checkpoint(final);
      assert.equal(client.stream.recovering, false);
      assert.equal(client.sent("sync").length, 3);
    },
  );
  check(
    "checkpoint clears stale verification and ignores an old epoch during loading",
    () => {
      const client = connection();
      client.view({ ...moves, epoch: "prior-room" });
      client.checkpoint(initial);
      assert.equal(client.sent("sync").length, 1);
      client.view(moves);
      client.stream.recover();
      client.checkpoint(queued);
      assert.equal(client.stream.verifyFrame, undefined);
      assert.equal(client.stream.verifyHash, undefined);
    },
  );
  return report;
}

process.stdout.write(
  JSON.stringify(input.stage === "send" ? submit(connection()) : replay()),
);
