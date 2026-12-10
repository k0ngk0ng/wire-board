import { readFile } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { DotaMatch, ruleVersion } from "../shared/match.mjs";
import { decodeOperation, encodeOperation } from "../shared/movement.mjs";

export async function movementHost(
  server,
  directory,
  WebSocketServer,
  stepsPerPulse,
  manifest,
  source,
) {
  const data = JSON.parse(source);
  const entry = manifest.assets["dota-pathing.bin"];
  const identity =
    ruleVersion +
    ":" +
    entry.sha256 +
    ":" +
    createHash("sha256").update(source).digest("hex");
  const grid = new Uint8Array(await readFile(new URL(entry.file, directory)));
  const rooms = new Map();
  const sockets = new WebSocketServer({ noServer: true, maxPayload: 256 });
  const token = () => randomBytes(24).toString("base64url");
  function publish(room, bytes) {
    for (const peer of room.peers) {
      if (peer.readyState !== 1) continue;
      if (peer.bufferedAmount > 65536) peer.close(1013, "resume");
      else peer.send(bytes);
    }
  }
  function seatOf(room, peer) {
    return room.seats.findIndex((s) => s.peer === peer);
  }
  function checkpoint(room, peer) {
    const actor = seatOf(room, peer);
    const snapshot = {
      tickMs: 50 / stepsPerPulse,
      actor,
      token: actor >= 0 ? room.seats[actor].token : "",
      mode: room.match.mode,
      identity,
      state: room.match.checkpoint(),
    };
    const compressed = deflateRawSync(JSON.stringify(snapshot));
    peer.send(Buffer.concat([Buffer.from([254]), compressed]));
  }
  function assign(room, peer, actor, replace = false) {
    const seat = room.seats[actor],
      previous = seat.peer;
    if (!replace) seat.token = token();
    seat.peer = peer;
    if (previous && previous !== peer) previous.close(1000, "reconnected");
  }
  function vacant(room) {
    return room.seats.findIndex(
      (seat) =>
        !seat.peer &&
        (room.match.mode === "solo" ||
          !seat.token ||
          room.match.phase !== "playing"),
    );
  }
  server.on("upgrade", (request, socket, head) => {
    let url;
    try {
      url = new URL(request.url, "http://127.0.0.1");
      if (
        url.pathname !== "/play" ||
        (request.headers.origin &&
          new URL(request.headers.origin).host !== request.headers.host)
      )
        throw Error();
      for (const key of ["room", "solo"])
        if (
          url.searchParams.has(key) &&
          !/^[a-zA-Z0-9_-]{1,32}$/.test(url.searchParams.get(key))
        )
          throw Error();
    } catch {
      socket.destroy();
      return;
    }
    sockets.handleUpgrade(request, socket, head, (peer) =>
      sockets.emit("connection", peer, url),
    );
  });
  sockets.on("connection", (peer, url) => {
    const name = url.searchParams.has("room")
      ? "duel:" + url.searchParams.get("room")
      : "solo:" + (url.searchParams.get("solo") ?? "default");
    if (!rooms.has(name)) {
      if (rooms.size >= 64) {
        peer.close(1013, "rooms full");
        return;
      }
      const mode = name.startsWith("solo:") ? "solo" : "duel";
      rooms.set(name, {
        match: new DotaMatch(grid, data, mode),
        peers: new Set(),
        seats: Array.from({ length: mode === "solo" ? 1 : 2 }, () => ({
          peer: null,
          token: "",
        })),
        idle: 0,
      });
    }
    const room = rooms.get(name);
    room.peers.add(peer);
    room.idle = 0;
    const supplied = url.searchParams.get("token");
    const existing = supplied
      ? room.seats.findIndex((s) => s.token === supplied)
      : -1;
    if (existing >= 0) assign(room, peer, existing, true);
    else if (url.searchParams.get("watch") !== "1") {
      const actor = vacant(room);
      if (actor >= 0) assign(room, peer, actor);
    }
    checkpoint(room, peer);
    let frameBucket = -1,
      used = 0;
    peer.on("close", () => {
      room.peers.delete(peer);
      const actor = seatOf(room, peer);
      if (actor >= 0) room.seats[actor].peer = null;
    });
    peer.on("message", (bytes, binary) => {
      const match = room.match;
      if (frameBucket !== Math.floor(match.frame / 20)) {
        frameBucket = Math.floor(match.frame / 20);
        used = 0;
      }
      if (++used > 80) {
        peer.close(1008, "input rate");
        return;
      }
      const actor = seatOf(room, peer);
      try {
        if (!binary) {
          const text = bytes.toString();
          if (text === "control") {
            if (actor < 0) {
              const available = vacant(room);
              if (available < 0)
                throw Error("本局已有玩家操控，双人对战可使用邀请链接");
              assign(room, peer, available);
            }
          } else if (text !== "checkpoint") throw Error("未知请求");
          checkpoint(room, peer);
          return;
        }
        if (actor < 0) throw Error("旁观页面没有操控席位");
        const op = decodeOperation(
          bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          ),
        );
        if (op.actor !== actor) throw Error("不能控制其他席位");
        op.frame = match.frame + 2;
        if (!match.apply(op)) throw Error("操作序号或参数无效");
        publish(room, encodeOperation(op));
      } catch (error) {
        peer.send(
          JSON.stringify({
            type: "rejected",
            reason: error.message,
            sequence: actor < 0 ? 0 : match.sequences[actor],
          }),
        );
      }
    });
  });
  const interval = setInterval(() => {
    for (const [name, room] of rooms) {
      if (!room.peers.size) {
        if (++room.idle > 72000) rooms.delete(name);
        continue;
      }
      for (let i = 0; i < stepsPerPulse; i++) {
        room.match.advance();
        if (room.match.frame % 20 === 0)
          publish(
            room,
            encodeOperation({
              type: "clock",
              actor: 255,
              frame: room.match.frame,
              sequence: parseInt(room.match.checksum(), 16),
            }),
          );
      }
    }
  }, 50);
  interval.unref();
  server.on("close", () => {
    clearInterval(interval);
    for (const peer of sockets.clients) peer.terminate();
    sockets.close();
  });
}
