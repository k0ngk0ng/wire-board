import { readFile } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { deflateRawSync } from "node:zlib";
import { DotaMatch, ruleVersion } from "../shared/match.mjs";
import {sessionOptions}from "../shared/session-options.mjs";
import { decodeOperation, encodeOperation } from "../shared/movement.mjs";

const tickMicroseconds=50000;
const nowMicroseconds=()=>Math.round(performance.now()*1000);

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
  function waiting(room) {
    return room.match.mode==="duel"&&room.seats.some(seat=>!seat.joined);
  }
  function free(room,seat){
    return !seat.peer&&!seat.reserved&&(room.match.mode==="solo"||!seat.token||room.match.phase!=="playing");
  }
  function sendLobby(room,peer){
    if(peer.readyState===1)peer.send(JSON.stringify({available:room.seats.map(seat=>free(room,seat))}));
  }
  function refreshLobby(room){
    for(const peer of room.lobby)sendLobby(room,peer);
  }
  function chooseFaction(room,peer){
    room.lobby.add(peer);
    sendLobby(room,peer);
    peer.on("close",()=>room.lobby.delete(peer));
    peer.on("message",(data,binary)=>{
      if(binary||!room.lobby.has(peer))return;
      const actor=["sentinel","scourge"].indexOf(data.toString());
      if(actor<0||!free(room,room.seats[actor])){sendLobby(room,peer);return;}
      const seat=room.seats[actor];
      seat.token=token();
      seat.reserved=Date.now()+180000;
      room.lobby.delete(peer);
      peer.send(JSON.stringify({actor,token:seat.token}));
      refreshLobby(room);
    });
  }
  function checkpoint(room, peer) {
    const actor = seatOf(room, peer);
    const snapshot = {
      tickMs: 50 / stepsPerPulse,
      actor,
      token: actor >= 0 ? room.seats[actor].token : "",
      mode: room.match.mode,
      waiting:waiting(room),
      identity,
      state: room.match.checkpoint(),
    };
    const compressed = deflateRawSync(JSON.stringify(snapshot));
    peer.send(Buffer.concat([Buffer.from([254]), compressed]));
  }
  function assign(room, peer, actor, replace = false) {
    const paused=waiting(room),vacancy=free(room,room.seats[actor]);
    const seat = room.seats[actor],
      previous = seat.peer;
    if (!replace) seat.token = token();
    seat.peer = peer;
    seat.reserved=0;
    seat.joined=true;
    if (previous && previous !== peer) previous.close(1000, "reconnected");
    if(paused&&!waiting(room)){
      room.processedAt=nowMicroseconds();
      const start=encodeOperation({type:"clock",actor:255,frame:room.match.frame,sequence:parseInt(room.match.checksum(),16)});
      for(const other of room.peers)if(other!==peer&&other.readyState===1)other.send(start);
    }
    if(vacancy)refreshLobby(room);
  }
  function vacant(room) {
    return room.seats.findIndex(seat=>free(room,seat));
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
      if(url.searchParams.has("lobby")&&!url.searchParams.has("room"))throw Error();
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
      const settings=sessionOptions(name.slice(name.indexOf(":")+1));
      if(settings.selection==="ar"||settings.selection==="sd")settings.roomSeed=randomBytes(4).readUInt32LE();
      if(mode==="solo"&&url.searchParams.get("side")==="1")settings.playerTeams=[1,0];
      rooms.set(name, {
        match: DotaMatch.open(grid, data, mode,settings),
        peers: new Set(),
        lobby:new Set(),
        seats: Array.from({ length: mode === "solo" ? 1 : 2 }, () => ({
          peer: null,
          token: "",
          joined:false,
          reserved:0,
        })),
        idle: 0,
      });
    }
    const room = rooms.get(name);
    if(url.searchParams.get("lobby")==="1"){chooseFaction(room,peer);return;}
    if(!room.peers.size)room.processedAt=nowMicroseconds();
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
      refreshLobby(room);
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
        if (waiting(room)) throw Error("等待对方进入战场");
        const op = decodeOperation(
          bytes.buffer.slice(
            bytes.byteOffset,
            bytes.byteOffset + bytes.byteLength,
          ),
        );
        if (op.actor !== actor) throw Error("不能控制其他席位");
        if(match.phase==="ended"&&op.type!=="restart")throw Error("对局已经结束");
        op.frame = match.frame + 2;
        if (!match.apply(op)) throw Error("操作序号或参数无效");
        if(match.phase==="ended")room.processedAt=nowMicroseconds();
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
    const now=nowMicroseconds();
    for (const [name, room] of rooms) {
      for(const seat of room.seats)if(seat.reserved&&seat.reserved<=Date.now()){
        seat.reserved=0;
        seat.token="";
        refreshLobby(room);
      }
      if (!room.peers.size) {
        if (!room.lobby.size&&++room.idle > 72000) rooms.delete(name);
        continue;
      }
      if(waiting(room))continue;
      if(room.match.phase==="ended"&&!room.match.pending.some(op=>op.type==="restart"))continue;
      const count=stepsPerPulse===1
        ? Math.max(0,Math.min(4,Math.floor((now-room.processedAt)/tickMicroseconds)))
        : stepsPerPulse;
      if(stepsPerPulse===1)room.processedAt+=count*tickMicroseconds;
      for (let i = 0; i < count; i++) {
        const ended=room.match.phase==="ended";
        room.match.advance();
        const settled=room.match.phase==="ended";
        if (ended!==settled || !settled&&room.match.frame%20===0)
          publish(
            room,
            encodeOperation({
              type: "clock",
              actor: 255,
              frame: room.match.frame,
              sequence: parseInt(room.match.checksum(), 16),
            }),
          );
        if(!ended&&settled)break;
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
