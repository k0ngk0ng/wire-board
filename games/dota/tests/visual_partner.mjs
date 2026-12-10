import { inflateRawSync } from "node:zlib";
import { encodeOperation, decodeOperation } from "../shared/movement.mjs";
import {readFile}from "node:fs/promises";
import {DotaMatch}from "../shared/match.mjs";
const [origin, room, id, x, y] = process.argv.slice(2);
const stationary=process.argv.includes("--stationary");
let combat,grid,sim,held=false;
if(stationary){
 const base=new URL("../../../.local/dota/assets/",import.meta.url);
 const manifest=JSON.parse(await readFile(new URL("manifest.json",base)));
 combat=JSON.parse(await readFile(new URL("combat.json",base)));
 grid=new Uint8Array(await readFile(new URL(manifest.assets["dota-pathing.bin"].file,base)));
}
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
    if(stationary){sim=new DotaMatch(grid,combat,packet.mode);sim.restore(packet.state);}
    send("pick", { arg: Number(id) });
    start = frame;
    return;
  }
  const op = decodeOperation(data);
  if(sim&&op.type!=="clock")sim.apply(op);
  if (op.type === "pick" && op.actor === actor)
    send("move", { x: Number(x ?? -760), y: Number(y ?? 960) });
  if (op.type === "clock") {
    frame = op.frame;
    if(sim){
      sim.advance(frame-sim.frame);
      const hero=sim.hero(actor);
      if(!held&&hero&&Math.round(Math.hypot(hero.x/256-Number(x),hero.y/256-Number(y)))<80){send("hold");held=true;}
    }
    if (x === undefined && frame - start >= 700 && frame - start < 730)
      send("stop");
  }
};
ws.onerror = () => {
  throw Error("Opponent disconnected");
};
