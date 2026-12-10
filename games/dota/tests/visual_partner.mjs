import { inflateRawSync } from "node:zlib";
import { encodeOperation, decodeOperation } from "../shared/movement.mjs";
const [origin, room, id, x, y] = process.argv.slice(2);
const ws = new WebSocket(origin.replace("http:", "ws:") + "/play?room=" + room);
ws.binaryType = "arraybuffer";
let actor,
  seq = 0,
  frame = 0,
  start;
function send(type, fields = {}) {
  ws.send(
    encodeOperation({
      type,
      ...fields,
      actor,
      sequence: ++seq,
      frame: frame + 1,
    }),
  );
}
ws.onmessage = ({ data }) => {
  if (typeof data === "string") throw Error(data);
  const bytes = new Uint8Array(data);
  if (bytes[0] === 254) {
    const packet = JSON.parse(inflateRawSync(bytes.subarray(1)));
    actor = packet.actor;
    if (actor !== 1) throw Error("Expected opposing player");
    frame = packet.state.frame;
    seq = packet.state.sequences[actor];
    send("pick", { arg: Number(id) });
    start = frame;
    return;
  }
  const op = decodeOperation(data);
  if (op.type === "pick" && op.actor === actor)
    send("move", { x: Number(x ?? -760), y: Number(y ?? 960) });
  if (op.type === "clock") {
    frame = op.frame;
    if (x === undefined && frame - start >= 700 && frame - start < 730)
      send("stop");
  }
};
ws.onerror = () => {
  throw Error("Opponent disconnected");
};
