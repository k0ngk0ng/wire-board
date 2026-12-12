import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import * as wire from "../shared/movement.mjs";

const output = new URL("../../../.local/dota/validation/inventory-wire/", import.meta.url);
const names = ["unitSwapItem", "unitDropItem", "unitGiveItem", "unitSellItem"];
const frames = [
  { arg: 65 },
  { arg: 65512, x: -8192, y: 8191, queue: true },
  { arg: 72, target: 0xffffffff, queue: true },
  { arg: 1696, target: 20005, queue: true },
].map((fields, index) => ({
  type: names[index], actor: 9, sequence: index + 1, frame: 0x01020304,
  unit: 0xffffffff - index, ...fields,
}));
const golden = [
  "200941000100000004030201ffffffff",
  "a109e8ff0200000004030201feffffff00e0ff1f",
  "a20948000300000004030201fdffffffffffffff",
  "a309a0060400000004030201fcffffff254e0000",
].join("");

function verifyStream(bytes, operations) {
  const padded = Buffer.concat([Buffer.from([255]), bytes, Buffer.from([0])]);
  const actual = wire.decodeOperations(padded.subarray(1, -1));
  assert.deepEqual(actual, operations.map(op => ({ x: 0, y: 0, target: 0, ...op })));
  const replay = Buffer.concat(actual.map(op => Buffer.from(wire.encodeOperation(op))));
  assert.deepEqual(replay, bytes);
  assert.throws(() => wire.decodeOperations(bytes.subarray(0, -1)));
  assert.throws(() => wire.decodeOperations(Buffer.concat([bytes, Buffer.from([127])])));
  return actual.length;
}

if (process.argv[2] === "--go") {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  const { stream, operations } = JSON.parse(input);
  const bytes = Buffer.from(stream, "base64");
  const decoded = verifyStream(bytes, operations);
  console.log(JSON.stringify({ decoded, bytes: bytes.length, passed: true }));
} else {
  await mkdir(output, { recursive: true });
  assert.deepEqual(wire.inventoryOperationTypes, new Set(names));
  const packets = frames.map(op => Buffer.from(wire.encodeOperation(op)));
  const bytes = Buffer.concat(packets);
  assert.equal(bytes.toString("hex"), golden);
  assert.deepEqual(packets.map(packet => packet.length), [16, 20, 20, 20]);
  verifyStream(bytes, frames);
  const stop = { type: "stop", actor: 0, sequence: 5, frame: 8, arg: 0 };
  verifyStream(Buffer.concat([bytes, Buffer.from(wire.encodeOperation(stop))]), [...frames, stop]);
  let rejected = 0;
  let combinations = 0;
  const reject = operation => {
    assert.throws(() => wire.encodeOperation(operation));
    rejected++;
  };
  const corrupt = (operation, edit) => {
    const data = wire.encodeOperation(operation);
    edit(new DataView(data));
    assert.throws(() => wire.decodeOperation(data));
    assert.throws(() => wire.decodeOperations(Buffer.concat([bytes, Buffer.from(data)])));
    rejected++;
  };
  for (const [index, op] of frames.entries()) {
    const swap = index === 0;
    assert.equal(wire.queuedOperationTypes.has(op.type), !swap);
    const immediate = wire.encodeOperation({ ...op, queue: false });
    assert.equal(new DataView(immediate).getUint8(0), index + 32);
    assert.equal(wire.decodeOperation(immediate).queue, undefined);
    assert.throws(() => wire.decodeOperation(immediate.slice(0, -4)));
    if (swap) {
      reject({ ...op, queue: true });
      corrupt(op, view => view.setUint8(0, 160));
    }
    for (const queue of [null, 1, "true"]) reject({ ...op, queue });
    for (const unit of [0, -1, 0x100000000, 0.5, undefined]) reject({ ...op, unit });
    corrupt(op, view => view.setUint32(12, 0, true));
    for (const arg of [undefined, -1, 0, 63, 64.5, 65535, 65536]) reject({ ...op, arg });
    for (const item of [0, 1, 1023]) {
      for (let source = 0; source < 8; source++) {
        for (let destination = 0; destination < 8; destination++) {
          const arg = item * 64 + source * 8 + destination;
          const valid = item > 0 && source < 6 && destination < 6 &&
            (swap ? source !== destination : destination === 0);
          if (valid) {
            const packet = wire.encodeOperation({ ...op, unit: 1, arg });
            assert.equal(wire.decodeOperation(packet).arg, arg);
          } else {
            reject({ ...op, arg });
            corrupt(op, view => view.setUint16(2, arg, true));
          }
          combinations++;
        }
      }
    }
    if (op.type === "unitDropItem") {
      for (const [field, offset] of [["x", 16], ["y", 18]]) {
        for (const bad of [-8193, 8192, 0.5, undefined]) reject({ ...op, [field]: bad });
        for (const bad of [-8193, 8192]) corrupt(op, view => view.setInt16(offset, bad, true));
        for (const value of [-8192, -8191, 8190, 8191]) {
          assert.equal(wire.decodeOperation(wire.encodeOperation({ ...op, [field]: value }))[field], value);
        }
      }
    }
    if (op.target) {
      for (const target of [0, -1, 0x100000000, 0.5, undefined]) reject({ ...op, target });
      corrupt(op, view => view.setUint32(16, 0, true));
      for (const target of [1, 2, 0xfffffffe, 0xffffffff]) {
        assert.equal(wire.decodeOperation(wire.encodeOperation({ ...op, target })).target, target);
      }
    }
  }
  const report = { passed: true, names, lengths: packets.map(p => p.length), golden, combinations, rejected };
  await writeFile(new URL("javascript.json", output), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report));
}
